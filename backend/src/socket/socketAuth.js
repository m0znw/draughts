import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  digestToken,
  readCookieFromHeader,
  safeUser,
  sessionCookieName,
} from '../routes/auth.routes.js';
import { ERROR_CODES, GUEST_TOKEN_LIFETIME_MS } from './events.js';

const SESSION_TOKEN_REGEX = /^[A-Za-z0-9_-]{40,}$/;
const GUEST_ID_REGEX = /^guest_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_TOKEN_MAX_LENGTH = 512;

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function createGuestTokenService({
  secret = process.env.GUEST_TOKEN_SECRET || null,
  lifetimeMs = GUEST_TOKEN_LIFETIME_MS,
  now = () => Date.now(),
} = {}) {
  const signingKey = secret
    ? Buffer.from(secret, 'utf8')
    : randomBytes(32);

  function sign(payloadB64) {
    return createHmac('sha256', signingKey).update(payloadB64).digest('base64url');
  }

  function issue(existingGuestId = null) {
    const gid = existingGuestId && GUEST_ID_REGEX.test(existingGuestId)
      ? existingGuestId
      : `guest_${randomUUID()}`;
    const issuedAt = now();
    const expiresAt = issuedAt + lifetimeMs;
    const payload = { gid, iat: issuedAt, exp: expiresAt, k: 'guest' };
    const payloadB64 = base64UrlEncode(JSON.stringify(payload));
    const sig = sign(payloadB64);
    return {
      guestId: gid,
      token: `${payloadB64}.${sig}`,
      issuedAt,
      expiresAt,
    };
  }

  function verify(token) {
    if (typeof token !== 'string' || token.length === 0 || token.length > GUEST_TOKEN_MAX_LENGTH) {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }
    const parts = token.split('.');
    if (parts.length !== 2) {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }
    const [payloadB64, providedSig] = parts;
    if (!payloadB64 || !providedSig) {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }

    const expectedSig = sign(payloadB64);
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }

    let payload;
    try {
      payload = JSON.parse(base64UrlDecode(payloadB64));
    } catch {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }

    if (
      !payload ||
      payload.k !== 'guest' ||
      typeof payload.gid !== 'string' ||
      !GUEST_ID_REGEX.test(payload.gid) ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp)
    ) {
      return { valid: false, code: ERROR_CODES.AUTH_INVALID_GUEST_TOKEN };
    }

    if (payload.exp <= now()) {
      return { valid: false, code: ERROR_CODES.AUTH_SESSION_EXPIRED };
    }

    return {
      valid: true,
      guestId: payload.gid,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
    };
  }

  return { issue, verify };
}

function createAuthError(code, message) {
  const error = new Error(message);
  error.data = { code, message };
  return error;
}

export function createSessionRegistry() {
  const bySessionId = new Map(); // sessionId -> Set<Socket>
  const byUserId = new Map(); // userId -> Set<Socket>

  function track(socket) {
    const identity = socket.data?.identity;
    if (!identity || identity.kind !== 'registered') return;
    if (identity.sessionId) {
      let set = bySessionId.get(identity.sessionId);
      if (!set) {
        set = new Set();
        bySessionId.set(identity.sessionId, set);
      }
      set.add(socket);
    }
    if (identity.id) {
      let set = byUserId.get(identity.id);
      if (!set) {
        set = new Set();
        byUserId.set(identity.id, set);
      }
      set.add(socket);
    }
  }

  function untrack(socket) {
    const identity = socket.data?.identity;
    if (!identity || identity.kind !== 'registered') return;
    if (identity.sessionId) {
      const set = bySessionId.get(identity.sessionId);
      if (set) {
        set.delete(socket);
        if (set.size === 0) bySessionId.delete(identity.sessionId);
      }
    }
    if (identity.id) {
      const set = byUserId.get(identity.id);
      if (set) {
        set.delete(socket);
        if (set.size === 0) byUserId.delete(identity.id);
      }
    }
  }

  function disconnectSockets(sockets, reason, onBeforeDisconnect) {
    for (const socket of [...sockets]) {
      try {
        if (typeof onBeforeDisconnect === 'function') onBeforeDisconnect(socket, reason);
        socket.emit('auth:revoked', {
          code: ERROR_CODES.AUTH_REVOKED,
          message: 'Your session has ended. Please sign in again.',
        });
        socket.disconnect(true);
      } catch {
        // ignore disconnect failures
      }
    }
  }

  function revokeSession(sessionId, onBeforeDisconnect) {
    const set = bySessionId.get(sessionId);
    if (!set || set.size === 0) return 0;
    const count = set.size;
    disconnectSockets(set, 'session-revoked', onBeforeDisconnect);
    return count;
  }

  function revokeOtherUserSessions(userId, keepSessionId, onBeforeDisconnect) {
    const set = byUserId.get(userId);
    if (!set || set.size === 0) return 0;
    const targets = [...set].filter((s) => s.data?.identity?.sessionId !== keepSessionId);
    if (targets.length === 0) return 0;
    disconnectSockets(targets, 'session-revoked', onBeforeDisconnect);
    return targets.length;
  }

  return {
    track,
    untrack,
    revokeSession,
    revokeOtherUserSessions,
    getSocketCountForSession: (sessionId) => bySessionId.get(sessionId)?.size || 0,
  };
}

export function createSocketAuthMiddleware({
  prisma,
  config,
  guestTokens,
  now = () => new Date(),
} = {}) {
  if (!prisma || !config || !guestTokens) {
    throw new Error('Socket auth middleware requires prisma, config, and guestTokens.');
  }

  const cookieName = sessionCookieName(config);

  return async (socket, next) => {
    try {
      const auth = socket.handshake?.auth && typeof socket.handshake.auth === 'object'
        ? socket.handshake.auth
        : {};
      const cookieHeader = socket.handshake?.headers?.cookie;
      const rawSessionToken = readCookieFromHeader(cookieHeader, cookieName);

      // Path 1: A session cookie is present -> MUST validate strictly against PostgreSQL.
      // Never silently downgrade an invalid/expired/revoked registered session to guest.
      if (rawSessionToken !== null && rawSessionToken !== '') {
        if (!SESSION_TOKEN_REGEX.test(rawSessionToken)) {
          return next(createAuthError(ERROR_CODES.AUTH_INVALID_SESSION, 'Authentication required.'));
        }
        const session = await prisma.session.findUnique({
          where: { tokenHash: digestToken(rawSessionToken) },
          include: { user: true },
        });
        if (!session) {
          return next(createAuthError(ERROR_CODES.AUTH_INVALID_SESSION, 'Authentication required.'));
        }
        if (session.expiresAt <= now()) {
          try {
            await prisma.session.delete({ where: { id: session.id } });
          } catch {
            // session may already have been deleted concurrently
          }
          return next(createAuthError(ERROR_CODES.AUTH_SESSION_EXPIRED, 'Your session has expired.'));
        }
        if (!session.user) {
          return next(createAuthError(ERROR_CODES.AUTH_INVALID_SESSION, 'Authentication required.'));
        }
        const user = safeUser(session.user);
        socket.data.identity = {
          kind: 'registered',
          id: user.id,
          sessionId: session.id,
          sessionExpiresAt: session.expiresAt.getTime(),
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          createdAt: user.createdAt,
        };
        return next();
      }

      // Path 2: No registered session cookie -> allow explicit Guest Mode with server-signed identity.
      if (auth.mode === 'guest') {
        if (auth.guestToken !== undefined && auth.guestToken !== null && auth.guestToken !== '') {
          const verified = guestTokens.verify(auth.guestToken);
          if (!verified.valid) {
            return next(createAuthError(
              verified.code,
              verified.code === ERROR_CODES.AUTH_SESSION_EXPIRED
                ? 'Guest session has expired.'
                : 'Invalid guest session credentials.',
            ));
          }
          socket.data.identity = {
            kind: 'guest',
            id: verified.guestId,
            guestToken: auth.guestToken,
            guestExpiresAt: verified.expiresAt,
            username: null,
            displayName: 'Guest',
            avatarUrl: null,
            createdAt: null,
          };
          return next();
        }

        const issued = guestTokens.issue();
        socket.data.identity = {
          kind: 'guest',
          id: issued.guestId,
          guestToken: issued.token,
          guestExpiresAt: issued.expiresAt,
          username: null,
          displayName: 'Guest',
          avatarUrl: null,
          createdAt: null,
        };
        return next();
      }

      // Path 3: Neither a valid session cookie nor explicit guest mode.
      return next(createAuthError(ERROR_CODES.AUTH_REQUIRED, 'Authentication required.'));
    } catch {
      return next(createAuthError(ERROR_CODES.INTERNAL_ERROR, 'Authentication service unavailable.'));
    }
  };
}

export async function verifySocketSessionActive(socket, { prisma, now = () => new Date() } = {}) {
  const identity = socket.data?.identity;
  if (!identity) return { active: false, code: ERROR_CODES.AUTH_REQUIRED };

  const currentMs = now().getTime();

  if (identity.kind === 'guest') {
    if (!identity.guestExpiresAt || identity.guestExpiresAt <= currentMs) {
      return { active: false, code: ERROR_CODES.AUTH_SESSION_EXPIRED };
    }
    return { active: true };
  }

  if (identity.kind === 'registered') {
    if (identity.sessionExpiresAt <= currentMs) {
      return { active: false, code: ERROR_CODES.AUTH_SESSION_EXPIRED };
    }
    const session = await prisma.session.findUnique({
      where: { id: identity.sessionId },
      include: { user: true },
    });
    if (!session || session.userId !== identity.id) {
      return { active: false, code: ERROR_CODES.AUTH_REVOKED };
    }
    if (session.expiresAt <= now()) {
      return { active: false, code: ERROR_CODES.AUTH_SESSION_EXPIRED };
    }
    // Keep profile display fields fresh if the user updated them mid-session
    if (session.user) {
      identity.username = session.user.username;
      identity.displayName = session.user.displayName || session.user.username;
      identity.avatarUrl = session.user.avatarUrl || null;
      identity.sessionExpiresAt = session.expiresAt.getTime();
    }
    return { active: true };
  }

  return { active: false, code: ERROR_CODES.AUTH_REQUIRED };
}
