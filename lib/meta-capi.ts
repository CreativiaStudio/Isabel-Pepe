import crypto from 'crypto';

const META_GRAPH_VERSION = 'v27.0';

function sha256Normalized(value?: string | null): string | undefined {
  if (!value) return undefined;
  const clean = value.trim().toLowerCase();
  if (!clean) return undefined;
  return crypto.createHash('sha256').update(clean).digest('hex');
}

function normalizePhone(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/[^0-9]/g, '');
  if (!digits) return undefined;
  // Assume Italy (+39) if 9-10 digits without country prefix
  const withCountry = digits.length <= 10 && !digits.startsWith('39') ? `39${digits}` : digits;
  return sha256Normalized(withCountry);
}

export interface MetaCapiEventInput {
  eventName: 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase' | 'Lead' | string;
  eventId: string;
  eventSourceUrl?: string;
  marketingConsent: boolean;
  userData?: {
    email?: string | null;
    phone?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
    country?: string | null;
    fbp?: string | null;
    fbc?: string | null;
    clientIpAddress?: string | null;
    clientUserAgent?: string | null;
    externalId?: string | null;
  };
  customData?: {
    currency?: string;
    value?: number;
    content_name?: string;
    content_category?: string;
    content_ids?: string[];
    content_type?: string;
    contents?: Array<{ id: string; quantity: number; item_price?: number }>;
    num_items?: number;
    order_id?: string;
  };
}

export async function sendMetaCapiEvent(input: MetaCapiEventInput): Promise<{
  ok: boolean;
  skipped?: string;
  events_received?: number;
  error?: string;
}> {
  // Strict GDPR SOP 1: never send Meta CAPI without explicit marketing consent
  if (input.marketingConsent !== true) {
    return { ok: true, skipped: 'no_marketing_consent' };
  }

  const pixelId = process.env.META_PIXEL_ID || process.env.NEXT_PUBLIC_META_PIXEL_ID;
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;

  if (!pixelId || !accessToken) {
    return { ok: true, skipped: 'meta_not_configured' };
  }

  const u = input.userData || {};
  const user_data: Record<string, any> = {};

  const em = sha256Normalized(u.email);
  const ph = normalizePhone(u.phone);
  const fn = sha256Normalized(u.firstName);
  const ln = sha256Normalized(u.lastName);
  const ct = sha256Normalized(u.city);
  const st = sha256Normalized(u.state);
  const zp = sha256Normalized(u.zip);
  const country = sha256Normalized(u.country || 'it');
  const external_id = sha256Normalized(u.externalId);

  if (em) user_data.em = [em];
  if (ph) user_data.ph = [ph];
  if (fn) user_data.fn = [fn];
  if (ln) user_data.ln = [ln];
  if (ct) user_data.ct = [ct];
  if (st) user_data.st = [st];
  if (zp) user_data.zp = [zp];
  if (country) user_data.country = [country];
  if (external_id) user_data.external_id = [external_id];
  if (u.fbp) user_data.fbp = u.fbp;
  if (u.fbc) user_data.fbc = u.fbc;
  if (u.clientIpAddress) user_data.client_ip_address = u.clientIpAddress;
  if (u.clientUserAgent) user_data.client_user_agent = u.clientUserAgent;

  const eventPayload: Record<string, any> = {
    event_name: input.eventName,
    event_time: Math.floor(Date.now() / 1000),
    event_id: input.eventId,
    action_source: 'website',
    user_data,
  };

  if (input.eventSourceUrl) {
    eventPayload.event_source_url = input.eventSourceUrl;
  }

  if (input.customData) {
    eventPayload.custom_data = {
      currency: input.customData.currency || 'EUR',
      ...input.customData,
    };
  }

  const body: Record<string, any> = {
    data: [eventPayload],
  };

  if (process.env.META_TEST_EVENT_CODE) {
    body.test_event_code = process.env.META_TEST_EVENT_CODE;
  }

  try {
    const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pixelId)}/events`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('Meta CAPI error:', data);
      return { ok: false, error: data?.error?.message || `HTTP ${res.status}` };
    }

    return { ok: true, events_received: data?.events_received ?? 1 };
  } catch (err: any) {
    console.error('Meta CAPI fetch failed:', err);
    return { ok: false, error: err?.message || 'Network error' };
  }
}
