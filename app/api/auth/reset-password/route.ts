// app/api/auth/reset-password/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import bcrypt from 'bcryptjs';
import { handleError } from '@/lib/server/http';
import mongoose from 'mongoose';
import { z } from 'zod';
import { resetTokenSchema } from '@/lib/validators/objectIdSchema';
import { clientIp, hitRateLimit, tooManyRequests } from '@/lib/server/rateLimit';

const resetBodySchema = z.object({
  token: resetTokenSchema,
  password: z
    .string('Password is required')
    .min(6, 'Password must be at least 6 characters long')
    .max(128, 'Password is too long'),
});

export async function PUT(request: NextRequest) {
  try {
    const limited = await hitRateLimit('resetPassword', clientIp(request.headers));
    if (!limited.success) return tooManyRequests(limited);

    await connectToDatabase();

    // Audit SEC-06: `token` must be a 64-char hex string, so a body such as
    // `{ "token": { "$ne": null } }` is rejected here (and sanitizeFilter would neutralise it).
    const parsed = resetBodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message ?? 'Invalid request' },
        { status: 400 },
      );
    }
    const { token, password } = parsed.data;

    const user = await User.findOne({
      resetPasswordToken: token,
      resetPasswordExpires: mongoose.trusted({ $gt: new Date() }),
    });

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Invalid or expired reset token' },
        { status: 400 },
      );
    }

    // Hash password-ul nou
    const hashedPassword = await bcrypt.hash(password, 12);

    // Actualizează password-ul și șterge token-ul
    // $unset (not `undefined`, which Mongoose drops) so the token can't be used again.
    await User.findByIdAndUpdate(user._id, {
      $set: { password: hashedPassword },
      $unset: { resetPasswordToken: 1, resetPasswordExpires: 1 },
    });

    return NextResponse.json(
      { success: true, message: 'Password reset successfully' },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error, 'PUT /api/auth/reset-password');
  }
}

// BONUS: GET endpoint pentru validarea token-ului (opțional)
export async function GET(request: NextRequest) {
  try {
    const limited = await hitRateLimit('resetPassword', clientIp(request.headers));
    if (!limited.success) return tooManyRequests(limited);

    await connectToDatabase();

    const { searchParams } = new URL(request.url);
    const parsed = resetTokenSchema.safeParse(searchParams.get('token'));
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: 'Invalid or expired token' },
        { status: 400 },
      );
    }
    const token = parsed.data;

    const user = await User.findOne({
      resetPasswordToken: token,
      resetPasswordExpires: mongoose.trusted({ $gt: new Date() }),
    });

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Invalid or expired token' },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Token is valid',
        email: user.email.substring(0, 3) + '***', // Parțial ascuns pentru securitate
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error, 'GET /api/auth/reset-password');
  }
}
