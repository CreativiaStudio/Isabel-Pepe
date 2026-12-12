import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/utils/supabase/server';
import { LEAD_COOKIE_NAME, verifyLeadAuthToken } from '@/lib/lead-cookie';
import { validateCouponServerSide } from '@/lib/coupons';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('coupon_validate', ip, 25, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Troppi tentativi. Riprova tra un minuto.' }, { status: 429 });
    }

    const body = await req.json();
    const { code, email } = body || {};

    if (!code || typeof code !== 'string') {
      return NextResponse.json({ error: 'Codice non fornito' }, { status: 400 });
    }

    const cookieStore = await cookies();
    const leadCookie = verifyLeadAuthToken(cookieStore.get(LEAD_COOKIE_NAME)?.value);

    let authenticatedEmail: string | null = null;
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.email) authenticatedEmail = user.email.toLowerCase().trim();
    } catch {
      // Non-fatal
    }

    const result = await validateCouponServerSide({
      code,
      email: typeof email === 'string' ? email : null,
      leadCookie,
      authenticatedEmail,
    });

    if (!result.valid) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      code: result.coupon.code,
      discount_percent: result.coupon.discount_percent,
      discount_amount: result.coupon.discount_amount,
    });
  } catch (error) {
    console.error('Coupon validation error:', error);
    return NextResponse.json({ error: 'Errore durante la verifica del codice sconto' }, { status: 500 });
  }
}
