import test from 'node:test';
import assert from 'node:assert/strict';
import { getIdentityInitials } from '../src/auth/playerIdentity.js';
import {
  validateDisplayNameInput,
  validatePasswordChange,
  validateUsernameInput,
} from '../src/services/authValidation.js';

test('getIdentityInitials produces clean monograms', () => {
  assert.equal(getIdentityInitials('Alexander Daniel'), 'AD');
  assert.equal(getIdentityInitials('Alexander'), 'AL');
  assert.equal(getIdentityInitials('', 'G'), 'G');
});

test('profile display name and username validators catch edge cases', () => {
  assert.equal(validateDisplayNameInput('Alexander'), '');
  assert.equal(validateDisplayNameInput('Александр'), '');
  assert.ok(validateDisplayNameInput('   '));
  assert.ok(validateDisplayNameInput('<script>'));
  assert.equal(validateUsernameInput('valid_user-1'), '');
  assert.ok(validateUsernameInput('ab'));
  assert.ok(validateUsernameInput('has space'));
});

test('password change validator enforces strength, difference, and confirmation', () => {
  assert.deepEqual(
    validatePasswordChange({
      currentPassword: 'OldPassword1!',
      newPassword: 'NewPassword2@',
      confirmPassword: 'NewPassword2@',
    }),
    {},
  );
  assert.ok(
    validatePasswordChange({
      currentPassword: 'OldPassword1!',
      newPassword: 'OldPassword1!',
      confirmPassword: 'OldPassword1!',
    }).newPassword,
  );
  assert.ok(
    validatePasswordChange({
      currentPassword: 'OldPassword1!',
      newPassword: 'NewPassword2@',
      confirmPassword: 'MismatchPassword2@',
    }).confirmPassword,
  );
});
