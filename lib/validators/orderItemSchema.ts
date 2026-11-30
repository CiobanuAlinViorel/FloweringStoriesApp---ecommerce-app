import { z } from 'zod';
import { objectIdSchema } from './objectIdSchema';

export const orderItemSchema = z.object({
  product: objectIdSchema,
  quantity: z
    .number()
    .int()
    .min(1, 'Quantity must be at least 1')
    .max(100, 'Quantity cannot exceed 100'),
  // Ignored: prices are computed on the server (lib/server/orderPricing.ts). Still accepted
  // so older clients don't fail validation.
  lineAmount: z.number().optional(),
});
