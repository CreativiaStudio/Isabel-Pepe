import { NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { fulfillPaidCheckoutSession } from '@/lib/order-fulfillment';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit('checkout_confirm', ip, 20, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Troppe richieste. Riprova tra poco.' }, { status: 429 });
    }

    const body = await req.json();
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';

    if (!sessionId || !/^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) {
      return NextResponse.json({ error: 'sessionId non valido' }, { status: 400 });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (!session || session.payment_status !== 'paid') {
      return NextResponse.json({ success: false, message: 'Payment not completed' });
    }

    const result = await fulfillPaidCheckoutSession(session, 'confirm');

    return NextResponse.json({
      success: true,
      customerEmail: result.customerEmail,
      customerName: result.customerName,
      amountTotal: result.amountTotal,
      orderId: result.orderId,
    });
  } catch (error) {
    console.error('Error in checkout confirm route:', error);
    return NextResponse.json({ error: 'Errore nella conferma dell\'ordine' }, { status: 500 });
  }
}
