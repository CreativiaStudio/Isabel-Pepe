import { NextResponse } from 'next/server';
import { sendMetaCapiEvent } from '@/lib/meta-capi';

const ALLOWED_META_HOSTS = new Set(['www.isabelpepe.com', 'isabelpepe.com']);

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

    if (!body?.eventName || !body?.eventId) {
      return NextResponse.json({ error: 'eventName and eventId are required' }, { status: 400 });
    }

    const normalizedEvent = String(body.eventName).trim().toLowerCase();
    if (normalizedEvent === 'purchase' || normalizedEvent === 'abandonedcart2h' || normalizedEvent === 'abandonedcartrecoveryemail') {
      return NextResponse.json(
        { error: 'Forbidden: Purchase and lifecycle conversion events must be emitted server-side' },
        { status: 403 }
      );
    }

    const forwarded = req.headers.get('x-forwarded-for');
    const clientIpAddress = forwarded ? forwarded.split(',')[0].trim() : req.headers.get('x-real-ip') || null;
    const clientUserAgent = req.headers.get('user-agent') || null;

    const result = await sendMetaCapiEvent({
      eventName: body.eventName,
      eventId: body.eventId,
      eventSourceUrl: body.eventSourceUrl,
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
  } catch (err: any) {
    console.error('Meta CAPI route error:', err);
    return NextResponse.json({ ok: false, error: err?.message || 'Internal error' }, { status: 500 });
  }
}
