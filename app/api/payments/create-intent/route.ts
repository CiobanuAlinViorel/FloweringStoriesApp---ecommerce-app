// app/api/payments/create-intent/route.ts
//
// Starts Stripe Checkout for an order. What Stripe charges is built only from the order saved
// in the database (prices computed by lib/pricing.ts when the order was placed); nothing the
// browser sends can change the amount (audit SEC-01, BL-02, BL-08).
import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import Stripe from 'stripe';
import { z } from 'zod';
import { getAppUrl } from '@/lib/env';
import OrderItem from '@/lib/models/OrderItem';
import '@/lib/models/Product';
import { toCents } from '@/lib/pricing';
import { stripeLinesFor, type SavedOrder, type SavedOrderItem } from '@/lib/server/stripeCheckout';
import { HttpError, handleError } from '@/lib/server/http';
import { ORDER_ACCESS_COOKIE, loadOrderForAccess } from '@/lib/server/orderAccess';
import { clientIp, hitRateLimit, tooManyRequests } from '@/lib/server/rateLimit';
import { objectIdSchema } from '@/lib/validators/objectIdSchema';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2026-11-18.endive',
});

const bodySchema = z.object({ orderId: objectIdSchema });

export async function POST(req: NextRequest) {
  try {
    const limited = await hitRateLimit('checkout', clientIp(req.headers));
    if (!limited.success) return tooManyRequests(limited);

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'A valid order id is required' }, { status: 400 });
    }
    const { orderId } = parsed.data;

    // Owner, admin or a browser with an access grant only (audit SEC-04).
    const access = await loadOrderForAccess(orderId, req.cookies.get(ORDER_ACCESS_COOKIE)?.value);
    if (!access) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    const order = access.order.toObject() as SavedOrder;
    if (order.payment?.status !== 'processing') {
      throw new HttpError(409, 'This order is already paid or cancelled');
    }

    const items = await OrderItem.find({ _id: mongoose.trusted({ $in: order.items ?? [] }) })
      .populate('product', 'name')
      .lean<SavedOrderItem[]>();
    const { lines, amountCents } = stripeLinesFor(order, items);

    // New orders must charge exactly their stored total; a mismatch means a bug, not a sale.
    if (order.subtotalAmount != null && amountCents !== toCents(order.totalAmount ?? 0)) {
      throw new Error(
        `Stripe amount ${amountCents} does not match order total ${order.totalAmount} (${orderId})`,
      );
    }

    const baseUrl = getAppUrl();
    const session = await stripe.checkout.sessions.create({
      allowed_payment_method_types: ['card'],
      line_items: lines,
      mode: 'payment',
      // Nothing secret here: Stripe stores this URL. Access comes from the order cookie.
      success_url: `${baseUrl}/success?session_id={CHECKOUT_SESSION_ID}&order=${orderId}`,
      cancel_url: `${baseUrl}/cancel`,
      metadata: { orderId },
    });

    return NextResponse.json({ url: session.url });
  } catch (error) {
    return handleError(error, 'POST /api/payments/create-intent');
  }
}
