'use client';

const CONSENT_STORAGE_KEY = 'isabel_pepe_cookie_consent';
const ATTR_SESSION_KEY = 'isabel_attribution_session';
const ATTR_COOKIE_NAME = 'ip_first_touch';
const PROD_META_HOSTS = new Set(['www.isabelpepe.com', 'isabelpepe.com']);

export function isProductionMetaHost(): boolean {
  if (typeof window === 'undefined') return false;
  return PROD_META_HOSTS.has(window.location.hostname.toLowerCase());
}

/**
 * Invokes Meta Pixel `fbq` safely on production hosts, waiting up to 6s
 * if Next.js `<Script strategy="afterInteractive">` has not attached `window.fbq` yet.
 */
export function callFbqSafe(
  method: 'track' | 'trackCustom' | 'consent',
  ...args: any[]
): void {
  if (typeof window === 'undefined' || !isProductionMetaHost()) return;

  const invoke = (): boolean => {
    const w = window as any;
    if (typeof w.fbq !== 'function') return false;
    try {
      if (method !== 'consent' && hasMarketingConsent()) {
        w.fbq('consent', 'grant');
      }
      w.fbq(method, ...args);
      return true;
    } catch {
      return true;
    }
  };

  if (invoke()) return;

  let elapsed = 0;
  const intervalMs = 100;
  const maxWaitMs = 6000;
  const timer = window.setInterval(() => {
    elapsed += intervalMs;
    if (invoke() || elapsed >= maxWaitMs) {
      window.clearInterval(timer);
    }
  }, intervalMs);
}

export interface ConsentCategories {
  essential: boolean;
  functional: boolean;
  analytics: boolean;
  marketing: boolean;
}

export interface StoredConsent {
  consentId?: string;
  visitorId?: string;
  categories?: ConsentCategories;
  consentType?: string;
  timestamp?: string;
  version?: string;
}

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

function setFirstPartyCookie(name: string, value: string, days = 90) {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax${secure}`;
}

export function getStoredConsent(): StoredConsent | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasMarketingConsent(): boolean {
  return Boolean(getStoredConsent()?.categories?.marketing);
}

export function hasAnalyticsConsent(): boolean {
  return Boolean(getStoredConsent()?.categories?.analytics);
}

export function generateEventId(eventName: string, orderId?: string | null): string {
  if (eventName === 'purchase' && orderId) {
    return `purchase_${orderId}`;
  }
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${eventName}_${uuid}`;
}

export function captureAttributionParams() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const keys = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
      'utm_term',
      'gclid',
      'gbraid',
      'wbraid',
      'fbclid',
      'ttclid',
    ];

    const captured: Record<string, string> = {};
    for (const k of keys) {
      const val = params.get(k);
      if (val) captured[k] = val;
    }

    const existingSessionRaw = sessionStorage.getItem(ATTR_SESSION_KEY);
    const existingSession = existingSessionRaw ? JSON.parse(existingSessionRaw) : {};

    const merged = {
      ...existingSession,
      ...captured,
      landing_page: existingSession.landing_page || window.location.href,
      referrer: existingSession.referrer || document.referrer || '',
    };

    // Pre-consent: sessionStorage only
    sessionStorage.setItem(ATTR_SESSION_KEY, JSON.stringify(merged));

    // Only write persistent first-party cookies when marketing consent is granted
    if (hasMarketingConsent()) {
      if (!getCookie(ATTR_COOKIE_NAME)) {
        setFirstPartyCookie(ATTR_COOKIE_NAME, JSON.stringify(merged), 90);
      }
      if (captured.fbclid && !getCookie('_fbc')) {
        setFirstPartyCookie('_fbc', `fb.1.${Date.now()}.${captured.fbclid}`, 90);
      }
    }

    return merged;
  } catch {
    return null;
  }
}

export function getMetaCookies(): { fbp: string | null; fbc: string | null } {
  if (typeof window === 'undefined') return { fbp: null, fbc: null };
  let fbp = getCookie('_fbp');
  let fbc = getCookie('_fbc');

  if (!fbc) {
    try {
      const sess = JSON.parse(sessionStorage.getItem(ATTR_SESSION_KEY) || '{}');
      if (sess.fbclid) {
        fbc = `fb.1.${Date.now()}.${sess.fbclid}`;
        if (hasMarketingConsent()) {
          setFirstPartyCookie('_fbc', fbc, 90);
        }
      }
    } catch {
      // ignore
    }
  }

  return { fbp, fbc };
}

export interface EcommerceTrackItem {
  id: string;
  name: string;
  price: number;
  quantity?: number;
  category?: string;
  slug?: string;
}

export interface EcommerceEventPayload {
  currency?: string;
  value?: number;
  orderId?: string;
  coupon?: string;
  items?: EcommerceTrackItem[];
  customerEmail?: string | null;
  customerPhone?: string | null;
  metaOnly?: boolean;
}

function postMetaCapiFromClient(payload: {
  eventName: string;
  eventId: string;
  eventSourceUrl: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  customData?: Record<string, any>;
}): void {
  if (typeof window === 'undefined' || !hasMarketingConsent() || !isProductionMetaHost()) return;
  const { fbp, fbc } = getMetaCookies();
  const visitorId = localStorage.getItem('isabel_visitor_id');
  const consentId = getStoredConsent()?.consentId || localStorage.getItem('isabel_consent_id');
  if (!consentId) return;
  fetch('/api/tracking/meta-capi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      eventName: payload.eventName,
      eventId: payload.eventId,
      eventSourceUrl: payload.eventSourceUrl,
      marketingConsent: true,
      consentId,
      userData: {
        email: payload.customerEmail || localStorage.getItem('isabel_customer_email'),
        phone: payload.customerPhone || localStorage.getItem('isabel_customer_phone'),
        fbp,
        fbc,
        externalId: visitorId,
      },
      customData: payload.customData,
    }),
  }).catch(() => {});
}

const META_EVENT_MAP: Record<string, string> = {
  view_item: 'ViewContent',
  view_item_list: 'ViewCategory',
  add_to_wishlist: 'AddToWishlist',
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};

const META_STANDARD_EVENTS = new Set([
  'PageView',
  'ViewContent',
  'AddToWishlist',
  'AddToCart',
  'InitiateCheckout',
  'Purchase',
  'Search',
  'Lead',
]);

export function trackPageView(pathUrl?: string, options?: { metaOnly?: boolean }): string {
  if (typeof window === 'undefined') return '';
  const targetUrl = pathUrl || window.location.href;
  const now = Date.now();
  const eventId = generateEventId('pageview');

  if (!options?.metaOnly) {
    const gaDedupKey = `ip_ga4_pv_last_${targetUrl}`;
    const lastGaTs = Number(sessionStorage.getItem(gaDedupKey) || 0);
    if (!lastGaTs || now - lastGaTs >= 1500) {
      sessionStorage.setItem(gaDedupKey, String(now));
      const w = window as any;
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({
        event: 'page_view',
        event_id: eventId,
        page_location: targetUrl,
        page_path: window.location.pathname + window.location.search,
      });
    }
  }

  if (hasMarketingConsent() && isProductionMetaHost()) {
    const metaDedupKey = `ip_meta_pv_last_${targetUrl}`;
    const lastMetaTs = Number(sessionStorage.getItem(metaDedupKey) || 0);
    if (!lastMetaTs || now - lastMetaTs >= 1500) {
      sessionStorage.setItem(metaDedupKey, String(now));
      (window as any).__ipMetaPageViewSent = true;
      callFbqSafe('track', 'PageView', {}, { eventID: eventId });
      postMetaCapiFromClient({
        eventName: 'PageView',
        eventId,
        eventSourceUrl: targetUrl,
      });
    }
  }

  return eventId;
}

export function trackEcommerceEvent(
  eventName: 'view_item' | 'view_item_list' | 'add_to_wishlist' | 'add_to_cart' | 'begin_checkout' | 'purchase',
  payload: EcommerceEventPayload = {}
): string {
  if (typeof window === 'undefined') return '';

  const eventId = generateEventId(eventName, payload.orderId);

  // Deduplicate client purchase event on reload of /success
  if (eventName === 'purchase' && payload.orderId) {
    const dedupKey = `ip_tracked_purchase_${payload.orderId}`;
    if (sessionStorage.getItem(dedupKey)) {
      return eventId;
    }
    sessionStorage.setItem(dedupKey, '1');
  }

  const items = (payload.items || []).map((item) => ({
    item_id: item.id,
    item_name: item.name,
    item_category: item.category || 'Gioielli',
    price: Number(item.price || 0),
    quantity: Number(item.quantity || 1),
  }));

  const value =
    typeof payload.value === 'number'
      ? Number(payload.value.toFixed(2))
      : Number(items.reduce((acc, it) => acc + it.price * it.quantity, 0).toFixed(2));

  const currency = payload.currency || 'EUR';

  // 1. GA4 / GTM DataLayer (always safe with Consent Mode v2)
  if (!payload.metaOnly) {
    const w = window as any;
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({ ecommerce: null });
    w.dataLayer.push({
      event: eventName,
      event_id: eventId,
      ecommerce: {
        currency,
        value,
        transaction_id: payload.orderId || undefined,
        coupon: payload.coupon || undefined,
        items,
      },
    });
  }

  // 2. Meta Pixel + Meta CAPI (STRICTLY only with explicit marketing consent on production hosts)
  if (hasMarketingConsent() && isProductionMetaHost()) {
    const metaEventName = META_EVENT_MAP[eventName];
    const contentIds = items.map((i) => i.item_id);
    const metaParams: Record<string, any> = {
      currency,
      value,
      content_type: 'product',
      content_ids: contentIds,
      contents: items.map((i) => ({
        id: i.item_id,
        quantity: i.quantity,
        item_price: i.price,
      })),
      num_items: items.reduce((acc, i) => acc + i.quantity, 0) || 1,
    };
    if (items[0]?.item_name) metaParams.content_name = items[0].item_name;
    if (items[0]?.item_category) metaParams.content_category = items[0].item_category;
    if (payload.orderId) metaParams.order_id = payload.orderId;

    if (metaEventName) {
      const method = META_STANDARD_EVENTS.has(metaEventName) ? 'track' : 'trackCustom';
      callFbqSafe(method, metaEventName, metaParams, { eventID: eventId });
    }

    // For purchase, server webhook/confirm already sends authoritative CAPI;
    // for view_item / add_to_cart / begin_checkout send browser-triggered CAPI with same event_id
    if (metaEventName && eventName !== 'purchase') {
      postMetaCapiFromClient({
        eventName: metaEventName,
        eventId,
        eventSourceUrl: window.location.href,
        customerEmail: payload.customerEmail,
        customerPhone: payload.customerPhone,
        customData: metaParams,
      });
    }
  }

  return eventId;
}
