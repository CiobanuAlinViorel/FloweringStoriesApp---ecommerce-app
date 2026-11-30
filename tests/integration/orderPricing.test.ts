// Server-side pricing (audit SEC-01, BL-02, BL-08): the order is priced from the database and
// the shop settings with lib/pricing.ts, and Stripe is charged exactly the stored total.
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

const { default: Product } = await import('@/lib/models/Product');
const { default: OrderItem } = await import('@/lib/models/OrderItem');
const { default: ShopSettings } = await import('@/lib/models/ShopSettings');
const { priceOrder } = await import('@/lib/server/orderPricing');
const { stripeLinesFor } = await import('@/lib/server/stripeCheckout');
const { HttpError } = await import('@/lib/server/http');
const { memoryBackend, setRateLimitBackend } = await import('@/lib/server/rateLimit');
const { POST: placeOrder } = await import('@/app/api/order/route');

beforeEach(() => setRateLimitBackend(memoryBackend()));

async function product(price: number, discount = 0, stock = 50) {
  const doc = await Product.create({
    name: `Item ${price}`,
    price,
    discount,
    stock,
    type: 'book',
    typeRef: 'Book',
    refId: new mongoose.Types.ObjectId(),
  });
  return String(doc._id);
}

async function shopSettings(shippingSettings: Record<string, unknown>) {
  await ShopSettings.create({ shopName: 'Shop', description: 'Test shop', shippingSettings });
}

function order(items: unknown[], deliveryMethod: 'courier' | 'pickup' = 'courier') {
  return placeOrder(
    new NextRequest('http://localhost/api/order', {
      method: 'POST',
      body: JSON.stringify({
        items,
        customer: { email: 'guest@example.com', firstName: 'Ana', lastName: 'Pop' },
        deliveryMethod,
        paymentMethod: 'card',
        address:
          deliveryMethod === 'courier'
            ? { street: 'Str. 1', city: 'Iasi', postalCode: '700000', country: 'Romania' }
            : null,
        totalAmount: 0.01, // ignored
      }),
    }),
  );
}

describe('priceOrder', () => {
  it('uses database prices and discounts, never the browser', async () => {
    const id = await product(40, 25); // €30 after discount
    const { totals, lines } = await priceOrder([{ product: id, quantity: 2 }], 'pickup');
    expect(lines[0]).toMatchObject({ name: 'Item 40', discountedUnitPriceCents: 3_000 });
    expect(totals.subtotalCents).toBe(6_000);
  });

  it('exactly €100.00 ships free with the default settings', async () => {
    const id = await product(25);
    const { totals } = await priceOrder([{ product: id, quantity: 4 }], 'courier');
    expect(totals).toMatchObject({ subtotalCents: 10_000, shippingCents: 0, totalCents: 10_000 });
  });

  it("applies the admin's shipping settings", async () => {
    await shopSettings({
      freeShippingThreshold: 50,
      defaultShippingCost: 4.99,
      enableLocalPickup: false,
    });
    const id = await product(45);
    const { totals } = await priceOrder([{ product: id, quantity: 1 }], 'courier');
    expect(totals.shippingCents).toBe(499);
    await expect(priceOrder([{ product: id, quantity: 1 }], 'pickup')).rejects.toBeInstanceOf(
      HttpError,
    );
  });

  it('rejects products that no longer exist', async () => {
    await expect(
      priceOrder([{ product: new mongoose.Types.ObjectId().toString(), quantity: 1 }], 'courier'),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('POST /api/order stores server-computed amounts', () => {
  it('ignores client prices and totals, and includes shipping in the total', async () => {
    const id = await product(30);
    const res = await order([{ product: id, quantity: 1, lineAmount: 0.01 }]);
    expect(res.status).toBe(201);
    const { order: saved } = await res.json();

    expect(saved).toMatchObject({
      subtotalAmount: 30,
      shippingCost: 15,
      totalAmount: 45,
      discountAmount: 0,
      payment: { amount: 45 },
    });
    const item = await OrderItem.findOne({}).lean<{
      lineAmount: number;
      unitPrice: number;
      name: string;
    }>();
    expect(item).toMatchObject({ lineAmount: 30, unitPrice: 30, name: 'Item 30' });
  });

  it('the Stripe line items add up to exactly the stored total', async () => {
    const a = await product(19.99, 10); // €17.99 per unit
    const b = await product(9.99, 33); // €6.69 per unit
    const res = await order([
      { product: a, quantity: 3 },
      { product: b, quantity: 2 },
    ]);
    const { order: saved } = await res.json();
    // 3 × 17.99 + 2 × 6.69 = 53.97 + 13.38 = 67.35, + €15 delivery
    expect(saved.totalAmount).toBe(82.35);

    const items = await OrderItem.find({
      _id: mongoose.trusted({ $in: saved.items.map((i: { _id: string }) => i._id) }),
    }).lean();
    const { lines, amountCents } = stripeLinesFor(saved, items as never);
    expect(amountCents).toBe(8_235);
    expect(lines.at(-1)).toMatchObject({ price_data: { unit_amount: 1_500 }, quantity: 1 });
  });

  it('rejects store pickup when the shop has disabled it', async () => {
    await shopSettings({ enableLocalPickup: false });
    const id = await product(10);
    const res = await order([{ product: id, quantity: 1 }], 'pickup');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/pickup/i);
  });
});
