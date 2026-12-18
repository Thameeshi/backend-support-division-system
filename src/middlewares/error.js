const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { recordAuditEvent } = require('./activity-logger');

const errorConverter = (err, req, res, next) => {
  let error = err;
  if (!(error instanceof ApiError)) {
    const statusCode =
      error.statusCode || error instanceof mongoose.Error
        ? httpStatus.BAD_REQUEST
        : httpStatus.INTERNAL_SERVER_ERROR;
    const message = error.message || httpStatus[statusCode];
    error = new ApiError(statusCode, message, false, err.stack);
  }
  next(error);
};

const errorHandler = (err, req, res, _next) => {
  let { statusCode, message } = err;
  if (config.env === 'production' && !err.isOperational) {
    statusCode = httpStatus.INTERNAL_SERVER_ERROR;
    message = httpStatus[httpStatus.INTERNAL_SERVER_ERROR];
  }

  res.locals.errorMessage = err.message;

  // ISP-04 / LOG-01: Record denied access & failed auth attempts even when rejected before route handlers
  if ((statusCode === httpStatus.UNAUTHORIZED || statusCode === httpStatus.FORBIDDEN) && !req._auditLogged && config.env !== 'test') {
    req._auditLogged = true;
    recordAuditEvent(req, {
      action: statusCode === httpStatus.FORBIDDEN ? 'Access denied (RBAC)' : 'Authentication failed',
      status: statusCode,
      extraDetails: {
        reason: message,
        deniedPermission: req.deniedPermission || null,
      },
    });
  }

  const response = {
    code: statusCode,
    message,
    correlationId: req.correlationId || undefined,
    ...(config.env === 'development' && { stack: err.stack }),
  };

  if (config.env === 'development') {
    logger.error(err);
  }

  res.status(statusCode).send(response);
};

module.exports = { errorConverter, errorHandler };
