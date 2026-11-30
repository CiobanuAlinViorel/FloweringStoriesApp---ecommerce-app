// app/api/product/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import Book from '@/lib/models/Book';
import Stationary from '@/lib/models/Stationary';
import Flower from '@/lib/models/Flower';
import Subcategory from '@/lib/models/Subcategory';
import Review from '@/lib/models/Review';
import { requireAdmin } from '@/lib/server/auth/guards';
import { toPublicReview, type PublicReview } from '@/lib/server/reviews';
import { handleError } from '@/lib/server/http';
import mongoose from 'mongoose';
import { idParam } from '@/lib/server/params';

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await connectToDatabase();

    const id = await idParam(params);

    if (!id) {
      return NextResponse.json(
        {
          error: 'Product ID is required',
        },
        { status: 400 },
      );
    }

    // Fetch the product
    const product = await Product.findById(id);

    if (!product) {
      return NextResponse.json(
        {
          error: 'Product not found',
        },
        { status: 404 },
      );
    }

    let detailedProduct: { toObject(): unknown } | null = null;
    let subcategories: unknown[] = [];
    let reviews: PublicReview[] = [];

    // Fetch subcategories manually
    if (product.subcategories && product.subcategories.length > 0) {
      try {
        subcategories = await Subcategory.find({
          _id: mongoose.trusted({ $in: product.subcategories }),
        });
      } catch (subError) {
        console.error(`Error fetching subcategories for product ${product._id}:`, subError);
      }
    }

    // Fetch product details based on type
    try {
      if (product.typeRef === 'Book') {
        detailedProduct = await Book.findById(product.refId);
      } else if (product.typeRef === 'Stationary') {
        detailedProduct = await Stationary.findById(product.refId);
      } else if (product.typeRef === 'Flower') {
        detailedProduct = await Flower.findById(product.refId);
      }
    } catch (detailError) {
      console.error(`Error fetching details for product ${product._id}:`, detailError);
    }

    // Public reviews only: no reviewer email or user id (audit SEC-07).
    try {
      const productReviews = await Review.find({ product: product._id })
        .sort({ createdAt: -1 })
        .lean();
      reviews = productReviews.map(toPublicReview);
    } catch (reviewError) {
      console.error(`Error fetching reviews for product ${product._id}:`, reviewError);
    }

    // Calculate average rating and rating distribution
    const averageRating =
      reviews.length > 0
        ? reviews.reduce((acc, review) => acc + review.rating, 0) / reviews.length
        : 0;

    // Calculate rating distribution for the product detail page
    const ratingDistribution = [5, 4, 3, 2, 1].map((rating) => ({
      rating,
      count: reviews.filter((review) => review.rating === rating).length,
      percentage:
        reviews.length > 0
          ? (reviews.filter((review) => review.rating === rating).length / reviews.length) * 100
          : 0,
    }));

    const productObject = product.toObject();
    const result = {
      product: {
        ...productObject,
        subcategories: subcategories,
        reviews: reviews,
        averageRating: Math.round(averageRating * 10) / 10,
        reviewCount: reviews.length,
        ratingDistribution: ratingDistribution,
      },
      prodType: detailedProduct ? detailedProduct.toObject() : null,
    };

    return NextResponse.json(result);
  } catch (error) {
    return handleError(error, 'GET /api/product/[id]');
  }
}

export async function PUT(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    const body = await _.json();
    await connectToDatabase();
    const id = await idParam(params);
    const product = await Product.findByIdAndUpdate(
      id,
      {
        $set: {
          subcategories: body.subcategories,
        },
      },
      {
        new: true,
      },
    ); // Optionally: `.populate('refId')`
    return NextResponse.json({ product });
  } catch (error) {
    return handleError(error, 'PUT /api/product/[id]');
  }
}
