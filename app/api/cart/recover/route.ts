import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { attachLeadAuthCookie } from '@/lib/lead-cookie';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const RECOVERY_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export async function GET(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('cart_recover', ip, 20, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Troppe richieste. Riprova tra poco.' }, { status: 429 });
    }

    const { searchParams } = new URL(req.url);
    const token = searchParams.get('token')?.trim();

    if (!token || !TOKEN_RE.test(token)) {
      return NextResponse.json({ error: 'Token non valido' }, { status: 400 });
    }

    const { data: cart, error } = await supabaseAdmin
      .from('abandoned_carts')
      .select('id, email, phone, cart_items, status, visitor_id, crm_synced_at, updated_at, created_at')
      .eq('recovery_token', token)
      .maybeSingle();

    if (error || !cart) {
      return NextResponse.json({ error: 'Carrello non trovato' }, { status: 404 });
    }

    if (cart.status === 'recovered') {
      return NextResponse.json({ error: 'Ordine già completato per questo carrello' }, { status: 410 });
    }

    // Enforce expiry window on recovery links (14 days from email send / last update)
    const refTimestamp = cart.crm_synced_at || cart.updated_at || cart.created_at;
    if (refTimestamp) {
      const refMs = new Date(refTimestamp).getTime();
      if (!Number.isNaN(refMs) && Date.now() - refMs > RECOVERY_TTL_MS) {
        return NextResponse.json({ error: 'Link di recupero scaduto' }, { status: 410 });
      }
    }

    // Registra l'atterraggio sul sito tramite link di recupero email (non blocca mai la risposta)
    if (cart.email) {
      await supabaseAdmin
        .from('analytics_events')
        .insert([
          {
            session_id: `email_recover_${cart.id}`,
            visitor_id: cart.visitor_id || `vid_${cart.id}`,
            event_name: 'recovery_link_landed',
            path: '/shop',
            coupon_code: 'NATALE30',
            event_data: {
              abandoned_cart_id: cart.id,
              cart_id: cart.id,
              email: cart.email.toLowerCase().trim(),
              email_type: 'abandoned_cart_7h',
              source: 'recovery_landing',
            },
            created_at: new Date().toISOString(),
          },
        ])
        .then(undefined, () => {});
    }

    let customerName = '';
    if (cart.email) {
      const { data: contact } = await supabaseAdmin
        .from('crm_contacts')
        .select('first_name, last_name')
        .eq('email', cart.email.toLowerCase().trim())
        .maybeSingle();
      if (contact) {
        customerName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim();
      }
    }

    const items = Array.isArray(cart.cart_items) ? cart.cart_items : [];
    const productIds = items.map((it: any) => it?.id).filter(Boolean);

    // Hydrate live stock & authoritative prices from products table
    let hydratedItems: any[] = [];
    if (productIds.length > 0) {
      const { data: dbProducts } = await supabaseAdmin
        .from('products')
        .select('id, name, price, discount_price, stock, image_primary, is_active')
        .in('id', productIds);

      if (dbProducts && dbProducts.length > 0) {
        const map = new Map(dbProducts.map((p: any) => [p.id, p]));
        hydratedItems = items
          .map((it: any) => {
            const prod = map.get(it.id);
            if (!prod || !prod.is_active || (typeof prod.stock === 'number' && prod.stock <= 0)) return null;
            const unitPrice =
              prod.discount_price && Number(prod.discount_price) > 0 && Number(prod.discount_price) < Number(prod.price)
                ? Number(prod.discount_price)
                : Number(prod.price);
            return {
              id: prod.id,
              name: prod.name,
              price: unitPrice,
              image: prod.image_primary || '',
              quantity: Math.min(Math.max(1, Number(it.quantity || 1)), Number(prod.stock || 1)),
              stock: Number(prod.stock || 1),
            };
          })
          .filter(Boolean);
      }
    }

    const res = NextResponse.json({
      success: true,
      name: customerName,
      email: cart.email,
      phone: cart.phone || '',
      items: hydratedItems,
      couponCode: 'NATALE30',
    });
    if (cart.email) {
      // Proof-of-possession via secret recovery_token -> issue verified lead cookie with recoveryCoupon
      attachLeadAuthCookie(res, cart.visitor_id || cart.email, cart.email, {
        verified: true,
        name: customerName || null,
        phone: cart.phone || null,
        recoveryCoupon: 'NATALE30',
      });
    }
    return res;
  } catch (err) {
    console.error('Cart recover error:', err);
    return NextResponse.json({ error: 'Errore nel recupero del carrello' }, { status: 500 });
  }
}
