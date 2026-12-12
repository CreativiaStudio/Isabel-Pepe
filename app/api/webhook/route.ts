import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { stripe } from '@/lib/stripe';
import { fulfillPaidCheckoutSession } from '@/lib/order-fulfillment';

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

export async function POST(req: Request) {
  if (!webhookSecret) {
    console.error('Missing STRIPE_WEBHOOK_SECRET');
    return NextResponse.json({ error: 'Webhook non configurato' }, { status: 500 });
  }

  const payload = await req.text();
  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Firma webhook mancante' }, { status: 400 });
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  } catch (err: any) {
    console.error('Webhook signature verification failed:', err?.message);
    return NextResponse.json({ error: 'Firma webhook non valida' }, { status: 400 });
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    // Never fulfill unpaid async checkout sessions until Stripe confirms payment_status === 'paid'
    if (event.type === 'checkout.session.completed' && session.payment_status !== 'paid') {
      return NextResponse.json({ received: true, deferred: 'awaiting_async_payment' });
    }
    try {
      await fulfillPaidCheckoutSession(session, 'webhook');
    } catch (err) {
      console.error('Errore webhook processing:', err);
      return NextResponse.json({ error: 'Errore interno webhook' }, { status: 500 });
    }
  }

  return NextResponse.json({ received: true });
}
