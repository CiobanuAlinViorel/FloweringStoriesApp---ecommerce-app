// app/api/user/route.ts
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import mongoose from 'mongoose';
import { clientIp, hitRateLimit, tooManyRequests } from '@/lib/server/rateLimit';

export async function POST(req: NextRequest) {
  try {
    const limited = await hitRateLimit('register', clientIp(req.headers));
    if (!limited.success) return tooManyRequests(limited);

    await connectToDatabase();
    const body = await req.json();

    const registerSchema = z.object({
      email: z.email().max(255),
      password: z
        .string()
        .min(8, 'Password must be at least 8 characters')
        .regex(
          /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/,
          'Password must contain uppercase, lowercase and numbers',
        ),
      firstName: z.string().min(1).max(50).trim(),
      lastName: z.string().min(1).max(50).trim(),
    });

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid data',
          details: z.flattenError(parsed.error),
        },
        { status: 400 },
      );
    }

    const { email, password, firstName, lastName } = parsed.data;

    // Check email case-insensitive
    const existingUser = await User.findOne({
      // Escape the address so `.` or `+` in an email are not regex wildcards.
      email: mongoose.trusted({
        $regex: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
      }),
    });

    if (existingUser) {
      return NextResponse.json({ error: 'Email already in use' }, { status: 409 });
    }

    // Hash password with higher cost for security
    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await User.create({
      email: email.toLowerCase(), // Normalize email
      password: hashedPassword,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      role: 'user',
    });

    return NextResponse.json({
      message: 'User created successfully',
      userId: user._id,
    });
  } catch (error) {
    return handleError(error, 'POST /api/user');
  }
}

// Admin-only user list
export async function GET() {
  try {
    await requireAdmin();

    await connectToDatabase();

    // Exclude sensitive information
    const users = await User.find(
      {},
      {
        password: 0,
        __v: 0,
      },
    ).sort({ createdAt: -1 });

    return NextResponse.json(users);
  } catch (error) {
    return handleError(error, 'GET /api/user');
  }
}
