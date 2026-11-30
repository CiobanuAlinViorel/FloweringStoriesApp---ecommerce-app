// app/api/admin/settings/[id]/route.ts - For individual setting operations
import { NextRequest, NextResponse } from 'next/server';

import ShopSettings from '@/lib/models/ShopSettings';
import connectToDatabase from '@/lib/mongodb';

import { shopSettingsUpdateSchema } from '@/lib/validators/shoppingSettingsSchema';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';
import { hitRateLimit, tooManyRequests } from '@/lib/server/rateLimit';
import { deleteReplacedLogos } from '@/lib/server/cloudinary';

// GET - Fetch specific setting by ID
export async function GET(
  _: NextRequest,

  { params }: { params: Promise<{ id: string }> }, // ✅ Updated to Promise
) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const settingId = await idParam(params);

    const settings = await ShopSettings.findById(settingId);
    if (!settings) {
      return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      settings,
    });
  } catch (error) {
    return handleError(error, 'GET /api/admin/settings/[id]');
  }
}

// PUT - Update specific setting by ID
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }, // ✅ Updated to Promise
) {
  try {
    const session = await requireAdmin();

    const limited = await hitRateLimit('adminSettingsUpdate', session.user.id);
    if (!limited.success) {
      return tooManyRequests(limited, 'Too many update attempts. Please try again later.');
    }

    await connectToDatabase();
    const settingId = await idParam(params);
    const body = await req.json();

    // Validate input
    const validationResult = shopSettingsUpdateSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: z.flattenError(validationResult.error),
          issues: validationResult.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          })),
        },
        { status: 400 },
      );
    }

    const validatedData = validationResult.data;

    // Clean the data - remove MongoDB internal fields and legacy fields before saving
    const {
      _id,
      __v,
      createdAt,
      updatedAt,
      createdBy,
      paymentMethod, // Legacy field - remove
      freeShipping, // Legacy field - remove
      ...cleanData
    } = validatedData;

    // Special handling for logo - remove _id if it exists
    if (cleanData.logo && typeof cleanData.logo === 'object') {
      const { _id: logoId, ...logoWithoutId } = cleanData.logo;
      cleanData.logo = logoWithoutId;
    }

    // Ensure paymentMethods has at least one value if it's being set
    if (cleanData.paymentMethods !== undefined && cleanData.paymentMethods.length === 0) {
      cleanData.paymentMethods = ['stripe'];
    }

    // Special validations for business hours
    if (cleanData.businessHours && cleanData.businessHours.length > 0) {
      for (const hours of cleanData.businessHours) {
        if (hours.isOpen && hours.openTime && hours.closeTime) {
          const [openHour, openMin] = hours.openTime.split(':').map(Number);
          const [closeHour, closeMin] = hours.closeTime.split(':').map(Number);

          const openMinutes = openHour * 60 + openMin;
          const closeMinutes = closeHour * 60 + closeMin;

          if (openMinutes >= closeMinutes) {
            return NextResponse.json(
              {
                error: 'Validation failed',
                details: {
                  businessHours: [`${hours.day}: Close time must be after open time`],
                },
              },
              { status: 400 },
            );
          }
        }
      }
    }

    // Remember the current logo / favicon, so replaced files can be removed from Cloudinary.
    const previous = await ShopSettings.findById(settingId, { logo: 1 }).lean<{
      logo?: { favicon?: string; headerLogo?: string };
    }>();

    // Update the specific setting
    const updatedSettings = await ShopSettings.findByIdAndUpdate(
      settingId,
      {
        $set: {
          ...cleanData,
          updatedAt: new Date(),
          updatedBy: session.user.id,
        },
      },
      {
        new: true,
        runValidators: true,
        context: 'query',
      },
    );

    if (!updatedSettings) {
      return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
    }

    await deleteReplacedLogos(previous?.logo, updatedSettings.logo);

    return NextResponse.json({
      success: true,
      message: 'Settings updated successfully',
      settings: updatedSettings,
    });
  } catch (error) {
    return handleError(error, 'PUT /api/admin/settings/[id]');
  }
}

// DELETE - Delete specific setting by ID
export async function DELETE(
  _: NextRequest,
  { params }: { params: Promise<{ id: string }> }, // ✅ Updated to Promise
) {
  try {
    await requireAdmin();

    await connectToDatabase();
    const settingId = await idParam(params);

    const deletedSettings = await ShopSettings.findByIdAndDelete(settingId);

    if (!deletedSettings) {
      return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: 'Settings deleted successfully',
      deletedSettings,
    });
  } catch (error) {
    return handleError(error, 'DELETE /api/admin/settings/[id]');
  }
}
