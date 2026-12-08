import crypto from 'crypto';
import type { NextResponse } from 'next/server';

export const LEAD_COOKIE_NAME = 'isabel_lead_auth';

function getSigningSecret(): string {
  const secret = (process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!secret) {
    throw new Error('Missing server signing secret for lead cookie');
  }
  return secret;
}

export interface LeadTokenPayload {
  visitorId: string;
  email: string;
  exp: number;
}

export function createLeadAuthToken(visitorId: string, email: string): string {
  const payload: LeadTokenPayload = {
    visitorId: visitorId.trim(),
    email: email.trim().toLowerCase(),
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyLeadAuthToken(token?: string | null): LeadTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  try {
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LeadTokenPayload;
    if (!parsed?.email || !parsed?.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function attachLeadAuthCookie(res: NextResponse, visitorId: string, email: string): void {
  try {
    if (!email) return;
    const token = createLeadAuthToken(visitorId || `email_${email}`, email);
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
