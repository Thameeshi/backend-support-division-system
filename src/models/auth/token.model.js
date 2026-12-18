const mongoose = require('mongoose');
const toJSON = require('../plugins/toJSON.plugin');

const tokenTypes = {
  ACCESS: 'access',
  REFRESH: 'refresh',
  RESET_PASSWORD: 'reset_credential',
  VERIFY_EMAIL: 'verifyEmail',
};

const tokenSchema = new mongoose.Schema(
  {
    // Stored as SHA-256 hash of raw JWT so token leaks from DB cannot be replayed
    token: {
      type: String,
      required: true,
      index: true,
    },
    familyId: {
      type: String,
      default: null,
      index: true,
    },
    user: {
      type: mongoose.SchemaTypes.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: Object.values(tokenTypes),
      required: true,
    },
    expires: {
      type: Date,
      required: true,
    },
    blacklisted: {
      type: Boolean,
      default: false,
    },
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

tokenSchema.plugin(toJSON);

const Token = mongoose.model('Token', tokenSchema);

module.exports = { Token, tokenTypes };
