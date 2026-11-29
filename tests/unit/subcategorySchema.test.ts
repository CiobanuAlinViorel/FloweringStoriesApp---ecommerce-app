import { describe, expect, it } from 'vitest';
import { subcategorySchema } from '@/lib/validators/subcategorySchema';

describe('subcategorySchema', () => {
  it('accepts a valid subcategory', () => {
    const result = subcategorySchema.safeParse({ name: 'Roses', type: 'flower' });
    expect(result.success).toBe(true);
  });

  it('rejects a name shorter than 3 characters', () => {
    const result = subcategorySchema.safeParse({ name: 'ab', type: 'book' });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown type', () => {
    const result = subcategorySchema.safeParse({ name: 'Pens', type: 'toys' });
    expect(result.success).toBe(false);
  });
});
