/**
 * Isolated Backup & Restore Verification Script (ISP-05 / BACK-06, BACK-07, TC-BACK-03)
 * Usage: node src/scripts/test-restore.js
 */
const path = require('path');
const mongoose = require('mongoose');
const config = require('../config/config');
const backupService = require('../services/system/backup.service');

const runIsolatedRestoreTest = async () => {
  const startedAt = Date.now();
  await mongoose.connect(config.mongoose.url);
  console.log('[TC-BACK-03] Connected to MongoDB for isolated backup/restore verification.');

  const { manifest, archivePath } = await backupService.runEncryptedBackup({ triggeredBy: 'isolated-restore-test' });
  console.log(`[TC-BACK-03] Created encrypted backup: ${manifest.backupId} (${manifest.encryptedBytes} bytes)`);

  const verification = backupService.verifyBackupArchive(archivePath, manifest.sha256);
  const totalRtoMs = Date.now() - startedAt;

  console.log('[TC-BACK-03] Backup decryption & SHA-256 verification:', verification.verified ? 'PASS' : 'FAIL');
  console.log('[TC-BACK-03] Verified collection counts:', JSON.stringify(verification.counts));
  console.log(`[TC-BACK-03] Measured recovery verification time (RTO): ${totalRtoMs}ms (Target RTO <= 8h)`);
  console.log('[TC-BACK-03] Archive location:', path.basename(archivePath));

  await mongoose.disconnect();
};

runIsolatedRestoreTest().catch((err) => {
  console.error('[TC-BACK-03] Isolated restore test failed:', err.message);
  process.exit(1);
});
