// Client-safe Cloudinary helpers: file checks and delivery URLs.
// Uploads are signed by the server (lib/cloudinary/upload.ts, audit SEC-13) and deletions
// happen server-side (lib/server/cloudinary.ts); nothing here needs a preset or a secret.

// File validation utilities
export const validateImageFile = (file: File, maxSize: number = 5 * 1024 * 1024): void => {
  if (!file.type.startsWith('image/')) {
    throw new Error('File must be an image');
  }

  if (file.size > maxSize) {
    const maxSizeMB = Math.round(maxSize / (1024 * 1024));
    throw new Error(`File size must be less than ${maxSizeMB}MB`);
  }
};

export const validateIconFile = (file: File, maxSize: number = 1024 * 1024): void => {
  const validTypes = ['image/x-icon', 'image/vnd.microsoft.icon', 'image/ico', 'image/icon'];

  if (!validTypes.includes(file.type) && !file.name.toLowerCase().endsWith('.ico')) {
    throw new Error('File must be an ICO icon file');
  }

  if (file.size > maxSize) {
    const maxSizeKB = Math.round(maxSize / 1024);
    throw new Error(`Icon file size must be less than ${maxSizeKB}KB`);
  }
};

export const validateAvatarFile = (file: File, maxSize: number = 2 * 1024 * 1024): void => {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

  if (!validTypes.includes(file.type)) {
    throw new Error('Avatar must be JPEG, JPG, PNG, or WebP format');
  }

  if (file.size > maxSize) {
    const maxSizeMB = Math.round(maxSize / (1024 * 1024));
    throw new Error(`Avatar file size must be less than ${maxSizeMB}MB`);
  }
};

// Helper function to get optimized image URL
export const getOptimizedImageUrl = (
  publicId: string,
  options: {
    width?: number;
    height?: number;
    crop?: 'fill' | 'fit' | 'scale' | 'crop';
    quality?: 'auto' | number;
    format?: 'auto' | 'webp' | 'jpg' | 'png';
  } = {},
): string => {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;

  if (!cloudName) {
    console.warn('Cloudinary cloud name not configured');
    return '';
  }

  const transformations: string[] = [];

  if (options.width) transformations.push(`w_${options.width}`);
  if (options.height) transformations.push(`h_${options.height}`);
  if (options.crop) transformations.push(`c_${options.crop}`);
  if (options.quality) transformations.push(`q_${options.quality}`);
  if (options.format) transformations.push(`f_${options.format}`);

  const transformationString = transformations.length > 0 ? `${transformations.join(',')}/` : '';

  return `https://res.cloudinary.com/${cloudName}/image/upload/${transformationString}${publicId}`;
};
