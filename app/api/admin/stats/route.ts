// app/api/admin/stats/route.ts
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import Product from '@/lib/models/Product';
import User from '@/lib/models/User';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server/auth/guards';
import { handleError } from '@/lib/server/http';

export async function GET() {
  try {
    await requireAdmin();

    await connectToDatabase();

    const totalOrders = await Order.countDocuments();
    const pendingOrders = await Order.countDocuments({ status: 'pending' });
    const totalProducts = await Product.countDocuments();
    const totalUsers = await User.countDocuments();

    return NextResponse.json({
      totalOrders,
      pendingOrders,
      totalProducts,
      totalUsers,
    });
  } catch (error) {
    return handleError(error, 'GET /api/admin/stats');
  }
}
