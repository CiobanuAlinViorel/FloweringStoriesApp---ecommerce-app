import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import { productSchema, stationarySchema } from '@/lib/validators';
import { z } from 'zod';
import Stationary from '@/lib/models/Stationary';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

// combinăm schema: validăm book și product (fără refId!)
const stnyProductSchema = z.object({
  stationary: stationarySchema,
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

export async function GET() {
  try {
    await connectToDatabase();
    const stationaries = await Stationary.find();
    const productStationary = await Product.find({ type: 'stationary' });

    const data = { stationaries, productStationary };

    return NextResponse.json(data);
  } catch (error) {
    return handleError(error, 'GET /api/product/stationary');
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    await connectToDatabase();
    const body = await req.json();

    const parsed = stnyProductSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ errors: z.flattenError(parsed.error) }, { status: 400 });
    }

    const { stationary, product } = parsed.data;

    const createdStny = await Stationary.create(stationary);

    const createdProduct = await Product.create({
      ...product,
      refId: createdStny._id,
      type: 'stationary',
      typeRef: 'Stationary',
    });

    return NextResponse.json({ createdStny, product: createdProduct }, { status: 201 });
  } catch (error) {
    return handleError(error, 'POST /api/product/stationary');
  }
}
