import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './firebaseAuth.ts';

interface Bucket {
  timestamps: number[];
}

export interface RateLimitOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyBy?: 'user_or_ip' | 'ip';
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const { name, windowMs, maxRequests, keyBy = 'user_or_ip' } = options;

  // Periodically purge expired buckets to prevent unbounded memory growth
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(30_000, windowMs));
  cleanupTimer.unref?.();

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      typeof forwarded === 'string' && forwarded.trim()
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket.remoteAddress || 'unknown';
    const identity =
      keyBy === 'user_or_ip' && req.user?.uid ? `u:${req.user.uid}` : `ip:${ip}`;
    const key = `${name}:${identity}`;

    const bucket = buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        success: false,
        error: `Too many requests for ${name}. Please wait ${retryAfterSec} seconds and try again.`,
        code: 'rate_limited',
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };
}
