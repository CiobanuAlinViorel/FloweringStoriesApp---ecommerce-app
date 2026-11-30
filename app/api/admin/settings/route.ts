import { NextRequest, NextResponse } from 'next/server';
import ShopSettings from '@/lib/models/ShopSettings';
import connectToDatabase from '@/lib/mongodb';
import { shopSettingsSchema } from '@/lib/validators';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

export async function GET() {
  try {
    await connectToDatabase();

    // Get current settings or create default
    let settings = await ShopSettings.findOne({});

    if (!settings) {
      settings = await ShopSettings.create({
        shopName: 'Flowering Stories',
        description: 'Your beautiful online store',
        currency: 'EUR',
        paymentMethods: ['stripe'],
        features: {
          enableReviews: true,
          enableWishlist: true,
          enableNewsletter: true,
          enableNotifications: true,
          maintenanceMode: false,
        },
      });
    }

    return NextResponse.json(settings);
  } catch (error) {
    return handleError(error, 'GET /api/admin/settings');
  }
}

// POST - Create new settings (admin only)
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const body = await req.json();

    // Validate data
    const validationResult = shopSettingsSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: z.flattenError(validationResult.error),
        },
        { status: 400 },
      );
    }

    const newSettings = await ShopSettings.create(validationResult.data);

    return NextResponse.json(
      {
        success: true,
        message: 'Settings created successfully',
        settings: newSettings,
      },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error, 'POST /api/admin/settings');
  }
}
