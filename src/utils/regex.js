/**
 * Escape user input before building a MongoDB $regex query to prevent ReDoS (IV-01, IV-03).
 */
const escapeRegex = (input) => {
  if (typeof input !== 'string') return '';
  return input.slice(0, 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

module.exports = { escapeRegex };
