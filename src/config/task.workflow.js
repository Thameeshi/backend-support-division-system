/**
 * task.workflow.js
 * State machine for task status transitions (ISP-03 / IV-06).
 * Hard blocks: invalid path + role-restricted transitions + self-approval guard.
 */

const TRANSITIONS = new Map([
  ['To Do', ['In Progress']],
  ['In Progress', ['Review', 'To Do']],
  ['Review', ['In Progress', 'Done']],
  ['Done', ['In Progress']],
]);

// Independent review required for Review->Done (IV-06)
const ROLE_GATES = new Map([
  ['Review->Done', ['super_admin', 'manager', 'senior_engineer']],
  ['Done->In Progress', ['super_admin', 'manager', 'senior_engineer']],
]);

/**
 * @param {{ fromStatus: string, toStatus: string, userRole: string, userId?: string, task?: object }} params
 * @returns {{ valid: boolean, reason: string|null }}
 */
const validateTransition = ({ fromStatus, toStatus, userRole, userId, task }) => {
  if (fromStatus === toStatus) return { valid: true, reason: null };

  const allowed = TRANSITIONS.get(fromStatus) || [];
  if (!allowed.includes(toStatus)) {
    return {
      valid: false,
      reason: `Cannot move from "${fromStatus}" to "${toStatus}". Allowed: ${allowed.join(', ') || 'none'}.`,
    };
  }

  const key = `${fromStatus}->${toStatus}`;
  const restrictedRoles = ROLE_GATES.get(key);
  if (restrictedRoles && !restrictedRoles.includes(userRole)) {
    return {
      valid: false,
      reason: `Your role (${userRole}) cannot move tasks from "${fromStatus}" to "${toStatus}". Requires: ${restrictedRoles.join(', ')}.`,
    };
  }

  // Prevent self-approval when moving from Review to Done (IV-06)
  if (key === 'Review->Done' && userId && task && Array.isArray(task.assignees) && userRole !== 'super_admin') {
    const isAssignee = task.assignees.some((a) => String(a._id || a) === String(userId));
    if (isAssignee) {
      return {
        valid: false,
        reason: 'Self-approval is not permitted; an independent reviewer must approve completion.',
      };
    }
  }

  return { valid: true, reason: null };
};

const getRulesForClient = () => ({
  TRANSITIONS: Object.fromEntries(TRANSITIONS),
  ROLE_GATES: Object.fromEntries(ROLE_GATES),
});

module.exports = {
  validateTransition,
  getRulesForClient,
  TRANSITIONS: Object.fromEntries(TRANSITIONS),
  ROLE_GATES: Object.fromEntries(ROLE_GATES),
};
