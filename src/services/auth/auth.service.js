const httpStatus = require('http-status');
const { User, Token, tokenTypes } = require('../../models');
const ApiError = require('../../utils/ApiError');
const tokenService = require('./token.service');

const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_TIME_MS = 15 * 60 * 1000; // 15 minutes
const GENERIC_AUTH_ERROR = 'Invalid email or password';

/**
 * Login with email and password (ISP-02 / AUTH-05, AUTH-06)
 * Checks lockout before password comparison, tracks failed attempts, and uses generic errors.
 */
const loginUserWithEmailAndPassword = async (email, password) => {
  const user = await User.findOne({ email: String(email).toLowerCase().trim(), deletedAt: null });

  if (!user || !user.isActive) {
    throw new ApiError(httpStatus.UNAUTHORIZED, GENERIC_AUTH_ERROR);
  }

  // Check lockout BEFORE password comparison to avoid credential-state oracle
  if (user.lockUntil && user.lockUntil > new Date()) {
    throw new ApiError(httpStatus.TOO_MANY_REQUESTS, 'Account is temporarily locked. Please try again later.');
  }

  const isMatch = await user.isPasswordMatch(password);
  if (!isMatch) {
    user.loginAttempts = (user.loginAttempts || 0) + 1;
    if (user.loginAttempts >= MAX_LOGIN_ATTEMPTS) {
      user.lockUntil = new Date(Date.now() + LOCK_TIME_MS);
    }
    await user.save();
    throw new ApiError(httpStatus.UNAUTHORIZED, GENERIC_AUTH_ERROR);
  }

  // Reset login attempts on successful login
  if (user.loginAttempts > 0 || user.lockUntil) {
    user.loginAttempts = 0;
    user.lockUntil = null;
    await user.save();
  }
  return user;
};

/**
 * Logout — idempotently revoke refresh token and its family (AUTH-07).
 */
const logout = async (refreshToken) => {
  const hashed = tokenService.hashToken(refreshToken);
  const refreshTokenDoc = await Token.findOne({
    token: hashed,
    type: tokenTypes.REFRESH,
  });
  if (!refreshTokenDoc) {
    return;
  }
  if (refreshTokenDoc.familyId) {
    await tokenService.revokeTokenFamily(refreshTokenDoc.familyId);
  } else {
    refreshTokenDoc.blacklisted = true;
    await refreshTokenDoc.save();
  }
};

/**
 * Refresh auth tokens with rotation and replay detection (AUTH-07).
 */
const refreshAuth = async (refreshToken) => {
  try {
    const refreshTokenDoc = await tokenService.verifyToken(refreshToken, tokenTypes.REFRESH);
    const user = await User.findById(refreshTokenDoc.user);
    if (!user || !user.isActive || user.deletedAt) {
      await tokenService.revokeTokenFamily(refreshTokenDoc.familyId);
      throw new Error('User inactive or deleted');
    }
    // Mark consumed token as used & blacklisted (retained briefly for replay detection)
    refreshTokenDoc.usedAt = new Date();
    refreshTokenDoc.blacklisted = true;
    await refreshTokenDoc.save();
    return tokenService.generateAuthTokens(user, refreshTokenDoc.familyId);
  } catch {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
};

/**
 * Reset password and revoke all active refresh tokens (AUTH-07).
 */
const resetPassword = async (resetPasswordToken, newPassword) => {
  try {
    const resetPasswordTokenDoc = await tokenService.verifyToken(
      resetPasswordToken,
      tokenTypes.RESET_PASSWORD
    );
    const user = await User.findById(resetPasswordTokenDoc.user);
    if (!user || !user.isActive || user.deletedAt) {
      throw new Error('User unavailable');
    }
    user.password = newPassword;
    user.loginAttempts = 0;
    user.lockUntil = null;
    await user.save();
    await Token.deleteMany({ user: user._id, type: tokenTypes.RESET_PASSWORD });
    await tokenService.revokeAllUserTokens(user._id);
  } catch {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Password reset failed');
  }
};

/**
 * Change user password and revoke all existing refresh tokens (AUTH-07).
 */
const changePassword = async (userId, currentPassword, newPassword) => {
  const user = await User.findById(userId);
  if (!user || !(await user.isPasswordMatch(currentPassword))) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Incorrect current password');
  }
  user.password = newPassword;
  await user.save();
  await tokenService.revokeAllUserTokens(user._id);
  return user;
};

module.exports = {
  MAX_LOGIN_ATTEMPTS,
  LOCK_TIME_MS,
  loginUserWithEmailAndPassword,
  logout,
  refreshAuth,
  resetPassword,
  changePassword,
};
