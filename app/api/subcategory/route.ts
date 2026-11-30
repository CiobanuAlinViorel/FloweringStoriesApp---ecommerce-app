// app/api/subcategory/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Subcategory from '@/lib/models/Subcategory';
import { subcategorySchema } from '@/lib/validators';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

// GET /api/subcategory
export async function GET() {
  try {
    await connectToDatabase();
    const items = await Subcategory.find();
    return NextResponse.json(items);
  } catch (error) {
    return handleError(error, 'GET /api/subcategory');
  }
}

// POST /api/subcategory
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();

    const body = await req.json();
    const parsed = subcategorySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
    }

    await connectToDatabase();
    const existing = await Subcategory.findOne({ name: parsed.data.name });
    if (existing) {
      return NextResponse.json({ error: 'Subcategoria există deja' }, { status: 409 });
    }

    const newItem = await Subcategory.create(parsed.data);
    return NextResponse.json(newItem, { status: 201 });
  } catch (error) {
    return handleError(error, 'POST /api/subcategory');
  }
}
