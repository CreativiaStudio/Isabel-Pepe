import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { verifyAdminAuth } from '@/lib/auth-guard';

const ALLOWED_ADMIN_ORIGINS = new Set([
  'https://www.isabelpepe.com',
  'https://isabelpepe.com',
  ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
]);

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Vercel Cron / server-to-server `Authorization: Bearer <CRON_SECRET>`
 * using constant-time comparison. Safe for GET cron triggers (no cookie auth).
 */
export function verifyCronBearer(req: Request): boolean {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return false;
  const authHeader = (req.headers.get('authorization') || req.headers.get('Authorization') || '').trim();
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  return constantTimeEquals(token, cronSecret);
}

/**
 * Verifies manual admin trigger on POST endpoints:
 * accepts EITHER `Bearer CRON_SECRET` OR (same-origin Origin/Referer header + authenticated admin session).
 */
export async function verifyCronOrAdminPost(req: Request): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  if (verifyCronBearer(req)) {
    return { ok: true };
  }

  // Check Bearer token first (non-cookie API client doesn't need browser Origin CSRF check)
  const authHeader = (req.headers.get('authorization') || req.headers.get('Authorization') || '').trim();
  const hasBearerHeader = authHeader.toLowerCase().startsWith('bearer ');

  if (!hasBearerHeader) {
    // Strict CSRF check for cookie-authenticated POSTs: Origin or Referer MUST be present and same-origin
    const originHeader = req.headers.get('origin')?.trim() || '';
    const refererHeader = req.headers.get('referer')?.trim() || '';
    let requestOrigin = originHeader;
    if (!requestOrigin && refererHeader) {
      try {
        requestOrigin = new URL(refererHeader).origin;
      } catch {
        requestOrigin = '';
      }
    }

    if (!requestOrigin || !ALLOWED_ADMIN_ORIGINS.has(requestOrigin)) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Forbidden: Missing or invalid origin' }, { status: 403 }),
      };
    }
  }

  const adminAuth = await verifyAdminAuth(req);
  if (!adminAuth.authorized) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  return { ok: true };
}
