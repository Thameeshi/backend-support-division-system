const rateLimit = require('express-rate-limit');
const config = require('../config/config');

const rateLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: { code: 429, message: 'Too many requests, please try again later.' },
});

// Strict authentication limiter (ISP-02 / AUTH-05, AUTH-06)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { code: 429, message: 'Too many failed authentication attempts. Please try again later.' },
});

// Strict password reset limiter (ISP-02 / AUTH-05)
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: 'Too many password reset requests. Please try again later.' },
});

module.exports = {
  rateLimiter,
  authLimiter,
  passwordResetLimiter,
};
