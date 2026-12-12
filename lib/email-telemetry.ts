import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
export {
  EMAIL_TELEMETRY_EVENT_NAMES,
  getEmailTypeLabel,
  cleanClickedPath,
  aggregateEmailTelemetry,
  type AggregatedEmailRecord,
} from '@/lib/email-telemetry-shared';

export interface EmailTrackingTokenPayload {
  tid: string;
  e: string;
  t: string;
  c?: string;
  o?: string;
  v?: string;
  exp?: number;
}

const EMAIL_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

function getBaseTelemetrySecret(): string {
  const secret = (
    process.env.EMAIL_TRACKING_SECRET ||
    process.env.CRON_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Missing server signing secret for email telemetry');
    }
    return 'dev-only-email-telemetry-key';
  }
  return secret;
}

function getTelemetrySigningKeyV2(): Buffer {
  return crypto
    .createHmac('sha256', getBaseTelemetrySecret())
    .update('isabel-pepe:email-telemetry:v2')
    .digest();
}

function signPayloadEncoded(encoded: string): string {
  return crypto
    .createHmac('sha256', getTelemetrySigningKeyV2())
    .update(encoded)
    .digest('base64url')
    .slice(0, 20);
}

function signPayloadEncodedLegacy(encoded: string): string {
  return crypto
    .createHmac('sha256', getBaseTelemetrySecret())
    .update(encoded)
    .digest('base64url')
    .slice(0, 20);
}

export function createEmailTrackingToken(payload: EmailTrackingTokenPayload): string {
  const cleanPayload: EmailTrackingTokenPayload = {
    tid: payload.tid,
    e: payload.e.trim().toLowerCase(),
    t: payload.t,
    exp: payload.exp || Date.now() + EMAIL_TOKEN_TTL_MS,
    ...(payload.c ? { c: payload.c } : {}),
    ...(payload.o ? { o: payload.o } : {}),
    ...(payload.v ? { v: payload.v } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(cleanPayload), 'utf8').toString('base64url');
  const sig = signPayloadEncoded(encoded);
  return `${encoded}.${sig}`;
}

export function verifyEmailTrackingToken(token?: string | null): EmailTrackingTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  try {
    const sigBuf = Buffer.from(sig, 'utf8');
    const candidates = [signPayloadEncoded(encoded), signPayloadEncodedLegacy(encoded)];
    const validSig = candidates.some((expected) => {
      const expBuf = Buffer.from(expected, 'utf8');
      return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    });
    if (!validSig) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.tid !== 'string' || typeof parsed.e !== 'string' || typeof parsed.t !== 'string') {
      return null;
    }
    if (typeof parsed.exp === 'number' && parsed.exp < Date.now()) {
      return null;
    }
    return parsed as EmailTrackingTokenPayload;
  } catch {
    return null;
  }
}

export function buildOpenPixelUrl(token: string, siteUrl: string): string {
  const base = siteUrl.replace(/\/$/, '');
  return `${base}/api/email/open?t=${encodeURIComponent(token)}`;
}

export function buildClickTrackUrl(token: string, destinationUrl: string, siteUrl: string): string {
  const base = siteUrl.replace(/\/$/, '');
  return `${base}/api/email/click?t=${encodeURIComponent(token)}&u=${encodeURIComponent(destinationUrl)}`;
}

export function sanitizeRedirectUrl(rawUrl?: string | null, fallbackSiteUrl = 'https://www.isabelpepe.com'): string {
  const base = fallbackSiteUrl.replace(/\/$/, '');
  const fallback = `${base}/shop`;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;

  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return `${base}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    const allowedHosts = new Set([
      'www.isabelpepe.com',
      'isabelpepe.com',
      new URL(base).host,
    ]);
    const isLocalDev = process.env.NODE_ENV !== 'production' && parsed.hostname === 'localhost';
    if ((parsed.protocol === 'https:' || (isLocalDev && parsed.protocol === 'http:')) && allowedHosts.has(parsed.host)) {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function detectAppleMailPrivacyProxy(userAgent?: string | null): boolean {
  if (!userAgent) return false;
  const ua = userAgent.trim();
  if (!ua) return false;
  if (/AppleMail/i.test(ua)) return true;
  // Apple MPP fetches image proxies with bare "Mozilla/5.0" or without Chrome/Firefox/Edge tokens
  if (ua === 'Mozilla/5.0' || (/^Mozilla\/5\.0\s*\(/i.test(ua) && !/(Chrome|Firefox|CriOS|Edg|OPR|Android)/i.test(ua) && /AppleWebKit/i.test(ua) === false)) {
    return true;
  }
  return false;
}

export function verifyResendWebhookSignature({
  rawBody,
  svixId,
  svixTimestamp,
  svixSignature,
  secret,
}: {
  rawBody: string;
  svixId?: string | null;
  svixTimestamp?: string | null;
  svixSignature?: string | null;
  secret?: string | null;
}): boolean {
  if (!rawBody || !svixId || !svixTimestamp || !svixSignature || !secret) {
    return false;
  }

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) {
    return false;
  }

  try {
    const cleanSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    const keyBytes = Buffer.from(cleanSecret, 'base64');
    const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
    const expectedSig = crypto
      .createHmac('sha256', keyBytes)
      .update(signedContent)
      .digest('base64');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    const candidates = svixSignature.split(/\s+/).filter(Boolean);
    for (const part of candidates) {
      const [version, sigVal] = part.split(',');
      if (version === 'v1' && sigVal) {
        const candBuf = Buffer.from(sigVal, 'utf8');
        if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(candBuf, expectedBuf)) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveVisitorIdForEmail(email?: string | null, preferredVisitorId?: string | null): Promise<string> {
  if (preferredVisitorId && preferredVisitorId.trim()) {
    return preferredVisitorId.trim();
  }
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalized) {
    return `email_${crypto.randomUUID()}`;
  }

  try {
    const { data: crm } = await supabaseAdmin
      .from('crm_contacts')
      .select('visitor_id')
      .ilike('email', normalized)
      .not('visitor_id', 'is', null)
      .limit(1)
      .maybeSingle();
    if (crm?.visitor_id) return String(crm.visitor_id);

    const { data: cart } = await supabaseAdmin
      .from('abandoned_carts')
      .select('visitor_id')
      .ilike('email', normalized)
      .not('visitor_id', 'is', null)
      .limit(1)
      .maybeSingle();
    if (cart?.visitor_id) return String(cart.visitor_id);
  } catch {
    // fallback below
  }

  return `email_${normalized}`;
}

export async function findEmailSendContextByResendId(resendId?: string | null): Promise<{
  trackingId?: string | null;
  cartId?: string | null;
  orderId?: string | null;
  visitorId?: string | null;
  emailType?: string | null;
  subject?: string | null;
  couponCode?: string | null;
  email?: string | null;
} | null> {
  if (!resendId || typeof resendId !== 'string') return null;
  try {
    const { data } = await supabaseAdmin
      .from('analytics_events')
      .select('visitor_id, order_id, coupon_code, event_data')
      .filter('event_data->>resend_id', 'eq', resendId.trim())
      .in('event_name', ['email_sent', 'abandoned_cart_recovery_email'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!data) return null;
    const ed = (data.event_data || {}) as Record<string, any>;
    return {
      trackingId: ed.tracking_id || null,
      cartId: ed.cart_id || ed.abandoned_cart_id || null,
      orderId: data.order_id || ed.order_id || null,
      visitorId: data.visitor_id || null,
      emailType: ed.email_type || null,
      subject: ed.subject || null,
      couponCode: data.coupon_code || ed.coupon_code || null,
      email: ed.email || null,
    };
  } catch {
    return null;
  }
}

export async function recordEmailTelemetryEvent({
  eventName,
  trackingId,
  resendId,
  email,
  emailType = 'transactional',
  subject,
  cartId,
  orderId,
  visitorId,
  couponCode,
  source,
  clickedUrl,
  isMppOpen,
  bounceReason,
  userAgent,
  createdAt,
}: {
  eventName:
    | 'email_sent'
    | 'email_delivered'
    | 'email_delivery_delayed'
    | 'email_opened'
    | 'email_clicked'
    | 'email_bounced'
    | 'email_complained'
    | 'recovery_link_landed';
  trackingId?: string | null;
  resendId?: string | null;
  email?: string | null;
  emailType?: string | null;
  subject?: string | null;
  cartId?: string | null;
  orderId?: string | null;
  visitorId?: string | null;
  couponCode?: string | null;
  source: string;
  clickedUrl?: string | null;
  isMppOpen?: boolean;
  bounceReason?: string | null;
  userAgent?: string | null;
  createdAt?: string;
}) {
  try {
    const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
    const resolvedVisitorId = await resolveVisitorIdForEmail(normalizedEmail, visitorId);
    const cleanType = (emailType || 'transactional').trim();

    await supabaseAdmin.from('analytics_events').insert([
      {
        session_id: `email_${trackingId || resendId || crypto.randomUUID()}`,
        visitor_id: resolvedVisitorId,
        event_name: eventName,
        path: `/email/${cleanType}`,
        coupon_code: couponCode || null,
        order_id: orderId || null,
        event_data: {
          tracking_id: trackingId || null,
          resend_id: resendId || null,
          email: normalizedEmail,
          email_type: cleanType,
          subject: subject || null,
          cart_id: cartId || null,
          abandoned_cart_id: cartId || null,
          order_id: orderId || null,
          coupon_code: couponCode || null,
          source,
          clicked_url: clickedUrl || null,
          is_mpp_open: typeof isMppOpen === 'boolean' ? isMppOpen : null,
          bounce_reason: bounceReason || null,
          user_agent: userAgent ? userAgent.slice(0, 300) : null,
        },
        created_at: createdAt || new Date().toISOString(),
      },
    ]);
  } catch (err: any) {
    console.warn('recordEmailTelemetryEvent warning:', err?.message || err);
  }
}
