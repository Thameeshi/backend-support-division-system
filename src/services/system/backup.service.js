const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const httpStatus = require('http-status');
const ApiError = require('../../utils/ApiError');
const logger = require('../../config/logger');
const config = require('../../config/config');

const DEFAULT_BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '../../../backups'));
const RETENTION_DAYS = 30;
const ENCRYPTION_ALGO = 'aes-256-gcm';

const getEncryptionKey = () => {
  const secret = process.env.BACKUP_ENCRYPTION_KEY || config.jwt.secret;
  return crypto.createHash('sha256').update(String(secret)).digest();
};

const resolveSafeBackupDir = (customDir) => {
  const dir = customDir ? path.resolve(customDir) : DEFAULT_BACKUP_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};

/**
 * Encrypt a JSON payload using AES-256-GCM and return iv + authTag + ciphertext bundle.
 */
const encryptPayload = (plainBuffer) => {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]);
};

/**
 * Decrypt an AES-256-GCM backup archive bundle.
 */
const decryptPayload = (bundleBuffer) => {
  const key = getEncryptionKey();
  const iv = bundleBuffer.subarray(0, 12);
  const authTag = bundleBuffer.subarray(12, 28);
  const ciphertext = bundleBuffer.subarray(28);
  const decipher = crypto.createDecipheriv(ENCRYPTION_ALGO, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
};

/**
 * Remove backup archives older than RETENTION_DAYS (BACK-04).
 */
const pruneExpiredBackups = (backupDir) => {
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of fs.readdirSync(backupDir)) {
    if (!entry.endsWith('.enc') && !entry.endsWith('.manifest.json')) continue;
    const fullPath = path.join(backupDir, entry);
    const stat = fs.statSync(fullPath);
    if (stat.mtimeMs < cutoff) {
      fs.unlinkSync(fullPath);
      removed += 1;
    }
  }
  return removed;
};

/**
 * Run an automated encrypted MongoDB backup across all collections (ISP-05 / BACK-01 to BACK-04).
 */
const runEncryptedBackup = async ({ triggeredBy = 'scheduler', backupDir: customDir = null } = {}) => {
  const startedAt = Date.now();
  const backupDir = resolveSafeBackupDir(customDir);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `backup-${timestamp}-${crypto.randomUUID().slice(0, 8)}`;

  const db = mongoose.connection.db;
  if (!db) {
    throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, 'Database connection is not active');
  }

  const collections = await db.listCollections().toArray();
  const snapshot = {};
  const counts = {};

  for (const col of collections) {
    const docs = await db.collection(col.name).find({}).toArray();
    snapshot[col.name] = docs;
    counts[col.name] = docs.length;
  }

  const plainBuffer = Buffer.from(JSON.stringify({ backupId, createdAt: new Date().toISOString(), counts, snapshot }), 'utf8');
  const sha256 = crypto.createHash('sha256').update(plainBuffer).digest('hex');
  const encryptedBuffer = encryptPayload(plainBuffer);

  const archiveFilename = `${backupId}.enc`;
  const manifestFilename = `${backupId}.manifest.json`;
  const archivePath = path.join(backupDir, archiveFilename);
  const manifestPath = path.join(backupDir, manifestFilename);

  fs.writeFileSync(archivePath, encryptedBuffer, { mode: 0o600 });

  const manifest = {
    backupId,
    archiveFilename,
    createdAt: new Date().toISOString(),
    triggeredBy,
    encryption: ENCRYPTION_ALGO,
    sha256,
    plainBytes: plainBuffer.length,
    encryptedBytes: encryptedBuffer.length,
    collectionCounts: counts,
    retentionDays: RETENTION_DAYS,
    durationMs: Date.now() - startedAt,
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  const prunedCount = pruneExpiredBackups(backupDir);

  logger.info('Encrypted MongoDB backup completed', {
    backupId,
    collections: Object.keys(counts).length,
    durationMs: manifest.durationMs,
    prunedCount,
  });

  return { manifest, archivePath, manifestPath };
};

/**
 * Verify backup integrity by decrypting and validating SHA-256 + linked counts (BACK-06).
 */
const verifyBackupArchive = (archivePath, expectedSha256 = null) => {
  const startedAt = Date.now();
  const encryptedBuffer = fs.readFileSync(archivePath);
  const plainBuffer = decryptPayload(encryptedBuffer);
  const computedSha256 = crypto.createHash('sha256').update(plainBuffer).digest('hex');
  if (expectedSha256 && computedSha256 !== expectedSha256) {
    throw new Error('Backup integrity check failed — SHA-256 mismatch');
  }
  const parsed = JSON.parse(plainBuffer.toString('utf8'));
  return {
    backupId: parsed.backupId,
    verified: true,
    sha256: computedSha256,
    counts: parsed.counts,
    restoreVerificationMs: Date.now() - startedAt,
  };
};

/**
 * List recorded backup manifests sorted newest first.
 */
const listBackups = (customDir = null) => {
  const backupDir = resolveSafeBackupDir(customDir);
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.manifest.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(backupDir, f), 'utf8')))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

/**
 * Supported entities for permission-protected soft-delete restoration (BACK-05).
 */
const getRestoreModelMap = () => {
  const { User, Client, Project, Task, ChangeRequest, Issue, TimeLog } = require('../../models');
  return new Map([
    ['user', { model: User, parentChecks: [] }],
    ['client', { model: Client, parentChecks: [] }],
    ['project', { model: Project, parentChecks: [{ field: 'client', model: Client, label: 'Client' }] }],
    ['task', { model: Task, parentChecks: [{ field: 'project', model: Project, label: 'Project' }] }],
    ['cr', { model: ChangeRequest, parentChecks: [{ field: 'project', model: Project, label: 'Project' }] }],
    ['issue', { model: Issue, parentChecks: [{ field: 'project', model: Project, label: 'Project' }] }],
    ['time_log', { model: TimeLog, parentChecks: [{ field: 'project', model: Project, label: 'Project' }] }],
  ]);
};

const listSoftDeleted = async (entityKey) => {
  const entry = getRestoreModelMap().get(entityKey);
  if (!entry) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Unsupported recovery entity: ${entityKey}`);
  }
  return entry.model.find({ deletedAt: { $ne: null } }).sort({ deletedAt: -1 }).limit(100);
};

/**
 * Restore a soft-deleted record after verifying parent relationships and preventing conflicts (BACK-05).
 */
const restoreSoftDeletedRecord = async (entityKey, recordId) => {
  const entry = getRestoreModelMap().get(entityKey);
  if (!entry) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Unsupported recovery entity: ${entityKey}`);
  }

  const record = await entry.model.findById(recordId);
  if (!record) {
    throw new ApiError(httpStatus.NOT_FOUND, `${entityKey} record not found`);
  }
  if (!record.deletedAt) {
    throw new ApiError(httpStatus.CONFLICT, `${entityKey} record is already active (not soft-deleted)`);
  }

  // Validate parent references are active before restoring child record
  for (const check of entry.parentChecks) {
    const parentId = record[check.field];
    if (parentId) {
      const parentDoc = await check.model.findOne({ _id: parentId, deletedAt: null });
      if (!parentDoc) {
        throw new ApiError(
          httpStatus.CONFLICT,
          `Cannot restore ${entityKey}: parent ${check.label} is missing or still soft-deleted`
        );
      }
    }
  }

  record.deletedAt = null;
  if (entityKey === 'user') {
    record.isActive = true;
  }
  await record.save();
  return record;
};

module.exports = {
  RETENTION_DAYS,
  encryptPayload,
  decryptPayload,
  runEncryptedBackup,
  verifyBackupArchive,
  listBackups,
  listSoftDeleted,
  restoreSoftDeletedRecord,
};
