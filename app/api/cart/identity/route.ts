import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';
import { LEAD_COOKIE_NAME, verifyLeadAuthToken } from '@/lib/lead-cookie';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const visitorId = searchParams.get('visitorId')?.trim();

    if (!visitorId || visitorId.length > 128) {
      return NextResponse.json({ identified: false });
    }

    const cookieStore = await cookies();
    const signedCookie = cookieStore.get(LEAD_COOKIE_NAME)?.value;
    const verifiedLead = verifyLeadAuthToken(signedCookie);

    // 1. Check for an authenticated Supabase Auth user first (highest trust)
    let authUserEmail: string | null = null;
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.email) {
        authUserEmail = user.email.toLowerCase().trim();
      }
    } catch {
      // Ignore cookie store errors outside request scope
    }

    const isVerifiedLeadCookie = Boolean(
      verifiedLead &&
      verifiedLead.verified === true &&
      verifiedLead.visitorId === visitorId
    );

    // 2. Database PII lookup is permitted ONLY for authenticated users or server-verified recovery sessions.
    // Unverified self-reported lead cookies NEVER trigger a DB lookup by arbitrary email (prevents IDOR).
    const trustedEmail = authUserEmail || (isVerifiedLeadCookie ? verifiedLead!.email : null);

    if (trustedEmail) {
      const { data: cart } = await supabaseAdmin
        .from('abandoned_carts')
        .select('email, phone')
        .eq('email', trustedEmail)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { data: contact } = await supabaseAdmin
        .from('crm_contacts')
        .select('email, phone, first_name, last_name')
        .eq('email', trustedEmail)
        .maybeSingle();

      const crmName = contact ? [contact.first_name, contact.last_name].filter(Boolean).join(' ') : null;
      const email = cart?.email || contact?.email || trustedEmail;
      const phone = cart?.phone || contact?.phone || verifiedLead?.phone || null;
      const name = crmName || verifiedLead?.name || null;

      return NextResponse.json({
        identified: true,
        email,
        phone,
        name,
      });
    }

    // 3. Self-reported lead cookie from this exact browser: return ONLY the data stored in the signed cookie itself
    if (verifiedLead && verifiedLead.visitorId === visitorId) {
      return NextResponse.json({
        identified: true,
        email: verifiedLead.email,
        phone: verifiedLead.phone || null,
        name: verifiedLead.name || null,
      });
    }

    return NextResponse.json({ identified: false });
  } catch (error) {
    console.error('Error fetching visitor identity in cart:', error);
    return NextResponse.json({ identified: false });
  }
}
