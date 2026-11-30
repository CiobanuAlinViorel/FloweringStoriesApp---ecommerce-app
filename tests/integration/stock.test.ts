import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: Product } = await import('@/lib/models/Product');
const { takeStock, returnStock } = await import('@/lib/server/stock');
const { HttpError } = await import('@/lib/server/http');

async function product(name: string, stock: number) {
  const doc = await Product.create({
    name,
    stock,
    price: 10,
    type: 'book',
    typeRef: 'Book',
    refId: new mongoose.Types.ObjectId(),
  });
  return String(doc._id);
}

async function stockOf(id: string) {
  return (await Product.findById(id).lean<{ stock: number }>())!.stock;
}

describe('lib/server/stock', () => {
  it('takes stock for every line', async () => {
    const a = await product('A', 5);
    const b = await product('B', 2);
    await takeStock([
      { product: a, quantity: 3 },
      { product: b, quantity: 2 },
    ]);
    expect(await stockOf(a)).toBe(2);
    expect(await stockOf(b)).toBe(0);
  });

  it('is all-or-nothing: a short line returns the stock already taken and throws 409', async () => {
    const a = await product('A', 5);
    const b = await product('Rare book', 1);
    const err = await takeStock([
      { product: a, quantity: 2 },
      { product: b, quantity: 2 },
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as InstanceType<typeof HttpError>).status).toBe(409);
    expect((err as Error).message).toBe('Insufficient stock for Rare book');
    expect(await stockOf(a)).toBe(5);
    expect(await stockOf(b)).toBe(1);
  });

  it('checks a product listed twice against its total quantity', async () => {
    const a = await product('A', 3);
    await expect(
      takeStock([
        { product: a, quantity: 2 },
        { product: a, quantity: 2 },
      ]),
    ).rejects.toMatchObject({ status: 409 });
    expect(await stockOf(a)).toBe(3);
  });

  it('never sells the last item twice under concurrency', async () => {
    const a = await product('Last one', 1);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => takeStock([{ product: a, quantity: 1 }])),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await stockOf(a)).toBe(0);
  });

  it('rejects non-integer or non-positive quantities before touching the DB', async () => {
    const a = await product('A', 5);
    await expect(takeStock([{ product: a, quantity: 0.5 }])).rejects.toMatchObject({
      status: 400,
    });
    await expect(takeStock([{ product: a, quantity: -1 }])).rejects.toMatchObject({
      status: 400,
    });
    expect(await stockOf(a)).toBe(5);
  });

  it('releaseUnpaidOrder cancels a processing order and returns its stock exactly once', async () => {
    const { default: Order } = await import('@/lib/models/Order');
    const { default: OrderItem } = await import('@/lib/models/OrderItem');
    const { releaseUnpaidOrder } = await import('@/lib/server/stock');

    const a = await product('A', 1);
    const item = await OrderItem.create({ product: a, quantity: 2, lineAmount: 20 });
    const order = await Order.create({ items: [item._id], payment: { status: 'processing' } });
    const id = String(order._id);

    expect(await releaseUnpaidOrder(id)).toBe(true);
    expect(await releaseUnpaidOrder(id)).toBe(false); // Stripe retry
    expect(await stockOf(a)).toBe(3);
    const saved = await Order.findById(id).lean<{ payment: { status: string } }>();
    expect(saved!.payment.status).toBe('canceled');

    const paid = await Order.create({ items: [item._id], payment: { status: 'succeeded' } });
    expect(await releaseUnpaidOrder(String(paid._id))).toBe(false);
    expect(await stockOf(a)).toBe(3);
  });

  it('returnStock puts quantities back', async () => {
    const a = await product('A', 1);
    await returnStock([{ product: a, quantity: 4 }]);
    expect(await stockOf(a)).toBe(5);
  });
});
