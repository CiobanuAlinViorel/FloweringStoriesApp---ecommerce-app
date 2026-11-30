import Product from '@/lib/models/Product';
import connectToDatabase from '@/lib/mongodb';
import { NextRequest, NextResponse } from 'next/server';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';

// api/product/[id]/check-stock/route.ts - Check current stock
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const productId = await idParam(params);
    await connectToDatabase();

    const product = await Product.findById(productId, {
      _id: 1,
      name: 1,
      stock: 1,
      price: 1,
      discount: 1,
    });

    if (!product) {
      return NextResponse.json({ success: false, message: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      product: {
        _id: product._id,
        name: product.name,
        stock: product.stock,
        price: product.price,
        discount: product.discount,
        available: product.stock > 0,
      },
    });
  } catch (error) {
    return handleError(error, 'GET /api/product/[id]/check-stock');
  }
}
