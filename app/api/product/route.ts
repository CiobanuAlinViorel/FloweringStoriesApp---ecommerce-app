// app/api/product/route.ts
import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import Book from '@/lib/models/Book';
import Stationary from '@/lib/models/Stationary';
import Flower from '@/lib/models/Flower';
import Review from '@/lib/models/Review';
import Subcategory from '@/lib/models/Subcategory';
import { handleError } from '@/lib/server/http';
import { toPublicReview } from '@/lib/server/reviews';

const DETAIL_MODELS = { Book, Stationary, Flower } as const;

// Public product list: each product with its type details, subcategories and public reviews
// (no reviewer emails or user ids, audit SEC-07).
export async function GET() {
  try {
    await connectToDatabase();

    const products = await Product.find();

    const populatedProducts = await Promise.all(
      products.map(async (product) => {
        let subcategories: unknown[] = [];
        if (product.subcategories?.length > 0) {
          try {
            subcategories = await Subcategory.find({
              _id: mongoose.trusted({ $in: product.subcategories }),
            });
          } catch (subError) {
            console.error(`Error fetching subcategories for product ${product._id}:`, subError);
          }
        }

        let details: unknown = null;
        try {
          const model = DETAIL_MODELS[product.typeRef as keyof typeof DETAIL_MODELS];
          const doc = model ? await model.findById(product.refId) : null;
          details = doc ? doc.toObject() : null;
        } catch (detailError) {
          console.error(`Error fetching details for product ${product._id}:`, detailError);
        }

        let reviews: ReturnType<typeof toPublicReview>[] = [];
        try {
          const productReviews = await Review.find({ product: product._id })
            .sort({ createdAt: -1 })
            .lean();
          reviews = productReviews.map(toPublicReview);
        } catch (reviewError) {
          console.error(`Error fetching reviews for product ${product._id}:`, reviewError);
        }

        const averageRating =
          reviews.length > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length : 0;

        return {
          ...product.toObject(),
          subcategories,
          details,
          reviews,
          averageRating: Math.round(averageRating * 10) / 10,
          reviewCount: reviews.length,
        };
      }),
    );

    return NextResponse.json({
      products: populatedProducts,
      count: populatedProducts.length,
    });
  } catch (error) {
    return handleError(error, 'GET /api/product');
  }
}
