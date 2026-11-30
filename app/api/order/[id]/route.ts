// app/api/order/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { isAdmin, requireAdmin, requireUser } from '@/lib/server/auth/guards';
import { ORDER_ACCESS_COOKIE, getOrderView } from '@/lib/server/orderAccess';
import { handleError, HttpError } from '@/lib/server/http';
import { idParam } from '@/lib/server/params';

// Owner, admin, or a browser with an access grant for the order. Anyone else gets the
// same 404 as for a missing order, so order ids can't be probed.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);
    const order = await getOrderView(id, req.cookies.get(ORDER_ACCESS_COOKIE)?.value);
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    // Personal data: never cache it anywhere.
    return NextResponse.json(order, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return handleError(error, 'GET /api/order/[id]');
  }
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireUser();

    const id = await idParam(params);

    await connectToDatabase();

    const order = await Order.findById(id);
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (!isAdmin(session) && order.user?.toString() !== session.user.id) {
      throw new HttpError(403, 'Access denied');
    }

    await Order.findByIdAndDelete(id);

    return NextResponse.json({ message: 'Order deleted successfully' });
  } catch (error) {
    return handleError(error, 'DELETE /api/order/[id]');
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();

    const id = await idParam(params);

    await connectToDatabase();

    const body = await req.json();

    // Build update object with validation
    const updateData: Record<string, unknown> = {};

    // Validate and set status
    if (body.status) {
      const validStatuses = ['pending', 'shipped', 'delivered'];
      if (!validStatuses.includes(body.status)) {
        return NextResponse.json(
          { error: 'Invalid status. Must be: pending, shipped, or delivered' },
          { status: 400 },
        );
      }
      updateData.status = body.status;
    }

    // Validate and set delivery method
    if (body.deliveryMethod) {
      const validMethods = ['courier', 'pickup'];
      if (!validMethods.includes(body.deliveryMethod)) {
        return NextResponse.json(
          { error: 'Invalid delivery method. Must be: courier or pickup' },
          { status: 400 },
        );
      }
      updateData.deliveryMethod = body.deliveryMethod;
    }

    // Handle note
    if (body.note !== undefined) {
      updateData.note = body.note.trim() || null;
    }

    // Handle payment status update
    if (body.payment) {
      const currentOrder = await Order.findById(id); // ✅ Use id directly
      if (!currentOrder) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      const validPaymentStatuses = [
        'succeeded',
        'processing',
        'requires_payment_method',
        'canceled',
      ];
      if (body.payment.status && !validPaymentStatuses.includes(body.payment.status)) {
        return NextResponse.json({ error: 'Invalid payment status' }, { status: 400 });
      }

      // Merge with existing payment data
      updateData.payment = {
        ...currentOrder.payment,
        ...body.payment,
      };
    }

    // Add updated timestamp
    updateData.updatedAt = new Date();

    const updated = await Order.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    });
    if (!updated) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Same shape as GET /api/order/[id] (the caller is an admin).
    return NextResponse.json(await getOrderView(id));
  } catch (error) {
    return handleError(error, 'PUT /api/order/[id]');
  }
}
