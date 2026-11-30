// Server-side order pricing (audit SEC-01, BL-02, BL-08): the browser only says WHICH products
// and HOW MANY. Prices, discounts and the shop's shipping rules come from the database, and
// `calculateTotals` (lib/pricing.ts, shared with the checkout preview) turns them into the
// amounts that are stored on the order and charged by Stripe.
import mongoose from 'mongoose';
import Product from '@/lib/models/Product';
import ShopSettings from '@/lib/models/ShopSettings';
import {
  PricingError,
  calculateTotals,
  pricingSettingsFrom,
  toCents,
  type DeliveryMethod,
  type Totals,
} from '@/lib/pricing';
import { HttpError } from '@/lib/server/http';

export interface OrderLineInput {
  product: string;
  quantity: number;
}

export interface PricedOrderLine {
  product: string;
  name: string;
  quantity: number;
  discountPercent: number;
  unitPriceCents: number;
  discountedUnitPriceCents: number;
  lineTotalCents: number;
}

export interface PricedOrder {
  lines: PricedOrderLine[];
  totals: Totals;
}

type ProductPriceRow = { _id: unknown; name?: string; price?: number; discount?: number };

export async function priceOrder(
  items: readonly OrderLineInput[],
  deliveryMethod: DeliveryMethod,
): Promise<PricedOrder> {
  const ids = [...new Set(items.map((i) => String(i.product)))];
  const [products, settings] = await Promise.all([
    Product.find({ _id: mongoose.trusted({ $in: ids }) }, { name: 1, price: 1, discount: 1 }).lean<
      ProductPriceRow[]
    >(),
    ShopSettings.findOne({}, { shippingSettings: 1 }).lean<{
      shippingSettings?: Parameters<typeof pricingSettingsFrom>[0];
    }>(),
  ]);
  const byId = new Map(products.map((p) => [String(p._id), p]));

  const resolved = items.map((item) => {
    const product = byId.get(String(item.product));
    if (!product) throw new HttpError(400, 'A product in your cart no longer exists');
    return { item, product };
  });

  try {
    const totals = calculateTotals(
      resolved.map(({ item, product }) => ({
        unitPriceCents: toCents(product.price ?? 0),
        discountPercent: product.discount ?? 0,
        quantity: item.quantity,
      })),
      pricingSettingsFrom(settings?.shippingSettings),
      deliveryMethod,
    );
    const lines = resolved.map(({ item, product }, i): PricedOrderLine => ({
      product: String(item.product),
      name: product.name ?? 'Product',
      quantity: item.quantity,
      discountPercent: product.discount ?? 0,
      unitPriceCents: totals.lines[i].unitPriceCents,
      discountedUnitPriceCents: totals.lines[i].discountedUnitPriceCents,
      lineTotalCents: totals.lines[i].lineTotalCents,
    }));
    return { lines, totals };
  } catch (error) {
    if (error instanceof PricingError) throw new HttpError(400, error.message);
    throw error;
  }
}
