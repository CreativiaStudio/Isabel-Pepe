import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';
import { attachLeadAuthCookie, LEAD_COOKIE_NAME, verifyLeadAuthToken } from '@/lib/lead-cookie';
import { shouldIgnoreServerTracking } from '@/lib/internal-visitors';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('cart_sync', ip, 40, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Troppe richieste. Riprova tra poco.' }, { status: 429 });
    }

    const body = await req.json();
    const { items, customerEmail, customerPhone, customerName, visitorId, consentId } = body || {};

    if (!visitorId && !customerEmail) {
      return NextResponse.json({ error: 'visitorId or email required' }, { status: 400 });
    }

    const cleanVisitorId = typeof visitorId === 'string' ? visitorId.trim().slice(0, 128) : null;
    const cleanConsentId = typeof consentId === 'string' ? consentId.trim().slice(0, 128) : null;
    const cleanPhone = typeof customerPhone === 'string' ? customerPhone.trim().slice(0, 32) : '';

    if (customerEmail && (typeof customerEmail !== 'string' || customerEmail.trim().length > 254 || !EMAIL_RE.test(customerEmail.trim()))) {
      return NextResponse.json({ error: 'Email non valida' }, { status: 400 });
    }

    const cleanName = typeof customerName === 'string' ? customerName.trim().slice(0, 120) : '';
    const nameParts = cleanName ? cleanName.split(/\s+/) : [];
    const firstName = nameParts[0] || null;
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : null;

    const rawItems = Array.isArray(items) ? items.slice(0, 50) : [];

    // 0. Ignora silenziosamente (HTTP 200) bot di revisione Meta, lead test e dispositivi interni
    const filterResult = await shouldIgnoreServerTracking(req.headers, {
      path: '/cart',
      visitorId: cleanVisitorId || undefined,
      email: customerEmail,
      phone: cleanPhone || undefined,
    });

    if (filterResult.ignore) {
      return NextResponse.json({
        success: true,
        ignored: true,
        reason: filterResult.reason || 'bot_or_internal',
        totalAmount: 0,
        marketingConsent: false,
      });
    }

    // 1. Authoritative DB hydration of cart items — NEVER trust client names, prices, or image URLs
    let sanitizedItems: Array<{
      id: string;
      name: string;
      price: number;
      image: string;
      quantity: number;
      size?: string;
    }> = [];

    const requestedIds = Array.from(
      new Set(
        rawItems
          .map((it: any) => (typeof it?.id === 'string' ? it.id.trim() : ''))
          .filter(Boolean)
      )
    );

    if (requestedIds.length > 0) {
      const { data: dbProducts } = await supabaseAdmin
        .from('products')
        .select('id, name, price, discount_price, image_primary, stock, is_active')
        .in('id', requestedIds)
        .eq('is_active', true);

      if (dbProducts && dbProducts.length > 0) {
        const prodMap = new Map(dbProducts.map((p: any) => [p.id, p]));
        sanitizedItems = rawItems
          .map((it: any) => {
            const prod = prodMap.get(it?.id);
            if (!prod) return null;
            const unitPrice =
              prod.discount_price && Number(prod.discount_price) > 0 && Number(prod.discount_price) < Number(prod.price)
                ? Number(prod.discount_price)
                : Number(prod.price);
            const qty = Math.max(1, Math.min(99, Math.floor(Number(it?.quantity) || 1)));
            const safeSize = typeof it?.size === 'string' && it.size.trim() ? it.size.trim().slice(0, 24) : undefined;
            return {
              id: prod.id,
              name: prod.name,
              price: unitPrice,
              image: prod.image_primary || '',
              quantity: qty,
              ...(safeSize ? { size: safeSize } : {}),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));
      }
    }

    const totalAmount = sanitizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    // 2. Controlla il consenso marketing nel database tramite consentId
    let marketingConsent = false;
    if (cleanConsentId) {
      const { data: consentRecord } = await supabaseAdmin
        .from('cookie_consents')
        .select('marketing')
        .eq('consent_id', cleanConsentId)
        .maybeSingle();
      marketingConsent = Boolean(consentRecord?.marketing);
    }

    // Check caller trust level (authenticated Supabase user or verified recovery cookie)
    const cookieStore = await cookies();
    const existingCookie = verifyLeadAuthToken(cookieStore.get(LEAD_COOKIE_NAME)?.value);
    let authUserEmail: string | null = null;
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.email) authUserEmail = user.email.toLowerCase().trim();
    } catch {
      // Non-fatal
    }

    // 3. Se c'è un'email e articoli validati dal DB, aggiorna carrello/CRM proteggendo record altrui
    const normalizedEmail = customerEmail ? customerEmail.toLowerCase().trim() : null;
    const isVerifiedForEmail = Boolean(
      normalizedEmail &&
      (authUserEmail === normalizedEmail ||
        (existingCookie?.verified && existingCookie.email === normalizedEmail))
    );

    if (normalizedEmail && sanitizedItems.length > 0) {
      const { data: existingCart } = await supabaseAdmin
        .from('abandoned_carts')
        .select('id, status, visitor_id, updated_at')
        .eq('email', normalizedEmail)
        .maybeSingle();

      // Protect active carts belonging to a different visitor (or missing visitorId) within the last 24h from unverified overwrite
      const isDifferentVisitor = Boolean(
        existingCart?.visitor_id && existingCart.visitor_id !== cleanVisitorId
      );
      const updatedRecently = Boolean(
        existingCart?.updated_at &&
        Date.now() - new Date(existingCart.updated_at).getTime() < 24 * 60 * 60 * 1000
      );
      const canUpdateCart = !existingCart || isVerifiedForEmail || !isDifferentVisitor || !updatedRecently;

      if (canUpdateCart) {
        const nextStatus = existingCart?.status === 'recovery_sent' ? 'recovery_sent' : 'abandoned';

        const { error: cartError } = await supabaseAdmin
          .from('abandoned_carts')
          .upsert({
            email: normalizedEmail,
            phone: cleanPhone || null,
            cart_items: sanitizedItems,
            total_amount: totalAmount,
            status: nextStatus,
            visitor_id: cleanVisitorId || null,
            consent_id: cleanConsentId || null,
            marketing_consent: marketingConsent,
            last_active_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }, { onConflict: 'email' });

        if (cartError) {
          console.error('Error syncing abandoned cart in Supabase:', cartError);
        }

        // 4. Salvataggio / Sync nel CRM senza sovrascrivere profili clienti esistenti da richieste non verificate
        const { data: existingCrm } = await supabaseAdmin
          .from('crm_contacts')
          .select('id, status, visitor_id, first_name, last_name, phone, marketing_consent')
          .eq('email', normalizedEmail)
          .maybeSingle();

        if (!existingCrm) {
          const crmPayload: Record<string, any> = {
            email: normalizedEmail,
            phone: cleanPhone || null,
            visitor_id: cleanVisitorId || null,
            consent_id: cleanConsentId || null,
            marketing_consent: marketingConsent,
            status: 'abandoned_cart',
            tags: ['isabel-pepe', 'cart-abandoned', marketingConsent ? 'gdpr-marketing-ok' : 'gdpr-essential-only'],
            last_synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          if (firstName) crmPayload.first_name = firstName;
          if (lastName !== null) crmPayload.last_name = lastName;

          const { error: crmError } = await supabaseAdmin
            .from('crm_contacts')
            .insert(crmPayload);

          if (crmError) {
            console.error('Error inserting CRM contact:', crmError);
          }
        } else {
          const sameOwner =
            isVerifiedForEmail ||
            !existingCrm.visitor_id ||
            (cleanVisitorId && existingCrm.visitor_id === cleanVisitorId);

          if (sameOwner) {
            const updatePayload: Record<string, any> = {
              last_synced_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            // Never downgrade an existing paying customer to abandoned_cart
            if (existingCrm.status !== 'customer') {
              updatePayload.status = 'abandoned_cart';
            }
            if (cleanVisitorId && !existingCrm.visitor_id) updatePayload.visitor_id = cleanVisitorId;
            if (cleanConsentId) updatePayload.consent_id = cleanConsentId;
            if (firstName && !existingCrm.first_name) updatePayload.first_name = firstName;
            if (lastName && !existingCrm.last_name) updatePayload.last_name = lastName;
            if (cleanPhone && !existingCrm.phone) updatePayload.phone = cleanPhone;
            if (marketingConsent) updatePayload.marketing_consent = true;

            const { error: crmError } = await supabaseAdmin
              .from('crm_contacts')
              .update(updatePayload)
              .eq('id', existingCrm.id);

            if (crmError) {
              console.error('Error updating CRM contact:', crmError);
            }
          }
        }

        // 5. Inoltro Server-Side al Master Webhook N8N solo con consenso marketing verificato
        if (marketingConsent) {
          const n8nWebhookUrl = process.env.N8N_MASTER_WEBHOOK_URL || 'https://n8n.creativiastudio.com/webhook/master-creativia-os';
          const n8nSecret = (process.env.N8N_WEBHOOK_SECRET || '').trim();
          try {
            fetch(n8nWebhookUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(n8nSecret ? { 'X-Webhook-Secret': n8nSecret } : {}),
              },
              body: JSON.stringify({
                client_id: 'isabel-pepe',
                event: 'abandoned_cart',
                data: {
                  name: cleanName || null,
                  email: normalizedEmail,
                  phone: cleanPhone || null,
                  totalAmount,
                  itemCount: sanitizedItems.length,
                  items: sanitizedItems.map((i) => ({ name: i.name, price: i.price, quantity: i.quantity })),
                  visitorId: cleanVisitorId,
                  consentId: cleanConsentId,
                  marketingConsent,
                },
              }),
            }).catch(() => {});
          } catch {
            // Non-blocking
          }
        }
      }
    }

    const res = NextResponse.json({ success: true, totalAmount, marketingConsent });
    if (normalizedEmail) {
      // Preserve verified status & recoveryCoupon ONLY if the existing cookie already proved ownership of this exact email
      const preserveVerified = Boolean(
        isVerifiedForEmail ||
        (existingCookie?.verified && existingCookie.email === normalizedEmail)
      );
      attachLeadAuthCookie(res, cleanVisitorId || normalizedEmail, normalizedEmail, {
        verified: preserveVerified,
        name: cleanName || (preserveVerified ? existingCookie?.name : null),
        phone: cleanPhone || (preserveVerified ? existingCookie?.phone : null),
        recoveryCoupon: preserveVerified ? existingCookie?.recoveryCoupon : null,
      });
    }
    return res;
  } catch (error) {
    console.error('Cart Sync Error:', error);
    return NextResponse.json({ error: 'Errore nella sincronizzazione del carrello' }, { status: 500 });
  }
}
