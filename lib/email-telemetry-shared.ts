export const EMAIL_TELEMETRY_EVENT_NAMES = [
  'email_sent',
  'email_delivered',
  'email_delivery_delayed',
  'email_opened',
  'email_clicked',
  'email_bounced',
  'email_complained',
  'abandoned_cart_recovery_email',
  'recovery_link_landed',
] as const;

export interface AggregatedEmailRecord {
  id: string;
  trackingId: string | null;
  resendId: string | null;
  email: string | null;
  emailType: string;
  typeLabel: string;
  subject: string;
  cartId: string | null;
  orderId: string | null;
  couponCode: string | null;
  status: 'sent' | 'delivered' | 'delayed' | 'bounced' | 'complained';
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
}

const EMAIL_TYPE_LABELS: Record<string, string> = {
  abandoned_cart_7h: 'Recupero Carrello (7h)',
  order_confirmation: 'Conferma Ordine',
  shipping_notification: 'Notifica Spedizione',
  privilege_welcome: 'Benvenuta Privilege Club',
  support_reply: 'Risposta Concierge',
  transactional: 'Email Isabel Pepe',
};

const EMAIL_DEFAULT_SUBJECTS: Record<string, string> = {
  abandoned_cart_7h: 'Il tuo cofanetto Isabel Pepe + un ulteriore -10% riservato per Natale',
  order_confirmation: 'Il tuo ordine è confermato — Isabel Pepe',
  shipping_notification: 'I tuoi gioielli sono in viaggio — Isabel Pepe',
  privilege_welcome: "Il tuo 10% di Benvenuto — L'Universo Isabel Pepe",
  support_reply: 'Risposta da Isabel Pepe Concierge',
  transactional: 'Comunicazione Isabel Pepe',
};

export function getEmailTypeLabel(emailType?: string | null): string {
  const key = (emailType || '').trim();
  return EMAIL_TYPE_LABELS[key] || EMAIL_TYPE_LABELS.transactional;
}

export function cleanClickedPath(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl, 'https://www.isabelpepe.com');
    const cleanSearch = parsed.searchParams.has('coupon')
      ? `?coupon=${parsed.searchParams.get('coupon')}`
      : '';
    return `${parsed.pathname}${cleanSearch}` || '/';
  } catch {
    return String(rawUrl).split('?')[0] || null;
  }
}

export function aggregateEmailTelemetry(rawEvents: any[]): AggregatedEmailRecord[] {
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) return [];

  const relevant = rawEvents
    .filter((ev) =>
      (EMAIL_TELEMETRY_EVENT_NAMES as readonly string[]).includes(ev?.event_name || '')
    )
    .slice()
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  if (relevant.length === 0) return [];

  // Map resendId / cartId / trackingId -> canonical group key
  const keyByTrackingId = new Map<string, string>();
  const keyByResendId = new Map<string, string>();
  const keyByCartId = new Map<string, string>();
  const groups = new Map<
    string,
    {
      rec: AggregatedEmailRecord;
      openTimestamps: number[];
      clickTimestamps: number[];
    }
  >();

  const resolveGroupKey = (ev: any): string => {
    const ed = ev?.event_data || {};
    const tid = typeof ed.tracking_id === 'string' && ed.tracking_id.trim() ? ed.tracking_id.trim() : null;
    const rid = typeof ed.resend_id === 'string' && ed.resend_id.trim() ? ed.resend_id.trim() : null;
    const cid =
      (typeof ed.cart_id === 'string' && ed.cart_id.trim()) ||
      (typeof ed.abandoned_cart_id === 'string' && ed.abandoned_cart_id.trim()) ||
      null;

    const existingKey =
      (tid && keyByTrackingId.get(tid)) ||
      (rid && keyByResendId.get(rid)) ||
      (cid && keyByCartId.get(cid)) ||
      null;

    const canonicalKey =
      existingKey ||
      (tid && `tid:${tid}`) ||
      (rid && `rid:${rid}`) ||
      (cid && `cid:${cid}`) ||
      `ev:${ev.id}`;

    if (tid) keyByTrackingId.set(tid, canonicalKey);
    if (rid) keyByResendId.set(rid, canonicalKey);
    if (cid) keyByCartId.set(cid, canonicalKey);
    return canonicalKey;
  };

  for (const ev of relevant) {
    const ed = ev?.event_data || {};
    const groupKey = resolveGroupKey(ev);

    const tid = typeof ed.tracking_id === 'string' && ed.tracking_id.trim() ? ed.tracking_id.trim() : null;
    const rid = typeof ed.resend_id === 'string' && ed.resend_id.trim() ? ed.resend_id.trim() : null;
    const cid =
      (typeof ed.cart_id === 'string' && ed.cart_id.trim()) ||
      (typeof ed.abandoned_cart_id === 'string' && ed.abandoned_cart_id.trim()) ||
      null;
    const oid =
      (typeof ev.order_id === 'string' && ev.order_id.trim()) ||
      (typeof ed.order_id === 'string' && ed.order_id.trim()) ||
      null;
    const emailType =
      typeof ed.email_type === 'string' && ed.email_type.trim()
        ? ed.email_type.trim()
        : ev.event_name === 'abandoned_cart_recovery_email' || ev.event_name === 'recovery_link_landed'
        ? 'abandoned_cart_7h'
        : 'transactional';
    const emailAddr =
      typeof ed.email === 'string' && ed.email.trim() ? ed.email.trim().toLowerCase() : null;
    const coupon =
      (typeof ev.coupon_code === 'string' && ev.coupon_code.trim()) ||
      (typeof ed.coupon_code === 'string' && ed.coupon_code.trim()) ||
      null;
    const subject =
      (typeof ed.subject === 'string' && ed.subject.trim()) ||
      EMAIL_DEFAULT_SUBJECTS[emailType] ||
      EMAIL_DEFAULT_SUBJECTS.transactional;

    let entry = groups.get(groupKey);
    if (!entry) {
      entry = {
        rec: {
          id: groupKey,
          trackingId: tid,
          resendId: rid,
          email: emailAddr,
          emailType,
          typeLabel: getEmailTypeLabel(emailType),
          subject,
          cartId: cid,
          orderId: oid,
          couponCode: coupon,
          status: 'sent',
          sentAt: ev.created_at,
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
        },
        openTimestamps: [],
        clickTimestamps: [],
      };
      groups.set(groupKey, entry);
    }

    const r = entry.rec;
    if (!r.trackingId && tid) r.trackingId = tid;
    if (!r.resendId && rid) r.resendId = rid;
    if (!r.cartId && cid) r.cartId = cid;
    if (!r.orderId && oid) r.orderId = oid;
    if (!r.email && emailAddr) r.email = emailAddr;
    if (!r.couponCode && coupon) r.couponCode = coupon;
    if (r.emailType === 'transactional' && emailType !== 'transactional') {
      r.emailType = emailType;
      r.typeLabel = getEmailTypeLabel(emailType);
    }
    if (
      typeof ed.subject === 'string' &&
      ed.subject.trim() &&
      (!r.subject || r.subject === EMAIL_DEFAULT_SUBJECTS.transactional)
    ) {
      r.subject = ed.subject.trim();
    }

    const evTs = new Date(ev.created_at).getTime();

    switch (ev.event_name) {
      case 'email_sent':
      case 'abandoned_cart_recovery_email':
        if (new Date(ev.created_at) < new Date(r.sentAt)) {
          r.sentAt = ev.created_at;
        }
        break;

      case 'email_delivered':
        if (!r.deliveredAt) r.deliveredAt = ev.created_at;
        if (r.status === 'sent' || r.status === 'delayed') {
          r.status = 'delivered';
        }
        break;

      case 'email_delivery_delayed':
        if (r.status === 'sent') {
          r.status = 'delayed';
        }
        break;

      case 'email_opened': {
        if (!r.openedAt) r.openedAt = ev.created_at;
        const isRapidTwin = entry.openTimestamps.some((t) => Math.abs(evTs - t) < 15000);
        if (!isRapidTwin) {
          r.openCount += 1;
          entry.openTimestamps.push(evTs);
        }
        if (ed.is_mpp_open) {
          r.isMppOpen = true;
        }
        break;
      }

      case 'email_clicked': {
        if (!r.clickedAt) r.clickedAt = ev.created_at;
        const isRapidTwin = entry.clickTimestamps.some((t) => Math.abs(evTs - t) < 15000);
        if (!isRapidTwin) {
          r.clickCount += 1;
          entry.clickTimestamps.push(evTs);
        }
        if (typeof ed.clicked_url === 'string' && ed.clicked_url.trim()) {
          r.lastClickedUrl = cleanClickedPath(ed.clicked_url.trim()) || ed.clicked_url.trim();
        }
        break;
      }

      case 'recovery_link_landed':
        if (!r.landedAt) r.landedAt = ev.created_at;
        if (!r.clickedAt) {
          r.clickedAt = ev.created_at;
          r.clickCount = Math.max(1, r.clickCount);
        }
        if (!r.lastClickedUrl) {
          r.lastClickedUrl = '/shop?coupon=NATALE30';
        }
        break;

      case 'email_bounced':
        if (!r.bouncedAt) r.bouncedAt = ev.created_at;
        r.status = 'bounced';
        if (typeof ed.bounce_reason === 'string' && ed.bounce_reason.trim()) {
          r.bounceReason = ed.bounce_reason.trim();
        }
        break;

      case 'email_complained':
        if (!r.complainedAt) r.complainedAt = ev.created_at;
        r.status = 'complained';
        break;
    }
  }

  return Array.from(groups.values())
    .map((g) => g.rec)
    .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
}
