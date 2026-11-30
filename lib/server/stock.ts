// Stock changes outside the admin panel happen only here (audit SEC-03 / BL-01).
//
// There is no cart reservation: the cart is just intent. Stock is taken when the order is
// placed and given back if that checkout is abandoned (Stripe session expired).
import Order from '@/lib/models/Order';
import OrderItem from '@/lib/models/OrderItem';
import Product from '@/lib/models/Product';
import { HttpError } from '@/lib/server/http';
import mongoose from 'mongoose';

export interface StockLine {
  product: string;
  quantity: number;
}

/** Sums quantities per product so one product listed twice is checked against its total. */
function mergeLines(lines: StockLine[]): StockLine[] {
  const totals = new Map<string, number>();
  for (const { product, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new HttpError(400, 'Quantity must be a positive whole number');
    }
    totals.set(String(product), (totals.get(String(product)) ?? 0) + quantity);
  }
  return [...totals].map(([product, quantity]) => ({ product, quantity }));
}

/**
 * Takes stock for every line, or for none.
 *
 * Each decrement is atomic (`stock >= quantity` is checked in the same update), so two
 * shoppers can never both buy the last item. If a later line fails, the lines already taken
 * are put back before the 409 is thrown.
 */
export async function takeStock(lines: StockLine[]): Promise<void> {
  const taken: StockLine[] = [];
  try {
    for (const line of mergeLines(lines)) {
      const updated = await Product.findOneAndUpdate(
        { _id: line.product, stock: mongoose.trusted({ $gte: line.quantity }) },
        { $inc: { stock: -line.quantity } },
        { returnDocument: 'after', projection: { _id: 1 } },
      );
      if (!updated) {
        const product = await Product.findById(line.product, { name: 1, stock: 1 }).lean<{
          name?: string;
          stock?: number;
        }>();
        if (!product) throw new HttpError(400, 'A product in your cart no longer exists');
        throw new HttpError(409, `Insufficient stock for ${product.name ?? 'a product'}`, {
          product: line.product,
          available: Math.max(0, product.stock ?? 0),
        });
      }
      taken.push(line);
    }
  } catch (error) {
    await returnStock(taken);
    throw error;
  }
}

/**
 * Cancels an order whose payment never completed and gives its stock back.
 *
 * Only an order still in `payment.status: 'processing'` is touched, and the status flip and
 * the check happen in one update, so a webhook retried by Stripe returns the stock once.
 * Returns true when this call released the order.
 */
export async function releaseUnpaidOrder(orderId: string): Promise<boolean> {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, 'payment.status': 'processing' },
    { $set: { 'payment.status': 'canceled' } },
    { projection: { items: 1 } },
  ).lean<{ items?: unknown[] }>();
  if (!order) return false;

  const items = await OrderItem.find(
    { _id: mongoose.trusted({ $in: order.items ?? [] }) },
    { product: 1, quantity: 1 },
  ).lean<{ product: unknown; quantity: number }[]>();
  await returnStock(
    items
      .filter((i) => i.product && i.quantity > 0)
      .map((i) => ({ product: String(i.product), quantity: i.quantity })),
  );
  return true;
}

/** Puts stock back (abandoned checkout, or rollback of a failed order). */
export async function returnStock(lines: StockLine[]): Promise<void> {
  for (const line of mergeLines(lines)) {
    await Product.updateOne({ _id: line.product }, { $inc: { stock: line.quantity } });
  }
}
