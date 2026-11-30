// Audit SEC-07: public reviews are {displayName, rating, comment, createdAt, verifiedPurchase}.
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getServerSession = vi.fn();
vi.mock('next-auth', () => ({
  getServerSession: (...args: unknown[]) => getServerSession(...args),
}));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: Product } = await import('@/lib/models/Product');
const { default: Review } = await import('@/lib/models/Review');
const { default: User } = await import('@/lib/models/User');
const { default: Order } = await import('@/lib/models/Order');
const { default: OrderItem } = await import('@/lib/models/OrderItem');
const { toDisplayName, toPublicReview } = await import('@/lib/server/reviews');
const reviewRoute = await import('@/app/api/review/route');
const { GET: listProducts } = await import('@/app/api/product/route');
const { GET: getProduct } = await import('@/app/api/product/[id]/route');

const PUBLIC_KEYS = ['_id', 'comment', 'createdAt', 'displayName', 'rating', 'verifiedPurchase'];

async function setup() {
  const product = await Product.create({
    name: 'Rose',
    price: 10,
    stock: 5,
    type: 'flower',
    typeRef: 'Flower',
    refId: new mongoose.Types.ObjectId(),
  });
  const user = await User.create({
    email: 'ana.popescu@example.com',
    firstName: 'Ana',
    lastName: 'Popescu',
  });
  await Review.create({
    user: 'Ana Popescu',
    userEmail: 'ana.popescu@example.com',
    userId: user._id,
    product: product._id,
    rating: 4,
    comment: 'Lovely flowers, arrived fresh.',
  });
  return { productId: String(product._id), userId: String(user._id) };
}

function expectNoPii(json: unknown) {
  const text = JSON.stringify(json);
  expect(text).not.toContain('@example.com');
  expect(text).not.toContain('Popescu');
  expect(text).not.toContain('userEmail');
  expect(text).not.toContain('userId');
}

describe('toDisplayName / toPublicReview', () => {
  it('shows first name and last initial, never an email', () => {
    expect(toDisplayName('Ana Maria Popescu')).toBe('Ana P.');
    expect(toDisplayName('Ana')).toBe('Ana');
    expect(toDisplayName('ana@example.com')).toBe('Customer');
    expect(toDisplayName('')).toBe('Customer');
    expect(toDisplayName(undefined)).toBe('Customer');
  });

  it('keeps exactly the public fields', () => {
    const dto = toPublicReview({
      _id: 'r1',
      user: 'Ana Popescu',
      userEmail: 'ana@example.com',
      userId: 'u1',
      rating: 5,
      comment: 'Great',
      createdAt: new Date('2026-01-02T00:00:00Z'),
      isVerifiedPurchase: true,
    } as never);
    expect(Object.keys(dto).sort()).toEqual(PUBLIC_KEYS);
    expect(dto).toMatchObject({ displayName: 'Ana P.', verifiedPurchase: true });
  });
});

describe('public endpoints expose no reviewer PII', () => {
  beforeEach(() => getServerSession.mockResolvedValue(null));

  it('GET /api/product', async () => {
    await setup();
    const body = await (await listProducts()).json();
    expect(body.products[0].reviews[0].displayName).toBe('Ana P.');
    expect(Object.keys(body.products[0].reviews[0]).sort()).toEqual(PUBLIC_KEYS);
    expectNoPii(body);
  });

  it('GET /api/product/[id]', async () => {
    const { productId } = await setup();
    const res = await getProduct(new NextRequest(`http://localhost/api/product/${productId}`), {
      params: Promise.resolve({ id: productId }),
    });
    const body = await res.json();
    expectNoPii(body);
  });

  it('GET /api/review returns public reviews and a working rating breakdown', async () => {
    const { productId } = await setup();
    const res = await reviewRoute.GET(
      new NextRequest(`http://localhost/api/review?product=${productId}`),
    );
    const body = await res.json();
    expect(body.reviews).toHaveLength(1);
    expect(body.viewerHasReviewed).toBe(false);
    expect(body.stats.averageRating).toBe(4);
    expect(body.stats.ratingDistribution).toEqual([{ _id: 4, count: 1 }]);
    expectNoPii(body);
  });

  it('GET /api/review tells a signed-in author they already reviewed', async () => {
    const { productId, userId } = await setup();
    getServerSession.mockResolvedValue({ user: { id: userId, role: 'user' } });
    const res = await reviewRoute.GET(
      new NextRequest(`http://localhost/api/review?product=${productId}&limit=1`),
    );
    expect((await res.json()).viewerHasReviewed).toBe(true);
  });

  it('GET /api/review rejects a malformed product id', async () => {
    const res = await reviewRoute.GET(new NextRequest('http://localhost/api/review?product=x'));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/review', () => {
  async function post(body: unknown) {
    return reviewRoute.POST(
      new NextRequest('http://localhost/api/review', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
  }

  it('marks verified purchases and returns the public shape', async () => {
    const product = await Product.create({
      name: 'Book',
      price: 10,
      stock: 5,
      type: 'book',
      typeRef: 'Book',
      refId: new mongoose.Types.ObjectId(),
    });
    const buyer = await User.create({
      email: 'buyer@example.com',
      firstName: 'Ion',
      lastName: 'Ionescu',
    });
    const item = await OrderItem.create({ product: product._id, quantity: 1, lineAmount: 10 });
    await Order.create({ user: buyer._id, items: [item._id], payment: { status: 'succeeded' } });
    getServerSession.mockResolvedValue({ user: { id: String(buyer._id), role: 'user' } });

    const res = await post({
      product: String(product._id),
      rating: 5,
      comment: 'Exactly as described, thank you!',
      // Ignored: identity comes from the session.
      userEmail: 'someone-else@example.com',
      user: 'Fake Name',
    });
    expect(res.status).toBe(201);
    const { review } = await res.json();
    expect(review).toMatchObject({ displayName: 'Ion I.', verifiedPurchase: true });
    expectNoPii(review);
    expect((await Review.findOne({ product: product._id }))!.userEmail).toBe('buyer@example.com');
  });

  it('is not verified without a paid order for that product', async () => {
    const { userId } = await setup();
    const other = await Product.create({
      name: 'Pen',
      price: 2,
      stock: 5,
      type: 'stationary',
      typeRef: 'Stationary',
      refId: new mongoose.Types.ObjectId(),
    });
    getServerSession.mockResolvedValue({ user: { id: userId, role: 'user' } });
    const res = await post({ product: String(other._id), rating: 3, comment: 'Writes fine, ok.' });
    expect((await res.json()).review.verifiedPurchase).toBe(false);
  });

  it('validates rating and comment', async () => {
    const { productId, userId } = await setup();
    getServerSession.mockResolvedValue({ user: { id: userId, role: 'user' } });
    expect(
      (await post({ product: productId, rating: 9, comment: 'long enough text' })).status,
    ).toBe(400);
    expect((await post({ product: productId, rating: 4, comment: 'short' })).status).toBe(400);
  });
});
