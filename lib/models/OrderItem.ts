import mongoose from 'mongoose';

const OrderItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    quantity: Number,
    lineAmount: Number,
    // Snapshot at order time (prices and names can change later; audit BL-02).
    name: String,
    unitPrice: Number, // one unit after discount, in euros
    discount: Number, // percent
  },
  { timestamps: true },
);

export default mongoose.models.OrderItem || mongoose.model('OrderItem', OrderItemSchema);
