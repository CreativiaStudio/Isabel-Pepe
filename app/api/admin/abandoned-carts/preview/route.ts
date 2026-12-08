import { NextResponse } from 'next/server';
import { verifyAdminAuth } from '@/lib/auth-guard';
import { supabaseAdmin } from '@/lib/supabase';
import { buildAbandonedCartEmailHtml } from '@/lib/email';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authorized) return auth.response;

  const { data: eclipse } = await supabaseAdmin
    .from('products')
    .select('id, name, slug, price, image_primary')
    .eq('slug', 'collana-eclipse')
    .maybeSingle();

  const sampleItems = eclipse
    ? [
        {
          id: eclipse.id,
          name: eclipse.name,
          slug: eclipse.slug,
          price: Number(eclipse.price || 260),
          quantity: 1,
          image: eclipse.image_primary,
        },
      ]
    : [
        {
          name: 'Collana Éclipse',
          slug: 'collana-eclipse',
          price: 260,
          quantity: 1,
          image: 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/products/isabel-pepe-collana-clipse-slot2.webp',
        },
      ];

  const html = buildAbandonedCartEmailHtml({
    customerName: 'Elena',
    items: sampleItems,
    couponCode: 'NATALE30',
    assetBaseUrl: new URL(req.url).origin,
  });

  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
