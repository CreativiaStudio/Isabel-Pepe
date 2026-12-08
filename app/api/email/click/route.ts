import { NextResponse } from 'next/server';
import {
  recordEmailTelemetryEvent,
  sanitizeRedirectUrl,
  verifyEmailTrackingToken,
} from '@/lib/email-telemetry';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com').replace(
    /\/$/,
    ''
  );
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('t');
  const rawTarget = searchParams.get('u');
  const targetUrl = sanitizeRedirectUrl(rawTarget, siteUrl);

  try {
    const payload = verifyEmailTrackingToken(token);
    if (payload) {
      const userAgent = req.headers.get('user-agent');
      await recordEmailTelemetryEvent({
        eventName: 'email_clicked',
        trackingId: payload.tid,
        email: payload.e,
        emailType: payload.t,
        cartId: payload.c || null,
        orderId: payload.o || null,
        visitorId: payload.v || null,
        source: 'redirect',
        clickedUrl: targetUrl,
        userAgent,
      });
    }
  } catch (err: any) {
    console.warn('Email click tracking error:', err?.message || err);
  }

  return NextResponse.redirect(targetUrl, { status: 302 });
}
