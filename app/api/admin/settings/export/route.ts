// app/api/admin/settings/export/route.ts
import { NextResponse } from 'next/server';
import ShopSettings from '@/lib/models/ShopSettings';
import connectToDatabase from '@/lib/mongodb';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

export async function GET() {
  try {
    const session = await requireAdmin();

    await connectToDatabase();
    const settings = await ShopSettings.findOne({});

    if (!settings) {
      return NextResponse.json({ error: 'No settings found' }, { status: 404 });
    }

    // Add export metadata
    const exportData = {
      exportedAt: new Date().toISOString(),
      exportedBy: session.user.email,
      version: '1.0',
      settings: settings.toObject(),
    };

    return NextResponse.json(exportData);
  } catch (error) {
    return handleError(error, 'GET /api/admin/settings/export');
  }
}
