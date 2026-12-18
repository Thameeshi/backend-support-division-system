const mongoose = require('mongoose');
const toJSON = require('../plugins/toJSON.plugin');
const paginate = require('../plugins/paginate.plugin');

const activityLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false, // null for unauthenticated/failed-login events
    },
    actorRole: {
      type: String,
      default: 'anonymous',
    },
    action: {
      type: String,
      required: true,
      trim: true,
    },
    outcome: {
      type: String,
      enum: ['success', 'failure', 'denied'],
      default: 'success',
    },
    resource: {
      type: String,
      default: null,
    },
    resourceId: {
      type: String,
      default: null,
    },
    correlationId: {
      type: String,
      default: null,
      index: true,
    },
    method: {
      type: String,
      required: true,
    },
    url: {
      type: String,
      required: true,
    },
    ip: {
      type: String,
      required: true,
    },
    status: {
      type: Number,
      required: true,
    },
    responseTime: {
      type: Number, // duration in ms
      required: true,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

// Enforce ISP-04 / LOG-04 & LOG-06: Append-only audit records (block updates & deletes via application)
const blockMutation = function (next) {
  next(new Error('Audit logs are append-only and cannot be modified or deleted'));
};

['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'].forEach((hook) => {
  activityLogSchema.pre(hook, blockMutation);
});

activityLogSchema.plugin(toJSON);
activityLogSchema.plugin(paginate);

const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);

module.exports = ActivityLog;
