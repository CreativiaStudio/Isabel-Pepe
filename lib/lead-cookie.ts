import crypto from 'crypto';
import type { NextResponse } from 'next/server';

export const LEAD_COOKIE_NAME = 'isabel_lead_auth';

function getSigningKey(): Buffer {
  const dedicated = (process.env.LEAD_COOKIE_SECRET || '').trim();
  const baseSecret = dedicated || (process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseSecret) {
    throw new Error('Missing server signing secret for lead cookie');
  }
  // Domain separation ensures the HMAC key is cryptographically isolated even when derived from a shared server secret
  return crypto.createHmac('sha256', baseSecret).update('isabel-pepe:lead-cookie:v2').digest();
}

export interface LeadTokenPayload {
  visitorId: string;
  email: string;
  /**
   * `true` ONLY when possession of the email/cart was proven server-side
   * (e.g. secret emailed recovery_token or authenticated user).
   * `false` for self-reported browser input via /api/cart/sync.
   */
  verified: boolean;
  name?: string | null;
  phone?: string | null;
  recoveryCoupon?: string | null;
  exp: number;
}

export interface AttachLeadCookieOptions {
  verified?: boolean;
  name?: string | null;
  phone?: string | null;
  recoveryCoupon?: string | null;
}

export function createLeadAuthToken(
  visitorId: string,
  email: string,
  options: AttachLeadCookieOptions = {}
): string {
  const payload: LeadTokenPayload = {
    visitorId: visitorId.trim().slice(0, 128),
    email: email.trim().toLowerCase().slice(0, 254),
    verified: Boolean(options.verified),
    name: options.name ? String(options.name).trim().slice(0, 120) : null,
    phone: options.phone ? String(options.phone).trim().slice(0, 32) : null,
    recoveryCoupon: options.recoveryCoupon ? String(options.recoveryCoupon).trim().toUpperCase().slice(0, 32) : null,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyLeadAuthToken(token?: string | null): LeadTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LeadTokenPayload;
    if (!parsed?.email || !parsed?.exp || parsed.exp < Date.now()) return null;
    return {
      ...parsed,
      verified: Boolean(parsed.verified),
    };
  } catch {
    return null;
  }
}

export function attachLeadAuthCookie(
  res: NextResponse,
  visitorId: string,
  email: string,
  options: AttachLeadCookieOptions = {}
): void {
  try {
    if (!email) return;
    const token = createLeadAuthToken(visitorId || `email_${email}`, email, options);
    res.cookies.set(LEAD_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });
  } catch {
    // Non-fatal if env secret unavailable in dev
  }
}
