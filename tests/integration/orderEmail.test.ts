// Order confirmation email: escaped content (SEC-14) and exactly-once sending straight from
// the webhook, with no public endpoint (SEC-14 / SEC-16).
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.fn(async () => ({ messageId: 'test-message' }));
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: Order } = await import('@/lib/models/Order');
const { default: OrderItem } = await import('@/lib/models/OrderItem');
const { default: Product } = await import('@/lib/models/Product');
const { sendOrderConfirmationEmail } = await import('@/lib/server/email/orderConfirmation');

const PHISH = '<a href="https://phish.example">Claim your refund</a>';

beforeEach(() => {
  vi.stubEnv('EMAIL_USER', 'shop@example.com');
  vi.stubEnv('EMAIL_PASS', 'x');
  vi.stubEnv('EMAIL_FROM', 'shop@example.com');
  vi.stubEnv('APP_URL', 'https://shop.example');
});
afterEach(() => {
  vi.unstubAllEnvs();
  sendMail.mockReset();
  sendMail.mockImplementation(async () => ({ messageId: 'test-message' }));
});

async function paidOrder(extra: Record<string, unknown> = {}) {
  const product = await Product.create({
    name: 'Rose',
    price: 10,
    stock: 1,
    image: 'https://res.cloudinary.com/shop/image/upload/v1/rose.jpg',
    type: 'flower',
    typeRef: 'Flower',
    refId: new mongoose.Types.ObjectId(),
  });
  const item = await OrderItem.create({ product: product._id, quantity: 1, lineAmount: 10 });
  const order = await Order.create({
    guestEmail: 'guest@example.com',
    guestName: 'Ana Pop',
    items: [item._id],
    totalAmount: 10,
    payment: { status: 'succeeded' },
    ...extra,
  });
  return { orderId: String(order._id), product };
}

const sentHtml = () => (sendMail.mock.calls[0] as unknown as [{ html: string }])[0].html;

describe('order confirmation email: content', () => {
  it('escapes guest name and product name, and drops unsafe image URLs', async () => {
    const { orderId, product } = await paidOrder({ guestName: PHISH });
    await Product.updateOne(
      { _id: product._id },
      { name: `Rose ${PHISH}`, image: 'javascript:alert(1)' },
    );

    expect(await sendOrderConfirmationEmail(orderId)).toBe('sent');

    const [mail] = sendMail.mock.calls[0] as unknown as [{ html: string; to: string }];
    expect(mail.to).toBe('guest@example.com');
    expect(mail.html).not.toContain('<a href="https://phish.example">');
    expect(mail.html).toContain('&lt;a href=&quot;https://phish.example&quot;&gt;');
    expect(mail.html).not.toContain('javascript:');
    expect(mail.html).toContain('src="https://shop.example/placeholder.png"');
    // the shop's own link is still a real link
    expect(mail.html).toMatch(
      /href="https:\/\/shop\.example\/api\/order\/[a-f0-9]{24}\/access\?token=/,
    );
  });
});

describe('order confirmation email: sent exactly once', () => {
  it('a repeated webhook does not send a second email', async () => {
    const { orderId } = await paidOrder();
    expect(await sendOrderConfirmationEmail(orderId)).toBe('sent');
    expect(await sendOrderConfirmationEmail(orderId)).toBe('already-sent');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('two deliveries at the same time still send one email', async () => {
    const { orderId } = await paidOrder();
    const results = await Promise.all([
      sendOrderConfirmationEmail(orderId),
      sendOrderConfirmationEmail(orderId),
      sendOrderConfirmationEmail(orderId),
    ]);
    expect(results.filter((r) => r === 'sent')).toHaveLength(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('does nothing for unpaid or unknown orders', async () => {
    const { orderId } = await paidOrder({ payment: { status: 'processing' } });
    expect(await sendOrderConfirmationEmail(orderId)).toBe('not-paid');
    expect(await sendOrderConfirmationEmail(new mongoose.Types.ObjectId().toString())).toBe(
      'not-found',
    );
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('a failed send can be retried later', async () => {
    const { orderId } = await paidOrder();
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(sendOrderConfirmationEmail(orderId)).rejects.toThrow('SMTP down');

    expect(await sendOrderConfirmationEmail(orderId)).toBe('sent');
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sentHtml()).toContain('Order Confirmed');
  });
});
