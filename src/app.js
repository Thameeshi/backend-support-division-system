const express = require('express');
const helmet = require('helmet');
const xss = require('xss-clean');
const cors = require('cors');
const passport = require('passport');
const httpStatus = require('http-status');
const path = require('path');
const config = require('./config/config');
const morgan = require('./config/morgan');
const { jwtStrategy } = require('./config/passport');
const { authLimiter } = require('./middlewares/rate-limiter');
const { sanitizeMongo } = require('./middlewares/sanitize-mongo');
const correlationId = require('./middlewares/correlation-id');
const routes = require('./routes/v1');
const { errorConverter, errorHandler } = require('./middlewares/error');
const ApiError = require('./utils/ApiError');

const app = express();

// Trust first reverse-proxy hop for accurate req.secure / X-Forwarded-Proto & IP (DP-01)
app.set('trust proxy', 1);

// Enforce HTTPS in production environments (ISP-06 / DP-01)
if (config.env === 'production') {
  app.use((req, res, next) => {
    const proto = req.headers['x-forwarded-proto'];
    if (!req.secure && proto !== 'https') {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    return next();
  });
}

// Attach per-request correlation ID for audit traceability (ISP-04 / LOG-02)
app.use(correlationId);

if (config.env !== 'test') {
  app.use(morgan.successHandler);
  app.use(morgan.errorHandler);
}

// Set security HTTP headers with explicit HSTS (ISP-06 / DP-01)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  })
);

// Parse JSON and URL-encoded bodies with safe size caps
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Sanitize request data (XSS + NoSQL operator stripping - ISP-03 / IV-03)
app.use(xss());
app.use(sanitizeMongo);

// Strict CORS origin allowlist (ISP-06 / DP-02 — resolves S5122)
const allowedOrigins = new Set(config.cors.origins);
const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (server-to-server / curl) and approved origins
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    return callback(new ApiError(httpStatus.FORBIDDEN, 'Origin not allowed by CORS policy'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-Id'],
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Serve static uploaded files once (removed duplicate mount) with nosniff
app.use('/uploads', express.static(path.join(__dirname, '../uploads'), { dotfiles: 'deny' }));

// JWT authentication
app.use(passport.initialize());
passport.use('jwt', jwtStrategy);

// Prevent unintended caching of sensitive API responses (ISP-06 / DP-08)
app.use('/api/v1', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
});

// Limit repeated failed requests to auth endpoints (ISP-02 / AUTH-05)
if (config.env !== 'test') {
  app.use('/api/v1/auth', authLimiter);
}

// v1 API routes
app.use('/api/v1', routes);

// Send back a 404 error for any unknown API request
app.use((req, res, next) => {
  next(new ApiError(httpStatus.NOT_FOUND, 'Not found'));
});

// Convert error to ApiError, if needed
app.use(errorConverter);

// Handle error
app.use(errorHandler);

module.exports = app;
