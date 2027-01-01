import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRegistration } from '../src/services/authValidation.js';

const validInput = {
  username: 'board_player',
  password: 'StrongPass123!',
  confirmPassword: 'StrongPass123!',
  acceptedTerms: true,
};

test('registration validation accepts valid credentials', () => {
  assert.deepEqual(validateRegistration(validInput), {});
});

test('registration validation rejects invalid usernames and weak passwords', () => {
  const errors = validateRegistration({
    ...validInput,
    username: 'a space',
    password: 'password',
    confirmPassword: 'password',
  });
  assert.match(errors.username, /3–24/);
  assert.match(errors.password, /12–128/);
});

test('registration validation rejects a password confirmation mismatch', () => {
  const errors = validateRegistration({ ...validInput, confirmPassword: 'DifferentPass123!' });
  assert.equal(errors.confirmPassword, 'Passwords do not match.');
});
