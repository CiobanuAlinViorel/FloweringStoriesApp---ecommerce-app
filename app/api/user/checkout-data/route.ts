// app/api/user/checkout-data/route.ts
import { NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { requireUser } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

export async function GET() {
  try {
    const session = await requireUser();

    await connectToDatabase();

    // Get user with address
    const user = (await User.findById(session.user.id)
      .populate('address')
      .select('firstName lastName email phone newsletter address')
      .lean()) as {
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      newsletter?: boolean;
      address?: {
        street?: string;
        city?: string;
        state?: string;
        postalCode?: string;
        country?: string;
        details?: string;
      } | null;
    } | null;

    if (!user) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
    }

    const checkoutData = {
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      email: user.email || '',
      phone: user.phone || '',
      newsletter: user.newsletter || false,
      address: user.address
        ? {
            street: user.address.street || '',
            city: user.address.city || '',
            state: user.address.state || '',
            postalCode: user.address.postalCode || '',
            country: user.address.country || 'Romania',
            details: user.address.details || '',
          }
        : null,
    };

    return NextResponse.json({
      success: true,
      data: checkoutData,
    });
  } catch (error) {
    return handleError(error, 'GET /api/user/checkout-data');
  }
}
