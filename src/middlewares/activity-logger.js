const { ActivityLog } = require('../models');

const SENSITIVE_KEY_PATTERN = /(pass|token|secret|authorization|cookie|credential|apikey|api_key)/i;
const REDACTED_MARKER = '[REDACTED]';

/**
 * Recursively redact sensitive keys so credentials/tokens are never written to audit logs (LOG-03, AUTH-09).
 */
const redactSensitive = (input, depth = 0) => {
  if (depth > 5 || input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.map((item) => redactSensitive(item, depth + 1));
  if (typeof input === 'object') {
    const output = {};
    for (const key of Object.keys(input)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = REDACTED_MARKER;
      } else {
        output[key] = redactSensitive(input[key], depth + 1);
      }
    }
    return output;
  }
  return input;
};

const deriveOutcome = (statusCode) => {
  if (statusCode === 401 || statusCode === 403) return 'denied';
  if (statusCode >= 400) return 'failure';
  return 'success';
};

const extractResourceMeta = (req) => {
  const cleanPath = (req.originalUrl || req.url || '').split('?')[0];
  const segments = cleanPath.replace(/^\/api\/v1\//, '').split('/').filter(Boolean);
  const resource = segments[0] || 'system';
  const paramValues = req.params ? Object.values(req.params) : [];
  const resourceId = paramValues.length > 0 ? String(paramValues[paramValues.length - 1]) : null;
  return { resource, resourceId };
};

const recordAuditEvent = async (req, { action, status, responseTime = 0, extraDetails = {} }) => {
  try {
    const { resource, resourceId } = extractResourceMeta(req);
    const logData = {
      user: req.user ? req.user.id || req.user._id : null,
      actorRole: req.user ? req.user.role : 'anonymous',
      action,
      outcome: deriveOutcome(status),
      resource,
      resourceId,
      correlationId: req.correlationId || null,
      method: req.method,
      url: (req.originalUrl || req.url || '').split('?')[0],
      ip: req.ip || (req.connection && req.connection.remoteAddress) || '127.0.0.1',
      status,
      responseTime,
      details: {
        query: redactSensitive(req.query || {}),
        body: redactSensitive(req.body || {}),
        ...extraDetails,
      },
    };
    await ActivityLog.create(logData);
  } catch (error) {
    const logger = require('../config/logger');
    logger.error('Failed to save activity log', { error: error.message });
  }
};

const activityLogger = (action) => (req, res, next) => {
  const start = Date.now();
  req._auditLogged = true;

  res.on('finish', () => {
    recordAuditEvent(req, {
      action,
      status: res.statusCode,
      responseTime: Date.now() - start,
    });
  });

  next();
};

activityLogger.redactSensitive = redactSensitive;
activityLogger.recordAuditEvent = recordAuditEvent;

module.exports = activityLogger;
