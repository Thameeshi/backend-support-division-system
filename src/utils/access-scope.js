const httpStatus = require('http-status');
const ApiError = require('./ApiError');
const { roleRights } = require('../config/roles');

const PRIVILEGED_ROLES = new Set(['super_admin', 'manager']);

const ROLE_RANK = Object.freeze({
  intern: 1,
  engineer: 2,
  senior_engineer: 3,
  manager: 4,
  super_admin: 5,
});

const getRoleRank = (role) => ROLE_RANK[role] || 0;

/**
 * Determine whether the user holds a specific permission via role or explicit grants.
 */
const userHasPermission = (user, permission) => {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  const rights = roleRights.get(user.role) || [];
  return rights.includes(permission) || (Array.isArray(user.permissions) && user.permissions.includes(permission));
};

/**
 * Return all project IDs (as strings) accessible to a non-privileged user.
 * Privileged roles (super_admin, manager) return null (unrestricted).
 */
const getAccessibleProjectIds = async (user) => {
  if (!user) return [];
  if (PRIVILEGED_ROLES.has(user.role)) return null;

  const { Project, Issue, Task, ChangeRequest } = require('../models');
  const userId = user._id || user.id;

  const [memberProjects, issueProjects, taskProjects, crProjects] = await Promise.all([
    Project.find({ members: userId, deletedAt: null }).distinct('_id'),
    Issue.find({ assignedTo: userId, deletedAt: null }).distinct('project'),
    Task.find({ assignees: userId, deletedAt: null }).distinct('project'),
    ChangeRequest.find({
      $or: [{ assignedDevelopers: userId }, { assignedProjectManager: userId }],
      deletedAt: null,
    }).distinct('project'),
  ]);

  return [
    ...new Set([
      ...memberProjects.map(String),
      ...issueProjects.filter(Boolean).map(String),
      ...taskProjects.filter(Boolean).map(String),
      ...crProjects.filter(Boolean).map(String),
    ]),
  ];
};

/**
 * Verify that `user` is permitted to access a specific project.
 */
const assertProjectAccess = async (user, projectId) => {
  if (!user) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  if (PRIVILEGED_ROLES.has(user.role)) return true;
  if (!projectId) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden — project scope required');
  }

  const targetId = String(typeof projectId === 'object' ? projectId._id || projectId : projectId);
  const accessibleIds = await getAccessibleProjectIds(user);
  if (!accessibleIds.includes(targetId)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden — you do not have access to this project');
  }
  return true;
};

/**
 * Enforce RBAC-05: prevent self-privilege escalation and hierarchy bypass.
 */
const assertRoleManagementAllowed = (actor, targetUser, updateBody = {}) => {
  if (!actor) return;
  const actorRank = getRoleRank(actor.role);
  const actorId = String(actor._id || actor.id);
  const targetId = targetUser ? String(targetUser._id || targetUser.id) : null;

  // Prevent users from granting or altering their own role/permissions
  if (targetId && actorId === targetId && (updateBody.role !== undefined || updateBody.permissions !== undefined)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Users cannot modify their own role or permissions');
  }

  // Only super_admin may create, modify, or delete super_admin accounts or assign super_admin role
  if (actor.role !== 'super_admin') {
    if (targetUser && getRoleRank(targetUser.role) >= actorRank) {
      throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden — cannot modify a user with equal or higher role');
    }
    if (updateBody.role && getRoleRank(updateBody.role) >= actorRank) {
      throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden — cannot assign a role equal to or higher than your own');
    }
    if (Array.isArray(updateBody.permissions) && updateBody.permissions.length > 0) {
      const actorRights = new Set(roleRights.get(actor.role) || []);
      const unauthorizedGrant = updateBody.permissions.find((p) => !actorRights.has(p));
      if (unauthorizedGrant) {
        throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden — cannot grant permissions you do not hold');
      }
    }
  }
};

module.exports = {
  PRIVILEGED_ROLES,
  ROLE_RANK,
  getRoleRank,
  userHasPermission,
  getAccessibleProjectIds,
  assertProjectAccess,
  assertRoleManagementAllowed,
};
