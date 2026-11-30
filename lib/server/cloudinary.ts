// Server-side Cloudinary: signed uploads and image deletion (audit SEC-13).
//
// The API secret never leaves the server. The browser asks an admin-only Server Action
// (app/admin/actions/cloudinary.ts) for a signature, then uploads straight to Cloudinary with
// it. The signature fixes the folder, the allowed formats and an expiry (Cloudinary rejects a
// signature older than 1 hour), so it can't be reused for anything else.
import { createHash } from 'node:crypto';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import Subcategory from '@/lib/models/Subcategory';
import ShopSettings from '@/lib/models/ShopSettings';

const ROOT_FOLDER = 'flowering-stories';

/** Where uploads may go, and what each place accepts. FSP-6 / FSP-8 reuse `gallery` / `models`. */
export const UPLOAD_TARGETS = {
  products: { resourceType: 'image', formats: ['jpg', 'jpeg', 'png', 'gif', 'webp'] },
  subcategories: { resourceType: 'image', formats: ['jpg', 'jpeg', 'png', 'gif', 'webp'] },
  logos: { resourceType: 'image', formats: ['jpg', 'jpeg', 'png', 'webp', 'svg'] },
  favicons: { resourceType: 'image', formats: ['ico', 'png'] },
  gallery: { resourceType: 'image', formats: ['jpg', 'jpeg', 'png', 'webp'] },
  models: { resourceType: 'image', formats: ['glb', 'gltf'] },
} as const;

export type UploadTarget = keyof typeof UPLOAD_TARGETS;
export const UPLOAD_TARGET_NAMES = Object.keys(UPLOAD_TARGETS) as UploadTarget[];

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function cloudinaryConfig(): CloudinaryConfig {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(
      'Cloudinary is not configured: set NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY ' +
        'and CLOUDINARY_API_SECRET.',
    );
  }
  return { cloudName, apiKey, apiSecret };
}

/**
 * Cloudinary request signature: SHA-1 of the parameters sorted by name as `k=v&k=v`, followed
 * by the API secret. `file`, `api_key`, `resource_type` and `cloud_name` are never signed.
 * https://cloudinary.com/documentation/authentication_signatures
 */
export function signParams(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .filter((k) => !['file', 'api_key', 'resource_type', 'cloud_name'].includes(k))
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1')
    .update(toSign + apiSecret)
    .digest('hex');
}

export interface UploadSignature {
  cloudName: string;
  apiKey: string;
  resourceType: string;
  /** Every field to send with the file, exactly as signed. */
  params: Record<string, string>;
  signature: string;
}

export function createUploadSignature(target: UploadTarget, now = Date.now()): UploadSignature {
  const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
  const { resourceType, formats } = UPLOAD_TARGETS[target];
  const params = {
    folder: `${ROOT_FOLDER}/${target}`,
    allowed_formats: formats.join(','),
    timestamp: String(Math.floor(now / 1000)),
  };
  return { cloudName, apiKey, resourceType, params, signature: signParams(params, apiSecret) };
}

/**
 * Public id of an image hosted on this shop's Cloudinary account, or null for anything else
 * (other hosts, other accounts, placeholders). Handles version and transformation segments:
 * https://res.cloudinary.com/<cloud>/image/upload/c_fill,w_200/v1712/folder/name.jpg
 */
export function publicIdFromUrl(url: unknown, cloudName: string): string | null {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'res.cloudinary.com') return null;
  const segments = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  // [cloud, resource_type, delivery_type, ...rest]
  if (segments[0] !== cloudName || segments[2] !== 'upload' || segments.length < 4) return null;
  let rest = segments.slice(3);
  const versionAt = rest.findIndex((s) => /^v\d+$/.test(s));
  if (versionAt >= 0) {
    rest = rest.slice(versionAt + 1);
  } else {
    // no version: drop leading transformation segments (they contain "_" params like c_fill)
    while (rest.length > 1 && /(^|,)[a-z]{1,3}_[^/]*$/.test(rest[0])) rest = rest.slice(1);
  }
  if (rest.length === 0) return null;
  const last = rest[rest.length - 1].replace(/\.[a-z0-9]+$/i, '');
  return [...rest.slice(0, -1), last].join('/') || null;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Deletes one image from Cloudinary. Returns true when it is gone (or was never there). */
export async function destroyImage(
  publicId: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
  const params = {
    public_id: publicId,
    invalidate: 'true', // also purge CDN copies
    timestamp: String(Math.floor(Date.now() / 1000)),
  };
  const body = new URLSearchParams({
    ...params,
    api_key: apiKey,
    signature: signParams(params, apiSecret),
  });
  const res = await fetchImpl(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
    method: 'POST',
    body,
  });
  if (!res.ok) throw new Error(`Cloudinary destroy failed with ${res.status}`);
  const { result } = (await res.json()) as { result?: string };
  return result === 'ok' || result === 'not found';
}

/**
 * Deletes an image from Cloudinary when nothing in the shop still uses it (a product, a
 * subcategory or the shop logo / favicon can share the same URL). Best-effort: a failure is logged, never thrown, so it
 * can't undo the delete / update that called it.
 */
export async function deleteImageIfUnused(
  url: unknown,
  fetchImpl: FetchLike = fetch,
): Promise<'deleted' | 'in-use' | 'skipped' | 'failed'> {
  try {
    if (typeof url !== 'string' || !url) return 'skipped';
    const publicId = publicIdFromUrl(url, process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ?? '');
    if (!publicId) return 'skipped';

    await connectToDatabase();
    const [products, subcategories, settings] = await Promise.all([
      Product.countDocuments({ image: url }),
      Subcategory.countDocuments({ image: url }),
      ShopSettings.countDocuments({
        $or: [{ 'logo.favicon': url }, { 'logo.headerLogo': url }],
      }),
    ]);
    if (products + subcategories + settings > 0) return 'in-use';

    return (await destroyImage(publicId, fetchImpl)) ? 'deleted' : 'failed';
  } catch (error) {
    console.error('[cloudinary] could not delete image:', error);
    return 'failed';
  }
}

type ShopLogo = { favicon?: string | null; headerLogo?: string | null } | null | undefined;

/** After a settings save: removes a favicon / header logo that the save replaced. */
export async function deleteReplacedLogos(before: ShopLogo, after: ShopLogo): Promise<void> {
  for (const key of ['favicon', 'headerLogo'] as const) {
    const old = before?.[key];
    if (old && old !== after?.[key]) await deleteImageIfUnused(old);
  }
}
