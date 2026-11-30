'use server';
// Admin-only Server Actions for Cloudinary (audit SEC-13). Used by the product, subcategory and
// settings forms through lib/cloudinary/upload.ts, and by the gallery (FSP-6) / 3D (FSP-8).
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import {
  UPLOAD_TARGET_NAMES,
  createUploadSignature,
  deleteImageIfUnused,
  type UploadSignature,
} from '@/lib/server/cloudinary';

const targetSchema = z.enum(UPLOAD_TARGET_NAMES as [string, ...string[]]);

/** A short-lived signature for one upload into `target`. Admins only. */
export async function getUploadSignature(target: string): Promise<UploadSignature> {
  await requireAdmin();
  const parsed = targetSchema.safeParse(target);
  if (!parsed.success) throw new Error('Unknown upload target');
  return createUploadSignature(parsed.data as Parameters<typeof createUploadSignature>[0]);
}

/**
 * Removes an image that was uploaded but never saved (e.g. the product save failed afterwards).
 * Only deletes it when no product or subcategory uses it. Admins only.
 */
export async function discardUploadedImage(url: string): Promise<void> {
  await requireAdmin();
  await deleteImageIfUnused(url);
}
