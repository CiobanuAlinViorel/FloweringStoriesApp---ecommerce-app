import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { handleError } from '@/lib/server/http';
import { releaseUnpaidOrder } from '@/lib/server/stock';
import { sendOrderConfirmationEmail } from '@/lib/server/email/orderConfirmation';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2026-11-18.endive',
});

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.arrayBuffer();
    const bodyBuffer = Buffer.from(rawBody);
    const signature = req.headers.get('stripe-signature');

    if (!signature) {
      return NextResponse.json({ error: 'Missing Stripe signature' }, { status: 400 });
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        bodyBuffer,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
    } catch (err) {
      console.error(
        'Webhook signature verification failed:',
        err instanceof Error ? err.message : err,
      );
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }

    await connectToDatabase();

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      console.log('📦 Processing completed checkout session for order:', orderId);

      if (orderId) {
        // Actualizează statusul comenzii conform structurii tale
        const updatedOrder = await Order.findByIdAndUpdate(
          orderId,
          {
            status: 'pending', // Păstrează pending conform enum-ului tău
            'payment.status': 'succeeded',
            'payment.stripePaymentIntentId': session.payment_intent as string,
            'payment.amount': session.amount_total ? session.amount_total / 100 : 0, // Convertește din cents
            'payment.currency': session.currency || 'eur',
          },
          { new: true },
        );

        if (updatedOrder) {
          console.log(`✅ Order ${orderId} payment confirmed and status updated`);

          // Trimite email-ul de confirmare automat
          // Sent directly (no public endpoint). An email problem must not fail the webhook:
          // the payment is recorded either way, and Stripe retries would not fix SMTP issues.
          try {
            const result = await sendOrderConfirmationEmail(orderId);
            console.log(`📧 Confirmation email for order ${orderId}: ${result}`);
          } catch (emailError) {
            console.error(`⚠️ Confirmation email failed for order ${orderId}:`, emailError);
          }
        } else {
          console.error(`❌ Could not find or update order ${orderId}`);
        }
      } else {
        console.error('❌ No orderId found in session metadata');
      }
    }

    // Abandoned checkout: Stripe expires the session (24h by default). Cancel the unpaid
    // order and give its stock back; a retried event is a no-op.
    if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      if (orderId) await releaseUnpaidOrder(orderId);
    }

    // Handle other webhook events if needed
    if (event.type === 'payment_intent.payment_failed') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      console.log('❌ Payment failed for payment intent:', paymentIntent.id);

      // Marchează comanda ca eșuată
      if (paymentIntent.metadata?.orderId) {
        await Order.findByIdAndUpdate(paymentIntent.metadata.orderId, {
          'payment.status': 'failed',
        });
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    return handleError(error, 'POST /api/payments/webhook');
  }
}
