// Audit SEC-06: NoSQL operator injection is blocked globally and in the reset-password route.
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: User } = await import('@/lib/models/User');
const { default: Order } = await import('@/lib/models/Order');
const { default: OrderItem } = await import('@/lib/models/OrderItem');
const { PUT, GET } = await import('@/app/api/auth/reset-password/route');

const TOKEN = 'a'.repeat(64);

async function userWithResetToken() {
  return User.create({
    email: 'victim@example.com',
    password: await bcrypt.hash('OldPassword1', 4),
    resetPasswordToken: TOKEN,
    resetPasswordExpires: new Date(Date.now() + 60_000),
  });
}

function put(body: unknown) {
  return PUT(
    new NextRequest('http://localhost/api/auth/reset-password', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  );
}

describe('sanitizeFilter (global)', () => {
  it('is enabled by lib/mongodb', () => {
    expect(mongoose.get('sanitizeFilter')).toBe(true);
  });

  it('neutralises an operator coming from user input', async () => {
    await userWithResetToken();
    const injected = JSON.parse('{"resetPasswordToken":{"$ne":null}}');
    // Wrapped in $eq, the object can't be cast to the string field: the query fails
    // (handleError turns this CastError into a 400) instead of matching the victim.
    await expect(User.findOne(injected)).rejects.toMatchObject({ name: 'CastError' });
  });

  it('still runs operators that our own code marks as trusted', async () => {
    await userWithResetToken();
    const found = await User.findOne({
      resetPasswordExpires: mongoose.trusted({ $gt: new Date() }),
    });
    expect(found?.email).toBe('victim@example.com');
  });

  it('does not break populate (Mongoose builds its own $in queries)', async () => {
    const item = await OrderItem.create({
      product: new mongoose.Types.ObjectId(),
      quantity: 1,
      lineAmount: 5,
    });
    const order = await Order.create({ items: [item._id] });
    const populated = await Order.findById(order._id).populate('items').lean<{
      items: { quantity: number }[];
    }>();
    expect(populated!.items[0].quantity).toBe(1);
  });
});

describe('PUT /api/auth/reset-password', () => {
  it('rejects the $ne injection with 400 and leaves the password alone', async () => {
    const user = await userWithResetToken();
    const res = await put({ token: { $ne: null }, password: 'hacked1' });
    expect(res.status).toBe(400);
    const after = await User.findById(user._id);
    expect(await bcrypt.compare('OldPassword1', after!.password)).toBe(true);
  });

  it('rejects tokens that are not 64 hex chars', async () => {
    await userWithResetToken();
    expect((await put({ token: 'abc', password: 'newpass1' })).status).toBe(400);
    expect((await put({ token: 'z'.repeat(64), password: 'newpass1' })).status).toBe(400);
  });

  it('resets the password with a valid token and clears the token', async () => {
    const user = await userWithResetToken();
    const res = await put({ token: TOKEN, password: 'NewPassword1' });
    expect(res.status).toBe(200);
    const after = await User.findById(user._id);
    expect(await bcrypt.compare('NewPassword1', after!.password)).toBe(true);
    expect(after!.resetPasswordToken).toBeUndefined();
  });

  it('GET rejects a malformed token without querying', async () => {
    const res = await GET(
      new NextRequest('http://localhost/api/auth/reset-password?token=%7B%22%24ne%22%3Anull%7D'),
    );
    expect(res.status).toBe(400);
  });
});
