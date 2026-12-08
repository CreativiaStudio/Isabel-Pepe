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

function sanitizeBrandFeedCopy(str: string): string {
  return String(str)
    .replace(/alta gioielleria/gi, 'gioielleria demi-fine')
    .replace(/haute joaillerie/gi, 'Isabel Pepe demi-fine')
    .replace(/\b(?:in|di)\s+velluto\b/gi, 'rigido luxury')
    .replace(/\bvelluto\b/gi, 'cofanetto rigido luxury');
}

export async function GET() {
  try {
    const { data: products, error } = await supabaseAdmin
      .from('products')
      .select(
        'id, name, slug, sku, description, seo_description, price, discount_price, stock, is_active, category, materials, plating, gemstone, image_primary, image_secondary, gallery'
      )
      .eq('is_active', true)
      .gt('stock', 0)
      .order('stock', { ascending: false });

    if (error) {
      console.error('Merchant feed Supabase error:', error);
      return NextResponse.json({ error: 'Failed to generate feed' }, { status: 500 });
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

        const itemId = p.id;
        const mpnCode = p.sku || p.id;
        const productUrl = `${BASE_URL}/prodotto/${p.slug}`;
        const primaryImage = p.image_primary || p.image_secondary || '';
        const galleryArr: string[] = Array.isArray(p.gallery) ? p.gallery : [];
        const additionalImages = Array.from(
          new Set([p.image_secondary, ...galleryArr].filter((u) => u && u !== primaryImage))
        ).slice(0, 10);

        const rawDescription = sanitizeBrandFeedCopy(
          p.seo_description ||
            p.description ||
            `${p.name} — Gioiello Isabel Pepe demi-fine in Argento Sterling 925 nichel-free con cofanetto regalo rigido luxury e certificato di autenticità.`
        );

        const highlights: string[] = [
          '100% Argento Sterling 925 Nichel-Free (Standard REACH UE)',
          p.plating && p.plating !== 'Nessuna'
            ? `Finitura ${p.plating} con Nano-Sigillo E-Coating`
            : 'Finitura protettiva Nano-Sigillo E-Coating',
          p.gemstone && p.gemstone !== 'Nessuna'
            ? `Gemme: ${p.gemstone}`
            : 'Lavorazione artigianale di alta precisione',
          'Cofanetto regalo rigido luxury e Certificato di Autenticità inclusi',
          '5% devoluto alla salvaguardia e cura degli animali',
        ];

        const additionalImgXml = additionalImages
          .map((img) => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`)
          .join('\n');

        const highlightsXml = highlights
          .map((h) => `      <g:product_highlight>${escapeXml(h)}</g:product_highlight>`)
          .join('\n');

        return `    <item>
      <g:id>${escapeXml(itemId)}</g:id>
      <g:title>${escapeXml(p.name)}</g:title>
      <g:description>${escapeXml(rawDescription)}</g:description>
      <g:link>${escapeXml(productUrl)}</g:link>
      <g:image_link>${escapeXml(primaryImage)}</g:image_link>
${additionalImgXml ? additionalImgXml + '\n' : ''}      <g:availability>in_stock</g:availability>
      <g:price>${regularPrice.toFixed(2)} EUR</g:price>
${hasSale ? `      <g:sale_price>${rawDiscount.toFixed(2)} EUR</g:sale_price>\n` : ''}      <g:brand>Isabel Pepe</g:brand>
      <g:condition>new</g:condition>
      <g:identifier_exists>false</g:identifier_exists>
      <g:google_product_category>188</g:google_product_category>
      <g:product_type>${escapeXml(`Gioielli > ${p.category || 'Collezioni'}`)}</g:product_type>
      <g:mpn>${escapeXml(mpnCode)}</g:mpn>
      <g:gender>female</g:gender>
      <g:age_group>adult</g:age_group>
      <g:shipping>
        <g:country>IT</g:country>
        <g:service>Spedizione Express 48h</g:service>
        <g:price>0.00 EUR</g:price>
      </g:shipping>
${highlightsXml}
    </item>`;
      })
      .filter(Boolean)
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>Isabel Pepe — Catalogo Gioielli Demi-Fine</title>
    <link>${escapeXml(BASE_URL)}</link>
    <description>Feed prodotti ufficiale Google Merchant Center per Isabel Pepe (Argento 925, Oro 18K, Moissanite GRA, Perle Naturali).</description>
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
    console.error('Merchant feed error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
