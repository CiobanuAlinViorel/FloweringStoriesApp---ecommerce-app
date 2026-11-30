// app/api/subcategory/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Subcategory from '@/lib/models/Subcategory';
import { subcategorySchema } from '@/lib/validators';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';
import { deleteImageIfUnused } from '@/lib/server/cloudinary';

// PATCH /api/subcategory/[id]
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    const body = await req.json();
    const parsed = subcategorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
    }
    const id = await idParam(params);
    await connectToDatabase();
    const previous = await Subcategory.findById(id, { image: 1 }).lean<{ image?: string }>();
    const updated = await Subcategory.findByIdAndUpdate(id, parsed.data, {
      new: true,
    });
    if (!updated) {
      return NextResponse.json({ error: 'Subcategoria nu există' }, { status: 404 });
    }
    // Remove the replaced image unless something else still uses it.
    if (previous?.image && previous.image !== updated.image) {
      await deleteImageIfUnused(previous.image);
    }

    return NextResponse.json(updated);
  } catch (error) {
    return handleError(error, 'PATCH /api/subcategory/[id]');
  }
}

// DELETE /api/subcategory/[id]
export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const id = await idParam(params);

    await connectToDatabase();
    const deleted = await Subcategory.findByIdAndDelete(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Subcategoria nu a fost găsită' }, { status: 404 });
    }
    await deleteImageIfUnused(deleted.image);

    return NextResponse.json({ message: 'Subcategorie ștearsă cu succes' });
  } catch (error) {
    return handleError(error, 'DELETE /api/subcategory/[id]');
  }
}
