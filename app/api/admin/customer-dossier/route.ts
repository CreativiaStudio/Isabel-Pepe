import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifyAdminAuth } from '@/lib/auth-guard';
import {
  EMAIL_TELEMETRY_EVENT_NAMES,
  aggregateEmailTelemetry,
  cleanClickedPath,
  getEmailTypeLabel,
} from '@/lib/email-telemetry-shared';

export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;

function cleanPath(rawPath?: string | null): string {
  if (!rawPath) return '/';
  const [pathOnly] = String(rawPath).split('?');
  return pathOnly || '/';
}

function extractProductSlug(rawPath?: string | null): string {
  const pathOnly = cleanPath(rawPath);
  const m = pathOnly.match(/^\/prodotto\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]).trim().toLowerCase() : '';
}

function isHttpUrl(val?: string | null): boolean {
  return typeof val === 'string' && (/^https?:\/\//i.test(val.trim()) || val.trim().startsWith('/'));
}

function parseTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((t) => String(t).trim()).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((t) => String(t).trim()).filter(Boolean)));
      }
    } catch {
      return Array.from(
        new Set(
          raw
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        )
      );
    }
  }
  return [];
}

function nextHourlyTick(anchorIso?: string | null, delayHours = 7): string | null {
  if (!anchorIso) return null;
  const anchorMs = new Date(anchorIso).getTime();
  if (Number.isNaN(anchorMs)) return null;
  const tickMs = Math.ceil((anchorMs + delayHours * HOUR_MS) / HOUR_MS) * HOUR_MS;
  return new Date(tickMs).toISOString();
}

export async function GET(req: Request) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const rawEmail = searchParams.get('email')?.trim().toLowerCase() || '';
    const rawVisitorId = searchParams.get('visitorId')?.trim() || '';

    if (!rawEmail && !rawVisitorId) {
      return NextResponse.json(
        { error: 'Parametro email o visitorId obbligatorio' },
        { status: 400 }
      );
    }

    const emailSet = new Set<string>(rawEmail ? [rawEmail] : []);
    const visitorIdSet = new Set<string>(rawVisitorId ? [rawVisitorId] : []);

    // Pass 1: Look up direct matches across CRM & Commerce tables
    const pass1Queries: Promise<any>[] = [];

    if (rawEmail) {
      pass1Queries.push(
        Promise.resolve(supabaseAdmin.from('crm_contacts').select('*').ilike('email', rawEmail)),
        Promise.resolve(supabaseAdmin.from('customers').select('*').ilike('email', rawEmail)),
        Promise.resolve(
          supabaseAdmin
            .from('abandoned_carts')
            .select('*')
            .ilike('email', rawEmail)
            .order('created_at', { ascending: false })
        ),
        Promise.resolve(
          supabaseAdmin
            .from('orders')
            .select('*')
            .ilike('customer_email', rawEmail)
            .order('created_at', { ascending: false })
        ),
        Promise.resolve(
          supabaseAdmin
            .from('newsletter_subscribers')
            .select('*')
            .ilike('email', rawEmail)
            .order('created_at', { ascending: false })
        ),
        Promise.resolve(supabaseAdmin.from('visitor_identities').select('*').ilike('email', rawEmail)),
        Promise.resolve(
          supabaseAdmin
            .from('support_messages')
            .select('*')
            .ilike('customer_email', rawEmail)
            .order('created_at', { ascending: false })
        )
      );
    }

    if (rawVisitorId) {
      pass1Queries.push(
        Promise.resolve(supabaseAdmin.from('crm_contacts').select('*').eq('visitor_id', rawVisitorId)),
        Promise.resolve(
          supabaseAdmin
            .from('abandoned_carts')
            .select('*')
            .eq('visitor_id', rawVisitorId)
            .order('created_at', { ascending: false })
        ),
        Promise.resolve(
          supabaseAdmin
            .from('newsletter_subscribers')
            .select('*')
            .eq('visitor_id', rawVisitorId)
            .order('created_at', { ascending: false })
        ),
        Promise.resolve(
          supabaseAdmin.from('visitor_identities').select('*').eq('visitor_id', rawVisitorId)
        )
      );
    }

    const pass1Results = await Promise.all(pass1Queries);

    const mergeById = <T extends { id?: string }>(rows: T[]): T[] => {
      const seen = new Set<string>();
      const out: T[] = [];
      for (const r of rows) {
        const key = r?.id ? String(r.id) : JSON.stringify(r);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(r);
      }
      return out;
    };

    let crmContacts: any[] = [];
    let customersRows: any[] = [];
    let carts: any[] = [];
    let orders: any[] = [];
    let subscriptions: any[] = [];
    let identities: any[] = [];
    let supportMessages: any[] = [];

    let idx = 0;
    if (rawEmail) {
      crmContacts.push(...(pass1Results[idx++]?.data || []));
      customersRows.push(...(pass1Results[idx++]?.data || []));
      carts.push(...(pass1Results[idx++]?.data || []));
      orders.push(...(pass1Results[idx++]?.data || []));
      subscriptions.push(...(pass1Results[idx++]?.data || []));
      identities.push(...(pass1Results[idx++]?.data || []));
      supportMessages.push(...(pass1Results[idx++]?.data || []));
    }
    if (rawVisitorId) {
      crmContacts.push(...(pass1Results[idx++]?.data || []));
      carts.push(...(pass1Results[idx++]?.data || []));
      subscriptions.push(...(pass1Results[idx++]?.data || []));
      identities.push(...(pass1Results[idx++]?.data || []));
    }

    for (const r of [...crmContacts, ...carts, ...subscriptions, ...identities]) {
      if (r?.visitor_id) visitorIdSet.add(String(r.visitor_id).trim());
      if (r?.email) emailSet.add(String(r.email).trim().toLowerCase());
    }
    for (const o of orders) {
      if (o?.customer_email) emailSet.add(String(o.customer_email).trim().toLowerCase());
    }

    // If opened by visitorId without email and we stitched an email, fetch email-only tables now
    if (!rawEmail && emailSet.size > 0) {
      const stitchedEmail = Array.from(emailSet)[0];
      const [cRes, oRes, sRes, crmRes, cartRes] = await Promise.all([
        supabaseAdmin.from('customers').select('*').ilike('email', stitchedEmail),
        supabaseAdmin
          .from('orders')
          .select('*')
          .ilike('customer_email', stitchedEmail)
          .order('created_at', { ascending: false }),
        supabaseAdmin
          .from('support_messages')
          .select('*')
          .ilike('customer_email', stitchedEmail)
          .order('created_at', { ascending: false }),
        supabaseAdmin.from('crm_contacts').select('*').ilike('email', stitchedEmail),
        supabaseAdmin
          .from('abandoned_carts')
          .select('*')
          .ilike('email', stitchedEmail)
          .order('created_at', { ascending: false }),
      ]);
      customersRows.push(...(cRes.data || []));
      orders.push(...(oRes.data || []));
      supportMessages.push(...(sRes.data || []));
      crmContacts.push(...(crmRes.data || []));
      carts.push(...(cartRes.data || []));
      for (const r of [...crmContacts, ...carts]) {
        if (r?.visitor_id) visitorIdSet.add(String(r.visitor_id).trim());
      }
    }

    crmContacts = mergeById(crmContacts);
    customersRows = mergeById(customersRows);
    carts = mergeById(carts);
    orders = mergeById(orders);
    subscriptions = mergeById(subscriptions);
    identities = mergeById(identities);
    supportMessages = mergeById(supportMessages);

    const visitorIdsArr = Array.from(visitorIdSet).filter(Boolean);
    const primaryEmailFilter = Array.from(emailSet)[0] || '';
    const eventVisitorIds = Array.from(
      new Set([
        ...visitorIdsArr,
        ...carts.map((c) => `vid_${c.id}`),
        ...(primaryEmailFilter ? [`email_${primaryEmailFilter}`] : []),
      ])
    ).filter(Boolean);

    const consentIdsArr = Array.from(
      new Set(
        [...crmContacts, ...carts, ...subscriptions]
          .map((r) => r?.consent_id)
          .filter(Boolean)
      )
    ) as string[];

    // Pass 2: Behavioral telemetry, email telemetry & product catalog
    const [sessionsRes, pageViewsRes, eventsRes, emailEventsRes, consentsRes, productsRes] = await Promise.all([
      visitorIdsArr.length > 0
        ? supabaseAdmin
            .from('analytics_sessions')
            .select(
              'session_id, visitor_id, consent_id, started_at, last_active_at, duration_seconds, page_views_count, entry_path, exit_path, referrer, referrer_host, traffic_source, traffic_medium, traffic_channel, utm_source, utm_medium, utm_campaign, device_type, browser, os, screen_resolution, country, city, region, is_bounce, viewed_product, added_to_cart, started_checkout, completed_purchase, order_id, revenue, is_bot'
            )
            .in('visitor_id', visitorIdsArr)
            .order('started_at', { ascending: false })
            .limit(30)
        : Promise.resolve({ data: [] }),
      visitorIdsArr.length > 0
        ? supabaseAdmin
            .from('page_views')
            .select(
              'id, visitor_id, session_id, path, referrer, referrer_host, traffic_channel, utm_source, utm_campaign, device_type, browser, os, city, region, country, duration_seconds, created_at, is_bot'
            )
            .in('visitor_id', visitorIdsArr)
            .order('created_at', { ascending: false })
            .limit(80)
        : Promise.resolve({ data: [] }),
      eventVisitorIds.length > 0
        ? supabaseAdmin
            .from('analytics_events')
            .select(
              'id, session_id, visitor_id, event_name, path, product_id, product_name, product_slug, product_category, product_price, quantity, cart_total, coupon_code, order_id, event_data, created_at'
            )
            .in('visitor_id', eventVisitorIds)
            .order('created_at', { ascending: false })
            .limit(150)
        : Promise.resolve({ data: [] }),
      primaryEmailFilter
        ? supabaseAdmin
            .from('analytics_events')
            .select(
              'id, session_id, visitor_id, event_name, path, product_id, product_name, product_slug, product_category, product_price, quantity, cart_total, coupon_code, order_id, event_data, created_at'
            )
            .in('event_name', [...EMAIL_TELEMETRY_EVENT_NAMES])
            .filter('event_data->>email', 'eq', primaryEmailFilter)
            .order('created_at', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [] }),
      visitorIdsArr.length > 0 || consentIdsArr.length > 0
        ? Promise.all([
            visitorIdsArr.length > 0
              ? supabaseAdmin
                  .from('cookie_consents')
                  .select('*')
                  .in('visitor_id', visitorIdsArr)
                  .order('created_at', { ascending: false })
              : Promise.resolve({ data: [] }),
            consentIdsArr.length > 0
              ? supabaseAdmin
                  .from('cookie_consents')
                  .select('*')
                  .in('consent_id', consentIdsArr)
                  .order('created_at', { ascending: false })
              : Promise.resolve({ data: [] }),
          ]).then(([byVis, byCons]) => ({
            data: mergeById([
              ...((byVis.data || []) as any[]),
              ...((byCons.data || []) as any[]),
            ]).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
          }))
        : Promise.resolve({ data: [] }),
      supabaseAdmin
        .from('products')
        .select('id, name, slug, category, price, discount_price, image_primary'),
    ]);

    const sessions = (sessionsRes.data || []) as any[];
    const pageViews = (pageViewsRes.data || []) as any[];
    const events = mergeById([
      ...((eventsRes.data || []) as any[]),
      ...((emailEventsRes.data || []) as any[]),
    ]).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const consents = (consentsRes.data || []) as any[];
    const catalogProducts = (productsRes.data || []) as any[];

    const trackedEmails = aggregateEmailTelemetry(events);

    // Build product lookup indexes
    const prodById = new Map<string, any>();
    const prodBySlug = new Map<string, any>();
    const prodByName = new Map<string, any>();
    for (const p of catalogProducts) {
      if (p.id) prodById.set(String(p.id).toLowerCase(), p);
      if (p.slug) prodBySlug.set(String(p.slug).toLowerCase(), p);
      if (p.name) prodByName.set(String(p.name).trim().toLowerCase(), p);
    }

    const resolveProduct = (opts: {
      id?: string | null;
      slug?: string | null;
      name?: string | null;
      path?: string | null;
    }) => {
      const idK = opts.id ? String(opts.id).trim().toLowerCase() : '';
      const slugK = opts.slug
        ? String(opts.slug).trim().toLowerCase()
        : extractProductSlug(opts.path);
      const nameK = opts.name ? String(opts.name).trim().toLowerCase() : '';
      return (
        (idK && prodById.get(idK)) ||
        (slugK && prodBySlug.get(slugK)) ||
        (nameK && prodByName.get(nameK)) ||
        null
      );
    };

    // Enrich carts & orders items with photos
    const enrichItems = (items: any[]) =>
      (Array.isArray(items) ? items : []).map((it) => {
        const matched = resolveProduct({ id: it?.id, slug: it?.slug, name: it?.name });
        const img = isHttpUrl(it?.image)
          ? it.image
          : matched?.image_primary || null;
        return {
          ...it,
          slug: it?.slug || matched?.slug || null,
          image: img,
        };
      });

    const enrichedCarts = carts.map((c) => {
      const matchedTelemetry =
        trackedEmails.find((em) => em.cartId === String(c.id)) ||
        (c.status === 'recovery_sent'
          ? trackedEmails.find((em) => em.emailType === 'abandoned_cart_7h') || null
          : null);
      return {
        ...c,
        cart_items: enrichItems(c.cart_items),
        planned_sync_2h_at:
          c.status === 'abandoned' && c.marketing_consent
            ? nextHourlyTick(c.last_active_at || c.created_at, 2)
            : null,
        planned_email_7h_at:
          c.status === 'abandoned' && c.marketing_consent
            ? nextHourlyTick(c.last_active_at || c.created_at, 7)
            : null,
        emailTelemetry: matchedTelemetry,
      };
    });

    const enrichedOrders = orders.map((o) => ({
      ...o,
      items: enrichItems(o.items),
    }));

    // Build profile summary
    const primaryCrm = crmContacts[0] || null;
    const primaryCust = customersRows[0] || null;
    const primarySub = subscriptions[0] || null;
    const primaryIdentity = identities[0] || null;
    const primaryConsent = consents[0] || null;

    const firstName =
      primaryCrm?.first_name ||
      primaryCust?.first_name ||
      primarySub?.first_name ||
      (primaryIdentity?.name ? String(primaryIdentity.name).split(' ')[0] : '') ||
      '';
    const lastName =
      primaryCrm?.last_name ||
      primaryCust?.last_name ||
      primarySub?.last_name ||
      (primaryIdentity?.name ? String(primaryIdentity.name).split(' ').slice(1).join(' ') : '') ||
      '';
    const resolvedEmail =
      Array.from(emailSet)[0] ||
      primaryCust?.email ||
      primaryCrm?.email ||
      primarySub?.email ||
      primaryIdentity?.email ||
      null;
    const displayName =
      [firstName, lastName].filter(Boolean).join(' ').trim() ||
      primaryIdentity?.name ||
      orders[0]?.customer_name ||
      resolvedEmail ||
      (visitorIdsArr[0] ? `Visitatore ${visitorIdsArr[0].slice(0, 14)}` : 'Cliente');

    const resolvedPhone =
      primaryCrm?.phone ||
      primaryCust?.phone ||
      enrichedCarts.find((c) => c.phone)?.phone ||
      primarySub?.phone ||
      primaryIdentity?.phone ||
      null;

    const mergedTags = Array.from(
      new Set([
        ...parseTags(primaryCrm?.tags),
        ...parseTags(primaryCust?.tags),
        ...(primarySub ? ['newsletter', 'privilege-club'] : []),
        ...(enrichedOrders.length > 0 ? ['cliente-pagante'] : []),
      ])
    );

    const marketingConsent =
      primaryConsent?.marketing !== undefined
        ? Boolean(primaryConsent.marketing)
        : Boolean(
            primaryCrm?.marketing_consent ||
              enrichedCarts.some((c) => c.marketing_consent === true) ||
              primarySub?.is_active
          );

    const notes =
      primaryCust?.internal_notes ||
      primaryIdentity?.notes ||
      '';

    // Aggregate Observed / Viewed Jewels (deduped)
    const productStatsMap = new Map<
      string,
      {
        id: string;
        name: string;
        slug: string;
        category: string;
        price: number;
        image: string | null;
        viewsCount: number;
        addedToCart: boolean;
        lastViewedAt: string;
      }
    >();

    // Track burst windows to avoid counting 5 re-render events in 5s as 5 separate views
    const lastSeenProductWindow = new Map<string, number>();

    const recordProductTouch = (opts: {
      id?: string | null;
      slug?: string | null;
      name?: string | null;
      category?: string | null;
      price?: number | null;
      path?: string | null;
      createdAt: string;
      isAddToCart?: boolean;
    }) => {
      const matched = resolveProduct(opts);
      const prodName = matched?.name || opts.name || '';
      const prodSlug = matched?.slug || opts.slug || extractProductSlug(opts.path);
      if (!prodName && !prodSlug) return;
      const key = (matched?.id || prodSlug || prodName).toLowerCase();

      const ts = new Date(opts.createdAt).getTime();
      const prevTs = lastSeenProductWindow.get(key) || 0;
      const isBurstDup = Math.abs(prevTs - ts) < 15000 && !opts.isAddToCart;
      if (!isBurstDup) {
        lastSeenProductWindow.set(key, ts);
      }

      const existing = productStatsMap.get(key);
      if (!existing) {
        productStatsMap.set(key, {
          id: matched?.id || opts.id || key,
          name: prodName || prodSlug,
          slug: prodSlug,
          category: matched?.category || opts.category || 'Gioielli',
          price: Number(matched?.discount_price || matched?.price || opts.price || 0),
          image: matched?.image_primary || null,
          viewsCount: 1,
          addedToCart: Boolean(opts.isAddToCart),
          lastViewedAt: opts.createdAt,
        });
      } else {
        if (!isBurstDup) existing.viewsCount += 1;
        if (opts.isAddToCart) existing.addedToCart = true;
        if (new Date(opts.createdAt) > new Date(existing.lastViewedAt)) {
          existing.lastViewedAt = opts.createdAt;
        }
      }
    };

    // Mark products in abandoned_carts / orders
    const cartProductKeys = new Set<string>();
    for (const c of enrichedCarts) {
      for (const it of c.cart_items || []) {
        const matched = resolveProduct({ id: it?.id, slug: it?.slug, name: it?.name });
        const key = (matched?.id || it?.slug || it?.name || '').toLowerCase();
        if (key) cartProductKeys.add(key);
        recordProductTouch({
          id: it?.id,
          slug: it?.slug,
          name: it?.name,
          price: it?.price,
          createdAt: c.last_active_at || c.created_at,
          isAddToCart: true,
        });
      }
    }

    for (const ev of events) {
      if (['view_item', 'add_to_cart', 'begin_checkout'].includes(ev.event_name)) {
        recordProductTouch({
          id: ev.product_id || ev.event_data?.product_id,
          slug: ev.product_slug || ev.event_data?.product_slug,
          name: ev.product_name || ev.event_data?.product_name,
          category: ev.product_category || ev.event_data?.product_category,
          price: ev.product_price || ev.event_data?.price,
          path: ev.path,
          createdAt: ev.created_at,
          isAddToCart: ev.event_name === 'add_to_cart',
        });
      }
    }

    for (const pv of pageViews) {
      const slug = extractProductSlug(pv.path);
      if (slug) {
        recordProductTouch({
          slug,
          path: pv.path,
          createdAt: pv.created_at,
        });
      }
    }

    const viewedProducts = Array.from(productStatsMap.values()).map((vp) => ({
      ...vp,
      addedToCart:
        vp.addedToCart ||
        cartProductKeys.has(vp.id.toLowerCase()) ||
        (vp.slug ? cartProductKeys.has(vp.slug.toLowerCase()) : false),
    }));
    viewedProducts.sort((a, b) => {
      if (b.viewsCount !== a.viewsCount) return b.viewsCount - a.viewsCount;
      return new Date(b.lastViewedAt).getTime() - new Date(a.lastViewedAt).getTime();
    });

    // Build Email History (Buonocore-style aggregated telemetry + legacy fallback)
    const emailHistory: Array<{
      id: string;
      trackingId: string | null;
      resendId: string | null;
      emailType: string;
      type: string;
      subject: string;
      status: string;
      sentAt: string;
      deliveredAt: string | null;
      openedAt: string | null;
      openCount: number;
      isMppOpen: boolean;
      clickedAt: string | null;
      clickCount: number;
      lastClickedUrl: string | null;
      bouncedAt: string | null;
      bounceReason: string | null;
      complainedAt: string | null;
      landedAt: string | null;
      detail?: string;
    }> = [];

    const trackedCartEmailIds = new Set<string>();
    const trackedOrderIds = new Set<string>();
    let hasTrackedPrivilege = false;
    let hasTrackedSupportReply = false;

    for (const em of trackedEmails) {
      if (em.cartId) trackedCartEmailIds.add(String(em.cartId));
      if (em.orderId) trackedOrderIds.add(String(em.orderId));
      if (em.emailType === 'privilege_welcome') hasTrackedPrivilege = true;
      if (em.emailType === 'support_reply') hasTrackedSupportReply = true;

      emailHistory.push({
        id: em.id,
        trackingId: em.trackingId,
        resendId: em.resendId,
        emailType: em.emailType,
        type: em.typeLabel,
        subject: em.subject,
        status: em.status,
        sentAt: em.sentAt,
        deliveredAt: em.deliveredAt,
        openedAt: em.openedAt,
        openCount: em.openCount,
        isMppOpen: em.isMppOpen,
        clickedAt: em.clickedAt,
        clickCount: em.clickCount,
        lastClickedUrl: em.lastClickedUrl,
        bouncedAt: em.bouncedAt,
        bounceReason: em.bounceReason,
        complainedAt: em.complainedAt,
        landedAt: em.landedAt,
        detail: [
          em.couponCode ? `Coupon ${em.couponCode}` : '',
          em.resendId ? `ID ${em.resendId.slice(0, 8)}` : '',
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
      });
    }

    const pushFallbackEmail = (opts: {
      id: string;
      emailType: string;
      subject: string;
      sentAt: string;
      detail?: string;
    }) => {
      emailHistory.push({
        id: opts.id,
        trackingId: null,
        resendId: null,
        emailType: opts.emailType,
        type: getEmailTypeLabel(opts.emailType),
        subject: opts.subject,
        status: 'sent',
        sentAt: opts.sentAt,
        deliveredAt: null,
        openedAt: null,
        openCount: 0,
        isMppOpen: false,
        clickedAt: null,
        clickCount: 0,
        lastClickedUrl: null,
        bouncedAt: null,
        bounceReason: null,
        complainedAt: null,
        landedAt: null,
        detail: opts.detail,
      });
    };

    for (const c of enrichedCarts) {
      if (c.status === 'recovery_sent' && !trackedCartEmailIds.has(String(c.id))) {
        pushFallbackEmail({
          id: `cart_email_${c.id}`,
          emailType: 'abandoned_cart_7h',
          subject: 'Il tuo cofanetto Isabel Pepe + un ulteriore -10% riservato per Natale',
          sentAt: c.updated_at || c.created_at,
          detail: 'Coupon NATALE30 (-30%)',
        });
      }
    }

    for (const o of enrichedOrders) {
      if (!trackedOrderIds.has(String(o.id))) {
        pushFallbackEmail({
          id: `ord_conf_${o.id}`,
          emailType: 'order_confirmation',
          subject: `Il tuo ordine è confermato #${String(o.id).slice(0, 8).toUpperCase()}`,
          sentAt: o.created_at,
          detail: `€${Number(o.amount_total || 0).toFixed(2)}`,
        });
      }
      if (o.shipped_at && !trackedEmails.some((em) => em.orderId === String(o.id) && em.emailType === 'shipping_notification')) {
        pushFallbackEmail({
          id: `ord_ship_${o.id}`,
          emailType: 'shipping_notification',
          subject: `I tuoi gioielli sono in viaggio (#${String(o.id).slice(0, 8).toUpperCase()})`,
          sentAt: o.shipped_at,
          detail: o.tracking_code ? `Tracking: ${o.tracking_code}` : undefined,
        });
      }
    }

    for (const s of subscriptions) {
      if (!hasTrackedPrivilege) {
        pushFallbackEmail({
          id: `sub_${s.id}`,
          emailType: 'privilege_welcome',
          subject: "Il tuo 10% di Benvenuto — L'Universo Isabel Pepe",
          sentAt: s.created_at,
          detail: 'Coupon PRIVILEGE10',
        });
      }
    }

    for (const m of supportMessages) {
      if (m.admin_reply && m.replied_at && !hasTrackedSupportReply) {
        pushFallbackEmail({
          id: `sup_${m.id}`,
          emailType: 'support_reply',
          subject: `Re: ${m.subject || 'Richiesta Concierge'}`,
          sentAt: m.replied_at,
        });
      }
    }

    emailHistory.sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());

    // Build Clean Human-Readable Timeline (zero raw JSON, burst-deduped)
    type TimelineEntry = {
      id: string;
      timestamp: string;
      icon: string;
      tone: 'gold' | 'emerald' | 'amber' | 'blue' | 'navy' | 'muted';
      title: string;
      description: string;
      path?: string;
      _dedupKey?: string;
    };

    const rawTimeline: TimelineEntry[] = [];

    for (const o of enrichedOrders) {
      const names = (o.items || []).map((i: any) => `${i.quantity || 1}× ${i.name}`).join(', ');
      rawTimeline.push({
        id: `tl_order_${o.id}`,
        timestamp: o.created_at,
        icon: '🛍️',
        tone: 'emerald',
        title: `Ordine Completato #${String(o.id).slice(0, 8).toUpperCase()}`,
        description: `${names || 'Gioielli Isabel Pepe'} — Totale €${Number(o.amount_total || 0).toFixed(2)}`,
        path: '/success',
      });
    }

    for (const c of enrichedCarts) {
      const names = (c.cart_items || []).map((i: any) => `${i.quantity || 1}× ${i.name}`).join(', ');
      rawTimeline.push({
        id: `tl_cart_${c.id}`,
        timestamp: c.last_active_at || c.created_at,
        icon: '🛒',
        tone: c.status === 'recovered' ? 'emerald' : 'amber',
        title:
          c.status === 'recovered'
            ? 'Carrello Recuperato con Acquisto'
            : 'Carrello Salvato nel Checkout',
        description: `${names || 'Articoli nel carrello'} — €${Number(c.total_amount || 0).toFixed(2)}`,
        path: '/cart',
      });
    }

    for (const cs of consents) {
      rawTimeline.push({
        id: `tl_consent_${cs.id}`,
        timestamp: cs.created_at,
        icon: '🛡️',
        tone: cs.marketing ? 'emerald' : 'muted',
        title: cs.marketing
          ? 'Consenso GDPR Marketing & Analytics Attivato'
          : 'Consenso GDPR Solo Essenziali',
        description: cs.marketing
          ? 'Ha autorizzato tracciamento personalizzato ed email di recupero / promozioni'
          : 'Ha accettato solo i cookie tecnici essenziali',
      });
    }

    for (const s of subscriptions) {
      rawTimeline.push({
        id: `tl_sub_${s.id}`,
        timestamp: s.created_at,
        icon: '👑',
        tone: 'gold',
        title: 'Iscrizione Privilege Club / Newsletter',
        description: `Canale: ${s.source || 'Sito web'} · Inviato codice benvenuto PRIVILEGE10`,
      });
    }

    for (const m of supportMessages) {
      rawTimeline.push({
        id: `tl_msg_${m.id}`,
        timestamp: m.created_at,
        icon: '💬',
        tone: 'navy',
        title: `Richiesta Concierge: ${m.subject || 'Assistenza'}`,
        description: String(m.message || '').slice(0, 140),
      });
    }

    for (const ev of events) {
      const cPath = cleanPath(ev.path);
      if (ev.event_name === 'view_item') {
        const matched = resolveProduct({
          id: ev.product_id || ev.event_data?.product_id,
          slug: ev.product_slug || ev.event_data?.product_slug,
          name: ev.product_name || ev.event_data?.product_name,
          path: ev.path,
        });
        const label = matched?.name || ev.product_name || ev.event_data?.product_name || cPath;
        const priceNum = Number(matched?.discount_price || matched?.price || ev.product_price || 0);
        const chan = ev.event_data?.channel ? ` · da ${ev.event_data.channel}` : '';
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '💍',
          tone: 'gold',
          title: 'Gioiello Osservato',
          description: `${label}${priceNum > 0 ? ` (€${priceNum.toFixed(2)})` : ''}${chan}`,
          path: cPath,
          _dedupKey: `prod:${(matched?.id || label).toLowerCase()}`,
        });
      } else if (ev.event_name === 'add_to_cart') {
        const label = ev.product_name || ev.event_data?.product_name || cPath;
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '👜',
          tone: 'amber',
          title: 'Aggiunto al Carrello',
          description: `${ev.quantity || 1}× ${label}${ev.cart_total ? ` — Totale carrello €${Number(ev.cart_total).toFixed(2)}` : ''}`,
          path: cPath,
        });
      } else if (ev.event_name === 'begin_checkout') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '💳',
          tone: 'navy',
          title: 'Avviato Checkout',
          description: `Procedura di pagamento avviata${ev.cart_total ? ` (€${Number(ev.cart_total).toFixed(2)})` : ''}`,
          path: cPath,
        });
      } else if (ev.event_name === 'abandoned_cart_2h') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '📣',
          tone: 'blue',
          title: 'Sync Automatico CRM & Meta Ads (2h)',
          description: 'Carrello segnalato come abbandonato e sincronizzato con Meta CAPI',
        });
      } else if (ev.event_name === 'abandoned_cart_recovery_email') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '✉️',
          tone: 'emerald',
          title: 'Email Recupero Automatica Inviata (7h)',
          description: `Inviata email con coupon ${ev.coupon_code || 'NATALE30'} via Resend`,
        });
      } else if (ev.event_name === 'email_delivered') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '✅',
          tone: 'emerald',
          title: 'Email Consegnata in Casella',
          description: `${ev.event_data?.subject || getEmailTypeLabel(ev.event_data?.email_type)}`,
        });
      } else if (ev.event_name === 'email_delivery_delayed') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '⏳',
          tone: 'amber',
          title: 'Consegna Email Ritardata',
          description: 'Il server ricevente ha posticipato temporaneamente la consegna',
        });
      } else if (ev.event_name === 'email_opened') {
        const ref = ev.event_data?.tracking_id || ev.event_data?.resend_id || ev.id;
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '👁️',
          tone: 'gold',
          title: ev.event_data?.is_mpp_open ? 'Email Aperta (Apple Mail Proxy)' : 'Email Aperta dalla Cliente',
          description: `${ev.event_data?.subject || getEmailTypeLabel(ev.event_data?.email_type)}`,
          path: `/email/open/${ref}`,
          _dedupKey: `email_open:${ref}`,
        });
      } else if (ev.event_name === 'email_clicked') {
        const ref = ev.event_data?.tracking_id || ev.event_data?.resend_id || ev.id;
        const cleanDest = cleanClickedPath(ev.event_data?.clicked_url) || '/shop';
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '🖱️',
          tone: 'navy',
          title: "Click nell'Email — Ritorno al Sito",
          description: `Ha cliccato il pulsante nell'email verso ${cleanDest}`,
          path: `/email/click/${ref}`,
          _dedupKey: `email_click:${ref}`,
        });
      } else if (ev.event_name === 'recovery_link_landed') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '🎯',
          tone: 'emerald',
          title: 'Ritornata sul Sito dal Link Recupero',
          description: 'Carrello ripristinato automaticamente con sconto NATALE30',
        });
      } else if (ev.event_name === 'email_bounced') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '⚠️',
          tone: 'amber',
          title: 'Email Non Consegnata (Bounce)',
          description: ev.event_data?.bounce_reason || 'Indirizzo email non raggiungibile',
        });
      } else if (ev.event_name === 'email_complained') {
        rawTimeline.push({
          id: `tl_ev_${ev.id}`,
          timestamp: ev.created_at,
          icon: '🚫',
          tone: 'amber',
          title: 'Segnalazione Spam Email',
          description: 'La destinataria ha contrassegnato il messaggio come spam',
        });
      }
    }

    for (const pv of pageViews) {
      const cPath = cleanPath(pv.path);
      const slug = extractProductSlug(pv.path);
      const matched = slug ? resolveProduct({ slug }) : null;
      const srcLabel = pv.traffic_channel && pv.traffic_channel !== 'Direct'
        ? ` (${pv.traffic_channel}${pv.city ? ` · ${pv.city}` : ''})`
        : pv.city
        ? ` (${pv.city})`
        : '';

      rawTimeline.push({
        id: `tl_pv_${pv.id}`,
        timestamp: pv.created_at,
        icon: matched ? '💍' : '👀',
        tone: matched ? 'gold' : 'blue',
        title: matched ? 'Visita Scheda Gioiello' : 'Visita Pagina Sito',
        description: `${matched ? matched.name : cPath === '/' ? 'Home Page' : cPath}${srcLabel}`,
        path: cPath,
        _dedupKey: matched ? `prod:${String(matched.id).toLowerCase()}` : `path:${cPath}`,
      });
    }

    // Sort newest first & collapse burst duplicates within 20s window
    rawTimeline.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    const timeline: Omit<TimelineEntry, '_dedupKey'>[] = [];
    for (const entry of rawTimeline) {
      if (entry._dedupKey) {
        const lastSame = timeline.find((existing) => {
          const samePath = existing.path === entry.path;
          const withinWindow =
            Math.abs(new Date(existing.timestamp).getTime() - new Date(entry.timestamp).getTime()) < 20000;
          return samePath && withinWindow && (existing.title === entry.title || entry._dedupKey?.startsWith('prod:'));
        });
        if (lastSame) continue;
      }
      const { _dedupKey, ...cleanEntry } = entry;
      timeline.push(cleanEntry);
    }

    // Build Journey & First-Touch Attribution
    const earliestSession = sessions.length > 0 ? sessions[sessions.length - 1] : null;
    const earliestPv = pageViews.length > 0 ? pageViews[pageViews.length - 1] : null;
    const firstTouchSource = earliestSession || earliestPv;

    const firstTouch = {
      channel:
        firstTouchSource?.traffic_channel ||
        primaryCust?.acquisition_source ||
        primarySub?.source ||
        'Direct',
      utmSource: firstTouchSource?.utm_source || primarySub?.utm_source || null,
      utmCampaign:
        firstTouchSource?.utm_campaign ||
        primaryCust?.campaign_name ||
        primarySub?.utm_campaign ||
        null,
      referrerHost: firstTouchSource?.referrer_host || null,
      city: firstTouchSource?.city || null,
      region: firstTouchSource?.region || null,
      country: firstTouchSource?.country || 'IT',
      deviceType: firstTouchSource?.device_type || null,
      browser: firstTouchSource?.browser || null,
      os: firstTouchSource?.os || null,
      screenResolution: firstTouchSource?.screen_resolution || null,
      entryPath: cleanPath(firstTouchSource?.entry_path || firstTouchSource?.path || '/'),
      firstSeenAt:
        firstTouchSource?.started_at ||
        firstTouchSource?.created_at ||
        primaryCrm?.created_at ||
        enrichedCarts[0]?.created_at ||
        null,
    };

    const ltv =
      enrichedOrders.reduce((s, o) => s + Number(o.amount_total || 0), 0) ||
      Number(primaryCust?.total_spent || 0);
    const activeCartValue = enrichedCarts
      .filter((c) => c.status === 'abandoned' || c.status === 'recovery_sent')
      .reduce((s, c) => s + Number(c.total_amount || 0), 0);

    const hasCart = enrichedCarts.length > 0 || sessions.some((s) => s.added_to_cart);
    const hasCheckout = sessions.some((s) => s.started_checkout) || enrichedOrders.length > 0;
    const hasOrder = enrichedOrders.length > 0;
    const hasEmailOpened = trackedEmails.some((e) => Boolean(e.openedAt));
    const hasEmailClicked = trackedEmails.some((e) => Boolean(e.clickedAt || e.landedAt));

    const interestScore = Math.min(
      100,
      Math.round(
        Math.min(25, Math.max(1, sessions.length) * 10) +
          Math.min(25, viewedProducts.length * 12) +
          (hasCart ? 25 : 0) +
          (hasCheckout ? 15 : 0) +
          (hasOrder ? 25 : 0) +
          (marketingConsent ? 10 : 0) +
          (hasEmailOpened ? 5 : 0) +
          (hasEmailClicked ? 10 : 0)
      )
    );

    const lastActivityAt =
      sessions[0]?.last_active_at ||
      timeline[0]?.timestamp ||
      primaryCrm?.updated_at ||
      enrichedCarts[0]?.updated_at ||
      null;

    return NextResponse.json({
      profile: {
        displayName,
        firstName,
        lastName,
        email: resolvedEmail,
        phone: resolvedPhone,
        visitorIds: visitorIdsArr,
        role: primaryIdentity?.role || (hasOrder ? 'customer' : 'lead'),
        marketingConsent,
        tags: mergedTags,
        notes,
        createdAt:
          primaryCust?.created_at ||
          primaryCrm?.created_at ||
          firstTouch.firstSeenAt ||
          null,
      },
      kpis: {
        ltv,
        ordersCount: enrichedOrders.length || Number(primaryCust?.orders_count || 0),
        activeCartValue,
        sessionsCount: sessions.length || (pageViews.length > 0 ? 1 : 0),
        pageViewsCount:
          sessions.reduce((sum, s) => sum + Number(s.page_views_count || 0), 0) ||
          pageViews.length,
        viewedProductsCount: viewedProducts.length,
        interestScore,
        lastActivityAt,
      },
      firstTouch,
      carts: enrichedCarts,
      orders: enrichedOrders,
      viewedProducts,
      emailHistory,
      timeline: timeline.slice(0, 60),
      sessions,
      consents,
      identities,
      subscriptions,
      supportMessages,
      resendWebhookConfigured: Boolean(process.env.RESEND_WEBHOOK_SECRET),
    });
  } catch (error: any) {
    console.error('Customer Dossier GET error:', error);
    return NextResponse.json({ error: error?.message || 'Internal error' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    let visitorId = typeof body.visitorId === 'string' ? body.visitorId.trim() : '';
    const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : undefined;
    const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : undefined;
    const phone = typeof body.phone === 'string' ? body.phone.trim() : undefined;
    const notes = typeof body.notes === 'string' ? body.notes.trim() : undefined;
    const tags = Array.isArray(body.tags)
      ? Array.from(new Set(body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)))
      : typeof body.tags === 'string'
      ? parseTags(body.tags)
      : undefined;

    if (!email && !visitorId) {
      return NextResponse.json(
        { error: 'Specifica almeno email o visitorId per salvare' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();

    // Update crm_contacts if email present (note: crm_contacts does not have internal_notes)
    if (email) {
      const { data: existingCrm } = await supabaseAdmin
        .from('crm_contacts')
        .select('id, visitor_id')
        .ilike('email', email)
        .maybeSingle();

      if (!visitorId && existingCrm?.visitor_id) {
        visitorId = String(existingCrm.visitor_id);
      }

      const crmPatch: Record<string, any> = { updated_at: nowIso };
      if (firstName !== undefined) crmPatch.first_name = firstName || null;
      if (lastName !== undefined) crmPatch.last_name = lastName || null;
      if (phone !== undefined) crmPatch.phone = phone || null;
      if (tags !== undefined) crmPatch.tags = tags;

      if (existingCrm?.id) {
        await supabaseAdmin.from('crm_contacts').update(crmPatch).eq('id', existingCrm.id);
      } else {
        await supabaseAdmin.from('crm_contacts').upsert(
          {
            email,
            ...crmPatch,
            tags: tags || ['isabel-pepe'],
            status: 'lead',
            created_at: nowIso,
          },
          { onConflict: 'email' }
        );
      }

      // Update customers table if customer exists
      const { data: existingCust } = await supabaseAdmin
        .from('customers')
        .select('id')
        .ilike('email', email)
        .maybeSingle();

      if (existingCust?.id) {
        const custPatch: Record<string, any> = {};
        if (firstName !== undefined) custPatch.first_name = firstName || null;
        if (lastName !== undefined) custPatch.last_name = lastName || null;
        if (phone !== undefined) custPatch.phone = phone || null;
        if (tags !== undefined) custPatch.tags = tags;
        if (notes !== undefined) custPatch.internal_notes = notes;
        if (Object.keys(custPatch).length > 0) {
          await supabaseAdmin.from('customers').update(custPatch).eq('id', existingCust.id);
        }
      }
    }

    // Persist notes & identity in visitor_identities if visitorId is present
    if (visitorId) {
      const { data: existingVid } = await supabaseAdmin
        .from('visitor_identities')
        .select('*')
        .eq('visitor_id', visitorId)
        .maybeSingle();

      const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
      await supabaseAdmin.from('visitor_identities').upsert(
        {
          visitor_id: visitorId,
          name: fullName || existingVid?.name || email || 'Cliente',
          email: email || existingVid?.email || null,
          phone: phone !== undefined ? phone || null : existingVid?.phone || null,
          role: existingVid?.role || 'customer',
          notes: notes !== undefined ? notes || null : existingVid?.notes || null,
          updated_at: nowIso,
        },
        { onConflict: 'visitor_id' }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Customer Dossier PATCH error:', error);
    return NextResponse.json({ error: error?.message || 'Internal error' }, { status: 500 });
  }
}
