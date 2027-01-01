import { MAX_PAYLOAD_BYTES } from './events.js';

export function createSocketRateLimiter({
  maxEvents = 40,
  windowMs = 10_000,
  now = () => Date.now(),
} = {}) {
  const buckets = new Map(); // key -> { count, resetAt }

  function check(key, customLimit = maxEvents, customWindowMs = windowMs) {
    const time = now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= time) {
      bucket = { count: 1, resetAt: time + customWindowMs };
      buckets.set(key, bucket);
      return { allowed: true, remaining: Math.max(0, customLimit - 1) };
    }
    bucket.count += 1;
    if (bucket.count > customLimit) {
      return {
        allowed: false,
        retryAfterMs: Math.max(0, bucket.resetAt - time),
      };
    }
    return { allowed: true, remaining: Math.max(0, customLimit - bucket.count) };
  }

  function clearPrefix(prefix) {
    for (const key of buckets.keys()) {
      if (key.startsWith(prefix)) buckets.delete(key);
    }
  }

  function prune() {
    const time = now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= time) buckets.delete(key);
    }
  }

  return { check, clearPrefix, prune };
}

export function isPayloadWithinSize(payload, maxBytes = MAX_PAYLOAD_BYTES) {
  if (payload === undefined || payload === null) return true;
  try {
    return Buffer.byteLength(JSON.stringify(payload), 'utf8') <= maxBytes;
  } catch {
    return false;
  }
}

export function createIdempotencyCache(maxEntries = 200) {
  const cache = new Map();

  function get(key) {
    return cache.get(key);
  }

  function has(key) {
    return cache.has(key);
  }

  function set(key, value) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    if (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  function clear() {
    cache.clear();
  }

  return { get, has, set, clear };
}
