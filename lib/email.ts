import crypto from 'crypto';
import {
  buildClickTrackUrl,
  buildOpenPixelUrl,
  createEmailTrackingToken,
  recordEmailTelemetryEvent,
} from '@/lib/email-telemetry';
import { isTrustedMediaUrl } from '@/lib/url-safety';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com').replace(/\/$/, '');

function getEmailConfig() {
  return {
    apiKey: process.env.RESEND_API_KEY || '',
    senderEmail: process.env.RESEND_FROM_EMAIL || 'Isabel Pepe <info@isabelpepe.com>',
    siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.isabelpepe.com').replace(/\/$/, ''),
  };
}

function escHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatOrderShippingAddress(shippingAddress: any): string {
  if (!shippingAddress) return '';
  if (typeof shippingAddress === 'string') return shippingAddress.trim();
  return [
    shippingAddress?.line1,
    shippingAddress?.line2,
    shippingAddress?.postal_code,
    shippingAddress?.city,
    shippingAddress?.state,
    shippingAddress?.country,
  ]
    .filter(Boolean)
    .join(', ');
}

export interface EmailTrackingMeta {
  trackingId?: string;
  emailType: string;
  cartId?: string | null;
  orderId?: string | null;
  visitorId?: string | null;
  couponCode?: string | null;
  skipTelemetry?: boolean;
  pixelAlreadyEmbedded?: boolean;
}

function sanitizeResendTagValue(val: string): string {
  return String(val || 'na').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'na';
}

function injectOpenPixelHtml(html: string, pixelUrl: string): string {
  const pixelTag = `<img src="${escHtml(pixelUrl)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;outline:none;text-decoration:none;opacity:0;" />`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${pixelTag}</body>`);
  }
  return `${html}${pixelTag}`;
}

async function sendEmail({
  to,
  subject,
  html,
  text,
  tracking,
}: {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  tracking?: EmailTrackingMeta;
}) {
  const { apiKey, senderEmail, siteUrl } = getEmailConfig();

  if (!apiKey) {
    console.warn('⚠️ RESEND_API_KEY non configurata, email saltata.');
    return { success: false, error: 'Missing API key' };
  }

  try {
    const recipientsList = Array.isArray(to) ? to : [to];
    const singleRecipient = recipientsList.length === 1 ? recipientsList[0]?.trim() : null;
    const enableTracking = Boolean(
      !tracking?.skipTelemetry && singleRecipient && singleRecipient.includes('@')
    );
    const trackingId = enableTracking ? tracking?.trackingId || crypto.randomUUID() : undefined;

    let finalHtml = html;
    const tags: Array<{ name: string; value: string }> = [];

    if (enableTracking && trackingId && singleRecipient) {
      const emailType = tracking?.emailType || 'transactional';
      if (!tracking?.pixelAlreadyEmbedded) {
        const token = createEmailTrackingToken({
          tid: trackingId,
          e: singleRecipient,
          t: emailType,
          c: tracking?.cartId || undefined,
          o: tracking?.orderId || undefined,
          v: tracking?.visitorId || undefined,
        });
        finalHtml = injectOpenPixelHtml(finalHtml, buildOpenPixelUrl(token, siteUrl));
      }

      tags.push(
        { name: 'tracking_id', value: sanitizeResendTagValue(trackingId) },
        { name: 'email_type', value: sanitizeResendTagValue(emailType) }
      );
      if (tracking?.cartId) {
        tags.push({ name: 'cart_id', value: sanitizeResendTagValue(tracking.cartId) });
      }
      if (tracking?.orderId) {
        tags.push({ name: 'order_id', value: sanitizeResendTagValue(tracking.orderId) });
      }
      if (tracking?.couponCode) {
        tags.push({ name: 'coupon_code', value: sanitizeResendTagValue(tracking.couponCode) });
      }
    }

    const payload: Record<string, any> = {
      from: senderEmail,
      to: recipientsList,
      subject,
      html: finalHtml,
    };

    if (text) {
      payload.text = text;
    }
    if (tags.length > 0) {
      payload.tags = tags;
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (res.ok) {
      console.log('✅ Email inviata con successo via Resend:', data.id);
      if (enableTracking && trackingId && singleRecipient) {
        await recordEmailTelemetryEvent({
          eventName: 'email_sent',
          trackingId,
          resendId: data.id || null,
          email: singleRecipient,
          emailType: tracking?.emailType || 'transactional',
          subject,
          cartId: tracking?.cartId || null,
          orderId: tracking?.orderId || null,
          visitorId: tracking?.visitorId || null,
          couponCode: tracking?.couponCode || null,
          source: 'resend_send',
        });
      }
      return { success: true, id: data.id, trackingId, data };
    } else {
      console.error('❌ Errore invio Resend:', data);
      return { success: false, error: data };
    }
  } catch (error: any) {
    console.error('❌ Eccezione durante invio email:', error);
    return { success: false, error: error.message };
  }
}

// 1. EMAIL CONFERMA ORDINE & RICEVUTA PAGAMENTO
export type OrderNotificationItem = {
  name: string;
  price: number;
  quantity: number;
  image?: string;
};

export async function sendAdminOrderNotificationEmail({
  orderId,
  customerEmail,
  customerName,
  customerPhone,
  amountTotal,
  items = [],
  shippingAddress,
  appliedCoupon,
  isDemo = false,
}: {
  orderId: string;
  customerEmail: string;
  customerName?: string | null;
  customerPhone?: string | null;
  amountTotal: number;
  items?: OrderNotificationItem[];
  shippingAddress?: any;
  appliedCoupon?: string | null;
  isDemo?: boolean;
}) {
  const { siteUrl } = getEmailConfig();
  const logoUrl = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/logos/03_logo-email-rose-gold.png';
  const shortOrderId = (orderId || 'ORDINE').substring(0, 8).toUpperCase();
  const displayName = (customerName || '').trim() || customerEmail || 'Cliente';
  const totalFormatted = Number(amountTotal || 0).toFixed(2);
  const rawAddress = formatOrderShippingAddress(shippingAddress) || 'Indirizzo registrato su Stripe Checkout';
  const safeName = escHtml(displayName);
  const safeEmail = escHtml(customerEmail || 'Non disponibile');
  const safePhone = escHtml((customerPhone || '').trim() || 'Non fornito');
  const safeCoupon = escHtml((appliedCoupon || '').trim() || 'Nessuno');
  const safeAddress = escHtml(rawAddress);
  const safeFullOrderId = escHtml(orderId);
  const recipients = isDemo
    ? ['sviluppo@creativiastudio.com']
    : ['sviluppo@creativiastudio.com', 'info@isabelpepe.com'];

  const fallbackProductImg = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/editorial/03_cofanetto-luxury-packaging.jpg';
  const itemsList = Array.isArray(items) && items.length > 0 ? items : [];
  const itemsRowsHtml = itemsList.length > 0
    ? itemsList
        .map((item) => {
          const qty = Math.max(1, Number(item.quantity || 1));
          const rowTotal = (Number(item.price || 0) * qty).toFixed(2);
          const itemLabel = escHtml(item.name || 'Gioiello Isabel Pepe');
          const imgUrl =
            item.image && /^https?:\/\//i.test(item.image.trim())
              ? item.image.trim()
              : fallbackProductImg;
          return `
            <tr>
              <td width="64" valign="middle" style="padding: 10px 10px 10px 0; border-bottom: 1px solid #F0EAE6;">
                <img src="${escHtml(imgUrl)}" alt="${itemLabel}" width="54" height="64" style="display: block; width: 54px; height: 64px; object-fit: cover; border-radius: 3px; border: 1px solid #EADFD9; background-color: #FAF8F6;" />
              </td>
              <td valign="middle" style="padding: 10px 0; border-bottom: 1px solid #F0EAE6; font-size: 13px; color: #1A1A1A;">
                <strong>${itemLabel}</strong>
              </td>
              <td valign="middle" style="padding: 10px 8px; border-bottom: 1px solid #F0EAE6; font-size: 12px; color: #555555; text-align: center; white-space: nowrap;">
                x${qty}
              </td>
              <td valign="middle" style="padding: 10px 0; border-bottom: 1px solid #F0EAE6; font-size: 13px; color: #1A1A1A; font-weight: 600; text-align: right; white-space: nowrap;">
                €${rowTotal}
              </td>
            </tr>
          `;
        })
        .join('')
    : `
      <tr>
        <td colspan="4" style="padding: 10px 0; border-bottom: 1px solid #F0EAE6; font-size: 12px; color: #666666;">
          Dettaglio articoli disponibile nel Pannello Ordini Admin.
        </td>
      </tr>
    `;

  const demoBannerHtml = isDemo
    ? `
      <div style="background-color: #FFF8EB; border: 1px solid #E6C78B; color: #7A5410; padding: 10px 14px; border-radius: 3px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; font-weight: 700; text-align: center; margin-bottom: 20px;">
        EMAIL DEMO — Test Live Notifica Ordini (Nessun ordine o addebito reale)
      </div>
    `
    : '';

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${isDemo ? 'DEMO ' : ''}Nuovo Ordine #${escHtml(shortOrderId)} — Isabel Pepe</title>
  <style type="text/css">
    @media (prefers-color-scheme: dark) {
      .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
    }
    [data-ogsc] .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
  </style>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF8F6; margin: 0; padding: 32px 14px; color: #1A1A1A;">
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #FFFFFF; border: 1px solid #EADFD9; border-radius: 4px;">
    <tr>
      <td style="padding: 32px 28px;">
        ${demoBannerHtml}
        <div class="ip-logo-area" style="text-align: center; margin-bottom: 22px; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 10px 14px; border-radius: 4px;">
          <div style="display: inline-block; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 6px 14px; border-radius: 4px;">
            <img src="${logoUrl}" alt="Isabel Pepe" width="150" style="display: block; margin: 0 auto 6px auto; width: 150px; max-width: 150px; height: auto;" />
          </div>
          <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.25em; color: #8A5E58; font-weight: 700; margin: 4px 0 0 0;">
            ${isDemo ? 'Demo Notifica Admin Ordini' : 'Notifica Immediata Nuovo Ordine'}
          </p>
        </div>

        <div style="background-color: #FAF7F5; border: 1px solid #EADFD9; border-radius: 3px; padding: 18px 20px; text-align: center; margin-bottom: 22px;">
          <p style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.16em; color: #8A5E58; margin: 0 0 6px 0;">
            Ordine #${escHtml(shortOrderId)}
          </p>
          <p style="font-family: 'Times New Roman', Times, serif; font-size: 28px; font-weight: 700; color: #1A1A1A; margin: 0 0 4px 0;">
            €${totalFormatted}
          </p>
          <p style="font-size: 11px; color: #777777; margin: 0;">
            ID Completo: ${safeFullOrderId}
          </p>
        </div>

        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 22px; font-size: 13px; line-height: 1.55;">
          <tr>
            <td style="padding: 6px 0; color: #777777; width: 150px;">Cliente:</td>
            <td style="padding: 6px 0; color: #1A1A1A; font-weight: 600;">${safeName}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #777777;">Email:</td>
            <td style="padding: 6px 0;"><a href="mailto:${safeEmail}" style="color: #8A5E58; text-decoration: underline;">${safeEmail}</a></td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #777777;">Telefono:</td>
            <td style="padding: 6px 0; color: #1A1A1A;">${safePhone}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #777777;">Coupon applicato:</td>
            <td style="padding: 6px 0; color: #1A1A1A; font-weight: 600;">${safeCoupon}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #777777; vertical-align: top;">Spedizione:</td>
            <td style="padding: 6px 0; color: #1A1A1A;">${safeAddress}</td>
          </tr>
        </table>

        <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.18em; color: #8A5E58; font-weight: 700; margin: 0 0 8px 0;">
          Articoli Ordinati
        </p>
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="border-top: 1px solid #EADFD9; margin-bottom: 24px;">
          ${itemsRowsHtml}
          <tr>
            <td colspan="3" style="padding: 12px 0 0 0; font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; font-weight: 700; color: #1A1A1A;">
              Totale Incassato (Stripe)
            </td>
            <td style="padding: 12px 0 0 0; text-align: right; font-family: 'Times New Roman', Times, serif; font-size: 18px; font-weight: 700; color: #1A1A1A; white-space: nowrap;">
              €${totalFormatted}
            </td>
          </tr>
        </table>

        <div style="text-align: center; margin-top: 10px;">
          <a href="${siteUrl}/admin?tab=orders" style="display: inline-block; background-color: #1A1A1A; color: #FFFFFF; padding: 13px 26px; text-decoration: none; border-radius: 3px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.16em; font-weight: 600;">
            Apri Pannello Ordini &rarr;
          </a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const itemsText = itemsList.length > 0
    ? itemsList
        .map((it) => {
          const qty = Math.max(1, Number(it.quantity || 1));
          return `- ${it.name || 'Gioiello Isabel Pepe'} x${qty} — €${(Number(it.price || 0) * qty).toFixed(2)}`;
        })
        .join('\n')
    : '- Vedi dettagli nel Pannello Ordini Admin';

  const text = `${isDemo ? '[DEMO NOTIFICA ORDINE] ' : '[NUOVO ORDINE] '}#${shortOrderId} — €${totalFormatted}
ID Ordine: ${orderId}
Cliente: ${displayName} (${customerEmail})
Telefono: ${(customerPhone || '').trim() || 'Non fornito'}
Coupon: ${(appliedCoupon || '').trim() || 'Nessuno'}
Spedizione: ${rawAddress}

Articoli:
${itemsText}

Pannello Ordini: ${siteUrl}/admin?tab=orders`;

  const prefix = isDemo ? '🧪 [DEMO NOTIFICA ORDINE]' : '🚨 [NUOVO ORDINE]';
  return sendEmail({
    to: recipients,
    subject: `${prefix} #${shortOrderId} — €${totalFormatted} · ${displayName}`,
    html,
    text,
    tracking: {
      emailType: 'admin_order_notification',
      orderId,
      skipTelemetry: true,
    },
  });
}

export function buildOrderConfirmationEmailHtml({
  customerName,
  orderId,
  amountTotal,
  items,
  shippingAddress,
  isDemo = false,
}: {
  customerName?: string | null;
  orderId: string;
  amountTotal: number;
  items: Array<{ name: string; price: number; quantity: number; image?: string }>;
  shippingAddress?: any;
  isDemo?: boolean;
}): string {
  const { siteUrl } = getEmailConfig();
  const logoUrl = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/logos/03_logo-email-rose-gold.png';
  const fallbackProductImg = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/editorial/03_cofanetto-luxury-packaging.jpg';
  const shortOrderId = (orderId || 'ORDINE').substring(0, 8).toUpperCase();
  const formattedAddress = escHtml(formatOrderShippingAddress(shippingAddress));

  const itemsHtml = (items || []).map((item) => {
    const qty = Math.max(1, Number(item.quantity || 1));
    const itemName = escHtml(item.name || 'Gioiello Isabel Pepe');
    const imgUrl =
      item.image && /^https?:\/\//i.test(item.image.trim())
        ? item.image.trim()
        : fallbackProductImg;
    return `
    <tr>
      <td width="64" valign="middle" style="padding: 12px 12px 12px 0; border-bottom: 1px solid #F0EAE6;">
        <img src="${escHtml(imgUrl)}" alt="${itemName}" width="54" height="64" style="display: block; width: 54px; height: 64px; object-fit: cover; border-radius: 3px; border: 1px solid #EADFD9; background-color: #FAF8F6;" />
      </td>
      <td valign="middle" style="padding: 12px 0; border-bottom: 1px solid #F0EAE6;">
        <span style="font-family: 'Times New Roman', Times, serif; font-size: 14px; font-weight: 600; color: #1A1A1A; display: block;">
          ${itemName}
        </span>
        <span style="font-size: 11px; color: #777777;">Quantità: ${qty}</span>
      </td>
      <td valign="middle" style="padding: 12px 0; border-bottom: 1px solid #F0EAE6; text-align: right; font-family: 'Times New Roman', Times, serif; font-size: 15px; color: #1A1A1A; font-weight: 600; white-space: nowrap;">
        €${(Number(item.price || 0) * qty).toFixed(2)}
      </td>
    </tr>
  `;
  }).join('');

  const demoBannerHtml = isDemo
    ? `
      <div style="background-color: #FFF8EB; border: 1px solid #E6C78B; color: #7A5410; padding: 10px 14px; border-radius: 3px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; font-weight: 700; text-align: center; margin-bottom: 20px;">
        EMAIL DEMO — Anteprima Conferma Ordine Cliente (Nessun ordine o addebito reale)
      </div>
    `
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${isDemo ? 'DEMO ' : ''}Conferma Ordine Isabel Pepe</title>
  <style type="text/css">
    @media (prefers-color-scheme: dark) {
      .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
    }
    [data-ogsc] .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
  </style>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF8F6; margin: 0; padding: 40px 15px; color: #1A1A1A;">
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 580px; background-color: #FFFFFF; border: 1px solid #EADFD9; border-radius: 4px; box-shadow: 0 4px 15px rgba(0,0,0,0.03);">
    <tr>
      <td style="padding: 40px 30px; text-align: center;">

        ${demoBannerHtml}
        <div class="ip-logo-area" style="background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 8px 14px; border-radius: 4px; margin-bottom: 14px;">
          <div style="display: inline-block; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 4px 12px; border-radius: 4px;">
            <img src="${logoUrl}" alt="Isabel Pepe" width="150" style="display: block; margin: 0 auto 6px auto; width: 150px; max-width: 150px; height: auto;" />
          </div>
          <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.3em; color: #8A5E58; font-weight: 600; margin: 4px 0 0 0;">
            Atelier Privato
          </p>
        </div>
        <div style="height: 1px; width: 60px; background-color: #C0A09A; margin: 0 auto 25px auto;"></div>

        <h2 style="font-family: 'Times New Roman', Times, serif; font-size: 22px; letter-spacing: 0.05em; color: #1A1A1A; margin: 0 0 15px 0; font-weight: normal;">
          Ordine Confermato #${escHtml(shortOrderId)}
        </h2>
        <p style="font-size: 14px; line-height: 1.6; color: #555555; margin: 0 0 25px 0;">
          Gentile <strong>${escHtml(customerName || 'Cliente')}</strong>, grazie per aver scelto Isabel Pepe. Abbiamo ricevuto il tuo ordine e i nostri maestri artigiani stanno già preparando i tuoi gioielli con la massima cura.
        </p>

        <!-- Box Riepilogo Articoli -->
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="text-align: left; margin-bottom: 25px; border-top: 1px solid #F0EAE6;">
          ${itemsHtml}
          <tr>
            <td colspan="2" style="padding: 14px 0 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #777777;">
              Spedizione Express 48h (Assicurata)
            </td>
            <td style="padding: 14px 0 6px 0; text-align: right; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #16a34a; font-weight: bold;">
              Gratis
            </td>
          </tr>
          <tr>
            <td colspan="2" style="padding: 8px 0; font-size: 13px; text-transform: uppercase; letter-spacing: 0.15em; font-weight: bold; color: #1A1A1A;">
              Totale Pagato
            </td>
            <td style="padding: 8px 0; text-align: right; font-family: 'Times New Roman', Times, serif; font-size: 22px; font-weight: bold; color: #1A1A1A; white-space: nowrap;">
              €${Number(amountTotal || 0).toFixed(2)}
            </td>
          </tr>
        </table>

        <!-- Box Spedizione -->
        <div style="background-color: #FAF7F5; border: 1px solid #EADFD9; padding: 18px 20px; text-align: left; border-radius: 2px; margin-bottom: 30px;">
          <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.2em; color: #8A5E58; font-weight: bold; margin: 0 0 6px 0;">
            Indirizzo di Spedizione
          </p>
          <p style="font-size: 13px; color: #333333; margin: 0; line-height: 1.5;">
            ${formattedAddress || 'Indirizzo registrato in fase di checkout'}
          </p>
        </div>

        <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 30px auto;">
          <tr>
            <td align="center" style="border-radius: 2px; background-color: #1A1A1A;">
              <a href="${siteUrl}/account" target="_blank" style="display: inline-block; padding: 16px 36px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 0.2em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                Visualizza lo Stato dell'Ordine &rarr;
              </a>
            </td>
          </tr>
        </table>

        <div style="border-top: 1px solid #F0EAE6; padding-top: 25px; font-size: 11px; line-height: 1.6; color: #888888;">
          <p style="margin: 0 0 6px 0;">
            Ogni gioiello Isabel Pepe include cofanetto luxury regalo, certificato ufficiale di autenticità e garanzia legale di conformità 24 mesi.
          </p>
          <p style="margin: 0; text-transform: uppercase; letter-spacing: 0.15em; color: #AAAAAA; font-size: 10px;">
            Isabel Pepe • Gioielli Demi-Fine Italiani
          </p>
        </div>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendOrderConfirmationEmail({
  customerEmail,
  customerName,
  customerPhone,
  orderId,
  amountTotal,
  items,
  shippingAddress,
  appliedCoupon,
}: {
  customerEmail: string;
  customerName: string;
  customerPhone?: string | null;
  orderId: string;
  amountTotal: number;
  items: Array<{ name: string; price: number; quantity: number; image?: string }>;
  shippingAddress?: any;
  appliedCoupon?: string | null;
}) {
  const html = buildOrderConfirmationEmailHtml({
    customerName,
    orderId,
    amountTotal,
    items,
    shippingAddress,
    isDemo: false,
  });

  const safeOrderName = (customerName || '').trim() || 'cara cliente';
  const customerSendPromise = sendEmail({
    to: customerEmail,
    subject: `✨ Il tuo ordine è confermato, ${safeOrderName} — Isabel Pepe`,
    html,
    tracking: {
      emailType: 'order_confirmation',
      orderId,
      couponCode: appliedCoupon || null,
    },
  });

  // Notifica immediata ad Admin (awaited insieme all'email cliente per evitare kill serverless su Vercel)
  const adminSendPromise = sendAdminOrderNotificationEmail({
    orderId,
    customerEmail,
    customerName,
    customerPhone,
    amountTotal,
    items,
    shippingAddress,
    appliedCoupon,
    isDemo: false,
  });

  const [customerSettled, adminSettled] = await Promise.allSettled([
    customerSendPromise,
    adminSendPromise,
  ]);

  const customerResult =
    customerSettled.status === 'fulfilled'
      ? customerSettled.value
      : { success: false, error: customerSettled.reason };
  const adminResult =
    adminSettled.status === 'fulfilled'
      ? adminSettled.value
      : { success: false, error: adminSettled.reason };

  if (!adminResult.success) {
    console.warn('Admin new order notification warning:', adminResult.error);
  }

  return { ...customerResult, admin: adminResult };
}

// 2. EMAIL NOTIFICA SPEDIZIONE & CODICE TRACKING CORRIERE
export async function sendShippingNotificationEmail({
  customerEmail,
  customerName,
  orderId,
  trackingCode,
  courierName = 'Corriere Espresso',
}: {
  customerEmail: string;
  customerName: string;
  orderId: string;
  trackingCode: string;
  courierName?: string;
}) {
  const shortOrderId = orderId.substring(0, 8).toUpperCase();
  const trackingUrl = `https://www.sda.it/wps/portal/Servizi_online/Ricerca-spedizioni?tracking=${encodeURIComponent(trackingCode)}`;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Il tuo pacco è in viaggio — Isabel Pepe</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF8F6; margin: 0; padding: 40px 15px; color: #1A1A1A;">
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 580px; background-color: #FFFFFF; border: 1px solid #EADFD9; border-radius: 4px; box-shadow: 0 4px 15px rgba(0,0,0,0.03);">
    <tr>
      <td style="padding: 40px 30px; text-align: center;">
        
        <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.3em; color: #8A5E58; font-weight: 600; margin: 0 0 10px 0;">
          Spedizione in Consegna
        </p>
        <h1 style="font-family: 'Times New Roman', Times, serif; font-size: 28px; letter-spacing: 0.25em; text-transform: uppercase; color: #C0A09A; margin: 0 0 20px 0; font-weight: bold;">
          ISABEL PEPE
        </h1>
        <div style="height: 1px; width: 60px; background-color: #C0A09A; margin: 0 auto 25px auto;"></div>

        <h2 style="font-family: 'Times New Roman', Times, serif; font-size: 22px; letter-spacing: 0.05em; color: #1A1A1A; margin: 0 0 15px 0; font-weight: normal;">
          I tuoi gioielli sono in viaggio! 🚚
        </h2>
        <p style="font-size: 14px; line-height: 1.6; color: #555555; margin: 0 0 25px 0;">
          Gentile <strong>${escHtml(customerName || 'Cliente')}</strong>, il tuo ordine <strong>#${escHtml(shortOrderId)}</strong> è stato accuratamente confezionato nel cofanetto regalo ed affidato a <strong>${escHtml(courierName)}</strong>. La consegna è prevista in 24/48 ore lavorative.
        </p>

        <!-- Box Tracking -->
        <div style="background-color: #FAF7F5; border: 1px solid #EADFD9; padding: 22px 20px; text-align: center; border-radius: 2px; margin-bottom: 30px;">
          <p style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.25em; color: #8A5E58; font-weight: bold; margin: 0 0 8px 0;">
            Codice di Tracciamento Ufficiale
          </p>
          <p style="font-family: monospace; font-size: 18px; font-weight: bold; color: #1A1A1A; letter-spacing: 0.15em; margin: 0 0 15px 0;">
            ${escHtml(trackingCode)}
          </p>
          <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto;">
            <tr>
              <td align="center" style="border-radius: 2px; background-color: #8A5E58;">
                <a href="${escHtml(trackingUrl)}" target="_blank" style="display: inline-block; padding: 12px 28px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 10px; text-transform: uppercase; letter-spacing: 0.2em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                  Traccia la Spedizione &rarr;
                </a>
              </td>
            </tr>
          </table>
        </div>

        <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 30px auto;">
          <tr>
            <td align="center" style="border-radius: 2px; background-color: #1A1A1A;">
              <a href="${SITE_URL}/assistenza-clienti" target="_blank" style="display: inline-block; padding: 15px 34px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 0.2em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                Assistenza Clienti &rarr;
              </a>
            </td>
          </tr>
        </table>

        <div style="border-top: 1px solid #F0EAE6; padding-top: 25px; font-size: 11px; line-height: 1.6; color: #888888;">
          <p style="margin: 0 0 6px 0;">
            Per qualsiasi esigenza sulla consegna, rispondi direttamente a questa email o contattaci su WhatsApp.
          </p>
          <p style="margin: 0; text-transform: uppercase; letter-spacing: 0.15em; color: #AAAAAA; font-size: 10px;">
            Isabel Pepe • Gioielli Demi-Fine Italiani
          </p>
        </div>

      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail({
    to: customerEmail,
    subject: `🚚 I tuoi gioielli sono in viaggio, ${customerName || 'cara cliente'} — Isabel Pepe`,
    html,
    tracking: {
      emailType: 'shipping_notification',
      orderId,
    },
  });
}

// Alias per compatibilità Packlink
export async function sendShippingConfirmationEmail(
  customerEmail: string,
  customerName: string,
  trackingCode: string,
  orderId: string
) {
  return sendShippingNotificationEmail({
    customerEmail,
    customerName,
    orderId,
    trackingCode,
    courierName: 'GLS Express 24/48h',
  });
}

// 3. EMAIL BENVENUTA UNIVERSO ISABEL PEPE & PROMO NATALE (NATALE20)
export interface PrivilegeWelcomeEmailParams {
  to?: string;
  email?: string;
  customerEmail?: string;
  firstName?: string;
  customerName?: string;
  couponCode?: string;
  assetBaseUrl?: string;
}

export function generatePrivilegeWelcomeEmailHtml({
  firstName,
  couponCode = 'NATALE20',
  assetBaseUrl,
}: {
  firstName?: string;
  couponCode?: string;
  assetBaseUrl?: string;
}): string {
  const displayName = firstName?.trim() || 'Cliente Esclusiva';
  void assetBaseUrl;
  const logoUrl = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/logos/03_logo-email-rose-gold.png';
  const nataleUrl = `${SITE_URL}/regali/natale`;
  const privacyUrl = `${SITE_URL}/privacy`;
  const unsubscribeUrl = `${SITE_URL}/privacy#unsubscribe`;
  const normalizedCode = couponCode.trim().toUpperCase();
  const discountPercent = normalizedCode === 'NATALE30' ? 30 : normalizedCode === 'NATALE20' ? 20 : 10;
  const isChristmas = normalizedCode.startsWith('NATALE');

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${isChristmas ? `Speciale Natale -${discountPercent}%` : 'Benvenuta nell\'Universo Isabel Pepe'} — Isabel Pepe</title>
  <style type="text/css">
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (prefers-color-scheme: dark) {
      .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
      .ip-logo-sub { color: #5C242D !important; }
    }
    [data-ogsc] .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
    [data-ogsc] .ip-logo-sub { color: #5C242D !important; }
  </style>
</head>
<body style="margin: 0; padding: 32px 14px; background-color: #FAF7F4; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #0D0D0D; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;">
  <div style="display: none; font-size: 1px; color: #FAF7F4; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden; mso-hide: all;">
    Il tuo codice ${escHtml(normalizedCode)} (-${discountPercent}% di sconto) è pronto. Cofanetto regalo rigido luxury e spedizione express 48h inclusi.
  </div>
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E6D1CA; border-radius: 4px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.04); overflow: hidden;">
    
    <!-- Top Decorative Line (Couture Burgundy & Champagne) -->
    <tr>
      <td style="height: 4px; background: linear-gradient(90deg, #4A1F26 0%, #C8969A 50%, #4A1F26 100%); font-size: 0; line-height: 0;">&nbsp;</td>
    </tr>

    ${isChristmas ? `
    <!-- Festive Edition Strip -->
    <tr>
      <td style="background-color: #4A1F26; padding: 9px 20px; text-align: center; border-bottom: 1px solid #C9A882;">
        <p style="margin: 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.28em; color: #F4E6D4; font-weight: 700;">
          EDIZIONE NATALE &middot; PRIVILEGIO RISERVATO -${discountPercent}%
        </p>
      </td>
    </tr>
    ` : ''}

    <!-- Header Section with Official Rose Gold Logo -->
    <tr>
      <td class="ip-logo-area" bgcolor="#FFFFFF" style="padding: 32px 32px 22px 32px; text-align: center; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); border-bottom: 1px solid #F3EAE5;">
        <div style="display: inline-block; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 6px 14px; border-radius: 4px;">
          <img src="${logoUrl}" alt="Isabel Pepe" width="175" style="display: block; margin: 0 auto; width: 175px; max-width: 175px; height: auto;" />
        </div>
      </td>
    </tr>

    <!-- Welcome Body -->
    <tr>
      <td style="padding: 30px 34px 32px 34px; text-align: center;">
        <h2 style="margin: 0 0 16px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 24px; color: #0D0D0D; font-weight: 500; letter-spacing: 0.04em; line-height: 1.35;">
          Benvenuta nell&apos;Universo Isabel Pepe
        </h2>
        <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.75; color: #4A4A4A;">
          Gentile <strong>${escHtml(displayName)}</strong>, è un piacere accoglierti nel mondo <strong>Isabel Pepe</strong>.
        </p>
        <p style="margin: 0 0 26px 0; font-size: 14px; line-height: 1.75; color: #4A4A4A;">
          ${isChristmas
            ? `Per celebrare il Natale abbiamo unito il tuo benvenuto alla nostra promozione festiva: hai subito il <strong style="color: #4A1F26;">${discountPercent}% di sconto</strong> sulle nostre creazioni in Argento 925, Oro 18K a spessore e pietre di pura luce.`
            : `La tua iscrizione ti apre le porte alle nostre creazioni di gioielleria demi-fine: argento 925, placcatura oro 18K a spessore, pietre di pura luce e vantaggi dedicati.`}
        </p>

        <!-- Luxury Coupon Box -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #FAF3F0; border: 1px solid #C8969A; border-radius: 4px; margin: 0 0 32px 0;">
          <tr>
            <td style="padding: 26px 22px; text-align: center;">
              <p style="margin: 0 0 8px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.28em; color: #5C242D; font-weight: 700;">
                ${isChristmas ? 'SPECIALE NATALE · PRIVILEGIO DI BENVENUTO' : 'IL TUO DONO DI BENVENUTO ESCLUSIVO'}
              </p>
              <p style="margin: 0 0 16px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 26px; font-weight: 600; color: #4A1F26; letter-spacing: 0.04em;">
                -${discountPercent}% Riservato per Te
              </p>
              <div style="display: inline-block; background-color: #FFFFFF; border: 1.5px dashed #8A5A5E; padding: 14px 32px; border-radius: 2px; margin-bottom: 14px;">
                <span style="font-family: 'Courier New', Courier, monospace; font-size: 22px; font-weight: bold; letter-spacing: 0.28em; color: #4A1F26;">
                  ${escHtml(normalizedCode)}
                </span>
              </div>
              <p style="margin: 0; font-size: 12px; color: #6E494E; line-height: 1.55;">
                Il codice <strong>${escHtml(normalizedCode)}</strong> si applica in automatico nel carrello usando questa email, oppure inserendolo prima di procedere alla cassa per ottenere subito il <strong>${discountPercent}% di sconto</strong>.
              </p>
            </td>
          </tr>
        </table>

        <!-- 3 Privilege Perks Section -->
        <div style="text-align: left; margin-bottom: 32px; padding: 22px 20px; background-color: #FFFFFF; border-top: 1px solid #F0EAE6; border-bottom: 1px solid #F0EAE6;">
          <p style="margin: 0 0 18px 0; text-align: center; font-size: 11px; text-transform: uppercase; letter-spacing: 0.25em; color: #5C242D; font-weight: 700;">
            COSA INCLUDE LA TUA CREAZIONE
          </p>

          <table width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 14px;">
            <tr>
              <td width="36" valign="top" style="padding-top: 2px;">
                <span style="display: inline-block; width: 24px; height: 24px; line-height: 24px; text-align: center; border-radius: 50%; background-color: #FAF3F0; border: 1px solid #C8969A; color: #4A1F26; font-size: 11px; font-weight: bold;">
                  1
                </span>
              </td>
              <td valign="top">
                <p style="margin: 0 0 3px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 15px; font-weight: 600; color: #0D0D0D;">
                  Cofanetto Regalo Rigido Luxury
                </p>
                <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #666666;">
                  Ogni gioiello demi-fine arriva pronto da donare con custodia rigida firmata, certificato ufficiale e panno in microfibra inclusi.
                </p>
              </td>
            </tr>
          </table>

          <table width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 14px;">
            <tr>
              <td width="36" valign="top" style="padding-top: 2px;">
                <span style="display: inline-block; width: 24px; height: 24px; line-height: 24px; text-align: center; border-radius: 50%; background-color: #FAF3F0; border: 1px solid #C8969A; color: #4A1F26; font-size: 11px; font-weight: bold;">
                  2
                </span>
              </td>
              <td valign="top">
                <p style="margin: 0 0 3px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 15px; font-weight: 600; color: #0D0D0D;">
                  Spedizione Express 48h Gratuita
                </p>
                <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #666666;">
                  Consegna assicurata in tutta Italia senza importo minimo e pacco discreto senza prezzi all&apos;interno.
                </p>
              </td>
            </tr>
          </table>

          <table width="100%" border="0" cellpadding="0" cellspacing="0">
            <tr>
              <td width="36" valign="top" style="padding-top: 2px;">
                <span style="display: inline-block; width: 24px; height: 24px; line-height: 24px; text-align: center; border-radius: 50%; background-color: #FAF3F0; border: 1px solid #C8969A; color: #4A1F26; font-size: 11px; font-weight: bold;">
                  3
                </span>
              </td>
              <td valign="top">
                <p style="margin: 0 0 3px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 15px; font-weight: 600; color: #0D0D0D;">
                  3 Rate Senza Interessi &amp; Reso Facile
                </p>
                <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #666666;">
                  Puoi pagare in 3 comode rate con PayPal, Klarna o Scalapay, con reso gratuito o cambio misura estesi fino al 30 Dicembre per Natale (minimo 14 giorni dalla consegna).
                </p>
              </td>
            </tr>
          </table>
        </div>

        <!-- Luxury CTA Button -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 28px auto;">
          <tr>
            <td align="center" style="border-radius: 2px; background-color: #4A1F26;">
              <a href="${nataleUrl}" target="_blank" style="display: inline-block; padding: 17px 40px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 0.25em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                SCOPRI I REGALI DI NATALE &rarr;
              </a>
            </td>
          </tr>
        </table>

        <!-- Concierge / Atelier Note -->
        <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #888888; font-style: italic;">
          Per informazioni scrivere a <a href="mailto:info@isabelpepe.com" style="color: #5C242D; text-decoration: none;">info@isabelpepe.com</a>
        </p>
      </td>
    </tr>

    <!-- Footer Section -->
    <tr>
      <td style="padding: 26px 34px 32px 34px; background-color: #FAF7F4; border-top: 1px solid #E6D1CA; text-align: center;">
        <p style="margin: 0 0 12px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 13px; letter-spacing: 0.15em; text-transform: uppercase; color: #0D0D0D; font-weight: 600;">
          Isabel Pepe
        </p>
        <p style="margin: 0 0 12px 0; font-size: 11px; line-height: 1.6; color: #888888;">
          Ricevi questa comunicazione perché hai confermato la tua iscrizione all&apos;Universo Isabel Pepe con consenso al trattamento dati.
        </p>
        <p style="margin: 0; font-size: 11px; color: #888888;">
          <a href="${privacyUrl}" target="_blank" style="color: #5C242D; text-decoration: underline; margin: 0 8px;">Informativa Privacy</a>
          &bull;
          <a href="${unsubscribeUrl}" target="_blank" style="color: #5C242D; text-decoration: underline; margin: 0 8px;">Gestione Consensi &amp; Disiscrizione</a>
        </p>
      </td>
    </tr>

  </table>
</body>
</html>`;
}

export function generatePrivilegeWelcomeEmailText({
  firstName,
  couponCode = 'NATALE20',
}: {
  firstName?: string;
  couponCode?: string;
}): string {
  const displayName = firstName?.trim() || 'Cliente Esclusiva';
  const nataleUrl = `${SITE_URL}/regali/natale`;
  const privacyUrl = `${SITE_URL}/privacy`;
  const unsubscribeUrl = `${SITE_URL}/privacy#unsubscribe`;
  const normalizedCode = couponCode.trim().toUpperCase();
  const discountPercent = normalizedCode === 'NATALE30' ? 30 : normalizedCode === 'NATALE20' ? 20 : 10;

  return `ISABEL PEPE
EDIZIONE NATALE · L'UNIVERSO ISABEL PEPE

Benvenuta nell'Universo Isabel Pepe

Gentile ${displayName},
è un piacere accoglierti nel mondo Isabel Pepe.

Per celebrare il Natale abbiamo unito il tuo benvenuto alla promozione festiva: hai subito il ${discountPercent}% di sconto sulle creazioni in Argento 925, Oro 18K a spessore e pietre di pura luce.

--------------------------------------------------
SPECIALE NATALE · PRIVILEGIO DI BENVENUTO
-${discountPercent}% RISERVATO PER TE
CODICE COUPON: ${normalizedCode}
--------------------------------------------------
Il codice ${normalizedCode} si applica automaticamente nel carrello usando questa email, oppure inserendolo prima di andare alla cassa per ottenere subito il ${discountPercent}% di sconto.

COSA INCLUDE LA TUA CREAZIONE:
1. Cofanetto Regalo Rigido Luxury: pronto da donare con certificato ufficiale e panno in microfibra inclusi.
2. Spedizione Express 48h Gratuita: consegna assicurata in tutta Italia, senza prezzi nel pacco.
3. 3 Rate Senza Interessi & Reso Facile: PayPal, Klarna o Scalapay, con reso o cambio misura estesi fino al 30 Dicembre per Natale (minimo 14 giorni dalla consegna).

Scopri i Regali di Natale:
${nataleUrl}

Per informazioni scrivere a info@isabelpepe.com

--------------------------------------------------
Isabel Pepe
Informativa Privacy: ${privacyUrl}
Disiscrizione: ${unsubscribeUrl}
`;
}

export async function sendPrivilegeWelcomeEmail(
  params: PrivilegeWelcomeEmailParams | { to: string; firstName?: string; couponCode?: string }
): Promise<{ success: boolean; id?: string; data?: any; error?: any }> {
  try {
    const targetEmail = params?.to || (params as PrivilegeWelcomeEmailParams)?.customerEmail || (params as PrivilegeWelcomeEmailParams)?.email;
    if (!targetEmail || typeof targetEmail !== 'string' || !targetEmail.includes('@')) {
      console.error('❌ Errore invio email Privilege Welcome: indirizzo email non valido', targetEmail);
      return { success: false, error: 'Indirizzo email mancante o non valido' };
    }

    const firstName = params?.firstName || (params as PrivilegeWelcomeEmailParams)?.customerName || '';
    const couponCode = (params?.couponCode || 'NATALE20').trim().toUpperCase();
    const discountPercent = couponCode === 'NATALE30' ? 30 : couponCode === 'NATALE20' ? 20 : 10;
    const isChristmas = couponCode.startsWith('NATALE');

    const subject = isChristmas
      ? `Il tuo -${discountPercent}% di Natale è attivo — L'Universo Isabel Pepe`
      : "Il tuo 10% di Benvenuto — L'Universo Isabel Pepe";
    const html = generatePrivilegeWelcomeEmailHtml({ firstName, couponCode });
    const text = generatePrivilegeWelcomeEmailText({ firstName, couponCode });

    return await sendEmail({
      to: targetEmail.trim(),
      subject,
      html,
      text,
      tracking: {
        emailType: 'privilege_welcome',
        couponCode,
      },
    });
  } catch (error: any) {
    console.error('❌ Eccezione durante sendPrivilegeWelcomeEmail:', error);
    return { success: false, error: error?.message || error };
  }
}

// 4. EMAIL NOTIFICA ADMIN - NUOVO MESSAGGIO CONCIERGE / ASSISTENZA
export interface SupportAdminNotificationParams {
  ticketId?: string;
  customerName: string;
  customerEmail: string;
  subject: string;
  message: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt?: string;
}

export function generateSupportAdminNotificationEmailHtml({
  ticketId,
  customerName,
  customerEmail,
  subject,
  message,
  ipAddress,
  userAgent,
  createdAt,
}: SupportAdminNotificationParams): string {
  const shortTicketId = ticketId ? ticketId.substring(0, 8).toUpperCase() : 'N/D';
  const adminInboxUrl = `${SITE_URL}/admin?tab=messages`;
  const formattedDate = createdAt
    ? new Date(createdAt).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })
    : new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' });

  // Escape HTML in user content to prevent rendering issues or injection in email clients
  const escapeHtml = (str: string) =>
    (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

  const safeName = escapeHtml(customerName);
  const safeEmail = escapeHtml(customerEmail);
  const safeSubject = escapeHtml(subject);
  const safeMessage = escapeHtml(message).replace(/\n/g, '<br/>');
  const safeIp = escapeHtml(ipAddress || 'Sconosciuto');

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Nuovo Messaggio Concierge — Isabel Pepe</title>
</head>
<body style="margin: 0; padding: 40px 15px; background-color: #FAF8F6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1A1A1A; -webkit-font-smoothing: antialiased;">
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 620px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #EADFD9; border-radius: 4px; box-shadow: 0 8px 25px rgba(0, 0, 0, 0.04); overflow: hidden;">
    
    <!-- Top Decorative Rose Gold Gradient -->
    <tr>
      <td style="height: 4px; background: linear-gradient(90deg, #8A5E58 0%, #C0A09A 50%, #8A5E58 100%);"></td>
    </tr>

    <!-- Header Section -->
    <tr>
      <td style="padding: 36px 32px 20px 32px; text-align: center; background-color: #FFFFFF;">
        <p style="margin: 0 0 8px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.35em; color: #8A5E58; font-weight: 700;">
          CONCIERGE &amp; ASSISTENZA CLIENTI
        </p>
        <h1 style="margin: 0 0 12px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 30px; letter-spacing: 0.25em; text-transform: uppercase; color: #C0A09A; font-weight: 700;">
          ISABEL PEPE
        </h1>
        <div style="height: 1px; width: 60px; background-color: #C0A09A; margin: 0 auto 20px auto;"></div>
        
        <div style="display: inline-block; background-color: #FAF2EF; border: 1px solid #EADFD9; padding: 6px 16px; border-radius: 20px; margin-bottom: 10px;">
          <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em; color: #8A5E58; font-weight: 600;">
            🔔 Nuovo Ticket #${shortTicketId}
          </span>
        </div>
      </td>
    </tr>

    <!-- Main Content Body -->
    <tr>
      <td style="padding: 10px 32px 32px 32px;">
        <h2 style="margin: 0 0 18px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 20px; color: #1A1A1A; font-weight: 600; text-align: center;">
          Nuova Richiesta da ${safeName}
        </h2>
        <p style="margin: 0 0 24px 0; font-size: 13px; line-height: 1.6; color: #555555; text-align: center;">
          È arrivato un nuovo messaggio dal modulo di contatto del sito web. Rispondi rapidamente dalla dashboard admin per garantire un'esperienza cliente d'eccellenza.
        </p>

        <!-- Customer & Ticket Detail Box -->
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FAF7F5; border: 1px solid #EADFD9; border-radius: 4px; margin-bottom: 24px;">
          <tr>
            <td style="padding: 18px 20px;">
              <table width="100%" border="0" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="30%" style="padding: 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #8A5E58; font-weight: bold;">
                    Cliente:
                  </td>
                  <td width="70%" style="padding: 6px 0; font-size: 13px; color: #1A1A1A; font-weight: 600;">
                    ${safeName}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #8A5E58; font-weight: bold;">
                    Email:
                  </td>
                  <td style="padding: 6px 0; font-size: 13px; color: #1A1A1A;">
                    <a href="mailto:${safeEmail}" style="color: #8A5E58; text-decoration: underline; font-weight: 500;">${safeEmail}</a>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #8A5E58; font-weight: bold;">
                    Oggetto:
                  </td>
                  <td style="padding: 6px 0; font-size: 13px; color: #1A1A1A; font-weight: 600;">
                    ${safeSubject}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #8A5E58; font-weight: bold;">
                    Data / Ora:
                  </td>
                  <td style="padding: 6px 0; font-size: 12px; color: #666666;">
                    ${formattedDate}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #8A5E58; font-weight: bold;">
                    Indirizzo IP:
                  </td>
                  <td style="padding: 6px 0; font-size: 12px; color: #777777; font-family: monospace;">
                    ${safeIp}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- Message Body Container -->
        <div style="margin-bottom: 28px;">
          <p style="margin: 0 0 8px 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.2em; color: #8A5E58; font-weight: 700;">
            Messaggio del Cliente:
          </p>
          <div style="background-color: #FFFFFF; border-left: 3px solid #C0A09A; border-top: 1px solid #F0EAE6; border-right: 1px solid #F0EAE6; border-bottom: 1px solid #F0EAE6; padding: 18px 20px; border-radius: 0 4px 4px 0; font-size: 14px; line-height: 1.7; color: #222222;">
            ${safeMessage}
          </div>
        </div>

        <!-- Luxury Action CTA Button -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 28px auto;">
          <tr>
            <td align="center" style="border-radius: 2px; background-color: #1A1A1A;">
              <a href="${adminInboxUrl}" target="_blank" style="display: inline-block; padding: 16px 36px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 0.22em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                Apri Concierge Inbox &amp; Rispondi &rarr;
              </a>
            </td>
          </tr>
        </table>

        <p style="margin: 0; font-size: 11px; text-align: center; color: #888888; font-style: italic;">
          Suggerimento: puoi rispondere direttamente dal pannello admin con modelli luxury preimpostati in 1 click.
        </p>
      </td>
    </tr>

    <!-- Footer Section -->
    <tr>
      <td style="padding: 24px 32px 30px 32px; background-color: #FAF8F6; border-top: 1px solid #EADFD9; text-align: center;">
        <p style="margin: 0 0 4px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 12px; letter-spacing: 0.15em; text-transform: uppercase; color: #1A1A1A; font-weight: 600;">
          Isabel Pepe • Atelier Concierge System
        </p>
        <p style="margin: 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.15em; color: #8A5E58;">
          Notifica Interna ad Alta Priorità
        </p>
      </td>
    </tr>

  </table>
</body>
</html>`;
}

export function generateSupportAdminNotificationEmailText({
  ticketId,
  customerName,
  customerEmail,
  subject,
  message,
  ipAddress,
  createdAt,
}: SupportAdminNotificationParams): string {
  const shortTicketId = ticketId ? ticketId.substring(0, 8).toUpperCase() : 'N/D';
  const adminInboxUrl = `${SITE_URL}/admin?tab=messages`;
  const formattedDate = createdAt
    ? new Date(createdAt).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })
    : new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' });

  return `ISABEL PEPE — CONCIERGE & ASSISTENZA CLIENTI
NUOVO MESSAGGIO RICEVUTO [Ticket #${shortTicketId}]
--------------------------------------------------

DETTAGLI CLIENTE:
- Nome: ${customerName}
- Email: ${customerEmail}
- Oggetto: ${subject}
- Data / Ora: ${formattedDate}
- Indirizzo IP: ${ipAddress || 'Sconosciuto'}

MESSAGGIO:
--------------------------------------------------
${message}
--------------------------------------------------

Per rispondere direttamente con i template luxury:
${adminInboxUrl}

Isabel Pepe • Notifica Interna ad Alta Priorità
`;
}

export async function sendSupportAdminNotificationEmail(
  params: SupportAdminNotificationParams
): Promise<{ success: boolean; id?: string; data?: any; error?: any }> {
  try {
    const { customerName, customerEmail, subject, message } = params;

    if (!customerName || !customerEmail || !subject || !message) {
      console.error('❌ Errore invio email notifica admin: parametri obbligatori mancanti', params);
      return { success: false, error: 'Parametri obbligatori mancanti' };
    }

    const emailSubject = `🛎️ [CONCIERGE] Nuovo Messaggio da ${customerName.trim()} — ${subject.trim()}`;
    const html = generateSupportAdminNotificationEmailHtml(params);
    const text = generateSupportAdminNotificationEmailText(params);

    const recipients = ['info@isabelpepe.com', 'sviluppo@creativiastudio.com'];

    return await sendEmail({
      to: recipients,
      subject: emailSubject,
      html,
      text,
    });
  } catch (error: any) {
    console.error('❌ Eccezione durante sendSupportAdminNotificationEmail:', error);
    return { success: false, error: error?.message || error };
  }
}

// 5. EMAIL RISPOSTA CONCIERGE DIRETTA AL CLIENTE (ONE-CLICK DIRECT REPLY)
export interface SupportReplyEmailParams {
  customerEmail: string;
  customerName: string;
  originalSubject: string;
  originalMessage?: string;
  replyText: string;
  ticketId?: string;
  subject?: string;
}

export function generateSupportReplyEmailHtml({
  customerName,
  originalSubject,
  originalMessage,
  replyText,
  ticketId,
}: {
  customerName: string;
  originalSubject: string;
  originalMessage?: string;
  replyText: string;
  ticketId?: string;
}): string {
  const shortTicketId = ticketId ? ticketId.substring(0, 8).toUpperCase() : '';
  const shopUrl = `${SITE_URL}/shop`;
  const contactUrl = `${SITE_URL}/assistenza-clienti`;
  const privacyUrl = `${SITE_URL}/privacy`;

  const escapeHtml = (str: string) =>
    (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

  const safeName = escapeHtml(customerName?.trim() || 'Gentile Cliente');
  const safeSubject = escapeHtml(originalSubject || 'Richiesta Concierge');
  const safeReply = escapeHtml(replyText).replace(/\n/g, '<br/>');
  const safeOriginalMsg = originalMessage ? escapeHtml(originalMessage).replace(/\n/g, '<br/>') : '';

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Risposta da Isabel Pepe Concierge</title>
</head>
<body style="margin: 0; padding: 40px 15px; background-color: #FAF8F6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1A1A1A; -webkit-font-smoothing: antialiased;">
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #EADFD9; border-radius: 4px; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.04); overflow: hidden;">
    
    <!-- Top Decorative Rose Gold Bar -->
    <tr>
      <td style="height: 4px; background: linear-gradient(90deg, #8A5E58 0%, #C0A09A 50%, #8A5E58 100%);"></td>
    </tr>

    <!-- Header Section -->
    <tr>
      <td style="padding: 42px 36px 20px 36px; text-align: center; background-color: #FFFFFF;">
        <p style="margin: 0 0 8px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.35em; color: #8A5E58; font-weight: 700;">
          ATELIER CONCIERGE &amp; PRIVATE SERVICE
        </p>
        <h1 style="margin: 0 0 12px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 30px; letter-spacing: 0.25em; text-transform: uppercase; color: #C0A09A; font-weight: 700;">
          ISABEL PEPE
        </h1>
        <div style="height: 1px; width: 60px; background-color: #C0A09A; margin: 0 auto 20px auto;"></div>
        
        ${shortTicketId ? `
        <div style="display: inline-block; background-color: #FAF4F2; border: 1px solid #EADFD9; padding: 5px 14px; border-radius: 20px; margin-bottom: 8px;">
          <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em; color: #8A5E58; font-weight: 600;">
            Rif. Richiesta #${shortTicketId}
          </span>
        </div>
        ` : ''}
      </td>
    </tr>

    <!-- Main Message Content -->
    <tr>
      <td style="padding: 10px 36px 32px 36px;">
        <p style="margin: 0 0 20px 0; font-size: 15px; color: #1A1A1A; font-weight: 600;">
          Gentile ${safeName},
        </p>
        
        <!-- Reply Message Body -->
        <div style="font-size: 14px; line-height: 1.8; color: #333333; margin-bottom: 28px;">
          ${safeReply}
        </div>

        <!-- Signature -->
        <div style="margin-bottom: 32px; padding-top: 16px; border-top: 1px solid #F2ECE9;">
          <p style="margin: 0 0 4px 0; font-family: 'Playfair Display', 'Times New Roman', Times, Georgia, serif; font-size: 15px; font-weight: 600; color: #1A1A1A;">
            Elena &amp; Mario Pepe
          </p>
          <p style="margin: 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em; color: #8A5E58;">
            Isabel Pepe Atelier Concierge
          </p>
        </div>

        <!-- Original Message Quote Box -->
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FAF7F5; border-left: 3px solid #C0A09A; border-top: 1px solid #EADFD9; border-right: 1px solid #EADFD9; border-bottom: 1px solid #EADFD9; border-radius: 0 4px 4px 0; margin-bottom: 32px;">
          <tr>
            <td style="padding: 18px 20px;">
              <p style="margin: 0 0 6px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.2em; color: #8A5E58; font-weight: bold;">
                La tua richiesta originale:
              </p>
              <p style="margin: 0 0 8px 0; font-size: 13px; font-weight: 600; color: #1A1A1A;">
                ${safeSubject}
              </p>
              ${safeOriginalMsg ? `
              <div style="font-size: 12px; line-height: 1.6; color: #666666; font-style: italic;">
                "${safeOriginalMsg}"
              </div>
              ` : ''}
            </td>
          </tr>
        </table>

        <!-- Luxury Packaging & Guarantee Badges -->
        <div style="background-color: #FFFFFF; border: 1px solid #F0EAE6; border-radius: 4px; padding: 20px; margin-bottom: 30px; text-align: left;">
          <p style="margin: 0 0 14px 0; text-align: center; font-size: 10px; text-transform: uppercase; letter-spacing: 0.25em; color: #8A5E58; font-weight: 700;">
            Le Garanzie dell'Atelier Isabel Pepe
          </p>
          <table width="100%" border="0" cellpadding="0" cellspacing="0">
            <tr>
              <td width="33%" style="padding: 6px; text-align: center; vertical-align: top;">
                <p style="margin: 0 0 4px 0; font-size: 16px;">🎁</p>
                <p style="margin: 0 0 2px 0; font-size: 11px; font-weight: 600; color: #1A1A1A;">Cofanetto Luxury</p>
                <p style="margin: 0; font-size: 10px; color: #777777; line-height: 1.4;">Incluso in omaggio con panno lucidante</p>
              </td>
              <td width="33%" style="padding: 6px; text-align: center; vertical-align: top; border-left: 1px solid #F0EAE6; border-right: 1px solid #F0EAE6;">
                <p style="margin: 0 0 4px 0; font-size: 16px;">📜</p>
                <p style="margin: 0 0 2px 0; font-size: 11px; font-weight: 600; color: #1A1A1A;">Garanzia Ufficiale</p>
                <p style="margin: 0; font-size: 10px; color: #777777; line-height: 1.4;">24 mesi e certificato di autenticità</p>
              </td>
              <td width="33%" style="padding: 6px; text-align: center; vertical-align: top;">
                <p style="margin: 0 0 4px 0; font-size: 16px;">🚚</p>
                <p style="margin: 0 0 2px 0; font-size: 11px; font-weight: 600; color: #1A1A1A;">Reso &amp; Cambio Facile</p>
                <p style="margin: 0; font-size: 10px; color: #777777; line-height: 1.4;">14 giorni con corriere espresso</p>
              </td>
            </tr>
          </table>
        </div>

        <!-- CTA Button -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 24px auto;">
          <tr>
            <td align="center" style="border-radius: 2px; background-color: #1A1A1A;">
              <a href="${shopUrl}" target="_blank" style="display: inline-block; padding: 16px 36px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 11px; text-transform: uppercase; letter-spacing: 0.2em; font-weight: 600; color: #FFFFFF; text-decoration: none; border-radius: 2px;">
                Visita l'Atelier Online &rarr;
              </a>
            </td>
          </tr>
        </table>

        <p style="margin: 0; font-size: 11px; text-align: center; color: #888888; line-height: 1.5;">
          Per qualsiasi ulteriore informazione o consiglio, puoi rispondere direttamente a questa email.
        </p>
      </td>
    </tr>

    <!-- Footer Section -->
    <tr>
      <td style="padding: 24px 36px 30px 36px; background-color: #FAF8F6; border-top: 1px solid #EADFD9; text-align: center;">
        <p style="margin: 0 0 4px 0; font-family: 'Playfair Display', 'Times New Roman', Times, serif; font-size: 13px; letter-spacing: 0.15em; text-transform: uppercase; color: #1A1A1A; font-weight: 600;">
          Isabel Pepe
        </p>
        <p style="margin: 0 0 10px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.2em; color: #8A5E58;">
          Isabel Pepe Demi-Fine • Gioielli Italiani
        </p>
        <p style="margin: 0; font-size: 11px; color: #888888;">
          <a href="${contactUrl}" target="_blank" style="color: #8A5E58; text-decoration: underline; margin: 0 6px;">Assistenza Clienti</a>
          •
          <a href="${privacyUrl}" target="_blank" style="color: #8A5E58; text-decoration: underline; margin: 0 6px;">Informativa Privacy</a>
        </p>
      </td>
    </tr>

  </table>
</body>
</html>`;
}

export function generateSupportReplyEmailText({
  customerName,
  originalSubject,
  originalMessage,
  replyText,
  ticketId,
}: {
  customerName: string;
  originalSubject: string;
  originalMessage?: string;
  replyText: string;
  ticketId?: string;
}): string {
  const shortTicketId = ticketId ? ticketId.substring(0, 8).toUpperCase() : '';
  const shopUrl = `${SITE_URL}/shop`;

  return `ISABEL PEPE — ATELIER CONCIERGE & PRIVATE SERVICE
${shortTicketId ? `[Riferimento Ticket #${shortTicketId}]\n` : ''}--------------------------------------------------

Gentile ${customerName || 'Cliente'},

${replyText}

--
Elena & Mario Pepe
Isabel Pepe Atelier Concierge
Email: info@isabelpepe.com

--------------------------------------------------
LA TUA RICHIESTA ORIGINALE:
Oggetto: ${originalSubject}
${originalMessage ? `Messaggio: ${originalMessage}\n` : ''}--------------------------------------------------

GARANZIE ISABEL PEPE:
- Cofanetto Luxury Regalo & Panno Lucidante inclusi
- Garanzia Legale 24 mesi e Certificato Ufficiale
- Reso e cambio facile entro 14 giorni

Visita la collezione: ${shopUrl}

Isabel Pepe • Gioielli Demi-Fine Italiani
`;
}

export async function sendSupportReplyEmail(
  params: SupportReplyEmailParams
): Promise<{ success: boolean; id?: string; data?: any; error?: any }> {
  try {
    const {
      customerEmail,
      customerName,
      originalSubject,
      originalMessage,
      replyText,
      ticketId,
      subject,
    } = params;

    if (!customerEmail || !replyText) {
      console.error('❌ Errore invio email risposta concierge: email o testo mancante', params);
      return { success: false, error: 'Email cliente o testo risposta mancante' };
    }

    const emailSubject = subject || (originalSubject && originalSubject.startsWith('Re:') ? originalSubject : `Re: ${originalSubject || 'Richiesta Isabel Pepe Concierge'}`);
    const html = generateSupportReplyEmailHtml({
      customerName,
      originalSubject,
      originalMessage,
      replyText,
      ticketId,
    });
    const text = generateSupportReplyEmailText({
      customerName,
      originalSubject,
      originalMessage,
      replyText,
      ticketId,
    });

    return await sendEmail({
      to: customerEmail.trim(),
      subject: emailSubject,
      html,
      text,
      tracking: {
        emailType: 'support_reply',
      },
    });
  } catch (error: any) {
    console.error('❌ Eccezione durante sendSupportReplyEmail:', error);
    return { success: false, error: error?.message || error };
  }
}

export interface AbandonedCartEmailItem {
  id?: string;
  name: string;
  slug?: string;
  image?: string;
  price: number;
  quantity?: number;
}

export function buildAbandonedCartEmailHtml({
  customerName,
  items,
  recoveryUrl,
  couponCode = 'NATALE30',
  assetBaseUrl,
  openPixelUrl,
}: {
  customerName?: string | null;
  items: AbandonedCartEmailItem[];
  recoveryUrl?: string;
  couponCode?: string;
  assetBaseUrl?: string;
  openPixelUrl?: string;
}): string {
  const { siteUrl } = getEmailConfig();
  void assetBaseUrl;
  const logoUrl = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/logos/03_logo-email-rose-gold.png';
  const ctaUrl = recoveryUrl || `${siteUrl}/shop?coupon=${encodeURIComponent(couponCode)}`;
  const greetingName = customerName && customerName.trim() ? customerName.trim() : 'Gentile Ospite';

  const originalTotal = items.reduce(
    (sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1),
    0
  );
  const afterChristmas20 = originalTotal * 0.8;
  const finalPrice30 = originalTotal * 0.7;
  const savedAmount = originalTotal - finalPrice30;

  const itemsRowsHtml = items
    .map((item) => {
      const qty = Number(item.quantity || 1);
      const unitOriginal = Number(item.price || 0) * qty;
      const unitFinal = unitOriginal * 0.7;
      const safeName = escHtml(item.name || 'Gioiello Isabel Pepe');
      const rawImg = typeof item.image === 'string' && isTrustedMediaUrl(item.image) ? item.image.trim() : null;
      const imgUrl = escHtml(
        rawImg ||
        'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/editorial/03_cofanetto-luxury-packaging.jpg'
      );
      return `
        <tr>
          <td style="padding: 16px 0; border-bottom: 1px solid #EFE5E0;">
            <table border="0" cellpadding="0" cellspacing="0" width="100%">
              <tr>
                <td width="86" valign="top" style="padding-right: 14px;">
                  <img src="${imgUrl}" alt="${safeName}" width="80" height="96" style="display: block; width: 80px; height: 96px; object-fit: cover; border-radius: 3px; border: 1px solid #EADFD9; background-color: #FAF8F6;" />
                </td>
                <td valign="middle" style="text-align: left; padding-right: 12px;">
                  <p style="font-family: 'Times New Roman', Georgia, serif; font-size: 16px; line-height: 1.25; color: #111827; margin: 0 0 5px 0; font-weight: 600;">
                    ${safeName}
                  </p>
                  <p style="font-size: 11px; line-height: 1.45; color: #6B7280; margin: 0; text-transform: uppercase; letter-spacing: 0.06em;">
                    Quantità: ${qty}<br />
                    Argento 925 &amp; Oro 18K
                  </p>
                </td>
                <td valign="middle" style="text-align: right; white-space: nowrap; padding-left: 4px;">
                  <p style="font-size: 12px; color: #9CA3AF; text-decoration: line-through; margin: 0 0 2px 0;">
                    €${unitOriginal.toFixed(2)}
                  </p>
                  <p style="font-family: 'Times New Roman', Georgia, serif; font-size: 18px; color: #4A282D; font-weight: 700; margin: 0;">
                    €${unitFinal.toFixed(2)}
                  </p>
                </td>
              </tr>
              <tr>
                <td colspan="3" style="padding-top: 10px; text-align: left;">
                  <span style="display: inline-block; white-space: nowrap; background-color: #FAF3F0; border: 1px solid #C8969A; color: #4A282D; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 2px; margin-right: 6px; margin-bottom: 4px;">
                    -20% NATALE
                  </span>
                  <span style="display: inline-block; white-space: nowrap; background-color: #4A282D; border: 1px solid #4A282D; color: #FFFFFF; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 2px; margin-bottom: 4px;">
                    -10% EXTRA PER TE
                  </span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>Un pensiero riservato per il tuo gioiello | Isabel Pepe</title>
  <style type="text/css">
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media only screen and (max-width: 520px) {
      .ip-body { padding: 14px 8px !important; }
      .ip-pad { padding-left: 18px !important; padding-right: 18px !important; }
      .ip-h1 { font-size: 21px !important; }
      .ip-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 15px 16px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
      .ip-logo-sub { color: #8A5A5E !important; }
    }
    [data-ogsc] .ip-logo-area { background-color: #FFFFFF !important; background-image: linear-gradient(#FFFFFF, #FFFFFF) !important; }
    [data-ogsc] .ip-logo-sub { color: #8A5A5E !important; }
  </style>
</head>
<body class="ip-body" style="margin: 0; padding: 24px 10px; background-color: #FAF8F6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111827;">
  <div style="display: none; font-size: 1px; color: #FAF8F6; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden; mso-hide: all;">
    Oltre al -20% di Natale hai un extra -10% riservato (-30% complessivo, codice ${escHtml(couponCode)}). Spedizione Express 48h e cofanetto luxury inclusi.
  </div>
  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #FFFFFF; border: 1px solid #E8D9D3; border-radius: 4px; overflow: hidden;">
    <!-- Top Rose Gold Line -->
    <tr>
      <td style="height: 4px; background: linear-gradient(90deg, #4A282D 0%, #C8969A 50%, #4A282D 100%); font-size: 0; line-height: 0;">&nbsp;</td>
    </tr>

    <!-- Header & Official Isabel Pepe Logo (Dark-Mode Safe White Backdrop) -->
    <tr>
      <td class="ip-pad ip-logo-area" bgcolor="#FFFFFF" style="padding: 28px 24px 20px 24px; text-align: center; border-bottom: 1px solid #F3EAE5; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF);">
        <div style="display: inline-block; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); padding: 6px 14px; border-radius: 4px;">
          <img src="${logoUrl}" alt="Isabel Pepe" width="180" style="display: block; margin: 0 auto; width: 180px; max-width: 180px; height: auto;" />
        </div>
        <p class="ip-logo-sub" style="margin: 12px 0 0 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.24em; color: #8A5A5E; font-weight: 600;">
          Atelier Privato · L'Eleganza che Brilla per Sempre
        </p>
      </td>
    </tr>

    <!-- Warm Emotional Greeting -->
    <tr>
      <td class="ip-pad" style="padding: 28px 24px 16px 24px; text-align: center;">
        <h1 class="ip-h1" style="font-family: 'Times New Roman', Georgia, serif; font-size: 24px; line-height: 1.3; color: #111827; font-weight: 500; margin: 0 0 14px 0;">
          Il tuo cofanetto ti sta ancora aspettando, ${escHtml(greetingName)}
        </h1>
        <p style="font-size: 14px; line-height: 1.65; color: #4B5563; margin: 0 0 16px 0;">
          Sappiamo che scegliere il regalo giusto per Natale richiede cuore e attenzione. Per aiutarti a non lasciarti sfuggire gli ultimi pezzi pronti in atelier, oltre al <strong style="color: #4A282D;">20% di Natale</strong> già applicato nel tuo carrello abbiamo aggiunto per te un <strong style="color: #8A5A5E;">ulteriore -10% riservato</strong>.
        </p>

        <!-- Double Discount Ribbon -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin: 16px auto 6px auto; background-color: #FAF3F0; border: 1px solid #C8969A; border-radius: 3px;">
          <tr>
            <td style="padding: 14px 16px; text-align: center;">
              <p style="margin: 0 0 5px 0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.16em; color: #8A5A5E; font-weight: 700;">
                Vantaggio Cumulativo Riservato (-30% Totale)
              </p>
              <p style="margin: 0 0 8px 0; font-family: 'Times New Roman', Georgia, serif; font-size: 18px; color: #4A282D; font-weight: 700; letter-spacing: 0.03em;">
                -20% Natale + -10% Extra
              </p>
              <p style="margin: 0; font-size: 12px; color: #4A282D;">
                Codice applicato: <span style="display: inline-block; background-color: #FFFFFF; border: 1px solid #C8969A; padding: 2px 10px; border-radius: 2px; letter-spacing: 0.14em; font-weight: 700; color: #4A282D; margin-left: 4px;">${escHtml(couponCode)}</span>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- Product Items with Original Strike Price & Badges Below Photo -->
    <tr>
      <td class="ip-pad" style="padding: 0 24px 8px 24px;">
        <table border="0" cellpadding="0" cellspacing="0" width="100%">
          ${itemsRowsHtml}
        </table>
      </td>
    </tr>

    <!-- Clear Price Breakdown -->
    <tr>
      <td class="ip-pad" style="padding: 16px 24px 26px 24px;">
        <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #FAF8F6; border: 1px solid #EADFD9; border-radius: 3px;">
          <tr>
            <td style="padding: 16px 18px;">
              <table border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td style="padding: 4px 0; font-size: 12px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.08em;">Prezzo Originale</td>
                  <td style="padding: 4px 0 4px 12px; text-align: right; white-space: nowrap; font-size: 13px; color: #9CA3AF; text-decoration: line-through;">€${originalTotal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0; font-size: 12px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.08em;">Sconto Natale già inserito (-20%)</td>
                  <td style="padding: 4px 0 4px 12px; text-align: right; white-space: nowrap; font-size: 13px; color: #8A5A5E;">-€${(originalTotal - afterChristmas20).toFixed(2)}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0; font-size: 12px; color: #4A282D; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em;">Ulteriore Sconto Riservato (-10%)</td>
                  <td style="padding: 4px 0 4px 12px; text-align: right; white-space: nowrap; font-size: 13px; color: #4A282D; font-weight: 600;">-€${(afterChristmas20 - finalPrice30).toFixed(2)}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0; font-size: 12px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.08em;">Spedizione Express 48h &amp; Cofanetto Luxury</td>
                  <td style="padding: 4px 0 4px 12px; text-align: right; white-space: nowrap; vertical-align: top; font-size: 11px; color: #15803D; font-weight: 700; text-transform: uppercase;">Inclusi</td>
                </tr>
                <tr>
                  <td colspan="2" style="border-top: 1px solid #E5D6D0; padding-top: 12px; margin-top: 8px;"></td>
                </tr>
                <tr>
                  <td style="font-size: 13px; color: #111827; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em;">Il Tuo Totale Riservato</td>
                  <td style="padding-left: 12px; text-align: right; white-space: nowrap;">
                    <span style="font-size: 12px; color: #9CA3AF; text-decoration: line-through; margin-right: 6px;">€${originalTotal.toFixed(2)}</span>
                    <span style="font-family: 'Times New Roman', Georgia, serif; font-size: 24px; color: #4A282D; font-weight: 700;">€${finalPrice30.toFixed(2)}</span>
                  </td>
                </tr>
                <tr>
                  <td colspan="2" style="text-align: right; padding-top: 4px; font-size: 11px; color: #8A5A5E;">
                    Risparmio complessivo (-30%): <strong>€${savedAmount.toFixed(2)}</strong>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- CTA Button -->
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-top: 22px;">
          <tr>
            <td align="center">
              <a class="ip-cta" href="${escHtml(ctaUrl)}" style="display: inline-block; background-color: #4A282D; color: #FFFFFF; text-decoration: none; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.16em; padding: 16px 30px; border-radius: 3px; border: 1px solid #C8969A;">
                Completa l'Ordine con Extra -10%
              </a>
            </td>
          </tr>
        </table>

        <p style="text-align: center; font-size: 11px; color: #6B7280; margin: 14px 0 0 0;">
          Ordina entro il <strong>18 Dicembre</strong> per la consegna garantita prima di Natale.
        </p>
      </td>
    </tr>

    <!-- Luxury Promises Footer -->
    <tr>
      <td class="ip-pad" style="background-color: #FAF3F0; border-top: 1px solid #EADFD9; padding: 20px 24px; text-align: center;">
        <p style="margin: 0 0 8px 0; font-size: 11px; color: #4A282D; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;">
          Argento 925 · Oro 18K 1 Micron · Cofanetto Luxury &amp; Certificato · 5% Animali
        </p>
        <p style="margin: 0; font-size: 11px; color: #8A5A5E;">
          Isabel Pepe Demi-Fine · <a href="${siteUrl}" style="color: #8A5A5E; text-decoration: underline;">isabelpepe.com</a>
        </p>
      </td>
    </tr>
  </table>
${openPixelUrl ? `  <img src="${escHtml(openPixelUrl)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;outline:none;text-decoration:none;opacity:0;" />` : ''}
</body>
</html>`;
}

export async function sendAbandonedCartEmail({
  customerEmail,
  customerName,
  items,
  recoveryUrl,
  couponCode = 'NATALE30',
  cartId,
  visitorId,
}: {
  customerEmail: string;
  customerName?: string | null;
  items: AbandonedCartEmailItem[];
  recoveryUrl?: string;
  couponCode?: string;
  cartId?: string | null;
  visitorId?: string | null;
}) {
  const { siteUrl } = getEmailConfig();
  const trackingId = crypto.randomUUID();
  const rawCtaUrl = recoveryUrl || `${siteUrl}/shop?coupon=${encodeURIComponent(couponCode)}`;
  const token = createEmailTrackingToken({
    tid: trackingId,
    e: customerEmail,
    t: 'abandoned_cart_7h',
    c: cartId || undefined,
    v: visitorId || undefined,
  });
  const trackedCtaUrl = buildClickTrackUrl(token, rawCtaUrl, siteUrl);
  const openPixelUrl = buildOpenPixelUrl(token, siteUrl);

  const html = buildAbandonedCartEmailHtml({
    customerName,
    items,
    recoveryUrl: trackedCtaUrl,
    couponCode,
    openPixelUrl,
  });

  return await sendEmail({
    to: customerEmail,
    subject: 'Il tuo cofanetto Isabel Pepe + un ulteriore -10% riservato per Natale',
    html,
    tracking: {
      trackingId,
      emailType: 'abandoned_cart_7h',
      cartId: cartId || null,
      visitorId: visitorId || null,
      couponCode,
      pixelAlreadyEmbedded: true,
    },
  });
}

