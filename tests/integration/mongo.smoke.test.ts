import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

describe('in-memory MongoDB', () => {
  it('is connected and isolated between tests', async () => {
    expect(mongoose.connection.readyState).toBe(1);
    const Thing =
      mongoose.models.SmokeThing ??
      mongoose.model('SmokeThing', new mongoose.Schema({ n: Number }));
    await Thing.create({ n: 1 });
    expect(await Thing.countDocuments()).toBe(1);
  });

  it('starts each test with empty collections', async () => {
    const Thing = mongoose.models.SmokeThing;
    expect(await Thing.countDocuments()).toBe(0);
  });
});
