// /api/product/flower/[id]/route.js
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Flower from '@/lib/models/Flower';
import Product from '@/lib/models/Product';
import { productSchema, flowerSchema } from '@/lib/validators';
import { z } from 'zod';
import mongoose from 'mongoose';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';
import { deleteImageIfUnused } from '@/lib/server/cloudinary';

// GET /api/product/flower/[id]
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);

    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid flower ID format' }, { status: 400 });
    }

    const flower = await Flower.findById(id);

    if (!flower) {
      return NextResponse.json({ error: 'Flower not found' }, { status: 404 });
    }

    const product = await Product.findOne({
      refId: new mongoose.Types.ObjectId(id),
      type: 'flower',
    });

    return NextResponse.json({
      // Flower specific fields
      color: flower.color,
      freshness: flower.freshness,
      lifespan: flower.lifespan,
      season: flower.season,
      careInstructions: flower.careInstructions,
      expiryDate: flower.expiryDate,

      // Product fields (if product exists)
      ...(product && {
        productId: product._id,
        name: product.name,
        price: product.price,
        stock: product.stock,
        discount: product.discount,
        Description: product.Description,
        image: product.image,
        type: product.type,
        typeRef: product.typeRef,
      }),
    });
  } catch (error) {
    return handleError(error, 'GET /api/product/flower/[id]');
  }
}

// PUT /api/product/flower/[id]
const flowerInputSchema = z.object({
  flower: flowerSchema.partial(),
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    const id = await idParam(params);

    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid flower ID format' }, { status: 400 });
    }

    const body = await req.json();

    const parsed = flowerInputSchema.safeParse(body);
    if (!parsed.success) {
      console.error('Validation failed:', z.flattenError(parsed.error));
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: z.flattenError(parsed.error),
        },
        { status: 400 },
      );
    }

    const { flower, product } = parsed.data;

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      const updatedFlower = await Flower.findByIdAndUpdate(id, flower, {
        new: true,
        session: mongoSession,
      });

      if (!updatedFlower) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Flower not found' }, { status: 404 });
      }

      // Remember the current image, so a replaced one can be removed from Cloudinary.
      const previousProduct = await Product.findOne(
        { refId: new mongoose.Types.ObjectId(id), type: 'flower' },
        { image: 1 },
      )
        .session(mongoSession)
        .lean<{ image?: string }>();

      const updatedProduct = await Product.findOneAndUpdate(
        { refId: new mongoose.Types.ObjectId(id), type: 'flower' },
        { ...product },
        { new: true, session: mongoSession },
      );

      if (!updatedProduct) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Associated product not found' }, { status: 404 });
      }

      await mongoSession.commitTransaction();

      // Saved: remove the replaced image unless something else still uses it.
      if (previousProduct?.image && previousProduct.image !== updatedProduct.image) {
        await deleteImageIfUnused(previousProduct.image);
      }

      return NextResponse.json({
        flower: updatedFlower,
        product: updatedProduct,
        message: 'Flower and product updated successfully',
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'PUT /api/product/flower/[id]');
  }
}

// DELETE /api/product/flower/[id]
export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const id = await idParam(params);
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid flower ID format' }, { status: 400 });
    }

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      const deletedProduct = await Product.findOneAndDelete(
        {
          refId: new mongoose.Types.ObjectId(id),
          type: 'flower',
        },
        { session: mongoSession },
      );

      const deletedFlower = await Flower.findByIdAndDelete(id, {
        session: mongoSession,
      });

      if (!deletedFlower) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Flower not found' }, { status: 404 });
      }

      await mongoSession.commitTransaction();

      // Deleted: remove the product image unless something else still uses it.
      await deleteImageIfUnused(deletedProduct?.image);

      return NextResponse.json({
        message: 'Flower and associated Product deleted',
        deletedProductId: deletedProduct?._id,
        deletedFlowerId: deletedFlower._id,
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'DELETE /api/product/flower/[id]');
  }
}
