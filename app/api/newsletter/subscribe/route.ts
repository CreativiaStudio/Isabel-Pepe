import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

function canonicalRateLimitEmail(email: string): string {
  const [local, domain] = email.toLowerCase().trim().split('@');
  if (!local || !domain) return email.toLowerCase().trim();
  const baseLocal = local.split('+')[0].replace(/\./g, '');
  return `${baseLocal}@${domain}`;
}

export async function POST(req: Request) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Formato richiesta non valido' }, { status: 400 });
    }

    const {
      email,
      gdprConsent,
      consent,
      gdpr_consent,
      source: rawSource,
      firstName,
      first_name,
      lastName,
      last_name,
      phone,
      utmSource,
      utm_source,
      utmMedium,
      utm_medium,
      utmCampaign,
      utm_campaign,
      utmContent,
      utm_content,
      utmTerm,
      utm_term,
      visitorId,
      visitor_id,
      consentId,
      consent_id,
      website_url,
      website_hp,
      confirm_hp,
    } = body || {};

    // 1. Honeypot & Bot Trapping
    const honeypot = website_url || website_hp || confirm_hp;
    const isHoneypotFilled = Boolean(honeypot && String(honeypot).trim().length > 0);

    const userAgent = (req.headers.get('user-agent') || '').slice(0, 500);
    const isKnownCrawler = Boolean(
      userAgent && /googlebot|bingbot|yandex|baiduspider|ahrefsbot|semrushbot|bytespider|gptbot|claudebot|ccbot|anthropic/i.test(userAgent)
    );

    if (isHoneypotFilled || isKnownCrawler) {
      return NextResponse.json({
        success: true,
        message: 'Iscrizione completata',
        coupon: 'NATALE20',
      });
    }

    // 2. Distributed Rate Limiting (prevents Resend email bombing & +alias abuse)
    const ipAddress = getClientIp(req.headers);
    const ipRl = await checkRateLimit('newsletter_ip', ipAddress, 5, 600);
    if (!ipRl.allowed) {
      return NextResponse.json(
        { error: 'Troppe richieste. Riprova tra qualche minuto.' },
        { status: 429 }
      );
    }

    // 3. GDPR Consent Validation
    const hasConsent = gdprConsent === true || consent === true || gdpr_consent === true || gdprConsent === 'true';
    if (!hasConsent) {
      return NextResponse.json(
        { error: 'Consenso GDPR obbligatorio' },
        { status: 400 }
      );
    }

    // 4. Email Validation
    if (
      !email ||
      typeof email !== 'string' ||
      email.trim().length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
      return NextResponse.json(
        { error: 'Email non valida' },
        { status: 400 }
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const canonicalEmail = canonicalRateLimitEmail(normalizedEmail);
    const emailRl = await checkRateLimit('newsletter_email', canonicalEmail, 3, 3600);
    if (!emailRl.allowed) {
      return NextResponse.json(
        { error: 'Hai già effettuato troppe richieste con questo indirizzo. Riprova più tardi.' },
        { status: 429 }
      );
    }

    const cleanStr = (v: unknown, max: number): string | null =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

    const ALLOWED_SOURCES = new Set(['popup_vip', 'footer', 'checkout', 'cart', 'landing', 'privilege_club']);
    const rawSourceClean = typeof rawSource === 'string' ? rawSource.trim().toLowerCase() : 'footer';
    const source = ALLOWED_SOURCES.has(rawSourceClean) ? rawSourceClean : 'footer';

    const subscriberFirstName = cleanStr(firstName || first_name, 80);
    const subscriberLastName = cleanStr(lastName || last_name, 80);
    const subscriberPhone = cleanStr(phone, 32);
    const finalUtmSource = cleanStr(utmSource || utm_source, 120);
    const finalUtmMedium = cleanStr(utmMedium || utm_medium, 120);
    const finalUtmCampaign = cleanStr(utmCampaign || utm_campaign, 120);
    const finalUtmContent = cleanStr(utmContent || utm_content, 120);
    const finalUtmTerm = cleanStr(utmTerm || utm_term, 120);
    const finalVisitorId = cleanStr(visitorId || visitor_id, 128);
    const finalConsentId = cleanStr(consentId || consent_id, 128);
    const effectiveUserAgent = userAgent || 'unknown';

    // 5. Idempotent Upsert into newsletter_subscribers
    const { data: existingSub } = await supabaseAdmin
      .from('newsletter_subscribers')
      .select('id, is_active')
      .eq('email', normalizedEmail)
      .maybeSingle();
    const shouldSendWelcomeEmail = !existingSub || !existingSub.is_active;

    const nowIso = new Date().toISOString();
    const subscriberRecord = {
      email: normalizedEmail,
      first_name: subscriberFirstName,
      last_name: subscriberLastName,
      phone: subscriberPhone,
      source,
      is_active: true,
      consent_given_at: nowIso,
      ip_address: ipAddress,
      user_agent: effectiveUserAgent,
      visitor_id: finalVisitorId,
      consent_id: finalConsentId,
      utm_source: finalUtmSource,
      utm_medium: finalUtmMedium,
      utm_campaign: finalUtmCampaign,
      utm_content: finalUtmContent,
      utm_term: finalUtmTerm,
      updated_at: nowIso,
    };

    const { error: subscriberError } = await supabaseAdmin
      .from('newsletter_subscribers')
      .upsert(subscriberRecord, { onConflict: 'email' });

    if (subscriberError) {
      console.error('Error upserting newsletter subscriber in Supabase:', subscriberError);
      return NextResponse.json(
        { error: 'Errore durante la registrazione al Club Privé' },
        { status: 500 }
      );
    }

    // 6. Synchronize with crm_contacts (never downgrade paying customer status or overwrite existing PII)
    try {
      const { data: existingContact } = await supabaseAdmin
        .from('crm_contacts')
        .select('id, status, tags, first_name, last_name, phone, visitor_id')
        .eq('email', normalizedEmail)
        .maybeSingle();

      const existingTags: string[] = Array.isArray(existingContact?.tags) ? existingContact.tags : [];
      const mergedTags = Array.from(
        new Set([
          ...existingTags,
          'isabel-pepe',
          'privilege-club',
          'newsletter',
          'gdpr-marketing-ok',
        ])
      );

      if (!existingContact) {
        await supabaseAdmin.from('crm_contacts').insert({
          email: normalizedEmail,
          first_name: subscriberFirstName,
          last_name: subscriberLastName,
          phone: subscriberPhone,
          visitor_id: finalVisitorId,
          consent_id: finalConsentId,
          marketing_consent: true,
          tags: mergedTags,
          status: 'lead',
          last_synced_at: nowIso,
          updated_at: nowIso,
        });
      } else {
        await supabaseAdmin
          .from('crm_contacts')
          .update({
            first_name: existingContact.first_name || subscriberFirstName || null,
            last_name: existingContact.last_name || subscriberLastName || null,
            phone: existingContact.phone || subscriberPhone || null,
            visitor_id: existingContact.visitor_id || finalVisitorId,
            consent_id: finalConsentId,
            marketing_consent: true,
            tags: mergedTags,
            status: existingContact.status === 'customer' ? 'customer' : 'lead',
            last_synced_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', existingContact.id);
      }
    } catch (crmErr) {
      console.error('Error syncing CRM contact:', crmErr);
    }

    // 7. Synchronize with customers (add 'Club Privé' tag if customer exists)
    try {
      const { data: existingCustomer } = await supabaseAdmin
        .from('customers')
        .select('id, tags')
        .eq('email', normalizedEmail)
        .maybeSingle();

      if (existingCustomer) {
        let customerTags: string[] = [];
        if (Array.isArray(existingCustomer.tags)) {
          customerTags = existingCustomer.tags;
        } else if (typeof existingCustomer.tags === 'string') {
          try {
            const parsed = JSON.parse(existingCustomer.tags);
            if (Array.isArray(parsed)) customerTags = parsed;
          } catch {
            customerTags = [existingCustomer.tags];
          }
        }

        if (!customerTags.includes('Club Privé') && !customerTags.includes('club-prive')) {
          const updatedTags = [...customerTags, 'Club Privé'];
          await supabaseAdmin
            .from('customers')
            .update({ tags: updatedTags })
            .eq('id', existingCustomer.id);
        }
      }
    } catch (custErr) {
      console.error('Error updating customer Club Privé tag:', custErr);
    }

    // 8. Trigger Welcome Email solo per nuovi iscritti o riattivazioni
    if (shouldSendWelcomeEmail) {
      try {
        const emailModule = await import('@/lib/email');
        if (typeof (emailModule as any).sendPrivilegeWelcomeEmail === 'function') {
          await (emailModule as any).sendPrivilegeWelcomeEmail({
            to: normalizedEmail,
            customerEmail: normalizedEmail,
            customerName: subscriberFirstName
              ? `${subscriberFirstName}${subscriberLastName ? ` ${subscriberLastName}` : ''}`
              : undefined,
            couponCode: 'NATALE20',
          });
        }
      } catch (emailErr) {
        console.warn('Welcome email trigger skipped or error (non-fatal):', emailErr);
      }
    }

    // 9. Return Luxury Welcome Response
    return NextResponse.json({
      success: true,
      message: "Benvenuta nell'Universo Isabel Pepe",
      coupon: 'NATALE20',
    });
  } catch (error) {
    console.error('Newsletter subscribe endpoint error:', error);
    return NextResponse.json(
      { error: 'Errore interno del server' },
      { status: 500 }
    );
  }
}
