import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

const VISITOR_SIG_COOKIE = 'isabel_vid_sig';

function getVisitorSigningKey(): Buffer | null {
  const base = (process.env.LEAD_COOKIE_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!base) return null;
  return crypto.createHmac('sha256', base).update('isabel-pepe:visitor-sig:v1').digest();
}

function signVisitorId(visitorId: string): string | null {
  const key = getVisitorSigningKey();
  if (!key) return null;
  const sig = crypto.createHmac('sha256', key).update(visitorId).digest('base64url');
  return `${visitorId}.${sig}`;
}

function verifyVisitorCookie(rawCookie: string | undefined, expectedVisitorId: string): boolean {
  if (!rawCookie || !rawCookie.includes('.')) return false;
  const key = getVisitorSigningKey();
  if (!key) return false;
  const idx = rawCookie.lastIndexOf('.');
  const vid = rawCookie.slice(0, idx);
  const sig = rawCookie.slice(idx + 1);
  if (vid !== expectedVisitorId || !sig) return false;
  const expectedSig = crypto.createHmac('sha256', key).update(vid).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  try {
    const ipAddress = getClientIp(req.headers);
    const rl = await checkRateLimit('consent_api', ipAddress, 30, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await req.json();
    const { consentId: rawConsentId, visitorId: rawVisitorId, categories, consentType } = body || {};

    if (
      !rawConsentId ||
      typeof rawConsentId !== 'string' ||
      !rawVisitorId ||
      typeof rawVisitorId !== 'string'
    ) {
      return NextResponse.json({ error: 'Missing consentId or visitorId' }, { status: 400 });
    }

    const consentId = rawConsentId.trim().slice(0, 128);
    const visitorId = rawVisitorId.trim().slice(0, 128);
    const userAgent = (req.headers.get('user-agent') || 'unknown').slice(0, 500);

    const essential = true;
    const functional = Boolean(categories?.functional);
    const analytics = Boolean(categories?.analytics);
    const marketing = Boolean(categories?.marketing);
    const safeConsentType =
      typeof consentType === 'string' && ['all', 'essential', 'custom'].includes(consentType)
        ? consentType
        : 'custom';

    const cookieStore = await cookies();
    const hasSignedOwnership = verifyVisitorCookie(
      cookieStore.get(VISITOR_SIG_COOKIE)?.value,
      visitorId
    );

    // 1. Verifica esistenza consent_id: aggiornamento consentito solo allo stesso visitor_id
    const { data: existingConsent } = await supabaseAdmin
      .from('cookie_consents')
      .select('consent_id, visitor_id')
      .eq('consent_id', consentId)
      .maybeSingle();

    if (existingConsent && existingConsent.visitor_id && existingConsent.visitor_id !== visitorId) {
      return NextResponse.json({ error: 'Consent ownership mismatch' }, { status: 403 });
    }

    // If an existing consent record already exists for this visitorId, require matching signed cookie
    // (or matching consentId) BEFORE writing cookie_consents or issuing a signed visitor cookie.
    const { data: priorVisitorConsent } = await supabaseAdmin
      .from('cookie_consents')
      .select('consent_id')
      .eq('visitor_id', visitorId)
      .limit(1)
      .maybeSingle();

    const isOwner =
      hasSignedOwnership ||
      !priorVisitorConsent ||
      priorVisitorConsent.consent_id === consentId;

    if (!isOwner) {
      return NextResponse.json({ error: 'Visitor ownership verification failed' }, { status: 403 });
    }

    const nowIso = new Date().toISOString();

    const { error: consentError } = await supabaseAdmin
      .from('cookie_consents')
      .upsert(
        {
          consent_id: consentId,
          visitor_id: visitorId,
          essential,
          functional,
          analytics,
          marketing,
          consent_type: safeConsentType,
          ip_address: ipAddress,
          user_agent: userAgent,
          policy_version: '1.0',
          updated_at: nowIso,
        },
        { onConflict: 'consent_id' }
      );

    if (consentError) {
      console.error('Error saving cookie consent in Supabase:', consentError);
    }

    // 2. Sincronizza stato consenso su abandoned_carts & crm_contacts (ownership verificata)
    await supabaseAdmin
      .from('abandoned_carts')
      .update({
        consent_id: consentId,
        marketing_consent: marketing,
        updated_at: nowIso,
      })
      .eq('visitor_id', visitorId);

    await supabaseAdmin
      .from('crm_contacts')
      .update({
        consent_id: consentId,
        marketing_consent: marketing,
        updated_at: nowIso,
      })
      .eq('visitor_id', visitorId);

    const res = NextResponse.json({
      success: true,
      consentId,
      categories: { essential, functional, analytics, marketing },
      timestamp: nowIso,
    });

    const signed = signVisitorId(visitorId);
    if (signed) {
      res.cookies.set(VISITOR_SIG_COOKIE, signed, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 365 * 24 * 60 * 60,
      });
    }

    return res;
  } catch (error) {
    console.error('Consent API Server Error:', error);
    return NextResponse.json({ error: 'Errore nel salvataggio del consenso' }, { status: 500 });
  }
}
