export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,24}$/;
export const DISPLAY_NAME_MAX = 50;
export const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}\p{M} _\-'.]{1,50}$/u;

export function isStrongPassword(password) {
  return typeof password === 'string' &&
    password.length >= 12 &&
    password.length <= 128 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^a-zA-Z0-9]/.test(password);
}

export function validateDisplayNameInput(displayName) {
  if (typeof displayName !== 'string') return 'Display name is required.';
  const trimmed = displayName.trim();
  if (!trimmed) return 'Display name cannot be empty.';
  if (trimmed.length > DISPLAY_NAME_MAX) return 'Display name must be 1–50 characters.';
  if (!DISPLAY_NAME_PATTERN.test(trimmed)) {
    return 'May contain letters, numbers, spaces, hyphens, underscores, apostrophes, and periods.';
  }
  return '';
}

export function validateUsernameInput(username) {
  if (typeof username !== 'string') return 'Username is required.';
  const trimmed = username.trim();
  if (!trimmed) return 'Username is required.';
  if (!USERNAME_PATTERN.test(trimmed)) {
    return 'Use 3–24 characters: letters, numbers, underscores, or hyphens.';
  }
  return '';
}

export function validatePasswordChange({ currentPassword, newPassword, confirmPassword }) {
  const errors = {};
  if (!currentPassword) {
    errors.currentPassword = 'Current password is required.';
  }
  if (!newPassword) {
    errors.newPassword = 'New password is required.';
  } else if (!isStrongPassword(newPassword)) {
    errors.newPassword = 'Use 12–128 characters with lowercase and uppercase letters, a number, and a symbol.';
  } else if (currentPassword && newPassword === currentPassword) {
    errors.newPassword = 'New password must be different from your current password.';
  }
  if (!confirmPassword) {
    errors.confirmPassword = 'Confirm your new password.';
  } else if (newPassword !== confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }
  return errors;
}

export function validateRegistration({ username, password, confirmPassword, acceptedTerms }) {
  const errors = {};
  const usernameError = validateUsernameInput(username);
  if (usernameError) errors.username = usernameError;

  if (!password) {
    errors.password = 'Password is required.';
  } else if (!isStrongPassword(password)) {
    errors.password = 'Use 12–128 characters with lowercase and uppercase letters, a number, and a symbol.';
  }

  if (!confirmPassword) {
    errors.confirmPassword = 'Confirm your password.';
  } else if (password !== confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  if (!acceptedTerms) {
    errors.terms = 'Accept the Terms and Conditions to create an account.';
  }

  return errors;
}
