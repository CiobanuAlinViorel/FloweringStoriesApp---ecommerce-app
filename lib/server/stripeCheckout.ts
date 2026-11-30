// Stripe Checkout line items built from a SAVED order (audit SEC-01 / BL-08): unit prices are
// the snapshots stored when the order was priced on the server, plus a delivery line.
import type Stripe from 'stripe';
import { toCents } from '@/lib/pricing';

type StripeLine = Stripe.Checkout.SessionCreateParams.LineItem;

export interface SavedOrderItem {
  name?: string;
  quantity: number;
  unitPrice?: number;
  lineAmount?: number;
  product?: { name?: string } | null;
}

export interface SavedOrder {
  _id: unknown;
  items?: unknown[];
  totalAmount?: number;
  subtotalAmount?: number;
  shippingCost?: number;
  payment?: { status?: string };
}

/** Stripe line items for a saved order, and the amount they add up to (cents). */
export function stripeLinesFor(
  order: SavedOrder,
  items: SavedOrderItem[],
): { lines: StripeLine[]; amountCents: number } {
  const lines: StripeLine[] = items.map((item) => {
    const name = item.name || item.product?.name || 'Product';
    // Orders placed before unit-price snapshots existed: charge the stored line total once.
    if (item.unitPrice == null) {
      return {
        price_data: {
          currency: 'eur',
          product_data: { name: `${name} × ${item.quantity}` },
          unit_amount: toCents(item.lineAmount ?? 0),
        },
        quantity: 1,
      };
    }
    return {
      price_data: {
        currency: 'eur',
        product_data: { name },
        unit_amount: toCents(item.unitPrice),
      },
      quantity: item.quantity,
    };
  });

  const shippingCents = toCents(order.shippingCost ?? 0);
  if (shippingCents > 0) {
    lines.push({
      price_data: {
        currency: 'eur',
        product_data: { name: 'Delivery' },
        unit_amount: shippingCents,
      },
      quantity: 1,
    });
  }

  const amountCents = lines.reduce(
    (sum, l) => sum + (l.price_data?.unit_amount ?? 0) * (l.quantity ?? 1),
    0,
  );
  return { lines, amountCents };
}
