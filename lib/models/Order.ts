// lib/models/Order.js
import mongoose from 'mongoose';

const OrderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    items: [{ type: mongoose.Schema.Types.ObjectId, ref: 'OrderItem' }],
    address: { type: mongoose.Schema.Types.ObjectId, ref: 'Address' },
    // Computed on the server by lib/pricing.ts: totalAmount = subtotalAmount + shippingCost.
    totalAmount: Number,
    subtotalAmount: Number,
    discountAmount: Number,
    shippingCost: Number,
    guestEmail: { type: String },
    guestName: { type: String },
    paymentMethod: String,
    payment: {
      stripePaymentIntentId: { type: String, required: false }, // ✅ SCHIMBĂ ÎN FALSE
      amount: { type: Number, required: false },
      currency: { type: String, default: 'eur' },
      status: {
        type: String,
        enum: ['succeeded', 'processing', 'requires_payment_method', 'canceled'],
        default: 'processing',
      },
      method: String,
    },
    // ✅ Tracking pentru email-uri
    email: {
      confirmationSent: {
        type: Boolean,
        default: false,
      },
      confirmationSentAt: Date,
      shippingNotificationSent: {
        type: Boolean,
        default: false,
      },
      shippingNotificationSentAt: Date,
      deliveryNotificationSent: {
        type: Boolean,
        default: false,
      },
      deliveryNotificationSentAt: Date,
    },
    status: {
      type: String,
      enum: ['pending', 'shipped', 'delivered'],
      default: 'pending',
    },
    deliveryMethod: {
      type: String,
      enum: ['courier', 'pickup'],
      default: 'courier',
    },
    note: { type: String },
    // Email "view your order" tokens (audit SEC-04, see lib/server/orderAccess): only the
    // SHA-256 hash is stored, each expires. Never selected by default, never sent to a client.
    accessTokens: {
      type: [
        {
          _id: false,
          hash: { type: String, required: true },
          purpose: { type: String, enum: ['email'], required: true },
          expiresAt: { type: Date, required: true },
        },
      ],
      select: false,
      default: undefined,
    },
  },
  { timestamps: true },
);

if (mongoose.models.Order) {
  delete mongoose.models.Order;
}
export default mongoose.models.Order || mongoose.model('Order', OrderSchema);
