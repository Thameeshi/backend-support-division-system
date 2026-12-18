const Joi = require('joi');
const { joiPasswordValidator } = require('../../utils/password-policy');

const login = {
  body: Joi.object().keys({
    email: Joi.string().required().email(),
    password: Joi.string().required(),
  }),
};

const logout = {
  body: Joi.object().keys({
    refreshToken: Joi.string().required(),
  }),
};

const refreshTokens = {
  body: Joi.object().keys({
    refreshToken: Joi.string().required(),
  }),
};

const forgotPassword = {
  body: Joi.object().keys({
    email: Joi.string().email().required(),
  }),
};

const resetPassword = {
  body: Joi.object().keys({
    token: Joi.string().required(),
    password: Joi.string().required().custom(joiPasswordValidator),
  }),
};

const updateMe = {
  body: Joi.object().keys({
    name: Joi.string().optional().max(100),
    phone: Joi.string().optional().allow(null, ''),
    designation: Joi.string().optional().allow(null, ''),
    avatar: Joi.string().optional().allow(null, ''),
  }),
};

const changePassword = {
  body: Joi.object().keys({
    currentPassword: Joi.string().required(),
    newPassword: Joi.string().required().custom(joiPasswordValidator),
  }),
};

module.exports = {
  login,
  logout,
  refreshTokens,
  forgotPassword,
  resetPassword,
  updateMe,
  changePassword,
};
