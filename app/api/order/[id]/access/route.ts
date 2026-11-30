// app/api/order/[id]/access/route.ts
// Target of the "View your order" email link. Trades the email token for the HttpOnly access
// cookie and redirects to the clean order URL, so the token doesn't stay in the address bar,
// bookmarks or shared links. An invalid or expired token lands on the same URL without a
// grant, which shows the normal 404 page.
import { NextRequest, NextResponse } from 'next/server';
import { handleError } from '@/lib/server/http';
import {
  ORDER_ACCESS_COOKIE,
  addOrderGrant,
  emailTokenOpensOrder,
  orderAccessCookieOptions,
} from '@/lib/server/orderAccess';
import { idParam } from '@/lib/server/params';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await idParam(params);
    const res = NextResponse.redirect(new URL(`/order-confirmation/${id}`, req.url), 303);
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('Referrer-Policy', 'no-referrer');

    if (await emailTokenOpensOrder(id, req.nextUrl.searchParams.get('token'))) {
      res.cookies.set(
        ORDER_ACCESS_COOKIE,
        addOrderGrant(req.cookies.get(ORDER_ACCESS_COOKIE)?.value, id),
        orderAccessCookieOptions,
      );
    }
    return res;
  } catch (error) {
    return handleError(error, 'GET /api/order/[id]/access');
  }
}
