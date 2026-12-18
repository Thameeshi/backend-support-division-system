const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../../config/config');
const { Token, tokenTypes } = require('../../models');

const hashToken = (rawToken) => crypto.createHash('sha256').update(String(rawToken)).digest('hex');

/**
 * Generate a signed JWT token with unique jti and explicit token type (AUTH-08).
 */
const generateToken = (userId, expires, type, secret = config.jwt.secret, extraClaims = {}) => {
  const payload = {
    sub: String(userId),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(expires.getTime() / 1000),
    jti: crypto.randomUUID(),
    type,
    ...extraClaims,
  };
  return jwt.sign(payload, secret);
};

/**
 * Save a SHA-256 hashed token record to MongoDB.
 */
const saveToken = async (token, userId, expires, type, blacklisted = false, familyId = null) => {
  const tokenDoc = await Token.create({
    token: hashToken(token),
    familyId,
    user: userId,
    expires,
    type,
    blacklisted,
  });
  return tokenDoc;
};

/**
 * Verify JWT signature, token type, expiry, and stored hash (AUTH-07, AUTH-08).
 * Detects replay of rotated/consumed refresh tokens and revokes the entire session family.
 */
const verifyToken = async (token, type) => {
  const payload = jwt.verify(token, config.jwt.secret);
  if (payload.type !== type) {
    throw new Error('Invalid token type');
  }
  const hashed = hashToken(token);
  const tokenDoc = await Token.findOne({ token: hashed, type, user: payload.sub });
  if (!tokenDoc) {
    throw new Error('Token not found');
  }
  if (tokenDoc.blacklisted || tokenDoc.usedAt) {
    // Refresh-token replay detected: revoke entire session family (AUTH-07)
    if (tokenDoc.familyId) {
      await revokeTokenFamily(tokenDoc.familyId);
    }
    throw new Error('Token replay detected — session family revoked');
  }
  return tokenDoc;
};

/**
 * Generate access (<=30m) + rotating refresh (<=30d) tokens bound to a session family.
 */
const generateAuthTokens = async (user, existingFamilyId = null) => {
  const familyId = existingFamilyId || crypto.randomUUID();
  const accessMinutes = Math.min(config.jwt.accessExpirationMinutes, 30);
  const refreshDays = Math.min(config.jwt.refreshExpirationDays, 30);

  const accessExpires = new Date(Date.now() + accessMinutes * 60 * 1000);
  const accessToken = generateToken(user.id || user._id, accessExpires, tokenTypes.ACCESS);

  const refreshExpires = new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000);
  const refreshToken = generateToken(user.id || user._id, refreshExpires, tokenTypes.REFRESH, config.jwt.secret, {
    fid: familyId,
  });
  await saveToken(refreshToken, user.id || user._id, refreshExpires, tokenTypes.REFRESH, false, familyId);

  return {
    access: {
      token: accessToken,
      expires: accessExpires.toISOString(),
    },
    refresh: {
      token: refreshToken,
      expires: refreshExpires.toISOString(),
    },
  };
};

/**
 * Generate short-lived reset token (10 minutes).
 */
const generateResetPasswordToken = async (userId) => {
  const expires = new Date(Date.now() + 10 * 60 * 1000);
  const resetPasswordToken = generateToken(userId, expires, tokenTypes.RESET_PASSWORD);
  await saveToken(resetPasswordToken, userId, expires, tokenTypes.RESET_PASSWORD);
  return resetPasswordToken;
};

/**
 * Revoke all refresh tokens in a compromised token family.
 */
const revokeTokenFamily = async (familyId) => {
  if (!familyId) return;
  await Token.updateMany({ familyId }, { $set: { blacklisted: true } });
};

/**
 * Revoke all active refresh tokens for a user (logout-all, password reset/change, disablement).
 */
const revokeAllUserTokens = async (userId) => {
  if (!userId) return;
  await Token.updateMany(
    { user: userId, type: tokenTypes.REFRESH },
    { $set: { blacklisted: true } }
  );
};

module.exports = {
  hashToken,
  generateToken,
  saveToken,
  verifyToken,
  generateAuthTokens,
  generateResetPasswordToken,
  revokeTokenFamily,
  revokeAllUserTokens,
};
