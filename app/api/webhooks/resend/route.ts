import { NextResponse } from 'next/server';
import {
  detectAppleMailPrivacyProxy,
  findEmailSendContextByResendId,
  recordEmailTelemetryEvent,
  verifyResendWebhookSignature,
} from '@/lib/email-telemetry';

export const dynamic = 'force-dynamic';

const EVENT_TYPE_MAP: Record<
  string,
  | 'email_sent'
  | 'email_delivered'
  | 'email_delivery_delayed'
  | 'email_opened'
  | 'email_clicked'
  | 'email_bounced'
  | 'email_complained'
> = {
  'email.sent': 'email_sent',
  'email.delivered': 'email_delivered',
  'email.delivery_delayed': 'email_delivery_delayed',
  'email.opened': 'email_opened',
  'email.clicked': 'email_clicked',
  'email.bounced': 'email_bounced',
  'email.complained': 'email_complained',
};

function extractResendTags(rawTags: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!rawTags) return result;
  if (Array.isArray(rawTags)) {
    for (const item of rawTags) {
      if (item && typeof item.name === 'string' && typeof item.value === 'string') {
        result[item.name] = item.value;
      }
    }
    return result;
  }
  if (typeof rawTags === 'object') {
    for (const [k, v] of Object.entries(rawTags as Record<string, unknown>)) {
      if (typeof v === 'string') result[k] = v;
    }
  }
  return result;
}

export async function POST(req: Request) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: 'RESEND_WEBHOOK_SECRET not configured' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  const svixId = req.headers.get('svix-id');
  const svixTimestamp = req.headers.get('svix-timestamp');
  const svixSignature = req.headers.get('svix-signature');

  const isValid = verifyResendWebhookSignature({
    rawBody,
    svixId,
    svixTimestamp,
    svixSignature,
    secret: webhookSecret,
  });

  if (!isValid) {
    return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody);
    const resendType = String(payload?.type || '');
    const mappedEventName = EVENT_TYPE_MAP[resendType];

    if (!mappedEventName) {
      return NextResponse.json({ received: true, ignored: resendType });
    }

    const data = (payload?.data || {}) as Record<string, any>;
    const resendId = typeof data.email_id === 'string' ? data.email_id : null;
    const tags = extractResendTags(data.tags);
    const ctx = await findEmailSendContextByResendId(resendId);

    const toField = data.to;
    const firstTo = Array.isArray(toField) ? toField[0] : typeof toField === 'string' ? toField : null;
    const recipientEmail =
      (typeof firstTo === 'string' ? firstTo : null) || ctx?.email || null;

    const clickUa = typeof data.click?.userAgent === 'string' ? data.click.userAgent : null;
    const openUa = typeof data.open?.userAgent === 'string' ? data.open.userAgent : null;
    const userAgent = clickUa || openUa || null;

    const bounceMsg =
      data.bounce?.message ||
      data.bounce?.type ||
      data.reason ||
      null;

    await recordEmailTelemetryEvent({
      eventName: mappedEventName,
      trackingId: tags.tracking_id || ctx?.trackingId || null,
      resendId,
      email: recipientEmail,
      emailType: tags.email_type || ctx?.emailType || 'transactional',
      subject: (typeof data.subject === 'string' && data.subject) || ctx?.subject || null,
      cartId: tags.cart_id || ctx?.cartId || null,
      orderId: tags.order_id || ctx?.orderId || null,
      visitorId: ctx?.visitorId || null,
      couponCode: tags.coupon_code || ctx?.couponCode || null,
      source: 'resend_webhook',
      clickedUrl: typeof data.click?.link === 'string' ? data.click.link : null,
      isMppOpen:
        mappedEventName === 'email_opened' ? detectAppleMailPrivacyProxy(userAgent) : undefined,
      bounceReason: typeof bounceMsg === 'string' ? bounceMsg : null,
      userAgent,
      createdAt: typeof payload?.created_at === 'string' ? payload.created_at : undefined,
    });

    return NextResponse.json({ received: true, event: mappedEventName });
  } catch (err: any) {
    console.error('Resend webhook processing error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
