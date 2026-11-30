// Order confirmation email (audit SEC-14 / SEC-16).
//
// Sent straight from the Stripe webhook; there is no public HTTP endpoint that can trigger it.
// Every interpolated value is escaped by the `html` tag, and sending is claimed atomically so a
// retried webhook can never send the same confirmation twice.
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import connectToDatabase from '@/lib/mongodb';
import { getAppUrl } from '@/lib/env';
import Order from '@/lib/models/Order';
// Populated below; registered here so this module never depends on import order elsewhere.
import '@/lib/models/OrderItem';
import '@/lib/models/Product';
import '@/lib/models/User';
import '@/lib/models/Address';
import { issueEmailAccessToken } from '@/lib/server/orderAccess';
import { html, safeUrl } from '@/lib/server/email/html';

// Gmail transport, configured from EMAIL_USER / EMAIL_PASS
const createTransporter = () => {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    throw new Error('Email credentials not configured');
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
};

interface EmailOrder {
  _id: { toString(): string };
  user?: { email?: string; firstName?: string; lastName?: string } | null;
  guestEmail?: string;
  guestName?: string;
  address?: { street?: string; city?: string; postalCode?: string; country?: string } | null;
  deliveryMethod?: string;
  items?: EmailOrderItem[];
  totalAmount?: number;
  shippingCost?: number;
  payment?: { status?: string };
  email?: { confirmationSent?: boolean };
}

interface EmailOrderItem {
  quantity: number;
  lineAmount?: number;
  unitPrice?: number; // charged unit price (after discount), saved with the order
  product?: { name?: string; image?: string; price?: number; type?: string } | null;
}

// Order confirmation email. Built with the `html` tag, so every interpolated value (names,
// address, product names) is escaped, and URLs pass through `safeUrl` (audit SEC-14).
const createEmailTemplate = (
  orderData: EmailOrder & { populatedItems: EmailOrderItem[]; viewUrl: string },
) => {
  const placeholderImage = `${getAppUrl()}/placeholder.png`;
  const itemsHtml = (orderData.populatedItems ?? []).map(
    (item) => html`
      <tr style="border-bottom: 1px solid #f0f0f0;">
        <td style="padding: 15px 10px;">
          <div style="display: flex; align-items: center; gap: 15px;">
            <img
              src="${safeUrl(item.product?.image, placeholderImage)}"
              alt="${item.product?.name || 'Product'}"
              style="width: 60px; height: 60px; object-fit: cover; border-radius: 8px;"
            />
            <div>
              <h4 style="margin: 0; color: #9a6a63; font-size: 16px;">
                ${item.product?.name || 'Product'}
              </h4>
              <p style="margin: 5px 0 0 0; color: #666; font-size: 14px;">
                ${item.product?.type || ''}
              </p>
            </div>
          </div>
        </td>
        <td style="padding: 15px 10px; text-align: center; color: #9a6a63; font-weight: bold;">
          ${item.quantity || 1}
        </td>
        <td style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: bold;">
          €${(item.unitPrice ?? item.product?.price)?.toFixed(2) || '0.00'}
        </td>
        <td style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: bold;">
          €${item.lineAmount?.toFixed(2) || '0.00'}
        </td>
      </tr>
    `,
  );

  const customerName = orderData.user
    ? `${orderData.user.firstName || ''} ${orderData.user.lastName || ''}`.trim()
    : orderData.guestName || 'Customer';

  const customerEmail = orderData.user ? orderData.user.email : orderData.guestEmail || '';

  return html`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Order Confirmation - Flowering Stories</title>
      </head>
      <body
        style="margin: 0; padding: 0; font-family: 'Nunito', Arial, sans-serif; background-color: #f8f9fa;"
      >
        <div
          style="max-width: 600px; margin: 0 auto; background-color: white; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.1);"
        >
          <!-- Header -->
          <div
            style="background: linear-gradient(135deg, #9a6a63 0%, #c1a5a2 100%); padding: 30px; text-align: center;"
          >
            <h1 style="color: white; margin: 0; font-size: 28px; font-weight: 700;">
              🌸 Flowering Stories
            </h1>
            <p style="color: rgba(255,255,255,0.9); margin: 10px 0 0 0; font-size: 16px;">
              Thank you for your order!
            </p>
          </div>

          <!-- Order Confirmation -->
          <div style="padding: 30px;">
            <div style="text-align: center; margin-bottom: 30px;">
              <div
                style="display: inline-block; width: 60px; height: 60px; background-color: #e8f5e8; border-radius: 50%; line-height: 60px; margin-bottom: 15px;"
              >
                <span style="color: #4caf50; font-size: 30px;">✓</span>
              </div>
              <h2 style="color: #9a6a63; margin: 0 0 10px 0; font-size: 24px;">Order Confirmed!</h2>
              <p style="color: #666; margin: 0; font-size: 16px;">
                Your order <strong>#${orderData._id?.toString().slice(-8) || 'N/A'}</strong> has
                been successfully placed.
              </p>
            </div>

            <!-- Customer Information -->
            <div
              style="background-color: #f9f9f9; padding: 20px; border-radius: 8px; margin-bottom: 25px;"
            >
              <h3 style="color: #9a6a63; margin: 0 0 15px 0; font-size: 18px;">
                Customer Information
              </h3>
              <p style="margin: 5px 0; color: #333;"><strong>Name:</strong> ${customerName}</p>
              <p style="margin: 5px 0; color: #333;"><strong>Email:</strong> ${customerEmail}</p>
              <p style="margin: 5px 0; color: #333;">
                <strong>Delivery:</strong>
                ${orderData.deliveryMethod === 'courier' ? 'Courier Delivery' : 'Store Pickup'}
              </p>
              ${
                orderData.address
                  ? html`
                      <p style="margin: 5px 0; color: #333;">
                        <strong>Address:</strong> ${orderData.address.street || ''},
                        ${orderData.address.city || ''}, ${orderData.address.postalCode || ''},
                        ${orderData.address.country || ''}
                      </p>
                    `
                  : ''
              }
            </div>

            <!-- Order Items -->
            <div style="margin-bottom: 25px;">
              <h3 style="color: #9a6a63; margin: 0 0 15px 0; font-size: 18px;">Order Items</h3>
              <table
                style="width: 100%; border-collapse: collapse; background-color: white; border-radius: 8px; overflow: hidden; border: 1px solid #f0f0f0;"
              >
                <thead>
                  <tr style="background-color: #f8f9fa;">
                    <th
                      style="padding: 15px 10px; text-align: left; color: #9a6a63; font-weight: 600;"
                    >
                      Item
                    </th>
                    <th
                      style="padding: 15px 10px; text-align: center; color: #9a6a63; font-weight: 600;"
                    >
                      Qty
                    </th>
                    <th
                      style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: 600;"
                    >
                      Price
                    </th>
                    <th
                      style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: 600;"
                    >
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  ${itemsHtml}
                </tbody>
                <tfoot>
                  ${
                    orderData.shippingCost
                      ? html`<tr style="background-color: #f8f9fa;">
                          <td colspan="3" style="padding: 10px; text-align: right; color: #666;">
                            Delivery:
                          </td>
                          <td style="padding: 10px; text-align: right; color: #666;">
                            €${orderData.shippingCost.toFixed(2)}
                          </td>
                        </tr>`
                      : ''
                  }
                  <tr style="background-color: #f8f9fa; border-top: 2px solid #9a6a63;">
                    <td
                      colspan="3"
                      style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: bold; font-size: 18px;"
                    >
                      Total Amount:
                    </td>
                    <td
                      style="padding: 15px 10px; text-align: right; color: #9a6a63; font-weight: bold; font-size: 18px;"
                    >
                      €${orderData.totalAmount?.toFixed(2) || '0.00'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <!-- What's Next -->
            <div
              style="background-color: #f9f9f9; padding: 20px; border-radius: 8px; margin-bottom: 25px;"
            >
              <h3 style="color: #9a6a63; margin: 0 0 15px 0; font-size: 18px;">What's Next?</h3>
              <ol style="color: #666; padding-left: 20px; line-height: 1.6;">
                <li>We'll prepare your order and notify you when it's ready</li>
                <li>
                  ${orderData.deliveryMethod === 'courier' ? 'Your order will be delivered to the provided address' : 'You can pick up your order from our store'}
                </li>
                <li>You'll receive tracking information via email</li>
              </ol>
            </div>

            <!-- View order: private, expiring link (exchanged for a cookie, see /api/order/[id]/access) -->
            <div style="text-align: center; margin: 30px 0;">
              <a
                href="${safeUrl(orderData.viewUrl)}"
                style="display: inline-block; padding: 14px 28px; background: #9a6a63; color: #ffffff; text-decoration: none; border-radius: 10px; font-weight: 600;"
                >View your order</a
              >
              <p style="color: #999; font-size: 12px; margin: 10px 0 0 0;">
                This link is private. Don't share it.
              </p>
            </div>

            <!-- Contact Information -->
            <div style="text-align: center; padding: 20px 0; border-top: 1px solid #f0f0f0;">
              <p style="color: #666; margin: 0 0 10px 0;">Questions about your order?</p>
              <p style="color: #9a6a63; margin: 0; font-weight: 600;">
                Email us at
                <a href="mailto:contact@floweringstories.com" style="color: #9a6a63;"
                  >contact@floweringstories.com</a
                >
              </p>
            </div>
          </div>

          <!-- Footer -->
          <div
            style="background-color: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #f0f0f0;"
          >
            <p style="color: #666; margin: 0 0 10px 0; font-size: 14px;">
              Thank you for choosing Flowering Stories!
            </p>
            <p style="color: #999; margin: 0; font-size: 12px;">
              This is an automated message. Please do not reply to this email.
            </p>
          </div>
        </div>
      </body>
    </html>
  `.toString();
};

export type ConfirmationResult =
  'sent' | 'already-sent' | 'not-paid' | 'not-found' | 'no-recipient';

/**
 * Sends the confirmation email for a paid order, at most once.
 *
 * The "sent" flag is set in the same update that checks it, so concurrent or retried webhook
 * deliveries can't both send. If sending then fails, the flag is cleared again so a later
 * retry can try once more.
 */
export async function sendOrderConfirmationEmail(orderId: string): Promise<ConfirmationResult> {
  await connectToDatabase();

  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      'payment.status': 'succeeded',
      'email.confirmationSent': mongoose.trusted({ $ne: true }),
    },
    { $set: { 'email.confirmationSent': true, 'email.confirmationSentAt': new Date() } },
    { projection: { _id: 1 } },
  );

  if (!claimed) {
    const order = await Order.findById(orderId, { payment: 1, email: 1 }).lean<EmailOrder>();
    if (!order) return 'not-found';
    if (order.payment?.status !== 'succeeded') return 'not-paid';
    return 'already-sent';
  }

  try {
    const order = (await Order.findById(orderId)
      .populate('user')
      .populate('address')
      .populate({ path: 'items', populate: { path: 'product', model: 'Product' } })
      .lean()) as unknown as EmailOrder | null;
    if (!order) return 'not-found';

    const recipientEmail = order.user?.email || order.guestEmail;
    if (!recipientEmail) {
      await releaseClaim(orderId);
      return 'no-recipient';
    }

    // Expiring token for the "View your order" link; only its hash is stored on the order.
    const accessToken = await issueEmailAccessToken(String(order._id));
    const viewUrl = `${getAppUrl()}/api/order/${order._id}/access?token=${accessToken}`;

    await createTransporter().sendMail({
      from: { name: 'Flowering Stories', address: process.env.EMAIL_FROM! },
      to: recipientEmail,
      subject: `Order Confirmation #${order._id.toString().slice(-8)} - Flowering Stories`,
      html: createEmailTemplate({ ...order, populatedItems: order.items || [], viewUrl }),
    });
    return 'sent';
  } catch (error) {
    await releaseClaim(orderId);
    throw error;
  }
}

async function releaseClaim(orderId: string) {
  await Order.updateOne(
    { _id: orderId },
    { $set: { 'email.confirmationSent': false }, $unset: { 'email.confirmationSentAt': 1 } },
  );
}
