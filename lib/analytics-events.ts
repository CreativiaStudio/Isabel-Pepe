// =========================================================================
// ISABEL PEPE LUXURY E-COMMERCE - FIRST-PARTY EVENT TRACKING HELPER
// File: lib/analytics-events.ts
// =========================================================================

import { getOrCreateVisitorId, getOrCreateSessionId, STORAGE_KEYS } from '@/lib/session';
import { hasAnalyticsConsent, hasMarketingConsent } from '@/lib/tracking';

export interface AnalyticsEventParams {
  product_id?: string | null;
  product_name?: string | null;
  product_slug?: string | null;
  product_category?: string | null;
  product_price?: number | null;
  price?: number | null;
  quantity?: number;
  cart_total?: number | null;
  coupon_code?: string | null;
  order_id?: string | null;
  revenue?: number | null;
  items_count?: number;
  [key: string]: any;
}

/**
 * Dispatches a client-side first-party analytics event to `/api/track/event`
 */
export async function trackAnalyticsEvent(
  eventName:
    | 'view_item'
    | 'add_to_cart'
    | 'remove_from_cart'
    | 'view_cart'
    | 'begin_checkout'
    | 'apply_coupon'
    | 'purchase'
    | string,
  eventData?: AnalyticsEventParams
): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if (localStorage.getItem(STORAGE_KEYS.ADMIN_IGNORE) === '1') return;
  } catch {
    // ignore storage errors
  }

  try {
    // First-party analytics event persistence strictly requires GDPR analytics consent.
    // `purchase` is recorded authoritatively server-side by Stripe webhook/confirm, so skip client POST.
    if (hasAnalyticsConsent() && eventName !== 'purchase') {
      const visitorId = getOrCreateVisitorId();
      const { sessionId } = getOrCreateSessionId();
      const consentId = localStorage.getItem(STORAGE_KEYS.CONSENT_ID) || null;
      const path = window.location.pathname + window.location.search;

      const payload = {
        eventName,
        eventData: eventData || {},
        visitorId,
        sessionId,
        consentId,
        path,
      };

      // Use keepalive fetch to ensure requests complete even during quick page transitions
      await fetch('/api/track/event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch((err) => {
        if (process.env.NODE_ENV === 'development') {
          console.warn('Analytics event tracking error:', err);
        }
      });
    }

    // Dispatch to TikTok Pixel only when marketing consent is granted
    if (typeof window !== 'undefined' && (window as any).ttq && hasMarketingConsent()) {
      try {
        const ttq = (window as any).ttq;
        if (eventName === 'view_item') {
          ttq.track('ViewContent', {
            contents: [{
              content_id: eventData?.product_id || eventData?.product_slug,
              content_type: 'product',
              content_name: eventData?.product_name,
              price: eventData?.product_price || eventData?.price,
              quantity: 1,
            }],
            value: eventData?.product_price || eventData?.price || 0,
            currency: 'EUR',
          });
        } else if (eventName === 'add_to_cart') {
          ttq.track('AddToCart', {
            contents: [{
              content_id: eventData?.product_id || eventData?.product_slug,
              content_type: 'product',
              content_name: eventData?.product_name,
              price: eventData?.product_price || eventData?.price,
              quantity: eventData?.quantity || 1,
            }],
            value: (eventData?.product_price || eventData?.price || 0) * (eventData?.quantity || 1),
            currency: 'EUR',
          });
        } else if (eventName === 'begin_checkout') {
          ttq.track('InitiateCheckout', {
            value: eventData?.cart_total || 0,
            currency: 'EUR',
          });
        } else if (eventName === 'purchase') {
          ttq.track('CompletePayment', {
            value: eventData?.revenue || eventData?.cart_total || 0,
            currency: 'EUR',
          });
        }
      } catch (ttErr) {
        if (process.env.NODE_ENV === 'development') {
          console.warn('TikTok Pixel dispatch error:', ttErr);
        }
      }
    }
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Failed to dispatch analytics event:', error);
    }
  }
}

/**
 * Convenience helper for `add_to_cart` events
 */
export function trackAddToCart(params: {
  product_id: string;
  product_name: string;
  product_slug?: string;
  product_category?: string;
  price: number;
  quantity?: number;
}): void {
  trackAnalyticsEvent('add_to_cart', {
    product_id: params.product_id,
    product_name: params.product_name,
    product_slug: params.product_slug,
    product_category: params.product_category,
    product_price: params.price,
    quantity: params.quantity || 1,
  });
}

/**
 * Convenience helper for `begin_checkout` events
 */
export function trackBeginCheckout(params: {
  cart_total: number;
  items_count: number;
  coupon_code?: string;
}): void {
  trackAnalyticsEvent('begin_checkout', {
    cart_total: params.cart_total,
    items_count: params.items_count,
    coupon_code: params.coupon_code,
  });
}
