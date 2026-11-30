import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import { flowerSchema, productSchema } from '@/lib/validators';
import { z } from 'zod';
import Flower from '@/lib/models/Flower';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

// combinăm schema: validăm book și product (fără refId!)
const flowerProductSchema = z.object({
  flower: flowerSchema,
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

export async function GET() {
  try {
    await connectToDatabase();
    const flowers = await Flower.find();
    const productsFlower = await Product.find({ type: 'flower' });

    const data = { flowers, productsFlower };

    return NextResponse.json({ data }, { status: 200 });
  } catch (error) {
    return handleError(error, 'GET /api/product/flower');
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    await connectToDatabase();
    const body = await req.json();

    const parsed = flowerProductSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ errors: z.flattenError(parsed.error) }, { status: 400 });
    }

    const { flower, product } = parsed.data;

    const createdFlower = await Flower.create(flower);

    const createdProduct = await Product.create({
      ...product,
      refId: createdFlower._id,
      type: 'flower',
      typeRef: 'Flower',
    });

    return NextResponse.json({ book: createdFlower, product: createdProduct }, { status: 201 });
  } catch (error) {
    return handleError(error, 'POST /api/product/flower');
  }
}
