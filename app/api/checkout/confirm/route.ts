import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabase';
import { sendOrderConfirmationEmail } from '@/lib/email';
import { enrichOrderItemsWithImages } from '@/lib/order-items';
import { incrementDailyMetric } from '@/lib/analytics';
import { sendTikTokServerEvent } from '@/lib/tiktok-events-api';
import { sendMetaCapiEvent } from '@/lib/meta-capi';

export async function POST(req: Request) {
  try {
    const { sessionId } = await req.json();

    if (!sessionId) {
      return NextResponse.json({ error: 'sessionId required' }, { status: 400 });
    }

    // 1. Recupera la sessione direttamente da Stripe con le chiavi Live
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (!session || session.payment_status !== 'paid') {
      return NextResponse.json({ success: false, message: 'Payment not completed' });
    }

    const customerEmail = session.customer_details?.email || '';
    const customerName = session.customer_details?.name || 'Cliente Isabel Pepe';
    const amountTotal = (session.amount_total || 0) / 100;
    const rawShippingAddress = (session as any).shipping_details?.address || (session as any).collected_information?.shipping_details?.address || {};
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

    // 2. Controlla se l'ordine è già presente nel DB
    const { data: existingOrder } = await supabaseAdmin
      .from('orders')
      .select('id')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    let confirmedOrderId: string | null = existingOrder?.id || null;

    if (!existingOrder) {
      // Salva l'ordine
      const { data: orderData, error: orderError } = await supabaseAdmin
        .from('orders')
        .insert([{
          stripe_session_id: sessionId,
          customer_email: customerEmail,
          customer_name: customerName,
          amount_total: amountTotal,
          status: 'paid',
          shipping_address: shippingAddress,
          items: items,
        }])
        .select()
        .single();

      if (orderError) {
        console.error('Error inserting order in DB:', orderError);
      } else {
        confirmedOrderId = orderData.id;
        console.log('✅ Order confirmed and inserted in DB:', orderData.id);

        // Invia email di conferma ordine ufficiale + notifica admin immediata
        if (customerEmail && orderData?.id) {
          await sendOrderConfirmationEmail({
            customerEmail,
            customerName,
            customerPhone: (session as any).customer_details?.phone || null,
            orderId: orderData.id,
            amountTotal,
            items,
            shippingAddress,
            appliedCoupon: metadata.applied_coupon || null,
          }).catch((err) => console.error('Error sending order confirmation email:', err));
        }

        // Invia evento di acquisto a TikTok Events API & Meta CAPI solo con consenso marketing
        if (metadata.marketing_consent === 'true') {
          sendTikTokServerEvent({
            event: 'CompletePayment',
            eventId: sessionId,
            userEmail: customerEmail,
            userPhone: (session as any).customer_details?.phone || undefined,
            value: amountTotal,
            currency: 'EUR',
            contents: items.map((it: any) => ({
              content_id: it.id || it.slug,
              content_name: it.title || it.name,
              price: it.price,
              quantity: it.quantity || 1,
              content_type: 'product',
            })),
          }).catch((err) => console.error('TikTok Events API error:', err));

          const nameParts = customerName.split(' ');
          sendMetaCapiEvent({
            eventName: 'Purchase',
            eventId: `purchase_${orderData.id}`,
            eventSourceUrl: `${process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com'}/success`,
            marketingConsent: true,
            userData: {
              email: customerEmail,
              phone: (session as any).customer_details?.phone || null,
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
              order_id: orderData.id,
              content_type: 'product',
              content_ids: items.map((it: any) => it.id || it.slug).filter(Boolean),
              contents: items.map((it: any) => ({
                id: it.id || it.slug,
                quantity: it.quantity || 1,
                item_price: it.price,
              })),
              num_items: items.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) || 1,
            },
          }).catch((err) => console.error('Meta CAPI Purchase error:', err));
        }

        // Funnel Milestone: Update analytics_sessions with completed purchase
        if (analyticsSessionId) {
          await supabaseAdmin
            .from('analytics_sessions')
            .update({
              completed_purchase: true,
              started_checkout: true,
              added_to_cart: true,
              is_bounce: false,
              order_id: confirmedOrderId,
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
              order_id: confirmedOrderId,
              revenue: amountTotal,
              last_active_at: nowIso,
              updated_at: nowIso,
            })
            .eq('visitor_id', visitorId);
        }

        // Funnel Milestone: Insert purchase event into `analytics_events`
        await supabaseAdmin.from('analytics_events').insert([
          {
            session_id: analyticsSessionId || `sid_${visitorId || sessionId}`,
            visitor_id: visitorId || `vid_${sessionId}`,
            event_name: 'purchase',
            path: '/success',
            order_id: confirmedOrderId,
            cart_total: amountTotal,
            coupon_code: metadata.applied_coupon || null,
            event_data: {
              stripe_session_id: sessionId,
              amount: amountTotal,
              items_count: items.length,
              customer_email: customerEmail,
              items: items,
            },
            created_at: nowIso,
          },
        ]);

        // Funnel Milestone: Increment daily analytics record
        incrementDailyMetric({ isOrder: true, amount: amountTotal }).catch(() => {});
      }

      // Aggiorna carrello abbandonato a recuperato (per ID o email cliente, inclusi carrelli in recovery_sent)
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
          .eq('email', customerEmail.toLowerCase().trim())
          .in('status', ['abandoned', 'recovery_sent']);
      }

      // 3. Auto-creazione Silenziosa Account Utente & Profilo nel DB
      if (customerEmail) {
        try {
          const nameParts = customerName.split(' ');
          const firstName = nameParts[0] || 'Cliente';
          const lastName = nameParts.slice(1).join(' ') || 'Isabel Pepe';
          const phone = session.customer_details?.phone || '';

          // Controlla se l'utente esiste già in Auth
          const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const existingAuthUser = usersData?.users?.find(u => u.email?.toLowerCase() === customerEmail.toLowerCase());

          let userId = existingAuthUser?.id;

          if (!existingAuthUser) {
            // Crea automaticamente l'utente in background con email già confermata
            const randomPassword = crypto.randomBytes(18).toString('base64url') + '!A9';
            const { data: newAuthUser } = await supabaseAdmin.auth.admin.createUser({
              email: customerEmail,
              password: randomPassword,
              email_confirm: true,
              user_metadata: {
                first_name: firstName,
                last_name: lastName,
                phone: phone,
              }
            });
            userId = newAuthUser?.user?.id;
          }

          if (userId) {
            const formattedAddress = typeof shippingAddress === 'string' ? shippingAddress : [
              shippingAddress.line1,
              shippingAddress.postal_code,
              shippingAddress.city,
              shippingAddress.state,
            ].filter(Boolean).join(', ');

            await supabaseAdmin.from('profiles').upsert({
              id: userId,
              first_name: firstName,
              last_name: lastName,
              phone: phone,
              address: formattedAddress || null,
            });
          }
        } catch (authErr) {
          console.error('Error auto-creating user on checkout:', authErr);
        }
      }

      // Inoltro Server-Side Purchase Event a N8N per Meta Conversions API (CAPI)
      const n8nWebhookUrl = process.env.N8N_MASTER_WEBHOOK_URL || 'https://n8n.creativiastudio.com/webhook/master-creativia-os';
      try {
        fetch(n8nWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: 'isabel-pepe',
            event: 'purchase',
            data: {
              order_id: confirmedOrderId,
              stripe_session_id: sessionId,
              email: customerEmail,
              name: customerName,
              phone: session.customer_details?.phone || '',
              amount: amountTotal,
              currency: 'EUR',
              items: items,
              shipping_address: shippingAddress,
              visitor_id: visitorId,
              session_id: analyticsSessionId,
              consent_id: metadata.consent_id || null,
              timestamp: nowIso,
            },
          }),
        }).catch(() => {});
      } catch (e) {}
    }

    return NextResponse.json({
      success: true,
      customerEmail,
      customerName,
      amountTotal,
      orderId: confirmedOrderId,
    });
  } catch (error: any) {
    console.error('Error in checkout confirm route:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
