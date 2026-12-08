import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { BASE_URL } from '@/lib/schema';

export const dynamic = 'force-dynamic';

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeMetaCopy(str: string): string {
  return String(str)
    .replace(/alta gioielleria/gi, 'gioielleria demi-fine')
    .replace(/haute joaillerie/gi, 'Isabel Pepe demi-fine')
    .replace(/\b(?:in|di)\s+velluto\b/gi, 'rigido luxury')
    .replace(/\bvelluto\b/gi, 'cofanetto rigido luxury');
}

/**
 * Meta Commerce Manager Scheduled Product Feed (XML RSS 2.0)
 * Synchronizes <g:id> with exact Supabase product UUID so Meta Pixel & CAPI
 * `content_ids` match 100% for Advantage+ Catalog / Dynamic Product Ads.
 */
export async function GET() {
  try {
    const { data: products, error } = await supabaseAdmin
      .from('products')
      .select(
        'id, name, slug, sku, description, seo_description, price, discount_price, stock, is_active, category, image_primary, image_secondary, gallery'
      )
      .eq('is_active', true)
      .gt('stock', 0)
      .order('stock', { ascending: false });

    if (error) {
      console.error('Meta catalog feed Supabase error:', error);
      return NextResponse.json({ error: 'Failed to generate meta catalog feed' }, { status: 500 });
    }

    const itemsXml = (products || [])
      .map((p: any) => {
        const regularPrice = Number(p.price || 0);
        if (!regularPrice || regularPrice <= 0 || !p.slug) return '';

        const rawDiscount =
          p.discount_price !== null && p.discount_price !== undefined
            ? Number(p.discount_price)
            : 0;
        const hasSale = rawDiscount > 0 && rawDiscount < regularPrice;

        const productUrl = `${BASE_URL}/prodotto/${p.slug}`;
        const primaryImage = p.image_primary || p.image_secondary || '';
        const galleryArr: string[] = Array.isArray(p.gallery) ? p.gallery : [];
        const additionalImages = Array.from(
          new Set([p.image_secondary, ...galleryArr].filter((u) => u && u !== primaryImage))
        ).slice(0, 10);

        const description = sanitizeMetaCopy(
          p.seo_description ||
            p.description ||
            `${p.name} — Gioiello Isabel Pepe demi-fine in Argento Sterling 925 nichel-free con cofanetto regalo rigido luxury.`
        );

        const additionalImgXml = additionalImages
          .map((img) => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`)
          .join('\n');

        return `    <item>
      <g:id>${escapeXml(p.id)}</g:id>
      <g:item_group_id>${escapeXml(p.sku || p.id)}</g:item_group_id>
      <g:title>${escapeXml(p.name)}</g:title>
      <g:description>${escapeXml(description)}</g:description>
      <g:link>${escapeXml(productUrl)}</g:link>
      <g:image_link>${escapeXml(primaryImage)}</g:image_link>
${additionalImgXml ? additionalImgXml + '\n' : ''}      <g:availability>in stock</g:availability>
      <g:inventory>${Math.max(1, Number(p.stock || 1))}</g:inventory>
      <g:condition>new</g:condition>
      <g:price>${regularPrice.toFixed(2)} EUR</g:price>
${hasSale ? `      <g:sale_price>${rawDiscount.toFixed(2)} EUR</g:sale_price>\n` : ''}      <g:brand>Isabel Pepe</g:brand>
      <g:google_product_category>188</g:google_product_category>
      <g:product_type>${escapeXml(`Gioielli Demi-Fine > ${p.category || 'Collezioni'}`)}</g:product_type>
      <g:custom_label_0>${Number(p.stock || 0) >= 4 ? 'Hero Natale' : 'Collezione'}</g:custom_label_0>
      <g:custom_label_1>${escapeXml(p.category || 'Gioielli')}</g:custom_label_1>
    </item>`;
      })
      .filter(Boolean)
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>Isabel Pepe — Catalogo Ufficiale Meta Commerce</title>
    <link>${escapeXml(BASE_URL)}</link>
    <description>Catalogo prodotti ufficiale Isabel Pepe demi-fine sincronizzato in tempo reale con stock e prezzi di isabelpepe.com.</description>
${itemsXml}
  </channel>
</rss>`;

    return new NextResponse(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (err: any) {
    console.error('Meta catalog feed error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
