import argon2 from 'argon2';

const ARGON_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
};

export function hashPassword(password) {
  return argon2.hash(password, ARGON_OPTIONS);
}

export function verifyPassword(hash, password) {
  return argon2.verify(hash, password, { type: argon2.argon2id });
}
