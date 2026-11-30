// Who may read an order (audit SEC-04): an admin, the signed-in owner, or a browser holding a
// signed access grant for that order.
//
// No secret ever goes into a URL that Stripe, browser history or server logs keep:
// - Placing an order sets the grant cookie on the response, so Stripe's redirect back to
//   /success already carries it.
// - The confirmation email links to /api/order/[id]/access?token=..., which checks the token,
//   sets the cookie and redirects to the clean /order-confirmation/[id] URL. Email tokens
//   expire, and only their SHA-256 hash is stored on the order.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Session } from 'next-auth';
import { cookies } from 'next/headers';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
// Registered here because getOrderView populates them; a route bundle can't rely on
// some other module having imported them first.
import '@/lib/models/User';
import '@/lib/models/OrderItem';
import '@/lib/models/Product';
import '@/lib/models/Address';
import { getOptionalSession, isAdmin } from '@/lib/server/auth/guards';
import { objectIdSchema } from '@/lib/validators/objectIdSchema';

const DAY_MS = 24 * 60 * 60 * 1000;
export const ORDER_GRANT_TTL_MS = 30 * DAY_MS;
export const EMAIL_TOKEN_TTL_MS = 30 * DAY_MS;
const MAX_GRANTS = 20;

// ---------------------------------------------------------------------------------------------
// Access cookie: a signed list of { order id, expiry } grants
// ---------------------------------------------------------------------------------------------

export const ORDER_ACCESS_COOKIE = 'fs_order_access';

type Grant = { o: string; e: number };

function signingKey(): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET is required to sign order access cookies');
  return secret;
}

function sign(payload: string): string {
  return createHmac('sha256', signingKey()).update(`order-access:${payload}`).digest('base64url');
}

function readGrants(cookieValue: string | undefined, now = Date.now()): Grant[] {
  if (!cookieValue) return [];
  const dot = cookieValue.lastIndexOf('.');
  if (dot <= 0) return [];
  const payload = cookieValue.slice(0, dot);
  const given = Buffer.from(cookieValue.slice(dot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return [];
  try {
    const grants = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Array.isArray(grants)) return [];
    return grants.filter(
      (g): g is Grant =>
        typeof g?.o === 'string' && objectIdSchema.safeParse(g.o).success && g.e > now,
    );
  } catch {
    return [];
  }
}

/** Order ids this browser has a valid grant for. */
export function grantedOrderIds(cookieValue: string | undefined): string[] {
  return readGrants(cookieValue).map((g) => g.o);
}

/** The cookie value with a fresh grant for `orderId` added (oldest grants dropped past the cap). */
export function addOrderGrant(cookieValue: string | undefined, orderId: string): string {
  const now = Date.now();
  const grants = readGrants(cookieValue, now).filter((g) => g.o !== orderId);
  grants.push({ o: orderId, e: now + ORDER_GRANT_TTL_MS });
  const payload = Buffer.from(JSON.stringify(grants.slice(-MAX_GRANTS))).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export const orderAccessCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const, // sent on Stripe's top-level redirect back to /success
  path: '/',
  maxAge: ORDER_GRANT_TTL_MS / 1000,
};

/** Cookie value as the current request sent it (Server Components / Route Handlers). */
async function currentGrantCookie(): Promise<string | undefined> {
  return (await cookies()).get(ORDER_ACCESS_COOKIE)?.value;
}

// ---------------------------------------------------------------------------------------------
// Email tokens: 32 random bytes, stored as a hash with an expiry
// ---------------------------------------------------------------------------------------------

const TOKEN_RE = /^[a-f0-9]{64}$/;

type StoredToken = { hash: string; purpose: string; expiresAt: Date };

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time check of `token` against the order's unexpired stored tokens. */
export function tokenMatches(
  token: unknown,
  stored: readonly StoredToken[] | undefined,
  now = Date.now(),
): boolean {
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || !stored?.length) return false;
  const candidate = Buffer.from(hashAccessToken(token), 'hex');
  let match = false;
  for (const t of stored) {
    const storedBuf = Buffer.from(t.hash ?? '', 'hex');
    const live = new Date(t.expiresAt).getTime() > now;
    if (storedBuf.length === candidate.length && timingSafeEqual(storedBuf, candidate) && live) {
      match = true;
    }
  }
  return match;
}

/** Adds an expiring email token to the order and returns it (the only time it exists in clear). */
export async function issueEmailAccessToken(orderId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const entry: StoredToken = {
    hash: hashAccessToken(token),
    purpose: 'email',
    expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MS),
  };
  await Order.updateOne({ _id: orderId }, { $push: { accessTokens: entry } });
  return token;
}

/** True when `token` is a live email token for the order (used by the /access exchange). */
export async function emailTokenOpensOrder(orderId: unknown, token: unknown): Promise<boolean> {
  const id = objectIdSchema.safeParse(orderId);
  if (!id.success) return false;
  await connectToDatabase();
  const order = await Order.findById(id.data)
    .select('+accessTokens')
    .lean<{ accessTokens?: StoredToken[] }>();
  return !!order && tokenMatches(token, order.accessTokens);
}

// ---------------------------------------------------------------------------------------------
// Access decision
// ---------------------------------------------------------------------------------------------

function ownerIdOf(order: { user?: unknown }): string | null {
  const user = order.user as { _id?: unknown } | string | null | undefined;
  if (!user) return null;
  if (typeof user === 'object' && '_id' in user && user._id) return String(user._id);
  return String(user);
}

export function canViewOrder(
  order: { _id: unknown; user?: unknown },
  session: Session | null,
  grantedIds: readonly string[],
): boolean {
  if (isAdmin(session)) return true;
  const ownerId = ownerIdOf(order);
  if (ownerId && session?.user?.id === ownerId) return true;
  return grantedIds.includes(String(order._id));
}

/**
 * Loads an order the current viewer may see, or null when the id is malformed, the order
 * doesn't exist, or access is denied. Callers answer 404 in every case, so a stranger can't
 * tell whether an order exists. `grantCookie` defaults to the current request's cookie.
 */
export async function loadOrderForAccess(orderId: unknown, grantCookie?: string) {
  const id = objectIdSchema.safeParse(orderId);
  if (!id.success) return null;

  await connectToDatabase();
  const order = await Order.findById(id.data);
  if (!order) return null;

  const session = await getOptionalSession();
  const cookieValue = grantCookie ?? (await currentGrantCookie());
  return canViewOrder(order, session, grantedOrderIds(cookieValue))
    ? { order, viewerIsAdmin: isAdmin(session) }
    : null;
}

// ---------------------------------------------------------------------------------------------
// The order as shown to its viewer
// ---------------------------------------------------------------------------------------------

type Id = { toString(): string };

interface PopulatedOrder {
  _id: Id;
  user?: { _id: Id; firstName?: string; lastName?: string; email?: string } | null;
  guestName?: string;
  guestEmail?: string;
  clientName?: string;
  items?: {
    _id: Id;
    quantity: number;
    lineAmount: number;
    product?: { _id: Id; name?: string; price?: number; image?: string; type?: string } | null;
  }[];
  address?: {
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    details?: string;
  } | null;
  totalAmount?: number;
  status?: string;
  payment?: {
    status?: string;
    amount?: number;
    currency?: string;
    method?: string;
    stripePaymentIntentId?: string;
  } | null;
  deliveryMethod?: string;
  paymentMethod?: string;
  note?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** The order as shown to its owner, a grant holder or an admin (never any token data). */
export async function getOrderView(orderId: unknown, grantCookie?: string) {
  const allowed = await loadOrderForAccess(orderId, grantCookie);
  if (!allowed) return null;

  const order = (await Order.findById(allowed.order._id)
    .populate('user', 'firstName lastName email')
    .populate({ path: 'items', populate: { path: 'product', select: 'name price image type' } })
    .populate('address')
    .lean()) as PopulatedOrder | null;
  if (!order) return null;

  const customer = order.user
    ? {
        _id: order.user._id.toString(),
        firstName: order.user.firstName,
        lastName: order.user.lastName,
        email: order.user.email,
      }
    : null;

  return {
    _id: order._id.toString(),
    customer,
    user: customer, // the admin order pages read `user`
    guestName: order.guestName,
    guestEmail: order.guestEmail,
    clientName: order.clientName,
    items:
      order.items?.map((item) => ({
        _id: item._id.toString(),
        product: item.product
          ? {
              _id: item.product._id.toString(),
              name: item.product.name,
              price: item.product.price,
              image: item.product.image,
              type: item.product.type,
            }
          : null,
        quantity: item.quantity,
        lineAmount: item.lineAmount,
      })) ?? [],
    address: order.address
      ? {
          street: order.address.street,
          city: order.address.city,
          state: order.address.state,
          postalCode: order.address.postalCode,
          country: order.address.country,
          details: order.address.details,
        }
      : null,
    totalAmount: order.totalAmount,
    status: order.status,
    payment: order.payment
      ? {
          status: order.payment.status,
          amount: order.payment.amount,
          currency: order.payment.currency,
          method: order.payment.method,
          ...(allowed.viewerIsAdmin
            ? { stripePaymentIntentId: order.payment.stripePaymentIntentId }
            : {}),
        }
      : null,
    deliveryMethod: order.deliveryMethod,
    paymentMethod: order.paymentMethod,
    note: order.note,
    createdAt: order.createdAt?.toISOString(),
    updatedAt: order.updatedAt?.toISOString(),
  };
}

export type OrderView = NonNullable<Awaited<ReturnType<typeof getOrderView>>>;
