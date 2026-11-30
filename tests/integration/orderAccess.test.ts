// Audit SEC-04: an order is readable only by its owner, an admin, or a browser holding a signed
// access grant (set when the order is placed, or by the email link). No secret travels in the
// Stripe success URL.
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');

const getServerSession = vi.fn();
vi.mock('next-auth', () => ({
  getServerSession: (...args: unknown[]) => getServerSession(...args),
}));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
// Route handlers here pass the cookie explicitly; Server Components read next/headers.
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

const { default: Order } = await import('@/lib/models/Order');
const { default: Product } = await import('@/lib/models/Product');
const access = await import('@/lib/server/orderAccess');
const { ORDER_ACCESS_COOKIE, addOrderGrant, grantedOrderIds, issueEmailAccessToken } = access;
const { GET: getOrder } = await import('@/app/api/order/[id]/route');
const { GET: openFromEmail } = await import('@/app/api/order/[id]/access/route');
const { POST: placeOrder } = await import('@/app/api/order/route');

const OWNER = new mongoose.Types.ObjectId().toString();
const asGuest = () => getServerSession.mockResolvedValue(null);
const asUser = (id: string) => getServerSession.mockResolvedValue({ user: { id, role: 'user' } });
const asAdmin = () =>
  getServerSession.mockResolvedValue({ user: { id: 'admin-id', role: 'admin' } });

function withCookie(url: string, cookie?: string, init?: { method?: string; body?: string }) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', `${ORDER_ACCESS_COOKIE}=${cookie}`);
  return new NextRequest(url, { ...init, headers });
}

function get(id: string, cookie?: string) {
  return getOrder(withCookie(`http://localhost/api/order/${id}`, cookie), {
    params: Promise.resolve({ id }),
  });
}

/** The grant cookie value a response sets, if any. */
function grantFrom(res: Response): string | undefined {
  const header = res.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${ORDER_ACCESS_COOKIE}=([^;]+)`));
  return match?.[1];
}

async function guestOrder() {
  const order = await Order.create({ guestEmail: 'guest@example.com', totalAmount: 42 });
  return String(order._id);
}

describe('grant cookie', () => {
  it('round-trips, and rejects tampering', () => {
    const id = new mongoose.Types.ObjectId().toString();
    const value = addOrderGrant(undefined, id);
    expect(grantedOrderIds(value)).toEqual([id]);

    const [payload, sig] = value.split('.');
    const forged = Buffer.from(
      JSON.stringify([{ o: new mongoose.Types.ObjectId().toString(), e: Date.now() + 1e9 }]),
    ).toString('base64url');
    expect(grantedOrderIds(`${forged}.${sig}`)).toEqual([]);
    expect(grantedOrderIds(`${payload}.x${sig}`)).toEqual([]);
    expect(grantedOrderIds('garbage')).toEqual([]);
  });

  it('drops expired grants', () => {
    vi.useFakeTimers();
    const id = new mongoose.Types.ObjectId().toString();
    const value = addOrderGrant(undefined, id);
    vi.advanceTimersByTime(access.ORDER_GRANT_TTL_MS + 1000);
    expect(grantedOrderIds(value)).toEqual([]);
    vi.useRealTimers();
  });

  it('keeps several orders, capped to the most recent 20', () => {
    let value: string | undefined;
    const ids = Array.from({ length: 25 }, () => new mongoose.Types.ObjectId().toString());
    for (const id of ids) value = addOrderGrant(value, id);
    expect(grantedOrderIds(value)).toEqual(ids.slice(-20));
  });
});

describe('GET /api/order/[id]', () => {
  beforeEach(() => getServerSession.mockReset());

  it('guest without a grant gets 404, the same as for a missing order', async () => {
    asGuest();
    const id = await guestOrder();
    expect((await get(id)).status).toBe(404);
    expect((await get(new mongoose.Types.ObjectId().toString())).status).toBe(404);
  });

  it('guest with a grant for that order gets it, uncached', async () => {
    asGuest();
    const id = await guestOrder();
    const res = await get(id, addOrderGrant(undefined, id));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await res.json()).guestEmail).toBe('guest@example.com');
  });

  it("a grant for one order doesn't open another", async () => {
    asGuest();
    const mine = await guestOrder();
    const theirs = await guestOrder();
    expect((await get(theirs, addOrderGrant(undefined, mine))).status).toBe(404);
  });

  it('owner sees their order; another user does not', async () => {
    const id = String((await Order.create({ user: OWNER, totalAmount: 10 }))._id);
    asUser(OWNER);
    expect((await get(id)).status).toBe(200);
    asUser(new mongoose.Types.ObjectId().toString());
    expect((await get(id)).status).toBe(404);
  });

  it('admin sees any order, including the Stripe payment id; a grant holder does not', async () => {
    const order = await Order.create({
      payment: { status: 'succeeded', stripePaymentIntentId: 'pi_123' },
    });
    const id = String(order._id);
    asAdmin();
    expect((await (await get(id)).json()).payment.stripePaymentIntentId).toBe('pi_123');
    asGuest();
    const body = await (await get(id, addOrderGrant(undefined, id))).json();
    expect(body.payment.stripePaymentIntentId).toBeUndefined();
  });
});

describe('POST /api/order', () => {
  beforeEach(() => asGuest());

  it("sets the grant cookie for the new order and doesn't return any token", async () => {
    const product = await Product.create({
      name: 'Rose',
      price: 10,
      stock: 5,
      type: 'flower',
      typeRef: 'Flower',
      refId: new mongoose.Types.ObjectId(),
    });
    const res = await placeOrder(
      withCookie('http://localhost/api/order', undefined, {
        method: 'POST',
        body: JSON.stringify({
          items: [{ product: String(product._id), quantity: 1, lineAmount: 10 }],
          customer: { email: 'guest@example.com', firstName: 'Ana', lastName: 'Pop' },
          deliveryMethod: 'pickup',
          paymentMethod: 'card',
        }),
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toMatch(/accessToken|[a-f0-9]{64}/);

    const cookie = grantFrom(res);
    expect(grantedOrderIds(cookie)).toEqual([String(body.order._id)]);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect((await get(String(body.order._id), cookie)).status).toBe(200);
  });
});

describe('email link: GET /api/order/[id]/access?token=', () => {
  beforeEach(() => asGuest());

  function open(id: string, token: string) {
    return openFromEmail(withCookie(`http://localhost/api/order/${id}/access?token=${token}`), {
      params: Promise.resolve({ id }),
    });
  }

  it('trades a valid token for the cookie and redirects to the clean URL', async () => {
    const id = await guestOrder();
    const token = await issueEmailAccessToken(id);
    const res = await open(id, token);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`http://localhost/order-confirmation/${id}`);
    expect(res.headers.get('location')).not.toContain(token);
    expect(grantedOrderIds(grantFrom(res))).toEqual([id]);
  });

  it('stores only an expiring hash of the token', async () => {
    const id = await guestOrder();
    const token = await issueEmailAccessToken(id);
    const raw = await Order.findById(id)
      .select('+accessTokens')
      .lean<{ accessTokens: { hash: string; purpose: string; expiresAt: Date }[] }>();
    expect(raw!.accessTokens).toHaveLength(1);
    expect(raw!.accessTokens[0].hash).not.toBe(token);
    expect(raw!.accessTokens[0].purpose).toBe('email');
    expect(raw!.accessTokens[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(await Order.findById(id).lean()).not.toHaveProperty('accessTokens');
  });

  it('a wrong, malformed or expired token redirects without a grant', async () => {
    const id = await guestOrder();
    const token = await issueEmailAccessToken(id);
    expect(grantFrom(await open(id, 'f'.repeat(64)))).toBeUndefined();
    expect(grantFrom(await open(id, 'nope'))).toBeUndefined();

    await Order.updateOne({ _id: id }, { $set: { 'accessTokens.0.expiresAt': new Date(0) } });
    const res = await open(id, token);
    expect(res.status).toBe(303);
    expect(grantFrom(res)).toBeUndefined();
  });

  it("a token for one order doesn't open another", async () => {
    const mine = await guestOrder();
    const theirs = await guestOrder();
    const token = await issueEmailAccessToken(mine);
    expect(grantFrom(await open(theirs, token))).toBeUndefined();
  });
});
