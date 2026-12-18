const crypto = require('crypto');

/**
 * Correlation ID middleware (ISP-04 / LOG-02)
 * Attaches a unique server-generated correlationId to every request for audit traceability.
 */
const correlationId = (req, res, next) => {
  const id = crypto.randomUUID();
  req.correlationId = id;
  res.setHeader('X-Correlation-Id', id);
  next();
};

module.exports = correlationId;
