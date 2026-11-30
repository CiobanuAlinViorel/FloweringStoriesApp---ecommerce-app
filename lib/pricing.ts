// Order pricing in integer cents (audit BL-02, BL-08).
//
// One pure function decides subtotal, discounts, shipping and total. The checkout preview uses
// it to show the customer the price, and the server uses it as the truth for what is charged,
// so the two can't drift apart (they used to: `> 100` in the UI vs `>= 100` at Stripe).
//
// Rules:
// - All money is integer cents; euros are converted once, at the edges (`toCents`).
// - A discount is applied per unit and rounded half-up to a whole cent, then multiplied by the
//   quantity. That is exactly how Stripe charges (unit_amount × quantity), so totals match.
// - Courier delivery is free when the discounted subtotal is AT LEAST the threshold
//   (exactly €100.00 ships free). A threshold of 0 means "no free-shipping offer".
// - Pickup is free, and only allowed when the shop enables it.
//
// No imports and no I/O: safe in the browser and on the server.

export type DeliveryMethod = 'courier' | 'pickup';

export interface PricingItem {
  /** Price of one unit before discount, in cents. */
  unitPriceCents: number;
  /** Whole-percent discount, 0-100. */
  discountPercent?: number;
  quantity: number;
}

export interface PricingSettings {
  /** Courier delivery is free from this subtotal (cents). 0 = never free. */
  freeShippingThresholdCents: number;
  /** Courier delivery cost below the threshold (cents). */
  shippingCostCents: number;
  /** Whether store pickup is offered. */
  localPickupEnabled: boolean;
}

export interface PricedLine {
  unitPriceCents: number;
  discountedUnitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface Totals {
  lines: PricedLine[];
  /** Sum of the lines before discounts. */
  originalSubtotalCents: number;
  /** How much the discounts save. */
  discountCents: number;
  /** Sum of the discounted lines. */
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  /** True when courier delivery is free because the threshold was reached. */
  freeShippingApplied: boolean;
  /** How much more to spend for free courier delivery (0 when not applicable). */
  amountToFreeShippingCents: number;
}

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingError';
  }
}

/** Shop defaults, matching the ShopSettings model (€100 threshold, €15 delivery). */
export const DEFAULT_PRICING_SETTINGS: PricingSettings = {
  freeShippingThresholdCents: 10_000,
  shippingCostCents: 1_500,
  localPickupEnabled: true,
};

/**
 * Euros (as stored today, e.g. 19.99) to integer cents, without float artefacts:
 * 19.99 * 100 is 1998.9999999999998, but toCents(19.99) is 1999.
 */
export function toCents(euros: number): number {
  if (!Number.isFinite(euros)) throw new PricingError(`Not a valid amount: ${euros}`);
  return Math.round(Number.parseFloat((euros * 100).toPrecision(12)));
}

/** Cents to euros, for display and for code that still works in euros. */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** "€1,234.50"-style formatting of cents (defaults to EUR). */
export function formatCents(cents: number, currency = 'EUR', locale = 'en-IE'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

/** Shop settings as stored (euros) to pricing settings (cents), with the shop defaults. */
export function pricingSettingsFrom(
  shipping:
    | {
        freeShippingThreshold?: number | null;
        defaultShippingCost?: number | null;
        enableLocalPickup?: boolean | null;
      }
    | null
    | undefined,
): PricingSettings {
  return {
    freeShippingThresholdCents:
      shipping?.freeShippingThreshold != null
        ? toCents(shipping.freeShippingThreshold)
        : DEFAULT_PRICING_SETTINGS.freeShippingThresholdCents,
    shippingCostCents:
      shipping?.defaultShippingCost != null
        ? toCents(shipping.defaultShippingCost)
        : DEFAULT_PRICING_SETTINGS.shippingCostCents,
    localPickupEnabled: shipping?.enableLocalPickup ?? DEFAULT_PRICING_SETTINGS.localPickupEnabled,
  };
}

/** One unit's price after a whole-percent discount, rounded half-up to a cent. */
export function discountedUnitPriceCents(unitPriceCents: number, discountPercent = 0): number {
  return Math.round((unitPriceCents * (100 - discountPercent)) / 100);
}

function assertCents(value: number, what: string) {
  if (!Number.isInteger(value) || value < 0) {
    throw new PricingError(`${what} must be a non-negative whole number of cents (got ${value})`);
  }
}

export function calculateTotals(
  items: readonly PricingItem[],
  settings: PricingSettings,
  deliveryMethod: DeliveryMethod,
): Totals {
  assertCents(settings.freeShippingThresholdCents, 'Free-shipping threshold');
  assertCents(settings.shippingCostCents, 'Shipping cost');
  if (deliveryMethod !== 'courier' && deliveryMethod !== 'pickup') {
    throw new PricingError(`Unknown delivery method: ${String(deliveryMethod)}`);
  }
  if (deliveryMethod === 'pickup' && !settings.localPickupEnabled) {
    throw new PricingError('Store pickup is not available');
  }

  const lines = items.map((item): PricedLine => {
    assertCents(item.unitPriceCents, 'Unit price');
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new PricingError(
        `Quantity must be a whole number of at least 1 (got ${item.quantity})`,
      );
    }
    const discount = item.discountPercent ?? 0;
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      throw new PricingError(`Discount must be between 0 and 100 (got ${discount})`);
    }
    const discountedUnitPrice = discountedUnitPriceCents(item.unitPriceCents, discount);
    return {
      unitPriceCents: item.unitPriceCents,
      discountedUnitPriceCents: discountedUnitPrice,
      quantity: item.quantity,
      lineTotalCents: discountedUnitPrice * item.quantity,
    };
  });

  const originalSubtotalCents = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);

  const { freeShippingThresholdCents: threshold, shippingCostCents } = settings;
  const thresholdReached = threshold > 0 && subtotalCents >= threshold;
  const courierShipping = thresholdReached ? 0 : shippingCostCents;
  // An empty cart has nothing to ship.
  const shippingCents = deliveryMethod === 'pickup' || lines.length === 0 ? 0 : courierShipping;

  return {
    lines,
    originalSubtotalCents,
    discountCents: originalSubtotalCents - subtotalCents,
    subtotalCents,
    shippingCents,
    totalCents: subtotalCents + shippingCents,
    freeShippingApplied: deliveryMethod === 'courier' && lines.length > 0 && thresholdReached,
    amountToFreeShippingCents:
      deliveryMethod === 'courier' && threshold > 0 && !thresholdReached
        ? threshold - subtotalCents
        : 0,
  };
}
