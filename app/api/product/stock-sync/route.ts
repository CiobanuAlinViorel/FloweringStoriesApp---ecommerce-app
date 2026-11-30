import Product from '@/lib/models/Product';
import connectToDatabase from '@/lib/mongodb';
import { NextRequest, NextResponse } from 'next/server';
import { handleError } from '@/lib/server/http';
import mongoose from 'mongoose';
import { z } from 'zod';
import { objectIdSchema } from '@/lib/validators/objectIdSchema';

// api/product/stock-sync/route.ts - Sync multiple products stock
export async function POST(request: NextRequest) {
  try {
    await connectToDatabase();

    const parsed = z
      .object({ productIds: z.array(objectIdSchema).max(100) })
      .safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: 'Invalid product IDs' }, { status: 400 });
    }

    const products = await Product.find(
      { _id: mongoose.trusted({ $in: parsed.data.productIds }) },
      { _id: 1, name: 1, stock: 1, price: 1, discount: 1 },
    );

    return NextResponse.json({
      success: true,
      products,
    });
  } catch (error) {
    return handleError(error, 'POST /api/product/stock-sync');
  }
}
