const express = require('express');
const httpStatus = require('http-status');
const auth = require('../../../middlewares/auth');
const activityLogger = require('../../../middlewares/activity-logger');
const catchAsync = require('../../../utils/catchAsync');
const backupService = require('../../../services/system/backup.service');

const router = express.Router();

router.get(
  '/',
  auth('system.backup.manage'),
  catchAsync(async (_req, res) => {
    const backups = backupService.listBackups();
    res.status(httpStatus.OK).send({ retentionDays: backupService.RETENTION_DAYS, backups });
  })
);

router.post(
  '/run',
  auth('system.backup.manage'),
  activityLogger('Run encrypted database backup'),
  catchAsync(async (req, res) => {
    const { manifest } = await backupService.runEncryptedBackup({ triggeredBy: req.user.email || req.user.id });
    res.status(httpStatus.CREATED).send(manifest);
  })
);

router.get(
  '/deleted/:entity',
  auth('system.recovery.restore'),
  catchAsync(async (req, res) => {
    const records = await backupService.listSoftDeleted(req.params.entity);
    res.status(httpStatus.OK).send(records);
  })
);

router.post(
  '/restore/:entity/:id',
  auth('system.recovery.restore'),
  activityLogger('Restore soft-deleted record'),
  catchAsync(async (req, res) => {
    const restored = await backupService.restoreSoftDeletedRecord(req.params.entity, req.params.id);
    res.status(httpStatus.OK).send(restored);
  })
);

module.exports = router;
