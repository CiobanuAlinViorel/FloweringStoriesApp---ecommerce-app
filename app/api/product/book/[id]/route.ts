import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Book from '@/lib/models/Book';
import Product from '@/lib/models/Product';
import { productSchema, bookSchema } from '@/lib/validators';
import { z } from 'zod';
import mongoose from 'mongoose';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';
import { deleteImageIfUnused } from '@/lib/server/cloudinary';

// GET /api/product/book/[id] - FIXED to return both book and product data
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);

    await connectToDatabase();

    // Validate if the ID is a valid MongoDB ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid book ID format' }, { status: 400 });
    }

    // Fetch the book data
    const book = await Book.findById(id);

    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    // IMPORTANT: Also fetch the associated product data
    const product = await Product.findOne({
      refId: new mongoose.Types.ObjectId(id),
      type: 'book',
    });

    // Return both book details and product details
    return NextResponse.json({
      // Book specific fields
      author: book.author,
      pages: book.pages,
      isbn: book.isbn,
      publisher: book.publisher,
      genre: book.genre,
      language: book.language,
      publicationDate: book.publicationDate,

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
    return handleError(error, 'GET /api/product/book/[id]');
  }
}

// PUT - Updated to handle both book and product updates correctly
const inputSchema = z.object({
  book: bookSchema.partial(),
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const id = await idParam(params);

    // Validate if the ID is a valid MongoDB ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid book ID format' }, { status: 400 });
    }

    const body = await req.json();

    const parsed = inputSchema.safeParse(body);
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

    const { book, product } = parsed.data;

    // Start a transaction to ensure both updates succeed or fail together
    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      // Update book data
      const updatedBook = await Book.findByIdAndUpdate(id, book, {
        new: true,
        session: mongoSession,
      });

      if (!updatedBook) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Book not found' }, { status: 404 });
      }

      // Update associated product data
      // Remember the current image, so a replaced one can be removed from Cloudinary.
      const previousProduct = await Product.findOne(
        { refId: new mongoose.Types.ObjectId(id), type: 'book' },
        { image: 1 },
      )
        .session(mongoSession)
        .lean<{ image?: string }>();

      const updatedProduct = await Product.findOneAndUpdate(
        { refId: new mongoose.Types.ObjectId(id), type: 'book' },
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
        book: updatedBook,
        product: updatedProduct,
        message: 'Book and product updated successfully',
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'PUT /api/product/book/[id]');
  }
}

// DELETE /api/product/book/[id] - Kept as is, looks good
export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const id = await idParam(params);
    await connectToDatabase();

    // Validate if the ID is a valid MongoDB ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid book ID format' }, { status: 400 });
    }

    // Use transaction for consistency
    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      // Delete the associated product first
      const deletedProduct = await Product.findOneAndDelete(
        {
          refId: new mongoose.Types.ObjectId(id),
          type: 'book',
        },
        { session: mongoSession },
      );

      // Then delete the book
      const deletedBook = await Book.findByIdAndDelete(id, {
        session: mongoSession,
      });

      if (!deletedBook) {
        await mongoSession.abortTransaction();
        return NextResponse.json({ error: 'Book not found' }, { status: 404 });
      }

      await mongoSession.commitTransaction();

      // Deleted: remove the product image unless something else still uses it.
      await deleteImageIfUnused(deletedProduct?.image);

      return NextResponse.json({
        message: 'Book and associated Product deleted',
        deletedProductId: deletedProduct?._id,
        deletedBookId: deletedBook._id,
      });
    } catch (transactionError) {
      await mongoSession.abortTransaction();
      throw transactionError;
    } finally {
      mongoSession.endSession();
    }
  } catch (error) {
    return handleError(error, 'DELETE /api/product/book/[id]');
  }
}
