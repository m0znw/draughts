import { randomBytes, createHash } from 'node:crypto';
import { Router } from 'express';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { isAllowedFrontendOrigin } from '../config/frontendOrigins.js';
import { AppError } from '../utils/AppError.js';

const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,24}$/;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const SESSION_COOKIE_BASE = 'draughts_session';
const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REMEMBERED_SESSION_LIFETIME_MS = 30 * SESSION_LIFETIME_MS;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 10;
const DUMMY_HASH = await hashPassword(randomBytes(32).toString('hex'));

function validPassword(password) {
  return typeof password === 'string'
    && password.length >= PASSWORD_MIN_LENGTH
    && password.length <= PASSWORD_MAX_LENGTH
    && /[a-z]/.test(password)
    && /[A-Z]/.test(password)
    && /\d/.test(password)
    && /[^a-zA-Z0-9]/.test(password);
}

export function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    avatarUrl: user.avatarUrl || null,
    createdAt: user.createdAt ?? null,
  };
}

export function digestToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionCookieName(config) {
  return config.nodeEnv === 'production' ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE;
}

function cookieOptions(config, maxAgeMs) {
  const sameSite = config.cookieSameSite || 'lax';
  const secure = config.cookieSecure ?? config.nodeEnv === 'production';
  if (sameSite === 'none' && !secure) {
    throw new Error('SameSite=None requires secure cookies.');
  }
  return { sameSite, secure, maxAgeMs };
}

function serializeCookie(name, value, options, clear = false) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly'];
  if (options.secure) parts.push('Secure');
  parts.push(`SameSite=${options.sameSite[0].toUpperCase()}${options.sameSite.slice(1)}`);
  if (clear) {
    parts.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  } else {
    parts.push(`Max-Age=${Math.floor(options.maxAgeMs / 1000)}`);
  }
  return parts.join('; ');
}

export function readCookieFromHeader(cookieHeader, name) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) {
      try {
        return decodeURIComponent(cookie.slice(prefix.length));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function readCookie(request, name) {
  return readCookieFromHeader(request.headers.cookie, name);
}

function validateCredentials(requestBody) {
  const { username, password } = requestBody ?? {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  if (!USERNAME_PATTERN.test(cleanUsername)) {
    throw new AppError('Enter a valid username (3–24 letters, numbers, underscores, or hyphens).', 400);
  }
  if (typeof password !== 'string' || password.length === 0 || password.length > PASSWORD_MAX_LENGTH) {
    throw new AppError('Enter a valid password.', 400);
  }
  return { username: cleanUsername, password };
}

export function isUsernameUniqueConflict(error) {
  if (error?.code === 'P2002') return true;

  const adapterCause = error?.meta?.driverAdapterError?.cause ?? error?.cause;
  if (adapterCause?.kind !== 'UniqueConstraintViolation') return false;

  const constraint = adapterCause.constraint;
  if (Array.isArray(constraint?.fields)) return constraint.fields.includes('username');
  return constraint?.index === 'User_username_key';
}

export function createRateLimiter({ limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS, now = Date.now } = {}) {
  const attempts = new Map();
  return (request, response, next) => {
    const time = now();
    const key = request.ip;
    const current = attempts.get(key);
    if (!current || current.resetAt <= time) {
      attempts.set(key, { count: 1, resetAt: time + windowMs });
    } else {
      current.count += 1;
      if (current.count > limit) {
        response.set('Retry-After', String(Math.ceil((current.resetAt - time) / 1000)));
        return next(new AppError('Too many authentication attempts. Try again later.', 429));
      }
    }
    for (const [ip, entry] of attempts) {
      if (entry.resetAt <= time) attempts.delete(ip);
    }
    next();
  };
}

export function serializeSessionCookie(config, token, maxAgeMs, clear = false) {
  return serializeCookie(
    sessionCookieName(config),
    token,
    cookieOptions(config, maxAgeMs),
    clear,
  );
}

export function requireSameOrigin(config) {
  return (request, response, next) => {
    if (!isAllowedFrontendOrigin(config, request.get('origin'))
      || request.get('x-requested-with') !== 'DRAUGHTS') {
      return next(new AppError('Request origin could not be verified.', 403));
    }
    next();
  };
}

export function createRequireAuth({ prisma, config, now = () => new Date() }) {
  return async (request, response, next) => {
    const token = readCookie(request, sessionCookieName(config));
    if (!token || !/^[A-Za-z0-9_-]{40,}$/.test(token)) {
      return next(new AppError('Authentication required.', 401));
    }
    const session = await prisma.session.findUnique({
      where: { tokenHash: digestToken(token) },
      include: { user: true },
    });
    if (!session || session.expiresAt <= now()) {
      if (session) await prisma.session.delete({ where: { id: session.id } });
      return next(new AppError('Authentication required.', 401));
    }
    request.sessionId = session.id;
    request.user = safeUser(session.user);
    next();
  };
}

export function createAuthRouter({
  prisma,
  config,
  hash = hashPassword,
  verify = verifyPassword,
  now = () => new Date(),
  generateToken = () => randomBytes(32).toString('base64url'),
  rateLimit = RATE_LIMIT,
  rateWindowMs = RATE_WINDOW_MS,
  onSessionRevoked = null,
} = {}) {
  if (!prisma || !config) throw new Error('Auth router requires Prisma and configuration.');

  const router = Router();
  const cookieName = sessionCookieName(config);
  const originGuard = requireSameOrigin(config);
  const limiter = createRateLimiter({ limit: rateLimit, windowMs: rateWindowMs, now: () => now().getTime() });
  const requireAuth = createRequireAuth({ prisma, config, now });

  router.post('/register', limiter, originGuard, async (request, response) => {
    const { username, password } = validateCredentials(request.body);
    if (!validPassword(password)) {
      throw new AppError(
        'Use 12–128 characters with lowercase and uppercase letters, a number, and a symbol.',
        400,
      );
    }

    try {
      const user = await prisma.user.create({
        data: { username, passwordHash: await hash(password) },
        select: { id: true, username: true, displayName: true, avatarUrl: true, createdAt: true },
      });
      response.status(201).json({ success: true, user: safeUser(user) });
    } catch (error) {
      if (isUsernameUniqueConflict(error)) {
        throw new AppError('That username is unavailable.', 409);
      }
      throw error;
    }
  });

  router.post('/login', limiter, originGuard, async (request, response) => {
    const { username, password } = validateCredentials(request.body);
    const user = await prisma.user.findUnique({ where: { username } });
    const passwordMatches = user?.passwordHash
      ? await verify(user.passwordHash, password)
      : (await verify(DUMMY_HASH, password), false);
    if (!user || !passwordMatches) {
      throw new AppError('Invalid username or password.', 401);
    }

    const remembered = request.body?.rememberMe === true;
    const lifetime = remembered ? REMEMBERED_SESSION_LIFETIME_MS : SESSION_LIFETIME_MS;
    const token = generateToken();
    const expiresAt = new Date(now().getTime() + lifetime);
    await prisma.session.create({
      data: { userId: user.id, tokenHash: digestToken(token), expiresAt },
    });
    response.set('Set-Cookie', serializeSessionCookie(config, token, lifetime));
    response.json({ success: true, user: safeUser(user) });
  });

  router.post('/logout', limiter, originGuard, async (request, response) => {
    const token = readCookie(request, cookieName);
    if (token && /^[A-Za-z0-9_-]{40,}$/.test(token)) {
      const tokenHash = digestToken(token);
      const existing = await prisma.session.findUnique({
        where: { tokenHash },
        select: { id: true },
      });
      await prisma.session.deleteMany({ where: { tokenHash } });
      if (existing?.id && typeof onSessionRevoked === 'function') {
        onSessionRevoked(existing.id);
      }
    }
    response.set('Set-Cookie', serializeSessionCookie(config, '', 0, true));
    response.json({ success: true, message: 'Signed out.' });
  });

  router.get('/me', requireAuth, (request, response) => {
    response.json({ success: true, user: request.user });
  });

  return router;
}

export const authValidation = Object.freeze({
  usernamePattern: USERNAME_PATTERN,
  passwordMinLength: PASSWORD_MIN_LENGTH,
  validPassword,
});
