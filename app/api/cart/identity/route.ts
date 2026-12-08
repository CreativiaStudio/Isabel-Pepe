import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';
import { LEAD_COOKIE_NAME, verifyLeadAuthToken } from '@/lib/lead-cookie';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const visitorId = searchParams.get('visitorId')?.trim();

    if (!visitorId) {
      return NextResponse.json({ identified: false });
    }

    // Require either a cryptographically signed HttpOnly lead cookie matching visitorId,
    // OR an authenticated Supabase user session before returning any PII.
    const cookieStore = await cookies();
    const signedCookie = cookieStore.get(LEAD_COOKIE_NAME)?.value;
    const verifiedLead = verifyLeadAuthToken(signedCookie);

    let authenticatedEmail: string | null = null;
    if (verifiedLead && verifiedLead.visitorId === visitorId) {
      authenticatedEmail = verifiedLead.email;
    } else {
      try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.email) {
          authenticatedEmail = user.email.toLowerCase().trim();
        }
      } catch {
        // Ignore cookie store errors outside request scope
      }
    }

    if (!authenticatedEmail) {
      return NextResponse.json({ identified: false });
    }

    const { data: identity } = await supabaseAdmin
      .from('visitor_identities')
      .select('person_name')
      .eq('visitor_id', visitorId)
      .maybeSingle();

    const { data: cart } = await supabaseAdmin
      .from('abandoned_carts')
      .select('email, phone')
      .eq('email', authenticatedEmail)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: contact } = await supabaseAdmin
      .from('crm_contacts')
      .select('email, phone, first_name, last_name')
      .eq('email', authenticatedEmail)
      .maybeSingle();

    const crmName = contact ? [contact.first_name, contact.last_name].filter(Boolean).join(' ') : null;
    const email = cart?.email || contact?.email || authenticatedEmail;
    const phone = cart?.phone || contact?.phone || null;
    const name = identity?.person_name || crmName || null;

    return NextResponse.json({
      identified: true,
      email,
      phone,
      name,
    });
  } catch (error) {
    console.error('Error fetching visitor identity in cart:', error);
    return NextResponse.json({ identified: false });
  }
}
