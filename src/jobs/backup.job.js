const schedule = require('node-schedule');
const logger = require('../config/logger');
const backupService = require('../services/system/backup.service');

let backupJob = null;

/**
 * Daily automated MongoDB backup job (ISP-05 / BACK-01, BACK-04).
 * Runs every day at 02:00 server time.
 */
const initBackupJob = () => {
  if (backupJob) {
    backupJob.cancel();
  }

  backupJob = schedule.scheduleJob('0 2 * * *', async () => {
    try {
      const { manifest } = await backupService.runEncryptedBackup({ triggeredBy: 'daily-scheduler' });
      logger.info('Scheduled daily backup succeeded', { backupId: manifest.backupId });
    } catch (error) {
      logger.error('ALERT: Scheduled daily backup failed', { error: error.message });
    }
  });

  logger.info('Daily automated backup job scheduled (02:00 daily, 30-day retention)');
  return backupJob;
};

module.exports = { initBackupJob };
