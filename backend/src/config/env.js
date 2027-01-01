import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

const nodeEnv = process.env.NODE_ENV;
if (!['development', 'test', 'production'].includes(nodeEnv)) {
  throw new Error('NODE_ENV must be development, test, or production.');
}

const portText = process.env.PORT;
if (!portText || !/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

if (!process.env.FRONTEND_URL) {
  throw new Error('FRONTEND_URL is required.');
}

let frontendUrl;
try {
  const parsedUrl = new URL(process.env.FRONTEND_URL);
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error();
  if (nodeEnv === 'production' && parsedUrl.protocol !== 'https:') throw new Error();
  frontendUrl = parsedUrl.origin;
} catch {
  throw new Error('FRONTEND_URL must be a valid HTTP(S) origin (HTTPS in production).');
}

let additionalFrontendOrigins = [];
try {
  additionalFrontendOrigins = (process.env.FRONTEND_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      const parsedUrl = new URL(origin);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)
        || parsedUrl.pathname !== '/'
        || parsedUrl.search
        || parsedUrl.hash
        || parsedUrl.username
        || parsedUrl.password
        || (nodeEnv === 'production' && parsedUrl.protocol !== 'https:')) {
        throw new Error();
      }
      return parsedUrl.origin;
    });
} catch {
  throw new Error('FRONTEND_ORIGINS must be a comma-separated list of HTTP(S) origins (HTTPS in production).');
}

const frontendOrigins = [...new Set([frontendUrl, ...additionalFrontendOrigins])];
if (nodeEnv === 'development') {
  for (const origin of [...frontendOrigins]) {
    const localFrontend = new URL(origin);
    if (localFrontend.hostname === 'localhost') {
      localFrontend.hostname = '127.0.0.1';
    } else if (localFrontend.hostname === '127.0.0.1') {
      localFrontend.hostname = 'localhost';
    }
    if (localFrontend.origin !== origin) frontendOrigins.push(localFrontend.origin);
  }
}

const cookieSameSite = (process.env.COOKIE_SAME_SITE || 'lax').toLowerCase();
if (!['strict', 'lax', 'none'].includes(cookieSameSite)) {
  throw new Error('COOKIE_SAME_SITE must be Strict, Lax, or None.');
}
const cookieSecure = nodeEnv === 'production' || process.env.COOKIE_SECURE === 'true';
if (cookieSameSite === 'none' && !cookieSecure) {
  throw new Error('COOKIE_SECURE=true is required when COOKIE_SAME_SITE=None.');
}

export const env = Object.freeze({
  nodeEnv,
  port: Number(portText),
  frontendUrl,
  frontendOrigins: Object.freeze(frontendOrigins),
  cookieSameSite,
  cookieSecure,
});
