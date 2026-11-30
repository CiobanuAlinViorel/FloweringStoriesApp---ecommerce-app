import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRICING_SETTINGS,
  PricingError,
  calculateTotals,
  discountedUnitPriceCents,
  formatCents,
  pricingSettingsFrom,
  toCents,
  type PricingItem,
  type PricingSettings,
} from '@/lib/pricing';

const SETTINGS: PricingSettings = DEFAULT_PRICING_SETTINGS; // €100 threshold, €15 delivery
const item = (unitPriceCents: number, quantity = 1, discountPercent = 0): PricingItem => ({
  unitPriceCents,
  quantity,
  discountPercent,
});

describe('free-shipping threshold (BL-08)', () => {
  it.each([
    ['€99.99', 9_999, 1_500],
    ['exactly €100.00', 10_000, 0],
    ['€100.01', 10_001, 0],
    ['€0.01', 1, 1_500],
  ])('courier at %s: shipping %i cents', (_label, subtotal, shipping) => {
    const totals = calculateTotals([item(subtotal)], SETTINGS, 'courier');
    expect(totals.shippingCents).toBe(shipping);
    expect(totals.totalCents).toBe(subtotal + shipping);
    expect(totals.freeShippingApplied).toBe(shipping === 0);
  });

  it('reaches €100.00 exactly through quantities (4 × €25)', () => {
    expect(calculateTotals([item(2_500, 4)], SETTINGS, 'courier').shippingCents).toBe(0);
  });

  it('uses the DISCOUNTED subtotal: €110 at 10% off is €99, so delivery is charged', () => {
    const totals = calculateTotals([item(11_000, 1, 10)], SETTINGS, 'courier');
    expect(totals.subtotalCents).toBe(9_900);
    expect(totals.shippingCents).toBe(1_500);
    expect(totals.amountToFreeShippingCents).toBe(100);
  });

  it('tells the customer how much is left for free delivery', () => {
    expect(calculateTotals([item(8_550)], SETTINGS, 'courier').amountToFreeShippingCents).toBe(
      1_450,
    );
    expect(calculateTotals([item(10_000)], SETTINGS, 'courier').amountToFreeShippingCents).toBe(0);
  });

  it('a threshold of 0 means no free-shipping offer', () => {
    const settings = { ...SETTINGS, freeShippingThresholdCents: 0 };
    const totals = calculateTotals([item(500_000)], settings, 'courier');
    expect(totals.shippingCents).toBe(1_500);
    expect(totals.freeShippingApplied).toBe(false);
    expect(totals.amountToFreeShippingCents).toBe(0);
  });

  it('follows the shop settings, not hard-coded numbers', () => {
    const settings = pricingSettingsFrom({ freeShippingThreshold: 50, defaultShippingCost: 4.99 });
    expect(calculateTotals([item(4_999)], settings, 'courier').shippingCents).toBe(499);
    expect(calculateTotals([item(5_000)], settings, 'courier').shippingCents).toBe(0);
  });
});

describe('pickup', () => {
  it('is always free, whatever the subtotal', () => {
    const totals = calculateTotals([item(1_000)], SETTINGS, 'pickup');
    expect(totals.shippingCents).toBe(0);
    expect(totals.totalCents).toBe(1_000);
    expect(totals.amountToFreeShippingCents).toBe(0);
    expect(totals.freeShippingApplied).toBe(false);
  });

  it('is refused when the shop has disabled it', () => {
    const settings = { ...SETTINGS, localPickupEnabled: false };
    expect(() => calculateTotals([item(1_000)], settings, 'pickup')).toThrow(PricingError);
    expect(() => calculateTotals([item(1_000)], settings, 'courier')).not.toThrow();
  });
});

describe('discounts and rounding (BL-02)', () => {
  it('no float drift: 3 × €19.99 is exactly €59.97', () => {
    const totals = calculateTotals([item(toCents(19.99), 3)], SETTINGS, 'pickup');
    expect(totals.subtotalCents).toBe(5_997);
    expect(Number.isInteger(totals.totalCents)).toBe(true);
  });

  it('rounds the discounted unit price half-up, then multiplies (as Stripe does)', () => {
    // €9.99 at 33% off = 669.33c -> 669c per unit
    expect(discountedUnitPriceCents(999, 33)).toBe(669);
    // 1.5c rounds up to 2c
    expect(discountedUnitPriceCents(3, 50)).toBe(2);
    const totals = calculateTotals([item(999, 3, 33)], SETTINGS, 'pickup');
    expect(totals.lines[0]).toEqual({
      unitPriceCents: 999,
      discountedUnitPriceCents: 669,
      quantity: 3,
      lineTotalCents: 2_007,
    });
    expect(totals.originalSubtotalCents).toBe(2_997);
    expect(totals.discountCents).toBe(990);
  });

  it('adds several lines, mixed discounts, plus shipping', () => {
    const totals = calculateTotals(
      [item(2_499, 2), item(4_000, 1, 25), item(350, 3)],
      SETTINGS,
      'courier',
    );
    // 4998 + 3000 + 1050 = 9048 < 10000 -> shipping
    expect(totals.subtotalCents).toBe(9_048);
    expect(totals.discountCents).toBe(1_000);
    expect(totals.shippingCents).toBe(1_500);
    expect(totals.totalCents).toBe(10_548);
  });

  it('handles 0% and 100% discounts', () => {
    expect(calculateTotals([item(1_234, 1, 0)], SETTINGS, 'pickup').subtotalCents).toBe(1_234);
    const free = calculateTotals([item(1_234, 2, 100)], SETTINGS, 'pickup');
    expect(free.subtotalCents).toBe(0);
    expect(free.discountCents).toBe(2_468);
  });
});

describe('edge cases and validation', () => {
  it('an empty cart costs nothing, not even delivery', () => {
    const totals = calculateTotals([], SETTINGS, 'courier');
    expect(totals).toMatchObject({ subtotalCents: 0, shippingCents: 0, totalCents: 0 });
  });

  it.each([
    ['fractional cents', [item(19.99)]],
    ['negative price', [item(-100)]],
    ['zero quantity', [item(100, 0)]],
    ['fractional quantity', [item(100, 1.5)]],
    ['discount above 100', [item(100, 1, 120)]],
    ['negative discount', [item(100, 1, -5)]],
  ])('rejects %s', (_label, items) => {
    expect(() => calculateTotals(items, SETTINGS, 'courier')).toThrow(PricingError);
  });

  it('rejects unknown delivery methods and invalid settings', () => {
    expect(() => calculateTotals([item(100)], SETTINGS, 'drone' as never)).toThrow(PricingError);
    expect(() =>
      calculateTotals([item(100)], { ...SETTINGS, shippingCostCents: 14.5 }, 'courier'),
    ).toThrow(PricingError);
  });

  it('never mutates its input', () => {
    const items = Object.freeze([Object.freeze(item(1_000, 2, 10))]);
    expect(() => calculateTotals(items, SETTINGS, 'courier')).not.toThrow();
  });
});

describe('conversions', () => {
  it.each([
    [19.99, 1_999],
    [0.1 + 0.2, 30],
    [1.005, 101],
    [100, 10_000],
    [0, 0],
  ])('toCents(%s) = %i', (euros, cents) => {
    expect(toCents(euros)).toBe(cents);
  });

  it('rejects non-numbers', () => {
    expect(() => toCents(Number.NaN)).toThrow(PricingError);
  });

  it('pricingSettingsFrom falls back to the shop defaults', () => {
    expect(pricingSettingsFrom(undefined)).toEqual(DEFAULT_PRICING_SETTINGS);
    expect(pricingSettingsFrom({ enableLocalPickup: false })).toEqual({
      ...DEFAULT_PRICING_SETTINGS,
      localPickupEnabled: false,
    });
  });

  it('formatCents shows euros', () => {
    expect(formatCents(10_548)).toBe('€105.48');
  });
});
