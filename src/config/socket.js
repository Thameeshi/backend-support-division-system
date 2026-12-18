/**
 * socket.js
 * Initialises Socket.IO with strict CORS origin allowlist, Bearer/auth-payload JWT verification
 * (no query-string token exposure), access-token type enforcement, and project room membership checks.
 * (ISP-06 / DP-02, DP-03, DP-04, DP-07)
 */
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const config = require('./config');
const logger = require('./logger');
const { User, tokenTypes } = require('../models');
const { getAccessibleProjectIds } = require('../utils/access-scope');

let io;

const init = (httpServer) => {
  const allowedOrigins = config.cors.origins;

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Disallowed Socket.IO origin'));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // ── Auth middleware (DP-03, DP-07, AUTH-08) ──────────────────
  io.use(async (socket, next) => {
    // Reject query-string tokens to avoid leaking credentials in URLs/logs (DP-07)
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const payload = jwt.verify(token, config.jwt.secret);
      if (payload.type !== tokenTypes.ACCESS) {
        return next(new Error('Invalid token type'));
      }
      const user = await User.findById(payload.sub).select('name role isActive deletedAt');
      if (!user || !user.isActive || user.deletedAt) return next(new Error('User not found or inactive'));
      socket.userId = String(user._id);
      socket.userRole = user.role;
      socket.userName = user.name;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  // ── Connection handler ───────────────────────────────────────
  io.on('connection', (socket) => {
    logger.info(`WS connected: ${socket.id} (user=${socket.userId})`);

    // Join a private room specific to this user to receive direct notifications
    socket.join(`user:${socket.userId}`);

    // Client joins a project room only after server-side membership check (DP-03, DP-04)
    socket.on('join:project', async (projectId) => {
      if (typeof projectId !== 'string' || !/^[0-9a-fA-F]{24}$/.test(projectId)) {
        socket.emit('project:error', { message: 'Invalid project identifier' });
        return;
      }
      try {
        // Revalidate user active status and project membership (DP-03, DP-04)
        const currentUser = await User.findById(socket.userId).select('role isActive deletedAt');
        if (!currentUser || !currentUser.isActive || currentUser.deletedAt) {
          socket.emit('project:error', { message: 'Session is no longer active' });
          socket.disconnect(true);
          return;
        }
        const accessibleIds = await getAccessibleProjectIds(currentUser);
        if (accessibleIds !== null && !accessibleIds.includes(projectId)) {
          logger.warn(`WS denied project room join: user=${socket.userId} project=${projectId}`);
          socket.emit('project:error', { message: 'Forbidden — not a member of this project' });
          return;
        }
        socket.join(`project:${projectId}`);
        logger.info(`Socket ${socket.id} joined project:${projectId}`);
      } catch (err) {
        logger.warn('WS project membership verification failed', { error: err.message });
        socket.emit('project:error', { message: 'Unable to verify project membership' });
      }
    });

    socket.on('leave:project', (projectId) => {
      socket.leave(`project:${projectId}`);
    });

    socket.on('timer:pause', (data) => {
      logger.info(`WS user:${socket.userId} paused timer ${data?.itemId}`);
      io.to(`user:${socket.userId}`).emit('timer:paused', data);
    });

    socket.on('timer:resume', (data) => {
      logger.info(`WS user:${socket.userId} resumed timer ${data?.itemId}`);
      io.to(`user:${socket.userId}`).emit('timer:resumed', data);
    });

    socket.on('disconnect', () => {
      logger.info(`WS disconnected: ${socket.id}`);
    });
  });

  return io;
};

/** Broadcast a Kanban event to every client in the project room. */
const broadcast = (projectId, event, payload) => {
  if (!io) return;
  io.to(`project:${projectId}`).emit(event, payload);
};

const getIO = () => io;

module.exports = { init, broadcast, getIO };
