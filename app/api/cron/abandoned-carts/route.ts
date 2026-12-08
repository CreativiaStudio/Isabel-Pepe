import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { sendAbandonedCartEmail } from '@/lib/email';
import { sendMetaCapiEvent } from '@/lib/meta-capi';
import { verifyAdminAuth } from '@/lib/auth-guard';

export const dynamic = 'force-dynamic';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const SEVEN_HOURS_MS = 7 * 60 * 60 * 1000;

function isTestEmail(email?: string | null): boolean {
  if (!email) return true;
  const lower = email.toLowerCase();
  return lower.endsWith('@example.com') || lower.endsWith('@test.com') || lower.includes('fake_');
}

export async function GET(req: Request) {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const cronSecret = process.env.CRON_SECRET;
  const hasCronAuth = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  if (!hasCronAuth) {
    const adminAuth = await verifyAdminAuth(req);
    if (!adminAuth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  try {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const twoHoursAgoIso = new Date(now - TWO_HOURS_MS).toISOString();
    const sevenHoursAgoIso = new Date(now - SEVEN_HOURS_MS).toISOString();

    const { data: candidates, error } = await supabaseAdmin
      .from('abandoned_carts')
      .select('*')
      .in('status', ['abandoned', 'recovery_sent'])
      .lte('last_active_at', twoHoursAgoIso)
      .order('last_active_at', { ascending: true })
      .limit(100);

    if (error) {
      console.error('Abandoned carts cron DB error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    let marked2hCount = 0;
    let capi2hSentCount = 0;
    let recoveryEmailsSentCount = 0;
    let recoveredByOrderCount = 0;

    for (const cart of candidates || []) {
      const email = (cart.email || '').trim().toLowerCase();
      if (!email || isTestEmail(email)) continue;

      // 0. Verifica se il cliente ha già completato un ordine pagato dopo l'abbandono
      const { data: recentOrders } = await supabaseAdmin
        .from('orders')
        .select('id, created_at')
        .ilike('customer_email', email)
        .gte('created_at', cart.last_active_at || cart.created_at)
        .limit(1);

      if (recentOrders && recentOrders.length > 0) {
        await supabaseAdmin
          .from('abandoned_carts')
          .update({ status: 'recovered', updated_at: nowIso })
          .eq('id', cart.id);
        recoveredByOrderCount++;
        continue;
      }

      const items = Array.isArray(cart.cart_items) ? cart.cart_items : [];
      if (items.length === 0) continue;

      // FASE 1 (2 ORE): Dichiara formalmente abbandonato + Sync CRM + Meta CAPI AbandonedCart2h
      if (cart.status === 'abandoned' && !cart.crm_synced) {
        await supabaseAdmin
          .from('abandoned_carts')
          .update({
            crm_synced: true,
            crm_synced_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', cart.id);
        marked2hCount++;

        await supabaseAdmin.from('analytics_events').insert([
          {
            session_id: `abandoned_2h_${cart.id}`,
            visitor_id: cart.visitor_id || `vid_${cart.id}`,
            event_name: 'abandoned_cart_2h',
            path: '/cart',
            cart_total: Number(cart.total_amount || 0),
            event_data: {
              abandoned_cart_id: cart.id,
              email,
              items_count: items.length,
              marketing_consent: Boolean(cart.marketing_consent),
            },
            created_at: nowIso,
          },
        ]);

        if (cart.marketing_consent === true) {
          const capi2h = await sendMetaCapiEvent({
            eventName: 'AbandonedCart2h',
            eventId: `abandoned_2h_${cart.id}`,
            eventSourceUrl: `${process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com'}/shop`,
            marketingConsent: true,
            userData: {
              email,
              phone: cart.phone || null,
              externalId: cart.visitor_id || null,
            },
            customData: {
              currency: 'EUR',
              value: Number(cart.total_amount || 0),
              content_type: 'product',
              content_ids: items.map((it: any) => it.id || it.slug).filter(Boolean),
              num_items: items.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) || 1,
            },
          });
          if (capi2h.ok && !capi2h.skipped) capi2hSentCount++;
        }
      }

      // FASE 2 (7-8 ORE): Invio Email Recupero con -20% + Extra -10% (solo consenso marketing)
      const isPast7Hours = (cart.last_active_at || cart.created_at) <= sevenHoursAgoIso;
      if (cart.status === 'abandoned' && isPast7Hours && !cart.recovery_token && cart.marketing_consent === true) {
        const recoveryToken = crypto.randomUUID();
        const recoveryUrl = `${(process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com').replace(/\/$/, '')}/shop?coupon=NATALE30&recover=${recoveryToken}`;

        const { data: crmContact } = await supabaseAdmin
          .from('crm_contacts')
          .select('first_name')
          .eq('email', email)
          .maybeSingle();

        const mailRes = await sendAbandonedCartEmail({
          customerEmail: email,
          customerName: crmContact?.first_name || null,
          items,
          recoveryUrl,
          couponCode: 'NATALE30',
          cartId: cart.id,
          visitorId: cart.visitor_id || null,
        });

        if (mailRes.success) {
          await supabaseAdmin
            .from('abandoned_carts')
            .update({
              status: 'recovery_sent',
              recovery_token: recoveryToken,
              crm_synced: true,
              crm_synced_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', cart.id);

          recoveryEmailsSentCount++;

          await supabaseAdmin
            .from('analytics_events')
            .insert([
              {
                session_id: `abandoned_email_${cart.id}`,
                visitor_id: cart.visitor_id || `vid_${cart.id}`,
                event_name: 'abandoned_cart_recovery_email',
                path: '/cart',
                cart_total: Number(cart.total_amount || 0) * 0.7,
                coupon_code: 'NATALE30',
                event_data: {
                  tracking_id: (mailRes as any).trackingId || null,
                  abandoned_cart_id: cart.id,
                  cart_id: cart.id,
                  email,
                  email_type: 'abandoned_cart_7h',
                  coupon_code: 'NATALE30',
                  resend_id: mailRes.id || null,
                  items_count: items.length,
                  subject: 'Il tuo cofanetto Isabel Pepe + un ulteriore -10% riservato per Natale',
                },
                created_at: nowIso,
              },
            ])
            .then(undefined, () => {});

          await sendMetaCapiEvent({
            eventName: 'AbandonedCartRecoveryEmail',
            eventId: `abandoned_email_${cart.id}`,
            eventSourceUrl: recoveryUrl,
            marketingConsent: true,
            userData: {
              email,
              phone: cart.phone || null,
              externalId: cart.visitor_id || null,
            },
            customData: {
              currency: 'EUR',
              value: Number(cart.total_amount || 0) * 0.7,
              content_type: 'product',
              content_ids: items.map((it: any) => it.id || it.slug).filter(Boolean),
              num_items: items.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) || 1,
            },
          }).catch(() => {});
        }
      }
    }

    return NextResponse.json({
      ok: true,
      scanned: (candidates || []).length,
      marked2hCount,
      capi2hSentCount,
      recoveryEmailsSentCount,
      recoveredByOrderCount,
      timestamp: nowIso,
    });
  } catch (err: any) {
    console.error('Abandoned carts cron error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
