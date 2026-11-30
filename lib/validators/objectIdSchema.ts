import { z } from 'zod';

/** A MongoDB ObjectId as a 24-char hex string. Anything else (objects, operators) is rejected. */
export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

/** Password-reset token: 32 random bytes as hex (see app/api/auth/forgot-password). */
export const resetTokenSchema = z
  .string()
  .length(64, 'Invalid or expired reset token')
  .regex(/^[a-f0-9]+$/, 'Invalid or expired reset token');
