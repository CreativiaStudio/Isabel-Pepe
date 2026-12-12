import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { sendMetaCapiEvent } from '@/lib/meta-capi';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

const ALLOWED_META_HOSTS = new Set(['www.isabelpepe.com', 'isabelpepe.com']);
const ALLOWED_CLIENT_META_EVENTS = new Set([
  'PageView',
  'ViewContent',
  'ViewCategory',
  'AddToWishlist',
  'AddToCart',
  'InitiateCheckout',
  'Search',
  'Lead',
]);

function extractHostname(value?: string | null): string {
  if (!value) return '';
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('meta_capi', ip, 60, 60);
    if (!rl.allowed) {
      return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });
    }

    const body = await req.json();

    if (body?.marketingConsent !== true) {
      return NextResponse.json({ ok: true, skipped: 'no_marketing_consent' });
    }

    const sourceHost = extractHostname(body?.eventSourceUrl);
    const requestHost = extractHostname(req.headers.get('x-forwarded-host') || req.headers.get('host'));
    const effectiveHost = sourceHost || requestHost;

    if (!ALLOWED_META_HOSTS.has(effectiveHost) || (requestHost && !ALLOWED_META_HOSTS.has(requestHost))) {
      return NextResponse.json({ ok: true, skipped: 'non_production_host' });
    }

    const eventName = typeof body?.eventName === 'string' ? body.eventName.trim() : '';
    const eventId = typeof body?.eventId === 'string' ? body.eventId.trim().slice(0, 128) : '';
    if (!eventName || !eventId) {
      return NextResponse.json({ error: 'eventName and eventId are required' }, { status: 400 });
    }

    // Strict allowlist of client-emittable events (blocks Purchase, AbandonedCart*, and arbitrary injection)
    if (!ALLOWED_CLIENT_META_EVENTS.has(eventName)) {
      return NextResponse.json(
        { error: 'Forbidden: Event type not allowed from browser' },
        { status: 403 }
      );
    }

    // Server-side verification of GDPR marketing consent in cookie_consents
    const consentId = typeof body?.consentId === 'string' ? body.consentId.trim().slice(0, 128) : '';
    if (!consentId) {
      return NextResponse.json({ ok: true, skipped: 'missing_verified_consent_id' });
    }
    const { data: consentRec } = await supabaseAdmin
      .from('cookie_consents')
      .select('marketing')
      .eq('consent_id', consentId)
      .maybeSingle();

    if (!consentRec?.marketing) {
      return NextResponse.json({ ok: true, skipped: 'marketing_consent_not_verified' });
    }

    const clientIpAddress = ip !== 'unknown' ? ip : null;
    const clientUserAgent = (req.headers.get('user-agent') || '').slice(0, 500) || null;

    const result = await sendMetaCapiEvent({
      eventName,
      eventId,
      eventSourceUrl: typeof body?.eventSourceUrl === 'string' ? body.eventSourceUrl.slice(0, 1000) : undefined,
      marketingConsent: true,
      userData: {
        email: body.userData?.email || null,
        phone: body.userData?.phone || null,
        firstName: body.userData?.firstName || null,
        lastName: body.userData?.lastName || null,
        fbp: body.userData?.fbp || null,
        fbc: body.userData?.fbc || null,
        externalId: body.userData?.externalId || null,
        clientIpAddress,
        clientUserAgent,
      },
      customData: body.customData,
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('Meta CAPI route error:', err);
    return NextResponse.json({ ok: false, error: 'Errore interno del server' }, { status: 500 });
  }
}
