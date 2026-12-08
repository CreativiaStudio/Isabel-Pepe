import { NextResponse } from 'next/server';
import {
  detectAppleMailPrivacyProxy,
  recordEmailTelemetryEvent,
  verifyEmailTrackingToken,
} from '@/lib/email-telemetry';

export const dynamic = 'force-dynamic';

const TRANSPARENT_GIF_BYTES = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const token = searchParams.get('t');
    const payload = verifyEmailTrackingToken(token);

    if (payload) {
      const userAgent = req.headers.get('user-agent');
      await recordEmailTelemetryEvent({
        eventName: 'email_opened',
        trackingId: payload.tid,
        email: payload.e,
        emailType: payload.t,
        cartId: payload.c || null,
        orderId: payload.o || null,
        visitorId: payload.v || null,
        source: 'pixel',
        isMppOpen: detectAppleMailPrivacyProxy(userAgent),
        userAgent,
      });
    }
  } catch (err: any) {
    console.warn('Email open tracking error:', err?.message || err);
  }

  return new NextResponse(TRANSPARENT_GIF_BYTES, {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Content-Length': String(TRANSPARENT_GIF_BYTES.length),
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    },
  });
}
