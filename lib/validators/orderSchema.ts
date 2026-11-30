import { z } from 'zod';
import { addressSchema } from './addressSchema';
import { paymentSchema } from './paymentSchema';
import { orderItemSchema } from './orderItemSchema';

export const orderSchema = z.object({
  user: z.string().optional(),
  address: addressSchema.optional(),
  deliveryMethod: z.enum(['courier', 'pickup'], {
    error: "Delivery method must be either 'courier' or 'pickup'.",
  }),
  note: z.string().max(1000, 'Note cannot exceed 1000 characters').optional(),
  guestEmail: z.email('Invalid email format').optional(),
  guestName: z.string().max(100, 'Guest name too long').optional(),
  status: z.enum(['pending', 'shipped', 'delivered']).default('pending'),
  payment: paymentSchema.optional(),
  paymentMethod: z.string().optional(),
});

// Validation functions
export const validateOrderItems = (data: unknown) => {
  return z.array(orderItemSchema).safeParse(data);
};

export const validateOrder = (data: unknown) => {
  return orderSchema.safeParse(data);
};

export type OrderItemType = z.infer<typeof orderItemSchema>;
export type OrderType = z.infer<typeof orderSchema>;
