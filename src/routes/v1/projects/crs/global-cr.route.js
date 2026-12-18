const express = require('express');
const auth = require('../../../../middlewares/auth');
const catchAsync = require('../../../../utils/catchAsync');
const { getAccessibleProjectIds } = require('../../../../utils/access-scope');
const { ChangeRequest } = require('../../../../models');

const router = express.Router();

router.get(
  '/',
  auth('projects.cr.read'),
  catchAsync(async (req, res) => {
    const filter = { deletedAt: null };
    const accessibleProjectIds = await getAccessibleProjectIds(req.user);
    if (accessibleProjectIds !== null) {
      filter.project = { $in: accessibleProjectIds };
    }
    if (typeof req.query.assignee === 'string' && /^[0-9a-fA-F]{24}$/.test(req.query.assignee)) {
      filter.$or = [
        { assignedDevelopers: req.query.assignee },
        { assignedProjectManager: req.query.assignee },
      ];
    }
    const crs = await ChangeRequest.find(filter)
      .populate('assignedProjectManager', 'name email role avatar')
      .populate('assignedDevelopers', 'name email role avatar')
      .populate('createdBy', 'name email role avatar')
      .populate('project', 'name')
      .sort({ order: 1, createdAt: -1 });
    res.send(crs);
  })
);

module.exports = router;
