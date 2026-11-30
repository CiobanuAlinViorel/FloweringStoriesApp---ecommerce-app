// /api/product/stationary/[id]/route.js
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Stationary from '@/lib/models/Stationary';
import Product from '@/lib/models/Product';
import { productSchema, stationarySchema } from '@/lib/validators';
import { z } from 'zod';
import mongoose from 'mongoose';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';
import { deleteImageIfUnused } from '@/lib/server/cloudinary';

// GET /api/product/stationary/[id]
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);

    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid stationary ID format' }, { status: 400 });
    }

    const stationary = await Stationary.findById(id);

    if (!stationary) {
      return NextResponse.json({ error: 'Stationary not found' }, { status: 404 });
    }

    const product = await Product.findOne({
      refId: new mongoose.Types.ObjectId(id),
      type: 'stationary',
    });

    return NextResponse.json({
      // Stationary specific fields
      brand: stationary.brand,
      color: stationary.color,
      type: stationary.type,
      dimensions: stationary.dimensions,
      material: stationary.material,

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
    return handleError(error, 'GET /api/product/stationary/[id]');
  }
}

// PUT /api/product/stationary/[id]
const stationaryInputSchema = z.object({
  stationary: stationarySchema.partial(),
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const id = await idParam(params);
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid stationary ID format' }, { status: 400 });
    }

    const body = await req.json();

    const parsed = stationaryInputSchema.safeParse(body);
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

    const { stationary, product } = parsed.data;

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      const updatedStationary = await Stationary.findByIdAndUpdate(id, stationary, {
        new: true,
        session: mongoSession,
      });

      if (!updatedStationary) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Stationary not found' }, { status: 404 });
      }

      // Remember the current image, so a replaced one can be removed from Cloudinary.
      const previousProduct = await Product.findOne(
        { refId: new mongoose.Types.ObjectId(id), type: 'stationary' },
        { image: 1 },
      )
        .session(mongoSession)
        .lean<{ image?: string }>();

      const updatedProduct = await Product.findOneAndUpdate(
        { refId: new mongoose.Types.ObjectId(id), type: 'stationary' },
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
        stationary: updatedStationary,
        product: updatedProduct,
        message: 'Stationary and product updated successfully',
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'PUT /api/product/stationary/[id]');
  }
}

// DELETE /api/product/stationary/[id]
export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const id = await idParam(params);
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid stationary ID format' }, { status: 400 });
    }

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      const deletedProduct = await Product.findOneAndDelete(
        {
          refId: new mongoose.Types.ObjectId(id),
          type: 'stationary',
        },
        { session: mongoSession },
      );

      const deletedStationary = await Stationary.findByIdAndDelete(id, {
        session: mongoSession,
      });

      if (!deletedStationary) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Stationary not found' }, { status: 404 });
      }

      await mongoSession.commitTransaction();

      // Deleted: remove the product image unless something else still uses it.
      await deleteImageIfUnused(deletedProduct?.image);

      return NextResponse.json({
        message: 'Stationary and associated Product deleted',
        deletedProductId: deletedProduct?._id,
        deletedStationaryId: deletedStationary._id,
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'DELETE /api/product/stationary/[id]');
  }
}
