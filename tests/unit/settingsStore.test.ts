// Settings favicon / logo: picked files upload only on save, "Remove" really removes, and a
// failed save cleans up its uploads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const uploadFile = vi.fn();
const discardUpload = vi.fn();
vi.mock('@/lib/cloudinary/upload', () => ({
  uploadFile: (...args: unknown[]) => uploadFile(...args),
  discardUpload: (...args: unknown[]) => discardUpload(...args),
}));

const { useShopSettingsStore } = await import('@/app/stores/SettingsStore');

const SAVED_LOGO =
  'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/logos/old.png';
const SAVED_FAVICON =
  'https://res.cloudinary.com/shop/image/upload/v1/flowering-stories/favicons/f.ico';
const NEW_LOGO = 'https://res.cloudinary.com/shop/image/upload/v2/flowering-stories/logos/new.png';

const fetchMock = vi.fn();

function savedSettings() {
  return {
    ...useShopSettingsStore.getState().settings,
    _id: 'settings-1',
    logo: { favicon: SAVED_FAVICON, headerLogo: SAVED_LOGO, footerLogo: '' },
  };
}

/** The settings as if just loaded from the server. */
function loadSaved() {
  const settings = savedSettings();
  useShopSettingsStore.setState({
    settings,
    originalSettings: settings,
    faviconFile: null,
    logoFile: null,
    faviconPreview: SAVED_FAVICON,
    logoPreview: SAVED_LOGO,
    error: null,
  });
}

/** Body of the PUT the store sent. */
function sentLogo() {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string).logo;
}

function serverEchoes() {
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    return new Response(JSON.stringify({ success: true, settings: body }), { status: 200 });
  });
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  loadSaved();
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  uploadFile.mockReset();
  discardUpload.mockReset();
});

describe('SettingsStore.saveSettings: favicon / logo', () => {
  it('keeps the saved images and uploads nothing when they were not touched', async () => {
    serverEchoes();
    await useShopSettingsStore.getState().saveSettings();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(sentLogo()).toMatchObject({ favicon: SAVED_FAVICON, headerLogo: SAVED_LOGO });
  });

  it('"Remove" saves an empty logo instead of falling back to the old one', async () => {
    serverEchoes();
    useShopSettingsStore.setState({ logoPreview: null, logoFile: null });
    expect(useShopSettingsStore.getState().hasUnsavedChanges()).toBe(true);

    await useShopSettingsStore.getState().saveSettings();
    expect(sentLogo()).toMatchObject({ favicon: SAVED_FAVICON, headerLogo: '' });
    expect(useShopSettingsStore.getState().logoPreview).toBeNull();
  });

  it('uploads a picked file only when saving, with progress, and saves its URL', async () => {
    serverEchoes();
    const file = new File(['png'], 'logo.png', { type: 'image/png' });
    useShopSettingsStore.setState({ logoFile: file, logoPreview: 'blob:local-preview' });
    uploadFile.mockResolvedValue({ url: NEW_LOGO, publicId: 'flowering-stories/logos/new' });
    const onLogoProgress = vi.fn();

    await useShopSettingsStore.getState().saveSettings({ onLogoProgress });

    expect(uploadFile).toHaveBeenCalledWith(file, 'logos', onLogoProgress);
    expect(sentLogo()).toMatchObject({ headerLogo: NEW_LOGO, favicon: SAVED_FAVICON });
    const state = useShopSettingsStore.getState();
    expect(state).toMatchObject({ logoFile: null, logoPreview: NEW_LOGO, isUploading: false });
  });

  it('a failed save removes the image it just uploaded', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Validation failed' }), { status: 400 }),
    );
    useShopSettingsStore.setState({
      logoFile: new File(['png'], 'logo.png', { type: 'image/png' }),
      logoPreview: 'blob:local-preview',
    });
    uploadFile.mockResolvedValue({ url: NEW_LOGO, publicId: 'x' });

    await expect(useShopSettingsStore.getState().saveSettings()).rejects.toThrow(
      'Validation failed',
    );
    expect(discardUpload).toHaveBeenCalledWith(NEW_LOGO);
    expect(useShopSettingsStore.getState().isSaving).toBe(false);
  });

  it('a failed upload saves nothing', async () => {
    useShopSettingsStore.setState({
      faviconFile: new File(['ico'], 'f.ico', { type: 'image/x-icon' }),
      faviconPreview: 'blob:local',
    });
    uploadFile.mockRejectedValue(new Error('Upload failed (400)'));

    await expect(useShopSettingsStore.getState().saveSettings()).rejects.toThrow('Upload failed');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(discardUpload).not.toHaveBeenCalled();
  });
});
