// Public review shape (audit SEC-07). Reviews are shown to every visitor, so they carry no
// email, no user id and no full surname: just what a shop page needs to display.
import mongoose from 'mongoose';
import Order from '@/lib/models/Order';
import OrderItem from '@/lib/models/OrderItem';

export interface PublicReview {
  _id: string; // only used as a React list key
  displayName: string;
  rating: number;
  comment: string;
  createdAt: string | null;
  verifiedPurchase: boolean;
}

type ReviewLike = {
  _id?: unknown;
  user?: unknown; // stored display name at the time of the review ("First Last")
  rating?: unknown;
  comment?: unknown;
  createdAt?: unknown;
  isVerifiedPurchase?: unknown;
};

/** "Ana Popescu" -> "Ana P."; anything unusable -> "Customer". */
export function toDisplayName(fullName: unknown): string {
  if (typeof fullName !== 'string') return 'Customer';
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  // Never show something that looks like an email address.
  if (parts.length === 0 || parts[0].includes('@')) return 'Customer';
  const [first, ...rest] = parts;
  const last = rest.at(-1);
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

export function toPublicReview(review: ReviewLike): PublicReview {
  const created = review.createdAt ? new Date(review.createdAt as string | Date) : null;
  return {
    _id: String(review._id ?? ''),
    displayName: toDisplayName(review.user),
    rating: Number(review.rating) || 0,
    comment: typeof review.comment === 'string' ? review.comment : '',
    createdAt: created && !Number.isNaN(created.getTime()) ? created.toISOString() : null,
    verifiedPurchase: review.isVerifiedPurchase === true,
  };
}

/** True when the user has a paid order that contains the product. */
export async function hasPurchased(userId: unknown, productId: unknown): Promise<boolean> {
  const paidOrders = await Order.find(
    { user: userId, 'payment.status': 'succeeded' },
    { items: 1 },
  ).lean<{ items?: unknown[] }[]>();
  const itemIds = paidOrders.flatMap((o) => o.items ?? []);
  if (itemIds.length === 0) return false;
  return !!(await OrderItem.exists({
    _id: mongoose.trusted({ $in: itemIds }),
    product: productId,
  }));
}
