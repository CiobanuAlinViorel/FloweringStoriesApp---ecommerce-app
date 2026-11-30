// Browser-side signed upload to Cloudinary (audit SEC-13). The signature comes from an
// admin-only Server Action, so only signed-in admins can upload, and only into the folders and
// formats the server allows. Reused by every upload form, the gallery (FSP-6) and 3D (FSP-8).
import { discardUploadedImage, getUploadSignature } from '@/app/admin/actions/cloudinary';

export type UploadTarget =
  'products' | 'subcategories' | 'logos' | 'favicons' | 'gallery' | 'models';

export interface UploadedFile {
  url: string;
  publicId: string;
}

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

/** Uploads `file` into `target`; `onProgress` receives 0-100. */
export async function uploadFile(
  file: File,
  target: UploadTarget,
  onProgress?: (percent: number) => void,
): Promise<UploadedFile> {
  const { cloudName, apiKey, resourceType, params, signature } = await getUploadSignature(target);

  const body = new FormData();
  body.append('file', file);
  body.append('api_key', apiKey);
  body.append('signature', signature);
  for (const [key, value] of Object.entries(params)) body.append(key, value);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener('load', () => {
      let data: { secure_url?: string; public_id?: string; error?: { message?: string } } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // handled below
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.secure_url && data.public_id) {
        resolve({ url: data.secure_url, publicId: data.public_id });
      } else {
        reject(new UploadError(data.error?.message || `Upload failed (${xhr.status})`));
      }
    });
    xhr.addEventListener('error', () => reject(new UploadError('Upload failed: network error')));
    xhr.send(body);
  });
}

/** Best-effort removal of an upload that ended up unused (e.g. the form save failed). */
export async function discardUpload(url: string | null | undefined): Promise<void> {
  if (!url) return;
  try {
    await discardUploadedImage(url);
  } catch (error) {
    console.error('Could not remove the unused upload:', error);
  }
}
