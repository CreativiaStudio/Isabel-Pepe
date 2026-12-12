import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { incrementDailyMetric } from '@/lib/analytics';
import { shouldIgnoreServerTracking } from '@/lib/internal-visitors';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { sanitizeRelativePath } from '@/lib/url-safety';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_CLIENT_EVENTS = new Set([
  'view_item',
  'add_to_cart',
  'remove_from_cart',
  'view_cart',
  'begin_checkout',
  'apply_coupon',
  'add_to_wishlist',
]);
const MAX_EVENT_DATA_BYTES = 4096;

function sanitizeUuid(val?: any): string | null {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('track_event', ip, 90, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const { eventName, eventData, visitorId, sessionId, path } = body || {};

    if (!eventName || typeof eventName !== 'string' || !visitorId || typeof visitorId !== 'string') {
      return NextResponse.json({ error: 'Missing eventName or visitorId' }, { status: 400 });
    }

    // Strict allowlist prevents client spoofing of purchase / email_* / recovery_* telemetry
    if (!ALLOWED_CLIENT_EVENTS.has(eventName)) {
      return NextResponse.json({ error: 'Unsupported eventName' }, { status: 400 });
    }

    const cleanVisitorId = visitorId.trim().slice(0, 128);
    const safePath = sanitizeRelativePath(path, '/');

    // Bound eventData size
    let safeEventData: Record<string, any> = {};
    if (eventData && typeof eventData === 'object' && !Array.isArray(eventData)) {
      const serialized = JSON.stringify(eventData);
      if (serialized.length > MAX_EVENT_DATA_BYTES) {
        return NextResponse.json({ error: 'eventData payload too large' }, { status: 413 });
      }
      safeEventData = eventData;
    }

    // 1. Bot, Datacenter Review & Internal Traffic Filter
    const filterResult = await shouldIgnoreServerTracking(req.headers, {
      path: safePath,
      visitorId: cleanVisitorId,
    });

    if (filterResult.ignore) {
      return NextResponse.json(
        { success: true, ignored: true, reason: filterResult.reason || 'bot_or_internal' },
        { status: 200 }
      );
    }

    const activeSessionId =
      typeof sessionId === 'string' && sessionId.trim()
        ? sessionId.trim().slice(0, 128)
        : `sid_${cleanVisitorId}_${Date.now()}`;
    const nowIso = new Date().toISOString();
    const data = safeEventData;

    const productId = sanitizeUuid(data.product_id || data.productId);
    const productName = typeof (data.product_name || data.name) === 'string'
      ? String(data.product_name || data.name).slice(0, 200)
      : null;
    const productSlug = typeof (data.product_slug || data.slug) === 'string'
      ? String(data.product_slug || data.slug).slice(0, 150)
      : null;
    const productCategory = typeof (data.product_category || data.category) === 'string'
      ? String(data.product_category || data.category).slice(0, 80)
      : null;
    const productPrice = typeof data.product_price === 'number' && Number.isFinite(data.product_price)
      ? data.product_price
      : (typeof data.price === 'number' && Number.isFinite(data.price) ? data.price : null);
    const quantity = typeof data.quantity === 'number' && Number.isFinite(data.quantity)
      ? Math.max(1, Math.min(99, Math.floor(data.quantity)))
      : 1;
    const cartTotal = typeof data.cart_total === 'number' && Number.isFinite(data.cart_total)
      ? data.cart_total
      : (typeof data.total === 'number' && Number.isFinite(data.total) ? data.total : null);
    const couponCode = typeof (data.coupon_code || data.coupon) === 'string'
      ? String(data.coupon_code || data.coupon).slice(0, 40)
      : null;

    // 2. Insert into `public.analytics_events` (order_id is strictly server-side only)
    const { error: eventInsertError } = await supabaseAdmin
      .from('analytics_events')
      .insert([
        {
          session_id: activeSessionId,
          visitor_id: cleanVisitorId,
          event_name: eventName,
          path: safePath,
          product_id: productId,
          product_name: productName,
          product_slug: productSlug,
          product_category: productCategory,
          product_price: productPrice,
          quantity,
          cart_total: cartTotal,
          coupon_code: couponCode,
          order_id: null,
          event_data: data,
          created_at: nowIso,
        },
      ]);

    if (eventInsertError) {
      console.error('Error inserting analytics event:', eventInsertError.message);
    }

    // 3. Update Milestone Flags on `analytics_sessions`
    const sessionUpdates: Record<string, any> = {
      last_active_at: nowIso,
      updated_at: nowIso,
    };

    if (eventName === 'view_item') {
      sessionUpdates.viewed_product = true;
    } else if (eventName === 'add_to_cart') {
      sessionUpdates.added_to_cart = true;
      sessionUpdates.viewed_product = true;
      sessionUpdates.is_bounce = false;
    } else if (eventName === 'begin_checkout') {
      sessionUpdates.started_checkout = true;
      sessionUpdates.added_to_cart = true;
      sessionUpdates.is_bounce = false;
    }

    const { error: sessionUpdateError } = await supabaseAdmin
      .from('analytics_sessions')
      .update(sessionUpdates)
      .eq('session_id', activeSessionId);

    if (sessionUpdateError) {
      console.warn('Session milestone update warning:', sessionUpdateError.message);
    }

    if (eventName === 'add_to_cart') {
      incrementDailyMetric({ isCart: true }).catch(() => {});
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Track Event API Error:', error);
    return NextResponse.json({ error: 'Errore interno del server' }, { status: 500 });
  }
}
