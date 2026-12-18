const express = require('express');
const auth = require('../../../../middlewares/auth');
const catchAsync = require('../../../../utils/catchAsync');
const { getAccessibleProjectIds } = require('../../../../utils/access-scope');
const { Task } = require('../../../../models');

const router = express.Router();

router.get(
  '/',
  auth('projects.task.read'),
  catchAsync(async (req, res) => {
    const filter = { deletedAt: null };
    const accessibleProjectIds = await getAccessibleProjectIds(req.user);
    if (accessibleProjectIds !== null) {
      filter.project = { $in: accessibleProjectIds };
    }
    if (typeof req.query.assignee === 'string' && /^[0-9a-fA-F]{24}$/.test(req.query.assignee)) {
      filter.assignees = req.query.assignee;
    }
    const tasks = await Task.find(filter)
      .populate('assignees', 'name email role avatar')
      .populate('parent', 'name')
      .populate('project', 'name')
      .populate('cr', 'crNumber title _id')
      .sort({ order: 1, createdAt: -1 });
    res.send(tasks);
  })
);

module.exports = router;
