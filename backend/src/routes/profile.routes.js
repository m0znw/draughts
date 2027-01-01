import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import { AppError } from '../utils/AppError.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import {
  authValidation,
  createRateLimiter,
  createRequireAuth,
  isUsernameUniqueConflict,
  requireSameOrigin,
} from './auth.routes.js';

const DISPLAY_NAME_MIN_LENGTH = 1;
const DISPLAY_NAME_MAX_LENGTH = 50;
// Allows Unicode letters, digits, marks, spaces, hyphens, underscores, apostrophes, and periods.
const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}\p{M} _\-'.]{1,50}$/u;
const USERNAME_PATTERN = authValidation.usernamePattern;

export const AVATAR_MAX_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
export const AVATAR_URL_PREFIX = '/api/uploads/avatars/';
export const DEFAULT_AVATARS_DIR = fileURLToPath(new URL('../../uploads/avatars', import.meta.url));

const SAFE_AVATAR_FILENAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;

const EXTENSION_TO_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
});

const ALLOWED_MIME_TYPES = new Set(Object.values(EXTENSION_TO_MIME));

function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }

  // WebP: RIFF????WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }

  return null;
}

function looksLikeTextOrSvgOrExecutable(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  // MZ (PE/EXE), ELF, Mach-O, shebang
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return true;
  if (buffer[0] === 0x23 && buffer[1] === 0x21) return true;
  const head = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').toLowerCase();
  if (head.includes('<svg') || head.includes('<?xml') || head.includes('<html') || head.includes('<script')) {
    return true;
  }
  return false;
}

function resolveSafeAvatarPath(uploadsDir, filename) {
  if (typeof filename !== 'string' || !SAFE_AVATAR_FILENAME_PATTERN.test(filename)) {
    return null;
  }
  const baseDir = path.resolve(uploadsDir);
  const target = path.resolve(baseDir, filename);
  if (path.dirname(target) !== baseDir) return null;
  return target;
}

function filenameFromAvatarUrl(avatarUrl) {
  if (typeof avatarUrl !== 'string' || !avatarUrl.startsWith(AVATAR_URL_PREFIX)) {
    return null;
  }
  const filename = avatarUrl.slice(AVATAR_URL_PREFIX.length);
  return SAFE_AVATAR_FILENAME_PATTERN.test(filename) ? filename : null;
}

async function deleteAvatarFileIfPresent(uploadsDir, avatarUrl) {
  const filename = filenameFromAvatarUrl(avatarUrl);
  if (!filename) return;
  const target = resolveSafeAvatarPath(uploadsDir, filename);
  if (!target) return;
  try {
    await unlink(target);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

function validateDisplayName(value) {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError('Display name must be a string.', 400);
  }
  const trimmed = value.trim();
  if (trimmed.length < DISPLAY_NAME_MIN_LENGTH) {
    throw new AppError('Display name cannot be empty.', 400);
  }
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    throw new AppError('Display name must be 1–50 characters.', 400);
  }
  if (!DISPLAY_NAME_PATTERN.test(trimmed)) {
    throw new AppError(
      'Display name may contain letters, numbers, spaces, hyphens, underscores, apostrophes, and periods.',
      400,
    );
  }
  return trimmed;
}

function validateUsername(value) {
  if (typeof value !== 'string') {
    throw new AppError('Username must be a string.', 400);
  }
  const trimmed = value.trim();
  if (!USERNAME_PATTERN.test(trimmed)) {
    throw new AppError('Username must be 3–24 characters: letters, numbers, underscores, or hyphens.', 400);
  }
  return trimmed;
}

function safeUserProfile(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    avatarUrl: user.avatarUrl || null,
    createdAt: user.createdAt ?? null,
  };
}

function safePublicProfile(user) {
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    avatarUrl: user.avatarUrl || null,
    createdAt: user.createdAt ?? null,
  };
}

export function createAvatarStaticHandler({ uploadsDir = DEFAULT_AVATARS_DIR } = {}) {
  return async (request, response, next) => {
    try {
      const target = resolveSafeAvatarPath(uploadsDir, request.params.filename);
      if (!target) {
        throw new AppError('Avatar not found.', 404);
      }
      const ext = path.extname(target).toLowerCase();
      const contentType = EXTENSION_TO_MIME[ext];
      if (!contentType) {
        throw new AppError('Avatar not found.', 404);
      }
      let data;
      try {
        data = await readFile(target);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          throw new AppError('Avatar not found.', 404);
        }
        throw error;
      }
      response.set('Content-Type', contentType);
      response.set('X-Content-Type-Options', 'nosniff');
      response.set('Cache-Control', 'public, max-age=86400, immutable');
      response.set('Content-Security-Policy', "default-src 'none'");
      response.send(data);
    } catch (error) {
      next(error);
    }
  };
}

export function createProfileRouter({
  prisma,
  config,
  hash = hashPassword,
  verify = verifyPassword,
  now = () => new Date(),
  uploadsDir = DEFAULT_AVATARS_DIR,
  rateLimit = 10,
  rateWindowMs = 15 * 60 * 1000,
  onOtherSessionsRevoked = null,
} = {}) {
  if (!prisma || !config) throw new Error('Profile router requires Prisma and configuration.');

  const router = Router();
  const requireAuth = createRequireAuth({ prisma, config, now });
  const originGuard = requireSameOrigin(config);
  const passwordLimiter = createRateLimiter({
    limit: rateLimit,
    windowMs: rateWindowMs,
    now: () => now().getTime(),
  });
  const avatarBodyParser = express.raw({
    type: () => true,
    limit: AVATAR_MAX_SIZE_BYTES,
  });

  // Private: get current authenticated user profile
  router.get('/me', requireAuth, async (request, response, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: request.user.id },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          createdAt: true,
        },
      });
      if (!user) {
        throw new AppError('User not found.', 404);
      }
      response.json({ success: true, user: safeUserProfile(user) });
    } catch (error) {
      next(error);
    }
  });

  // Private: update display name and/or username
  router.patch('/me', requireAuth, originGuard, async (request, response, next) => {
    try {
      const { displayName, username } = request.body || {};
      const updates = {};

      if (displayName !== undefined) {
        updates.displayName = validateDisplayName(displayName);
      }

      if (username !== undefined) {
        updates.username = validateUsername(username);
      }

      if (Object.keys(updates).length === 0) {
        throw new AppError('No valid fields to update.', 400);
      }

      let updatedUser;
      try {
        updatedUser = await prisma.user.update({
          where: { id: request.user.id },
          data: updates,
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            createdAt: true,
          },
        });
      } catch (error) {
        if (isUsernameUniqueConflict(error)) {
          throw new AppError('That username is unavailable.', 409);
        }
        throw error;
      }

      response.json({ success: true, user: safeUserProfile(updatedUser) });
    } catch (error) {
      next(error);
    }
  });

  // Private: upload or replace avatar image (raw binary JPEG/PNG/WebP, max 2 MB)
  router.post(
    '/me/avatar',
    requireAuth,
    originGuard,
    avatarBodyParser,
    async (request, response, next) => {
      let savedFilePath = null;
      try {
        const declaredMime = (request.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
        if (declaredMime === 'image/svg+xml' || !ALLOWED_MIME_TYPES.has(declaredMime)) {
          throw new AppError('Only JPEG, PNG, and WebP images are allowed.', 400);
        }

        const buffer = request.body;
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          throw new AppError('Please select an image file to upload.', 400);
        }
        if (buffer.length > AVATAR_MAX_SIZE_BYTES) {
          throw new AppError('Avatar image must be 2 MB or smaller.', 413);
        }
        if (looksLikeTextOrSvgOrExecutable(buffer)) {
          throw new AppError('SVG, HTML, and executable files are not allowed.', 400);
        }

        const detected = detectImageFormat(buffer);
        if (!detected || detected.mime !== declaredMime) {
          throw new AppError('Uploaded file content does not match a valid JPEG, PNG, or WebP image.', 400);
        }

        const existingUser = await prisma.user.findUnique({
          where: { id: request.user.id },
          select: { id: true, avatarUrl: true },
        });
        if (!existingUser) {
          throw new AppError('User not found.', 404);
        }

        await mkdir(uploadsDir, { recursive: true });
        const filename = `${randomUUID()}${detected.ext}`;
        savedFilePath = resolveSafeAvatarPath(uploadsDir, filename);
        if (!savedFilePath) {
          throw new AppError('Could not store avatar image.', 500);
        }

        await writeFile(savedFilePath, buffer, { flag: 'wx' });
        const nextAvatarUrl = `${AVATAR_URL_PREFIX}${filename}`;

        const updatedUser = await prisma.user.update({
          where: { id: request.user.id },
          data: { avatarUrl: nextAvatarUrl },
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            createdAt: true,
          },
        });
        savedFilePath = null; // committed to database

        if (existingUser.avatarUrl && existingUser.avatarUrl !== nextAvatarUrl) {
          await deleteAvatarFileIfPresent(uploadsDir, existingUser.avatarUrl);
        }

        response.json({ success: true, user: safeUserProfile(updatedUser) });
      } catch (error) {
        if (savedFilePath) {
          try {
            await unlink(savedFilePath);
          } catch {
            // ignore cleanup failure
          }
        }
        next(error);
      }
    },
  );

  // Private: remove custom avatar
  router.delete('/me/avatar', requireAuth, originGuard, async (request, response, next) => {
    try {
      const existingUser = await prisma.user.findUnique({
        where: { id: request.user.id },
        select: { id: true, avatarUrl: true },
      });
      if (!existingUser) {
        throw new AppError('User not found.', 404);
      }

      const updatedUser = await prisma.user.update({
        where: { id: request.user.id },
        data: { avatarUrl: null },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          createdAt: true,
        },
      });

      if (existingUser.avatarUrl) {
        await deleteAvatarFileIfPresent(uploadsDir, existingUser.avatarUrl);
      }

      response.json({ success: true, user: safeUserProfile(updatedUser), message: 'Avatar removed.' });
    } catch (error) {
      next(error);
    }
  });

  // Private: change password (verifies current, validates strength, hashes Argon2id, revokes other sessions)
  router.post(
    '/me/password',
    requireAuth,
    originGuard,
    passwordLimiter,
    async (request, response, next) => {
      try {
        const { currentPassword, newPassword, confirmPassword } = request.body || {};

        if (typeof currentPassword !== 'string' || !currentPassword) {
          throw new AppError('Current password is required.', 400);
        }
        if (typeof newPassword !== 'string' || !newPassword) {
          throw new AppError('New password is required.', 400);
        }
        if (confirmPassword !== undefined && newPassword !== confirmPassword) {
          throw new AppError('Passwords do not match.', 400);
        }
        if (!authValidation.validPassword(newPassword)) {
          throw new AppError(
            'Use 12–128 characters with lowercase and uppercase letters, a number, and a symbol.',
            400,
          );
        }
        if (newPassword === currentPassword) {
          throw new AppError('New password must be different from your current password.', 400);
        }

        const user = await prisma.user.findUnique({
          where: { id: request.user.id },
          select: { id: true, passwordHash: true },
        });
        if (!user || !user.passwordHash) {
          throw new AppError('User not found.', 404);
        }

        const passwordMatches = await verify(user.passwordHash, currentPassword);
        if (!passwordMatches) {
          throw new AppError('Current password is incorrect.', 401);
        }

        const newPasswordHash = await hash(newPassword);
        await prisma.user.update({
          where: { id: request.user.id },
          data: { passwordHash: newPasswordHash },
        });

        // Revoke all other sessions while keeping the current session active
        if (request.sessionId) {
          await prisma.session.deleteMany({
            where: {
              userId: request.user.id,
              id: { not: request.sessionId },
            },
          });
          if (typeof onOtherSessionsRevoked === 'function') {
            onOtherSessionsRevoked(request.user.id, request.sessionId);
          }
        }

        response.json({ success: true, message: 'Password updated successfully.' });
      } catch (error) {
        next(error);
      }
    },
  );

  // Public: view public player profile (explicit safe fields only)
  router.get('/:username', async (request, response, next) => {
    try {
      const rawUsername = typeof request.params.username === 'string'
        ? request.params.username.trim()
        : '';
      if (!USERNAME_PATTERN.test(rawUsername)) {
        throw new AppError('Invalid username.', 400);
      }

      const user = await prisma.user.findUnique({
        where: { username: rawUsername },
        select: {
          username: true,
          displayName: true,
          avatarUrl: true,
          createdAt: true,
        },
      });
      if (!user) {
        throw new AppError('Profile not found.', 404);
      }

      response.json({
        success: true,
        user: safePublicProfile(user),
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
