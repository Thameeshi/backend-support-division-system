/**
 * Password policy utility (ISP-02 / AUTH-02, AUTH-04)
 * Enforces minimum 12 chars, <=72 UTF-8 bytes (bcrypt safe limit),
 * complexity, and rejection of common / known-compromised passwords.
 */
const COMMON_PASSWORDS = new Set([
  'password',
  'password123',
  'password1234',
  'password123!',
  'password@123',
  'admin123456',
  'admin@123456',
  'administrator',
  'welcome12345',
  'qwerty123456',
  '123456789012',
  '1234567890123',
  'letmein12345',
  'iloveyou1234',
  'changeme1234',
  'p@ssw0rd1234',
  'passw0rd1234',
  'prologics123',
  'support12345',
  'test12345678',
  'abc123456789',
  'qwertyuiop12',
]);

const MIN_PASSWORD_LENGTH = 12;
const MAX_BCRYPT_BYTES = 72;

const checkPasswordStrength = (password) => {
  if (typeof password !== 'string') {
    return { valid: false, reason: 'Password must be a string' };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, reason: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` };
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_BYTES) {
    return { valid: false, reason: `Password must not exceed ${MAX_BCRYPT_BYTES} bytes` };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return {
      valid: false,
      reason: 'Password must include uppercase, lowercase, numeric, and special characters',
    };
  }
  const normalized = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(normalized) || /(.)\1{4,}/.test(password)) {
    return { valid: false, reason: 'Password is too common or known-compromised; choose a stronger password' };
  }
  return { valid: true, reason: null };
};

const joiPasswordValidator = (value, helpers) => {
  const result = checkPasswordStrength(value);
  if (!result.valid) {
    return helpers.message(result.reason);
  }
  return value;
};

module.exports = {
  MIN_PASSWORD_LENGTH,
  MAX_BCRYPT_BYTES,
  COMMON_PASSWORDS,
  checkPasswordStrength,
  joiPasswordValidator,
};
