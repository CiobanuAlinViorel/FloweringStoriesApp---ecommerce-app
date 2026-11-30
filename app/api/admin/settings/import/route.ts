// app/api/admin/settings/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import ShopSettings from '@/lib/models/ShopSettings';
import connectToDatabase from '@/lib/mongodb';

import { shopSettingsSchema } from '@/lib/validators/shoppingSettingsSchema';
import { z } from 'zod';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';
import { deleteReplacedLogos } from '@/lib/server/cloudinary';

export async function POST(req: NextRequest) {
  try {
    const session = await requireAdmin();

    await connectToDatabase();
    const importData = await req.json();

    // Extract settings from import data
    const settingsToImport = importData.settings || importData;

    // Validate imported settings
    const validationResult = shopSettingsSchema.safeParse(settingsToImport);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Invalid settings format',
          details: z.flattenError(validationResult.error),
        },
        { status: 400 },
      );
    }

    // Use validated settings data directly (no _id present)
    const settingsData = validationResult.data;

    // Remember the current logo / favicon, so replaced files can be removed from Cloudinary.
    const previous = await ShopSettings.findOne({}, { logo: 1 }).lean<{
      logo?: { favicon?: string; headerLogo?: string };
    }>();

    // Update or create settings
    const updatedSettings = await ShopSettings.findOneAndUpdate(
      {},
      {
        ...settingsData,
        updatedAt: new Date(),
        updatedBy: session.user.id,
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
      },
    );

    await deleteReplacedLogos(previous?.logo, updatedSettings?.logo);

    return NextResponse.json({
      success: true,
      message: 'Settings imported successfully',
      settings: updatedSettings,
    });
  } catch (error) {
    return handleError(error, 'POST /api/admin/settings/import');
  }
}
