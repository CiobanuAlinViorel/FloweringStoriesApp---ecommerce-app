// app/api/review/route.ts
import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectMongo from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import User from '@/lib/models/User';
import Review from '@/lib/models/Review';
import { getOptionalSession, requireUser } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { hasPurchased, toPublicReview } from '@/lib/server/reviews';
import { objectIdSchema } from '@/lib/validators/objectIdSchema';

const createReviewSchema = z.object({
  product: objectIdSchema,
  rating: z
    .number()
    .int()
    .min(1, 'Rating must be between 1 and 5')
    .max(5, 'Rating must be between 1 and 5'),
  comment: z
    .string()
    .trim()
    .min(10, 'Comment must be at least 10 characters long')
    .max(2000, 'Comment is too long'),
});

// POST - Create a review. Identity comes from the session only; anything else in the body
// (name, email, user id) is ignored.
export async function POST(request: NextRequest) {
  try {
    const session = await requireUser();

    const parsed = createReviewSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { message: parsed.error.issues[0]?.message ?? 'Invalid review' },
        { status: 400 },
      );
    }
    const { product, rating, comment } = parsed.data;

    await connectMongo();

    if (!(await Product.exists({ _id: product }))) {
      return NextResponse.json({ message: 'Product not found' }, { status: 404 });
    }

    const user = await User.findById(session.user.id, { firstName: 1, lastName: 1, email: 1 });
    if (!user) {
      return NextResponse.json({ message: 'User not found' }, { status: 404 });
    }

    if (await Review.exists({ userId: user._id, product })) {
      return NextResponse.json(
        { message: 'You have already reviewed this product' },
        { status: 409 },
      );
    }

    const newReview = await Review.create({
      user: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || 'Customer',
      userEmail: user.email, // kept for the admin side; never part of a public response
      userId: user._id,
      product,
      rating,
      comment,
      isVerifiedPurchase: await hasPurchased(user._id, product),
    });

    await updateProductRating(product);

    return NextResponse.json(
      { message: 'Review submitted successfully', review: toPublicReview(newReview) },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error, 'POST /api/review');
  }
}

const listQuerySchema = z.object({
  product: objectIdSchema,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

// GET - Public reviews for a product, plus whether the signed-in viewer already reviewed it.
export async function GET(request: NextRequest) {
  try {
    const parsed = listQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return NextResponse.json({ message: 'A valid product id is required' }, { status: 400 });
    }
    const { product, page, limit } = parsed.data;

    await connectMongo();

    // Aggregations don't cast like queries do, so match on a real ObjectId.
    const productObjectId = new mongoose.Types.ObjectId(product);
    const session = await getOptionalSession();

    const [reviews, totalReviews, ratingDistribution, avgRating, viewerReview] = await Promise.all([
      Review.find({ product })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Review.countDocuments({ product }),
      Review.aggregate([
        { $match: { product: productObjectId } },
        { $group: { _id: '$rating', count: { $sum: 1 } } },
        { $sort: { _id: -1 } },
      ]),
      Review.aggregate([
        { $match: { product: productObjectId } },
        { $group: { _id: null, average: { $avg: '$rating' } } },
      ]),
      session ? Review.exists({ product, userId: session.user.id }) : null,
    ]);

    const totalPages = Math.ceil(totalReviews / limit);

    return NextResponse.json({
      reviews: reviews.map(toPublicReview),
      viewerHasReviewed: !!viewerReview,
      pagination: {
        currentPage: page,
        totalPages,
        totalReviews,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
      stats: {
        averageRating: avgRating[0]?.average || 0,
        ratingDistribution,
      },
    });
  } catch (error) {
    return handleError(error, 'GET /api/review');
  }
}

// Keeps the product's cached rating in sync after a new review.
async function updateProductRating(productId: string) {
  try {
    const reviews = await Review.find({ product: productId }, { rating: 1 }).lean<
      { rating: number }[]
    >();
    if (reviews.length > 0) {
      const averageRating = reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length;
      await Product.findByIdAndUpdate(productId, {
        averageRating: Math.round(averageRating * 10) / 10,
        reviewCount: reviews.length,
      });
    }
  } catch (error) {
    console.error('Error updating product rating:', error);
  }
}
