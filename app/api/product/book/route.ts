import { NextRequest, NextResponse } from 'next/server';

import connectToDatabase from '@/lib/mongodb';
import Book from '@/lib/models/Book';
import Product from '@/lib/models/Product';
import { bookSchema, productSchema } from '@/lib/validators';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

// combinăm schema: validăm book și product (fără refId! și type/typeRef care sunt interne)
const bookProductSchema = z.object({
  book: bookSchema,
  product: productSchema.omit({ refId: true, type: true, typeRef: true }),
});

// GET - public (opțional poți filtra doar active/publicate)
export async function GET() {
  try {
    await connectToDatabase();
    const books = await Book.find();
    const productBooks = await Product.find({ type: 'book' });

    return NextResponse.json({ books, productBooks });
  } catch (error) {
    return handleError(error, 'GET /api/product/book');
  }
}

// POST - doar adminii pot crea
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const body = await req.json();

    const parsed = bookProductSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ errors: z.flattenError(parsed.error) }, { status: 400 });
    }

    const { book, product } = parsed.data;

    const createdBook = await Book.create(book);

    const createdProduct = await Product.create({
      ...product,
      refId: createdBook._id,
      type: 'book',
      typeRef: 'Book',
    });

    return NextResponse.json({ book: createdBook, product: createdProduct }, { status: 201 });
  } catch (error) {
    return handleError(error, 'POST /api/product/book');
  }
}
