import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';
import { stripe } from '@/lib/stripe';
import { LEAD_COOKIE_NAME, verifyLeadAuthToken } from '@/lib/lead-cookie';
import { validateCouponServerSide, getOrCreateStripeCouponId } from '@/lib/coupons';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit('checkout_create', ip, 20, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Troppe richieste di checkout. Riprova tra un minuto.' },
        { status: 429 }
      );
    }

    const body = await request.json();
    const rawItems = Array.isArray(body) ? body : body?.items;

    if (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) {
      return NextResponse.json({ error: 'Carrello non valido o vuoto' }, { status: 400 });
    }

    // 1. Estrai e valida gli ID prodotto + aggrega quantità per ID (chiude bypass stock con ID duplicati)
    const aggregatedQuantities = new Map<string, number>();
    const normalizedRawItems: Array<{ id: string; quantity: number; name?: string; slug?: string }> = [];

    for (const item of rawItems) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id) {
        return NextResponse.json(
          { error: 'Tutti gli articoli nel carrello devono contenere un ID prodotto valido' },
          { status: 400 }
        );
      }
      const quantity = Math.floor(Number(item?.quantity) || 1);
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 99) {
        return NextResponse.json(
          { error: 'Quantità non valida nel carrello' },
          { status: 400 }
        );
      }
      aggregatedQuantities.set(id, (aggregatedQuantities.get(id) || 0) + quantity);
      normalizedRawItems.push({
        id,
        quantity,
        name: typeof item?.name === 'string' ? item.name : undefined,
        slug: typeof item?.slug === 'string' ? item.slug : undefined,
      });
    }

    const uniqueProductIds = Array.from(aggregatedQuantities.keys());

    // 2. Query autoritativa al database Supabase (bypass RLS con supabaseAdmin)
    const { data: dbProducts, error: dbError } = await supabaseAdmin
      .from('products')
      .select('id, name, price, discount_price, stock, is_active, slug, image_primary')
      .in('id', uniqueProductIds);

    if (dbError) {
      console.error('Supabase products fetch error:', dbError);
      return NextResponse.json({ error: 'Errore durante la verifica dei prodotti' }, { status: 500 });
    }

    const productMap = new Map<string, {
      id: string;
      name: string;
      price: number;
      discount_price: number | null;
      stock: number;
      is_active: boolean;
      slug?: string;
      image_primary?: string;
    }>();

    (dbProducts || []).forEach((prod: any) => {
      productMap.set(prod.id, prod);
    });

    // 3. Validazione esistenza, stato attivo, stock AGGREGATO e calcolo autoritativo del prezzo
    const validatedItems = [];
    for (const [productId, totalQty] of aggregatedQuantities.entries()) {
      const dbProduct = productMap.get(productId);

      if (!dbProduct || !dbProduct.is_active) {
        return NextResponse.json(
          { error: 'Uno o più prodotti nel carrello non sono più disponibili.' },
          { status: 400 }
        );
      }

      if (typeof dbProduct.stock === 'number' && dbProduct.stock < totalQty) {
        return NextResponse.json(
          {
            error:
              dbProduct.stock <= 0
                ? `Prodotto momentaneamente esaurito: ${dbProduct.name}`
                : `Disponibilità insufficiente per ${dbProduct.name} (massimo ${dbProduct.stock} pz)`,
          },
          { status: 400 }
        );
      }

      const rawDiscount = dbProduct.discount_price !== null && dbProduct.discount_price !== undefined
        ? Number(dbProduct.discount_price)
        : null;
      const rawPrice = Number(dbProduct.price);

      const unitPrice = (rawDiscount !== null && !isNaN(rawDiscount) && rawDiscount > 0 && rawDiscount < rawPrice)
        ? rawDiscount
        : rawPrice;

      if (isNaN(unitPrice) || unitPrice <= 0) {
        return NextResponse.json(
          { error: `Configurazione prezzo non valida per il prodotto: ${dbProduct.name}` },
          { status: 400 }
        );
      }

      validatedItems.push({
        id: dbProduct.id,
        name: dbProduct.name,
        price: unitPrice,
        quantity: totalQty,
        slug: dbProduct.slug || '',
        image: dbProduct.image_primary || '',
      });
    }

    // 4. Costruzione dei line_items per Stripe con prezzi autoritativi
    const lineItems = validatedItems.map((item) => ({
      price_data: {
        currency: 'eur',
        product_data: {
          name: item.name,
        },
        unit_amount: Math.round(item.price * 100),
      },
      quantity: item.quantity,
    }));

    const requestedOrigin = request.headers.get('origin') || '';
    const allowedOrigins = new Set([
      'https://www.isabelpepe.com',
      'https://isabelpepe.com',
      ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:3000'] : []),
    ]);
    const configuredBase = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.isabelpepe.com').replace(/\/$/, '');
    const origin = allowedOrigins.has(requestedOrigin) ? requestedOrigin : configuredBase;

    const rawEmail = typeof body?.customerEmail === 'string' ? body.customerEmail.trim().toLowerCase() : '';
    const customerEmail = rawEmail && rawEmail.length <= 254 && EMAIL_RE.test(rawEmail) ? rawEmail : '';
    const customerPhone = typeof body?.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 32) : '';
    const couponCode = typeof body?.couponCode === 'string' ? body.couponCode.trim().toUpperCase().slice(0, 40) : '';
    const visitorId = typeof body?.visitorId === 'string' ? body.visitorId.trim().slice(0, 128) : null;
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim().slice(0, 128) : null;
    const consentId = typeof body?.consentId === 'string' ? body.consentId.trim().slice(0, 128) : null;

    // 5. Calcolo autoritativo del totale per il database e carrelli abbandonati
    const totalAmount = Number(
      validatedItems.reduce((acc: number, item) => acc + item.price * item.quantity, 0).toFixed(2)
    );

    // Controlliamo il consenso marketing lato server
    let marketingConsent = false;
    if (consentId) {
      const { data: consentRecord } = await supabaseAdmin
        .from('cookie_consents')
        .select('marketing')
        .eq('consent_id', consentId)
        .maybeSingle();
      marketingConsent = Boolean(consentRecord?.marketing);
    }

    // Leggiamo cookie lead verificato / utente autenticato
    const cookieStore = await cookies();
    const leadCookie = verifyLeadAuthToken(cookieStore.get(LEAD_COOKIE_NAME)?.value);
    let authenticatedEmail: string | null = null;
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.email) authenticatedEmail = user.email.toLowerCase().trim();
    } catch {
      // Non-fatal
    }

    // Salviamo o aggiorniamo il carrello abbandonato con dati autoritativi (preservando recovery_sent)
    let abandonedCartId = null;
    if (customerEmail) {
      const { data: existingCart } = await supabaseAdmin
        .from('abandoned_carts')
        .select('id, status')
        .eq('email', customerEmail)
        .maybeSingle();

      const nextStatus = existingCart?.status === 'recovery_sent' ? 'recovery_sent' : 'abandoned';

      const { data: cartData, error: cartError } = await supabaseAdmin
        .from('abandoned_carts')
        .upsert([{
          email: customerEmail,
          phone: customerPhone,
          cart_items: validatedItems,
          total_amount: totalAmount,
          status: nextStatus,
          visitor_id: visitorId,
          consent_id: consentId,
          marketing_consent: marketingConsent,
          last_active_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }], { onConflict: 'email' })
        .select('id')
        .single();

      if (!cartError && cartData) {
        abandonedCartId = cartData.id;
      }
    }

    // Gestione Sconti (Coupon autoritativi da DB + riutilizzo idempotente Stripe Coupon)
    let discounts: Array<{ coupon: string }> | undefined = undefined;
    let appliedCouponCode = '';
    if (couponCode) {
      const couponCheck = await validateCouponServerSide({
        code: couponCode,
        email: customerEmail || null,
        leadCookie,
        authenticatedEmail,
        orderSubtotal: totalAmount,
      });

      if (!couponCheck.valid) {
        return NextResponse.json(
          { error: couponCheck.error || 'Codice sconto non valido o scaduto' },
          { status: couponCheck.status === 404 ? 400 : couponCheck.status }
        );
      }

      const stripeCouponId = await getOrCreateStripeCouponId(couponCheck.coupon);
      discounts = [{ coupon: stripeCouponId }];
      appliedCouponCode = couponCheck.coupon.code;
    }

    const tracking = body?.tracking || {};
    const effectiveMarketingConsent = Boolean(marketingConsent);

    const compactCartItems = validatedItems.map((i) => ({
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      price: i.price,
      slug: i.slug,
    }));
    const serializedCartItems = JSON.stringify(compactCartItems);
    const cartItemsMeta = serializedCartItems.length <= 490 ? serializedCartItems : '';

    // 6. Creazione della sessione Stripe Checkout
    const session = await stripe.checkout.sessions.create({
      line_items: lineItems,
      mode: 'payment',
      customer_email: customerEmail || undefined,
      shipping_address_collection: {
        allowed_countries: ['IT', 'SM', 'VA'],
      },
      phone_number_collection: {
        enabled: true,
      },
      discounts,
      metadata: {
        abandoned_cart_id: abandonedCartId || '',
        visitor_id: visitorId || '',
        session_id: sessionId || '',
        consent_id: consentId || '',
        applied_coupon: appliedCouponCode,
        marketing_consent: effectiveMarketingConsent ? 'true' : 'false',
        fbp: String(tracking.fbp || '').slice(0, 200),
        fbc: String(tracking.fbc || '').slice(0, 200),
        checkout_event_id: String(tracking.event_id || '').slice(0, 120),
        client_user_agent: String(tracking.client_user_agent || request.headers.get('user-agent') || '').slice(0, 450),
        ...(cartItemsMeta ? { cart_items: cartItemsMeta } : {}),
      },
      success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/`,
    });

    return NextResponse.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('Stripe checkout error:', error);
    return NextResponse.json(
      { error: 'Impossibile avviare la sessione di pagamento. Riprova tra qualche istante.' },
      { status: 500 }
    );
  }
}
