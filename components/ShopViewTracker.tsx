'use client';

import { useEffect, useRef } from 'react';
import { trackEcommerceEvent } from '@/lib/tracking';

interface ShopViewTrackerProps {
  category?: string;
  products: Array<{
    id: string;
    name: string;
    price: number;
    discount_price?: number | null;
    category?: string;
    slug?: string;
  }>;
}

export default function ShopViewTracker({ category, products }: ShopViewTrackerProps) {
  const lastTrackedKey = useRef<string>('');

  useEffect(() => {
    const key = `${category || 'all'}_${products.length}`;
    if (lastTrackedKey.current === key || products.length === 0) return;
    lastTrackedKey.current = key;

    trackEcommerceEvent('view_item_list', {
      items: products.slice(0, 12).map((p) => ({
        id: p.id,
        name: p.name,
        price: Number(p.discount_price && p.discount_price > 0 ? p.discount_price : p.price),
        quantity: 1,
        category: p.category || category || 'Collezioni',
        slug: p.slug,
      })),
    });
  }, [category, products]);

  return null;
}
