'use client';

import { useEffect, useRef } from 'react';
import { trackAnalyticsEvent } from '@/lib/analytics-events';
import { hasMarketingConsent, trackEcommerceEvent } from '@/lib/tracking';

interface ProductViewTrackerProps {
  product: {
    id: string;
    name: string;
    slug?: string;
    category?: string;
    price: number;
    discount_price?: number | null;
  };
}

export default function ProductViewTracker({ product }: ProductViewTrackerProps) {
  const firedRef = useRef<string | null>(null);
  const metaViewFiredRef = useRef(false);

  useEffect(() => {
    if (!product?.id) return;

    const effectivePrice =
      product.discount_price && product.discount_price > 0 && product.discount_price < product.price
        ? Number(product.discount_price)
        : Number(product.price);

    const itemPayload = {
      value: effectivePrice,
      items: [
        {
          id: product.id,
          name: product.name,
          price: effectivePrice,
          quantity: 1,
          category: product.category,
          slug: product.slug,
        },
      ],
    };

    if (firedRef.current !== product.id) {
      firedRef.current = product.id;
      metaViewFiredRef.current = hasMarketingConsent();

      trackAnalyticsEvent('view_item', {
        product_id: product.id,
        product_name: product.name,
        product_slug: product.slug || null,
        product_category: product.category || null,
        price: effectivePrice,
      });

      trackEcommerceEvent('view_item', itemPayload);
    }

    const onConsentUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail?.categories?.marketing && !metaViewFiredRef.current) {
        metaViewFiredRef.current = true;
        trackEcommerceEvent('view_item', { ...itemPayload, metaOnly: true });
      }
    };

    window.addEventListener('isabel_cookie_consent', onConsentUpdate);
    return () => window.removeEventListener('isabel_cookie_consent', onConsentUpdate);
  }, [product]);

  return null;
}
