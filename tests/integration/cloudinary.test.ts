// Audit SEC-13: signatures only for admins; images removed from Cloudinary only when unused.
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getServerSession = vi.fn();
vi.mock('next-auth', () => ({
  getServerSession: (...args: unknown[]) => getServerSession(...args),
}));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const { default: Product } = await import('@/lib/models/Product');
const { default: Subcategory } = await import('@/lib/models/Subcategory');
const { default: ShopSettings } = await import('@/lib/models/ShopSettings');
const { deleteImageIfUnused, deleteReplacedLogos, signParams } =
  await import('@/lib/server/cloudinary');
const { getUploadSignature, discardUploadedImage } = await import('@/app/admin/actions/cloudinary');

const URL_A = 'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/products/a.jpg';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'shop');
  vi.stubEnv('CLOUDINARY_API_KEY', 'key');
  vi.stubEnv('CLOUDINARY_API_SECRET', 'secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  getServerSession.mockReset();
});

function cloudinaryOk() {
  return vi.fn(async () => new Response(JSON.stringify({ result: 'ok' }), { status: 200 }));
}

async function productWithImage(image: string) {
  return Product.create({
    name: 'Rose',
    price: 10,
    stock: 1,
    image,
    type: 'flower',
    typeRef: 'Flower',
    refId: new mongoose.Types.ObjectId(),
  });
}

describe('deleteImageIfUnused', () => {
  it('destroys an unused image with a signed request', async () => {
    const fetchMock = cloudinaryOk();
    expect(await deleteImageIfUnused(URL_A, fetchMock)).toBe('deleted');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudinary.com/v1_1/shop/image/destroy');
    const body = new URLSearchParams(init.body as URLSearchParams);
    expect(body.get('public_id')).toBe('flowering-stories/products/a');
    expect(body.get('api_key')).toBe('key');
    const { signature, api_key: _key, ...signed } = Object.fromEntries(body);
    expect(signature).toBe(signParams(signed, 'secret'));
  });

  it('keeps an image another product or subcategory still uses', async () => {
    const fetchMock = cloudinaryOk();
    await productWithImage(URL_A);
    expect(await deleteImageIfUnused(URL_A, fetchMock)).toBe('in-use');

    await Product.deleteMany({});
    await Subcategory.create({ name: 'Roses', type: 'flower', image: URL_A });
    expect(await deleteImageIfUnused(URL_A, fetchMock)).toBe('in-use');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips URLs that are not on this Cloudinary account', async () => {
    const fetchMock = cloudinaryOk();
    expect(await deleteImageIfUnused('/placeholder.jpg', fetchMock)).toBe('skipped');
    expect(
      await deleteImageIfUnused(
        'https://res.cloudinary.com/other/image/upload/v1/x.jpg',
        fetchMock,
      ),
    ).toBe('skipped');
    expect(await deleteImageIfUnused(undefined, fetchMock)).toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never throws (a Cloudinary outage must not fail the delete that called it)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = vi.fn(async () => new Response('boom', { status: 500 }));
    expect(await deleteImageIfUnused(URL_A, failing)).toBe('failed');
  });
});

describe('shop logo and favicon', () => {
  const LOGO_OLD =
    'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/logos/old.png';
  const LOGO_NEW =
    'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/logos/new.png';
  const FAVICON =
    'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/favicons/f.ico';

  it('the current logo / favicon count as in use', async () => {
    const fetchMock = cloudinaryOk();
    await ShopSettings.create({
      shopName: 'Shop',
      description: 'Test shop',
      logo: { headerLogo: LOGO_OLD, favicon: FAVICON },
    });
    expect(await deleteImageIfUnused(LOGO_OLD, fetchMock)).toBe('in-use');
    expect(await deleteImageIfUnused(FAVICON, fetchMock)).toBe('in-use');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deleteReplacedLogos removes only what a save replaced', async () => {
    const fetchMock = cloudinaryOk();
    vi.stubGlobal('fetch', fetchMock);
    // after the save: new logo, same favicon
    await ShopSettings.create({
      shopName: 'Shop',
      description: 'Test shop',
      logo: { headerLogo: LOGO_NEW, favicon: FAVICON },
    });

    await deleteReplacedLogos(
      { headerLogo: LOGO_OLD, favicon: FAVICON },
      { headerLogo: LOGO_NEW, favicon: FAVICON },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = new URLSearchParams(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams,
    );
    expect(body.get('public_id')).toBe('flowering-stories/logos/old');
  });
});

describe('Server Actions (admin only)', () => {
  it('getUploadSignature rejects anonymous visitors and regular users', async () => {
    getServerSession.mockResolvedValue(null);
    await expect(getUploadSignature('products')).rejects.toMatchObject({ status: 401 });
    getServerSession.mockResolvedValue({ user: { id: 'u1', role: 'user' } });
    await expect(getUploadSignature('products')).rejects.toMatchObject({ status: 403 });
  });

  it('getUploadSignature signs only known targets', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'a1', role: 'admin' } });
    await expect(getUploadSignature('../../anything')).rejects.toThrow(/Unknown upload target/);
    const sig = await getUploadSignature('gallery');
    expect(sig.params.folder).toBe('flowering-stories/gallery');
  });

  it('discardUploadedImage is admin-only and respects images still in use', async () => {
    const fetchMock = cloudinaryOk();
    vi.stubGlobal('fetch', fetchMock);

    getServerSession.mockResolvedValue({ user: { id: 'u1', role: 'user' } });
    await expect(discardUploadedImage(URL_A)).rejects.toMatchObject({ status: 403 });

    getServerSession.mockResolvedValue({ user: { id: 'a1', role: 'admin' } });
    await productWithImage(URL_A);
    await discardUploadedImage(URL_A);
    expect(fetchMock).not.toHaveBeenCalled();

    await Product.deleteMany({});
    await discardUploadedImage(URL_A);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
