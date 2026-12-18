const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const auth = require('../../../middlewares/auth');
const validate = require('../../../middlewares/validate');
const { settingValidation } = require('../../../validations');
const { settingController } = require('../../../controllers');
const activityLogger = require('../../../middlewares/activity-logger');

const router = express.Router();

const uploadDir = path.join(__dirname, '../../../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${crypto.randomUUID()}`;
    cb(null, 'logo-' + uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 }, // 1MB limit
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|webp/;
    const mimetype = filetypes.test(file.mimetype);
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    if (mimetype && extname) {
      return cb(null, true);
    }
    cb(new Error('Only images (jpeg, jpg, png, webp) are allowed'));
  },
});

router.get('/branding', settingController.getBranding);

router.patch('/branding',
  auth('system.settings.update'),
  validate(settingValidation.updateBranding),
  activityLogger('Update system branding'),
  settingController.updateBranding
);

router.get('/priorities', auth(), settingController.getPriorities);

router.patch('/priorities',
  auth('system.settings.update'),
  validate(settingValidation.updatePriorities),
  activityLogger('Update system priorities / SLA rules'),
  settingController.updatePriorities
);

router.get('/categories', auth(), settingController.getCategories);

router.patch('/categories',
  auth('system.settings.update'),
  validate(settingValidation.updateCategories),
  activityLogger('Update system categories'),
  settingController.updateCategories
);

router.get('/notifications',
  auth('system.notification.read'),
  settingController.getNotifications
);
 
router.patch('/notifications',
  auth('system.notification.update'),
  validate(settingValidation.updateNotifications),
  activityLogger('Update system notification preferences'),
  settingController.updateNotifications
);

router.post('/logo',
  auth('system.settings.update'),
  upload.single('logo'),
  activityLogger('Upload system logo'),
  settingController.uploadLogo
);

router.get('/report-schedule',
  auth('system.settings.update'),
  settingController.getReportSchedule
);

router.patch('/report-schedule',
  auth('system.settings.update'),
  validate(settingValidation.updateReportSchedule),
  activityLogger('Update report schedules'),
  settingController.updateReportSchedule
);

router.get('/finance-settings', auth('finance.uom.read'), settingController.getFinanceSettings);

router.patch('/finance-settings',
  auth('system.settings.update'),
  validate(settingValidation.updateFinanceSettings),
  activityLogger('Update finance settings'),
  settingController.updateFinanceSettings
);

// Append-only Audit Log read endpoint for authorised administrators/reviewers (ISP-04 / LOG-04, LOG-05)
router.get('/audit-logs',
  auth('system.audit_log.read'),
  async (req, res, next) => {
    try {
      const { ActivityLog } = require('../../../models');
      const filter = {};
      if (typeof req.query.outcome === 'string' && ['success', 'failure', 'denied'].includes(req.query.outcome)) {
        filter.outcome = req.query.outcome;
      }
      if (typeof req.query.resource === 'string' && req.query.resource.trim()) {
        filter.resource = req.query.resource.trim();
      }
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
      const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
      const result = await ActivityLog.paginate(filter, { sortBy: 'createdAt:desc', limit, page, populate: 'user' });
      res.send(result);
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;

