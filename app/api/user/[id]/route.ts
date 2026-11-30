// app/api/user/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { z } from 'zod';
import { requireAdmin, requireSelfOrAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);
    await requireSelfOrAdmin(id);

    await connectToDatabase();
    const user = await User.findById(id).select('-password');
    if (!user) return NextResponse.json({ error: 'Utilizatorul nu există' }, { status: 404 });

    return NextResponse.json(user);
  } catch (error) {
    return handleError(error, 'GET /api/user/[id]');
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const id = await idParam(params);
    const body = await req.json();
    const updateUserSchema = z.object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      birthDate: z.string().optional(),
      genre: z.enum(['man', 'woman', 'other']).optional(),
      role: z.enum(['user', 'admin']).optional(),
    });

    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 });
    }

    const updates = parsed.data;

    const updatedUser = await User.findByIdAndUpdate(id, updates, {
      new: true,
    }).select('-password');
    if (!updatedUser)
      return NextResponse.json({ error: 'Utilizatorul nu a fost găsit' }, { status: 404 });

    return NextResponse.json(updatedUser);
  } catch (error) {
    return handleError(error, 'PUT /api/user/[id]');
  }
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const id = await idParam(params);
    const deletedUser = await User.findByIdAndDelete(id);

    if (!deletedUser) {
      return NextResponse.json({ error: 'Utilizator inexistent' }, { status: 404 });
    }

    return NextResponse.json({ message: 'Utilizator șters cu succes' });
  } catch (error) {
    return handleError(error, 'DELETE /api/user/[id]');
  }
}
