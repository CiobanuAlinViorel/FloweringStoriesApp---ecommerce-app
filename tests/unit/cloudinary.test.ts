import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UPLOAD_TARGETS,
  createUploadSignature,
  publicIdFromUrl,
  signParams,
} from '@/lib/server/cloudinary';

describe('signParams', () => {
  it('matches the worked example in the Cloudinary docs', () => {
    // https://cloudinary.com/documentation/authentication_signatures
    const signature = signParams(
      {
        eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
        public_id: 'sample_image',
        timestamp: 1315060510,
      },
      'abcd',
    );
    expect(signature).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('ignores file, api_key, resource_type and cloud_name, and the key order', () => {
    const a = signParams({ timestamp: 1, folder: 'x', api_key: 'k', file: 'f' }, 's');
    const b = signParams({ folder: 'x', timestamp: 1 }, 's');
    expect(a).toBe(b);
  });
});

describe('createUploadSignature', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'shop');
    vi.stubEnv('CLOUDINARY_API_KEY', 'key');
    vi.stubEnv('CLOUDINARY_API_SECRET', 'secret');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('signs the folder, the allowed formats and the timestamp', () => {
    const sig = createUploadSignature('products', 1_700_000_000_000);
    expect(sig).toMatchObject({ cloudName: 'shop', apiKey: 'key', resourceType: 'image' });
    expect(sig.params).toEqual({
      folder: 'flowering-stories/products',
      allowed_formats: UPLOAD_TARGETS.products.formats.join(','),
      timestamp: '1700000000',
    });
    expect(sig.signature).toBe(signParams(sig.params, 'secret'));
    expect(JSON.stringify(sig)).not.toContain('secret');
  });

  it('fails clearly when the API secret is missing', () => {
    vi.stubEnv('CLOUDINARY_API_SECRET', '');
    expect(() => createUploadSignature('products')).toThrow(/CLOUDINARY_API_SECRET/);
  });
});

describe('publicIdFromUrl', () => {
  const base = 'https://res.cloudinary.com/shop/image/upload';

  it.each([
    [`${base}/v1712345678/flowering-stories/products/rose.jpg`, 'flowering-stories/products/rose'],
    [`${base}/v1712345678/rose.webp`, 'rose'],
    [`${base}/c_fill,w_200/v1712/folder/a%20b.png`, 'folder/a b'],
    [`${base}/c_fill,w_200/folder/name.png`, 'folder/name'],
    [`${base}/name.png`, 'name'],
  ])('%s -> %s', (url, expected) => {
    expect(publicIdFromUrl(url, 'shop')).toBe(expected);
  });

  it.each([
    ['another account', 'https://res.cloudinary.com/other/image/upload/v1/x.jpg'],
    ['another host', 'https://example.com/shop/image/upload/v1/x.jpg'],
    ['not a url', '/placeholder.jpg'],
    ['not a string', undefined],
  ])('ignores %s', (_label, url) => {
    expect(publicIdFromUrl(url, 'shop')).toBeNull();
  });
});
