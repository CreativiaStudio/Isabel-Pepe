import crypto from 'crypto';
import type Stripe from 'stripe';
import { supabaseAdmin } from '@/lib/supabase';
import { stripe } from '@/lib/stripe';
import { sendOrderConfirmationEmail } from '@/lib/email';
import { enrichOrderItemsWithImages } from '@/lib/order-items';
import { incrementDailyMetric } from '@/lib/analytics';
import { sendTikTokServerEvent } from '@/lib/tiktok-events-api';
import { sendMetaCapiEvent } from '@/lib/meta-capi';

export interface FulfillmentResult {
  orderId: string | null;
  created: boolean;
  customerEmail: string;
  customerName: string;
  amountTotal: number;
}

/**
 * Atomically records a paid Stripe Checkout Session exactly once across both
 * `/api/webhook` and `/api/checkout/confirm`, eliminating race conditions,
 * duplicate stock decrements, duplicate emails, and guest profile overwrites.
 */
export async function fulfillPaidCheckoutSession(
  session: Stripe.Checkout.Session,
  source: 'webhook' | 'confirm'
): Promise<FulfillmentResult> {
  const sessionId = session.id;
  const customerEmail = (session.customer_details?.email || '').trim().toLowerCase();
  const customerName = (session.customer_details?.name || 'Cliente Isabel Pepe').trim();
  const amountTotal = (session.amount_total || 0) / 100;
  const rawShippingAddress =
    (session as any).shipping_details?.address ||
    (session as any).collected_information?.shipping_details?.address ||
    {};
  const stripeCustomerPhone = (session as any).customer_details?.phone || null;
  const shippingAddress = stripeCustomerPhone
    ? { ...rawShippingAddress, phone: stripeCustomerPhone }
    : rawShippingAddress;
  const metadata = session.metadata || {};

  let items: any[] = [];
  if (metadata.cart_items) {
    try {
      items = JSON.parse(metadata.cart_items);
    } catch {
      items = [];
    }
  }
  if ((!Array.isArray(items) || items.length === 0) && metadata.abandoned_cart_id) {
    const { data: cartRec } = await supabaseAdmin
      .from('abandoned_carts')
      .select('cart_items')
      .eq('id', metadata.abandoned_cart_id)
      .maybeSingle();
    if (Array.isArray(cartRec?.cart_items)) items = cartRec.cart_items;
  }
  if (!Array.isArray(items) || items.length === 0) {
    const lineItemsRes = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
    items = (lineItemsRes.data || []).map((li) => ({
      id: li.price?.product ? String(li.price.product) : li.id,
      name: li.description || 'Gioiello Isabel Pepe',
      quantity: li.quantity || 1,
      price: ((li.amount_total || 0) / 100) / Math.max(1, li.quantity || 1),
    }));
  }
  items = await enrichOrderItemsWithImages(items);

  const visitorId = metadata.visitor_id || null;
  const analyticsSessionId = metadata.session_id || null;
  const nowIso = new Date().toISOString();

  // 1. Atomic insert guarded by UNIQUE constraint on `orders.stripe_session_id`
  const { data: insertedOrder, error: insertError } = await supabaseAdmin
    .from('orders')
    .insert([{
      stripe_session_id: sessionId,
      customer_email: customerEmail,
      customer_name: customerName,
      amount_total: amountTotal,
      status: 'paid',
      shipping_address: shippingAddress,
      items,
    }])
    .select('id')
    .single();

  if (insertError) {
    // 23505 = unique_violation -> another handler (webhook vs confirm) already won the lock
    if ((insertError as any).code === '23505') {
      const { data: existingOrder } = await supabaseAdmin
        .from('orders')
        .select('id')
        .eq('stripe_session_id', sessionId)
        .maybeSingle();
      return {
        orderId: existingOrder?.id || null,
        created: false,
        customerEmail,
        customerName,
        amountTotal,
      };
    }
    console.error(`[Fulfillment:${source}] Order insert error:`, insertError);
    throw insertError;
  }

  const orderId = insertedOrder.id as string;

  // === ALL SIDE EFFECTS BELOW RUN STRICTLY ONCE (FOR THE WINNING INSERT ONLY) ===

  // 2. Atomic stock decrement per product
  const qtyByProductId = new Map<string, number>();
  for (const item of items) {
    const pid = typeof item?.id === 'string' ? item.id.trim() : '';
    const qty = Math.max(1, Math.floor(Number(item?.quantity) || 1));
    if (pid && /^[0-9a-f-]{36}$/i.test(pid)) {
      qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
    }
  }
  for (const [pid, qty] of qtyByProductId.entries()) {
    const { error: rpcErr } = await supabaseAdmin.rpc('decrement_product_stock', {
      p_product_id: pid,
      p_quantity: qty,
    });
    if (rpcErr) {
      // Safe fallback if RPC is not deployed yet
      const { data: prod } = await supabaseAdmin
        .from('products')
        .select('stock')
        .eq('id', pid)
        .maybeSingle();
      if (prod && typeof prod.stock === 'number' && prod.stock > 0) {
        await supabaseAdmin
          .from('products')
          .update({ stock: Math.max(0, prod.stock - qty) })
          .eq('id', pid);
      }
    }
  }

  // 3. Increment coupon used_count (non-blocking, if RPC exists)
  if (metadata.applied_coupon) {
    await supabaseAdmin
      .rpc('increment_coupon_usage', { p_code: String(metadata.applied_coupon).toUpperCase() })
      .then(undefined, () => {});
  }

  // 4. Send official order confirmation email + admin notification
  if (customerEmail && orderId) {
    await sendOrderConfirmationEmail({
      customerEmail,
      customerName,
      customerPhone: stripeCustomerPhone,
      orderId,
      amountTotal,
      items,
      shippingAddress,
      appliedCoupon: metadata.applied_coupon || null,
    }).catch((err) => console.error(`[Fulfillment:${source}] Order email error:`, err));
  }

  // 5. Mark abandoned cart recovered
  if (metadata.abandoned_cart_id) {
    await supabaseAdmin
      .from('abandoned_carts')
      .update({ status: 'recovered', updated_at: nowIso })
      .eq('id', metadata.abandoned_cart_id);
  }
  if (customerEmail) {
    await supabaseAdmin
      .from('abandoned_carts')
      .update({ status: 'recovered', updated_at: nowIso })
      .eq('email', customerEmail)
      .in('status', ['abandoned', 'recovery_sent']);
  }

  // 6. First-party funnel analytics
  if (analyticsSessionId) {
    await supabaseAdmin
      .from('analytics_sessions')
      .update({
        completed_purchase: true,
        started_checkout: true,
        added_to_cart: true,
        is_bounce: false,
        order_id: orderId,
        revenue: amountTotal,
        last_active_at: nowIso,
        updated_at: nowIso,
      })
      .eq('session_id', analyticsSessionId);
  } else if (visitorId) {
    await supabaseAdmin
      .from('analytics_sessions')
      .update({
        completed_purchase: true,
        started_checkout: true,
        added_to_cart: true,
        is_bounce: false,
        order_id: orderId,
        revenue: amountTotal,
        last_active_at: nowIso,
        updated_at: nowIso,
      })
      .eq('visitor_id', visitorId);
  }

  await supabaseAdmin.from('analytics_events').insert([
    {
      session_id: analyticsSessionId || `sid_${visitorId || sessionId}`,
      visitor_id: visitorId || `vid_${sessionId}`,
      event_name: 'purchase',
      path: '/success',
      order_id: orderId,
      cart_total: amountTotal,
      coupon_code: metadata.applied_coupon || null,
      event_data: {
        stripe_session_id: sessionId,
        amount: amountTotal,
        items_count: items.length,
        customer_email: customerEmail,
        items,
      },
      created_at: nowIso,
    },
  ]);

  incrementDailyMetric({ isOrder: true, amount: amountTotal }).catch(() => {});

  // 7. Marketing server-side conversions (TikTok + Meta CAPI + N8N) strictly gated on GDPR marketing_consent
  if (metadata.marketing_consent === 'true') {
    const nameParts = customerName.split(/\s+/);

    sendTikTokServerEvent({
      event: 'CompletePayment',
      eventId: sessionId,
      userEmail: customerEmail,
      userPhone: stripeCustomerPhone || undefined,
      value: amountTotal,
      currency: 'EUR',
      contents: items.map((it: any) => ({
        content_id: it.id || it.slug,
        content_name: it.title || it.name,
        price: it.price,
        quantity: it.quantity || 1,
        content_type: 'product',
      })),
    }).catch((err) => console.error(`[Fulfillment:${source}] TikTok Events API error:`, err));

    sendMetaCapiEvent({
      eventName: 'Purchase',
      eventId: `purchase_${orderId}`,
      eventSourceUrl: `${process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com'}/success`,
      marketingConsent: true,
      userData: {
        email: customerEmail,
        phone: stripeCustomerPhone,
        firstName: nameParts[0] || null,
        lastName: nameParts.slice(1).join(' ') || null,
        city: shippingAddress?.city || null,
        state: shippingAddress?.state || null,
        zip: shippingAddress?.postal_code || null,
        country: shippingAddress?.country || 'IT',
        fbp: metadata.fbp || null,
        fbc: metadata.fbc || null,
        clientUserAgent: metadata.client_user_agent || null,
        externalId: visitorId || null,
      },
      customData: {
        currency: 'EUR',
        value: amountTotal,
        order_id: orderId,
        content_type: 'product',
        content_ids: items.map((it: any) => it.id || it.slug).filter(Boolean),
        contents: items.map((it: any) => ({
          id: it.id || it.slug,
          quantity: it.quantity || 1,
          item_price: it.price,
        })),
        num_items: items.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) || 1,
      },
    }).catch((err) => console.error(`[Fulfillment:${source}] Meta CAPI error:`, err));

    const n8nWebhookUrl = process.env.N8N_MASTER_WEBHOOK_URL || 'https://n8n.creativiastudio.com/webhook/master-creativia-os';
    const n8nSecret = (process.env.N8N_WEBHOOK_SECRET || '').trim();
    fetch(n8nWebhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(n8nSecret ? { 'X-Webhook-Secret': n8nSecret } : {}),
      },
      body: JSON.stringify({
        client_id: 'isabel-pepe',
        event: 'purchase',
        data: {
          order_id: orderId,
          stripe_session_id: sessionId,
          email: customerEmail,
          name: customerName,
          phone: stripeCustomerPhone || '',
          amount: amountTotal,
          currency: 'EUR',
          items,
          shipping_address: shippingAddress,
          visitor_id: visitorId,
          session_id: analyticsSessionId,
          consent_id: metadata.consent_id || null,
          marketing_consent: true,
          timestamp: nowIso,
        },
      }),
    }).catch(() => {});
  }

  // 8. Safe silent user/profile creation ONLY for brand-new emails (NEVER overwrites existing users/admins)
  if (customerEmail) {
    try {
      const nameParts = customerName.split(/\s+/);
      const firstName = nameParts[0] || 'Cliente';
      const lastName = nameParts.slice(1).join(' ') || 'Isabel Pepe';
      const phone = stripeCustomerPhone || '';

      const randomPassword = crypto.randomBytes(24).toString('base64url') + '!A9';
      const { data: newAuthUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: customerEmail,
        password: randomPassword,
        email_confirm: true,
        user_metadata: {
          first_name: firstName,
          last_name: lastName,
          phone,
        },
      });

      // Only create/seed profile if a brand-new auth user was actually created.
      // Existing accounts (including admins) are NEVER modified by guest checkout data!
      if (!createErr && newAuthUser?.user?.id) {
        const formattedAddress =
          typeof shippingAddress === 'string'
            ? shippingAddress
            : [
                shippingAddress.line1,
                shippingAddress.postal_code,
                shippingAddress.city,
                shippingAddress.state,
              ]
                .filter(Boolean)
                .join(', ');

        // Wait briefly or upsert ONLY the newly created profile ID
        await supabaseAdmin.from('profiles').upsert(
          {
            id: newAuthUser.user.id,
            first_name: firstName,
            last_name: lastName,
            phone,
            address: formattedAddress || null,
          },
          { onConflict: 'id' }
        );
      }
    } catch (authErr) {
      console.error(`[Fulfillment:${source}] Silent account creation error:`, authErr);
    }
  }

  return {
    orderId,
    created: true,
    customerEmail,
    customerName,
    amountTotal,
  };
}
