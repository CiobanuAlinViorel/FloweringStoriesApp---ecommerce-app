import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import OrderItem from '@/lib/models/OrderItem';
import User from '@/lib/models/User';
import { orderSchema, orderItemSchema } from '@/lib/validators';
import { z } from 'zod';
import Address from '@/lib/models/Address';
import { getOptionalSession, isAdmin, requireUser } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { returnStock, takeStock, type StockLine } from '@/lib/server/stock';
import {
  ORDER_ACCESS_COOKIE,
  addOrderGrant,
  orderAccessCookieOptions,
} from '@/lib/server/orderAccess';
import { clientIp, hitRateLimit, tooManyRequests } from '@/lib/server/rateLimit';
import { priceOrder } from '@/lib/server/orderPricing';
import { fromCents } from '@/lib/pricing';

export async function POST(req: NextRequest) {
  // Stock taken for this order that must be given back if saving the order fails.
  let stockToReturn: StockLine[] | null = null;

  try {
    const limited = await hitRateLimit('checkout', clientIp(req.headers));
    if (!limited.success) return tooManyRequests(limited);

    const session = await getOptionalSession();
    const userId = session?.user.id ?? null;
    await connectToDatabase();
    const body = await req.json();

    // Extragem items separat pentru validare + creare
    const { items, customer, address, ...orderData } = body;

    const itemSchema = z.array(orderItemSchema);
    const itemsValidation = itemSchema.safeParse(items);
    const orderValidation = orderSchema.safeParse({
      ...orderData,
      // Include customer data in validation
      guestEmail: !userId ? customer?.email : undefined,
      guestName: !userId ? `${customer?.firstName} ${customer?.lastName}` : undefined,
    });

    if (!itemsValidation.success || !orderValidation.success) {
      return NextResponse.json(
        {
          error: {
            items: itemsValidation.error?.flatten?.(),
            order: orderValidation.error?.flatten?.(),
          },
        },
        { status: 400 },
      );
    }

    // Validate customer data
    if (!customer || !customer.email || !customer.firstName || !customer.lastName) {
      return NextResponse.json(
        {
          error: 'Date client obligatorii: firstName, lastName, email',
        },
        { status: 400 },
      );
    }

    if (!userId && (!customer.email || !customer.firstName)) {
      return NextResponse.json(
        {
          error: 'Trebuie să furnizezi nume și email ca guest.',
        },
        { status: 400 },
      );
    }

    // Prices, discounts and shipping come from the database and the shop settings, never from
    // the browser (audit SEC-01 / BL-08). Done before any stock is taken.
    const priced = await priceOrder(itemsValidation.data, orderValidation.data.deliveryMethod);
    const { totals } = priced;

    // Take the stock for the whole order atomically: 409 if any product is short, and
    // nothing is taken in that case. This is the only place a purchase reduces stock.
    const stockLines: StockLine[] = itemsValidation.data;
    await takeStock(stockLines);
    stockToReturn = stockLines;

    // Creează address doar dacă e courier
    let savedAddress: { _id: unknown } | null = null;
    if (orderData.deliveryMethod === 'courier' && address) {
      savedAddress = await Address.create({
        street: address.street,
        city: address.city,
        state: address.state,
        postalCode: address.postalCode,
        country: address.country,
        details: address.details,
      });
    }

    // Update user data if logged in (save personal info for next time)
    if (userId) {
      await User.findByIdAndUpdate(userId, {
        firstName: customer.firstName,
        lastName: customer.lastName,
        phone: customer.phone,
        newsletter: customer.newsletter || false,
        // Save the address as default if courier delivery
        ...(savedAddress !== null ? { address: savedAddress._id } : {}),
      });
    }

    const createdOrderItems = await Promise.all(
      priced.lines.map(async (line) => {
        const orderItem = await OrderItem.create({
          product: line.product,
          quantity: line.quantity,
          name: line.name,
          discount: line.discountPercent,
          unitPrice: fromCents(line.discountedUnitPriceCents),
          lineAmount: fromCents(line.lineTotalCents),
        });
        return orderItem._id;
      }),
    );

    const total = fromCents(totals.totalCents);

    const order = await Order.create({
      user: userId || undefined,
      guestEmail: !userId ? customer.email : undefined,
      guestName: !userId ? `${customer.firstName} ${customer.lastName}` : undefined,
      items: createdOrderItems,
      address: savedAddress ? savedAddress._id : undefined,
      customer: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        phone: customer.phone,
      },
      totalAmount: total,
      subtotalAmount: fromCents(totals.subtotalCents),
      discountAmount: fromCents(totals.discountCents),
      shippingCost: fromCents(totals.shippingCents),
      deliveryMethod: orderData.deliveryMethod,
      paymentMethod: orderData.paymentMethod,
      note: orderData.note,
      status: 'pending',
      payment: {
        amount: total,
        currency: orderData.payment?.currency || 'eur',
        status: 'processing',
        method: orderData.payment?.method || 'card',
        // stripePaymentIntentId va fi adăugat mai târziu
      },
    });
    // The order now owns the stock; from here on it is returned only if the checkout expires.
    stockToReturn = null;

    // Populate order before returning
    const populatedOrder = await Order.findById(order._id)
      .populate({
        path: 'items',
        populate: {
          path: 'product',
          select: 'name type image price discount',
        },
      })
      .populate('address')
      .lean();

    const res = NextResponse.json({ success: true, order: populatedOrder }, { status: 201 });
    // This browser may view and pay for the order it just placed (guests included). The grant
    // lives in an HttpOnly cookie, so no secret has to travel in the Stripe success URL.
    res.cookies.set(
      ORDER_ACCESS_COOKIE,
      addOrderGrant(req.cookies.get(ORDER_ACCESS_COOKIE)?.value, String(order._id)),
      orderAccessCookieOptions,
    );
    return res;
  } catch (error) {
    if (stockToReturn) {
      await returnStock(stockToReturn).catch((e) =>
        console.error('POST /api/order: failed to return stock after an error', e),
      );
    }
    return handleError(error, 'POST /api/order');
  }
}

export async function GET() {
  try {
    const session = await requireUser();

    await connectToDatabase();

    let orders;
    if (isAdmin(session)) {
      orders = await Order.find()
        .populate({
          path: 'items',
          populate: {
            path: 'product',
            select: 'name type image price',
          },
        })
        .populate('user', 'email firstName lastName')
        .populate('address')
        .sort({ createdAt: -1 });
    } else {
      orders = await Order.find({ user: session.user.id })
        .populate({
          path: 'items',
          populate: {
            path: 'product',
            select: 'name type image price',
          },
        })
        .populate('address')
        .sort({ createdAt: -1 });
    }

    return NextResponse.json({
      success: true,
      orders,
    });
  } catch (error) {
    return handleError(error, 'GET /api/order');
  }
}
