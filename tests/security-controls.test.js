const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

// Provide safe test environment variables before importing app/config
process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.MONGODB_URL = 'mongodb://localhost:27017/support-division-test';
process.env.JWT_SECRET = 'test-only-super-strong-signing-secret-key-2026-cism-group12';
process.env.CORS_ORIGINS = 'http://localhost:3000,https://prologics-web-pm.imake.cloud';

const { roleRights } = require('../src/config/roles');
const { assertRoleManagementAllowed, userHasPermission } = require('../src/utils/access-scope');
const { checkPasswordStrength } = require('../src/utils/password-policy');
const { authLimiter, passwordResetLimiter } = require('../src/middlewares/rate-limiter');
const { sanitizeValue } = require('../src/middlewares/sanitize-mongo');
const { escapeRegex } = require('../src/utils/regex');
const { validateTransition } = require('../src/config/task.workflow');
const activityLogger = require('../src/middlewares/activity-logger');
const { ActivityLog, tokenTypes } = require('../src/models');
const tokenService = require('../src/services/auth/token.service');
const backupService = require('../src/services/system/backup.service');
const app = require('../src/app');

const httpRequest = (server, { method = 'GET', reqPath = '/', headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: reqPath,
        method,
        headers: {
          Connection: 'close',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: data, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

describe('R1 — Role-Based Access Control (ISP-01 / TC-RBAC-01 to 04)', () => {
  it('TC-RBAC-01: Intern is denied finance, global notifications update, and user directory permissions', () => {
    const intern = { id: 'u1', role: 'intern', permissions: [] };
    assert.equal(userHasPermission(intern, 'finance.payment.read'), false);
    assert.equal(userHasPermission(intern, 'finance.uom.read'), false);
    assert.equal(userHasPermission(intern, 'system.notification.update'), false);
    assert.equal(userHasPermission(intern, 'user_management.user.read'), false);
    assert.equal(userHasPermission(intern, 'projects.task.update'), false);
  });

  it('TC-RBAC-02: Senior engineer is denied finance payment/UOM permissions under least privilege', () => {
    const senior = { id: 'u2', role: 'senior_engineer', permissions: [] };
    assert.equal(userHasPermission(senior, 'finance.payment.read'), false);
    assert.equal(userHasPermission(senior, 'finance.uom.read'), false);
    assert.equal(userHasPermission(senior, 'issues.issue.create'), true);
  });

  it('TC-RBAC-03: Role-hierarchy & self-privilege escalation are blocked (RBAC-05)', () => {
    const manager = { id: 'm1', role: 'manager' };
    const superAdmin = { id: 'a1', role: 'super_admin' };
    assert.throws(() => assertRoleManagementAllowed(manager, manager, { role: 'super_admin' }), /cannot modify their own role/i);
    assert.throws(() => assertRoleManagementAllowed(manager, null, { role: 'super_admin' }), /equal (to )?or higher/i);
    assert.throws(() => assertRoleManagementAllowed(manager, superAdmin, { isActive: false }), /equal (to )?or higher/i);
    assert.doesNotThrow(() => assertRoleManagementAllowed(superAdmin, manager, { role: 'senior_engineer' }));
  });

  it('TC-RBAC-04: Previously unauthenticated /system/finance-settings, /priorities, /categories deny anonymous requests (401)', async () => {
    const server = app.listen(0);
    try {
      const r1 = await httpRequest(server, { reqPath: '/api/v1/system/finance-settings' });
      const r2 = await httpRequest(server, { reqPath: '/api/v1/system/priorities' });
      const r3 = await httpRequest(server, { reqPath: '/api/v1/system/categories' });
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 401);
    } finally {
      server.close();
    }
  });
});

describe('R2 — Secure Authentication & Password Management (ISP-02 / TC-AUTH-01 to 04)', () => {
  it('TC-AUTH-01: Rejects weak, short (<12), over-72-byte, and common/breached passwords (AUTH-02)', () => {
    assert.equal(checkPasswordStrength('Short1!').valid, false);
    assert.equal(checkPasswordStrength('Admin@123456').valid, false); // common/seeded password
    assert.equal(checkPasswordStrength('lowercaseonly1234!').valid, false);
    assert.equal(checkPasswordStrength('A1!'.repeat(30)).valid, false); // >72 bytes
    assert.equal(checkPasswordStrength('Tr0ub4dor&Cism#2026').valid, true);
  });

  it('TC-AUTH-02: Strict authLimiter and passwordResetLimiter middlewares are exported and valid', () => {
    assert.equal(typeof authLimiter, 'function');
    assert.equal(typeof passwordResetLimiter, 'function');
  });

  it('TC-AUTH-03: Token hashing uses SHA-256 and never stores raw JWT strings', () => {
    const raw = tokenService.generateToken('507f1f77bcf86cd799439011', new Date(Date.now() + 60000), tokenTypes.REFRESH);
    const digest = tokenService.hashToken(raw);
    assert.equal(digest.length, 64);
    assert.notEqual(digest, raw);
  });

  it('TC-AUTH-04: Refresh token is rejected when presented as Bearer access token (AUTH-08)', async () => {
    const refreshJwt = tokenService.generateToken('507f1f77bcf86cd799439011', new Date(Date.now() + 60000), tokenTypes.REFRESH);
    const server = app.listen(0);
    try {
      const res = await httpRequest(server, {
        reqPath: '/api/v1/auth/me',
        headers: { Authorization: `Bearer ${refreshJwt}` },
      });
      assert.equal(res.status, 401);
    } finally {
      server.close();
    }
  });
});

describe('R3 — Input Validation & Data Integrity Controls (ISP-03 / TC-IV-01 to 04)', () => {
  it('TC-IV-01: NoSQL operator ($ne/$gt) and prototype pollution keys are stripped (IV-03)', () => {
    const tainted = {
      email: { $ne: null },
      'nested.field': 'bad',
      __proto__: { polluted: true },
      constructor: { bad: 1 },
      safe: 'ok',
    };
    const cleaned = sanitizeValue(tainted);
    assert.deepEqual(cleaned, { email: {}, safe: 'ok' });
    assert.equal(escapeRegex('a.*(b+)+$'), 'a\\.\\*\\(b\\+\\)\\+\\$');
  });

  it('TC-IV-02: Unknown fields on validated login/auth payloads are rejected with 400 (IV-01, IV-02)', async () => {
    const server = app.listen(0);
    try {
      const res = await httpRequest(server, {
        method: 'POST',
        reqPath: '/api/v1/auth/login',
        body: { email: 'user@example.com', password: 'StrongPassword#2026', role: 'super_admin' },
      });
      assert.equal(res.status, 400);
      assert.match(res.json.message, /not allowed/i);
    } finally {
      server.close();
    }
  });

  it('TC-IV-03: Self-approval of task Review->Done transition is blocked (IV-06)', () => {
    const selfAttempt = validateTransition({
      fromStatus: 'Review',
      toStatus: 'Done',
      userRole: 'senior_engineer',
      userId: 'user123',
      task: { assignees: ['user123'] },
    });
    assert.equal(selfAttempt.valid, false);
    assert.match(selfAttempt.reason, /self-approval/i);

    const engineerAttempt = validateTransition({
      fromStatus: 'Review',
      toStatus: 'Done',
      userRole: 'engineer',
      userId: 'user999',
      task: { assignees: ['user123'] },
    });
    assert.equal(engineerAttempt.valid, false);

    const independentReviewer = validateTransition({
      fromStatus: 'Review',
      toStatus: 'Done',
      userRole: 'manager',
      userId: 'mgr1',
      task: { assignees: ['user123'] },
    });
    assert.equal(independentReviewer.valid, true);
  });

  it('TC-IV-04: Invalid workflow jump (To Do -> Done) is rejected (IV-06)', () => {
    const jump = validateTransition({ fromStatus: 'To Do', toStatus: 'Done', userRole: 'super_admin' });
    assert.equal(jump.valid, false);
  });
});

describe('R4 — Audit Logging & Activity Monitoring (ISP-04 / TC-LOG-01 to 03)', () => {
  it('TC-LOG-01: Recursive redaction masks passwords, newPassword, currentPassword, and tokens (LOG-03)', () => {
    const sanitized = activityLogger.redactSensitive({
      email: 'alice@prologics.lk',
      currentPassword: 'OldSecret#2026',
      newPassword: 'NewSecret#2026',
      nested: { refreshToken: 'eyJ...', apiKey: 'sk-123', safeNote: 'ok' },
    });
    assert.equal(sanitized.email, 'alice@prologics.lk');
    assert.equal(sanitized.currentPassword, '[REDACTED]');
    assert.equal(sanitized.newPassword, '[REDACTED]');
    assert.equal(sanitized.nested.refreshToken, '[REDACTED]');
    assert.equal(sanitized.nested.apiKey, '[REDACTED]');
    assert.equal(sanitized.nested.safeNote, 'ok');
  });

  it('TC-LOG-02: Correlation ID header is attached to every HTTP response (LOG-02)', async () => {
    const server = app.listen(0);
    try {
      const res = await httpRequest(server, { reqPath: '/api/v1/unknown-endpoint' });
      assert.equal(res.status, 404);
      assert.ok(res.headers['x-correlation-id'], 'X-Correlation-Id header must be present');
    } finally {
      server.close();
    }
  });

  it('TC-LOG-03: ActivityLog model enforces append-only immutability and audit-logs route requires permission (LOG-04, LOG-05)', async () => {
    await assert.rejects(() => ActivityLog.deleteMany({}), /append-only/i);
    await assert.rejects(() => ActivityLog.updateOne({}, { action: 'tampered' }), /append-only/i);
    assert.equal(roleRights.get('intern').includes('system.audit_log.read'), false);
    assert.equal(roleRights.get('super_admin').includes('system.audit_log.read'), true);
  });
});

describe('R5 — Regular Data Backups & Recovery Procedures (ISP-05 / TC-BACK-01 to 03)', () => {
  it('TC-BACK-01 & TC-BACK-03: AES-256-GCM backup encryption, decryption, and SHA-256 tamper detection work (BACK-03, BACK-06)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cism-backup-test-'));
    try {
      const samplePayload = Buffer.from(
        JSON.stringify({
          backupId: 'test-bkp-01',
          counts: { projects: 2, timelogs: 5, payments: 1 },
          snapshot: { projects: [{ _id: 'p1', name: 'Support Portal' }] },
        }),
        'utf8'
      );
      const encrypted = backupService.encryptPayload(samplePayload);
      const archivePath = path.join(tmpDir, 'test-bkp-01.enc');
      fs.writeFileSync(archivePath, encrypted);

      const verified = backupService.verifyBackupArchive(archivePath);
      assert.equal(verified.verified, true);
      assert.equal(verified.counts.projects, 2);

      // Tampering with encrypted archive must fail AES-GCM auth tag verification
      encrypted[encrypted.length - 1] ^= 0xff;
      fs.writeFileSync(archivePath, encrypted);
      assert.throws(() => backupService.verifyBackupArchive(archivePath));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('TC-BACK-02: Backup and recovery routes deny unauthorized callers (BACK-03, BACK-05)', async () => {
    const server = app.listen(0);
    try {
      const r1 = await httpRequest(server, { method: 'POST', reqPath: '/api/v1/system/backups/run' });
      const r2 = await httpRequest(server, { method: 'POST', reqPath: '/api/v1/system/backups/restore/project/507f1f77bcf86cd799439011' });
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
    } finally {
      server.close();
    }
  });
});

describe('R6 — Secure API Communication & Data Protection (ISP-06 / TC-DP-01 to 04)', () => {
  it('TC-DP-01 & TC-DP-02: Disallowed CORS origins are rejected while approved origins succeed (DP-02)', async () => {
    const server = app.listen(0);
    try {
      const badOrigin = await httpRequest(server, {
        reqPath: '/api/v1/system/branding',
        headers: { Origin: 'https://evil-attacker.example' },
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.headers['access-control-allow-origin'], undefined);

      const goodOrigin = await httpRequest(server, {
        reqPath: '/api/v1/unknown-check',
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(goodOrigin.headers['access-control-allow-origin'], 'http://localhost:3000');
    } finally {
      server.close();
    }
  });

  it('TC-DP-03 & TC-DP-04: Security headers (HSTS, X-Content-Type-Options) and no-store cache headers are set (DP-01, DP-08)', async () => {
    const server = app.listen(0);
    try {
      const res = await httpRequest(server, { reqPath: '/api/v1/auth/me' });
      assert.match(res.headers['cache-control'] || '', /no-store/i);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.match(res.headers['strict-transport-security'] || '', /max-age=31536000/i);
    } finally {
      server.close();
    }
  });
});
