import { supabaseAdmin } from '@/lib/supabase';

/**
 * Trusted client IP extraction for Vercel / Cloudflare / reverse-proxy setups.
 * Prefers proxy-injected single-value headers (`x-real-ip`, `x-vercel-forwarded-for`,
 * `cf-connecting-ip`) before falling back to the rightmost untrusted hop or first valid entry.
 */
export function getClientIp(headers: Headers): string {
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);

  const vercelFwd = headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelFwd) return vercelFwd.slice(0, 64);

  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp.slice(0, 64);

  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  return 'unknown';
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

// Local in-memory fallback used ONLY if the DB RPC is temporarily unavailable
const fallbackBuckets = new Map<string, { count: number; resetAt: number }>();

function checkMemoryFallback(key: string, maxRequests: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const existing = fallbackBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowSeconds * 1000;
    fallbackBuckets.set(key, { count: 1, resetAt });
    // Prevent unbounded growth
    if (fallbackBuckets.size > 5000) {
      for (const [k, v] of fallbackBuckets.entries()) {
        if (v.resetAt <= now) fallbackBuckets.delete(k);
      }
    }
    return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt };
  }

  existing.count += 1;
  return {
    allowed: existing.count <= maxRequests,
    remaining: Math.max(0, maxRequests - existing.count),
    resetAt: existing.resetAt,
  };
}

/**
 * Distributed fixed-window rate limiter backed by PostgreSQL (`public.check_rate_limit` RPC).
 * Automatically falls back to process-local memory (never breaking user traffic) if the RPC
 * is not yet deployed or momentarily unreachable.
 */
export async function checkRateLimit(
  namespace: string,
  identifier: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const safeNamespace = namespace.replace(/[^a-z0-9:_-]/gi, '').slice(0, 48) || 'default';
  const safeId = (identifier || 'unknown').trim().toLowerCase().slice(0, 128);
  const key = `${safeNamespace}:${safeId}`;

  try {
    const { data, error } = await supabaseAdmin.rpc('check_rate_limit', {
      p_key: key,
      p_limit: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (!error && data && typeof data === 'object') {
      const row = Array.isArray(data) ? data[0] : data;
      if (row && typeof row.allowed === 'boolean') {
        return {
          allowed: row.allowed,
          remaining: typeof row.remaining === 'number' ? row.remaining : 0,
          resetAt: row.reset_at ? new Date(row.reset_at).getTime() : Date.now() + windowSeconds * 1000,
        };
      }
    }
  } catch {
    // Graceful fallback below
  }

  return checkMemoryFallback(key, maxRequests, windowSeconds);
}
