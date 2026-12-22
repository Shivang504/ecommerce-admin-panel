import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getUserFromRequest, isAdmin } from '@/lib/auth';
import {
  mapRecentOrder,
  parseRecentOrdersRange,
  RECENT_ORDER_PROJECTION,
  RECENT_ORDERS_LIMIT,
} from '@/lib/dashboard-recent-orders';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    if (!isAdmin(currentUser)) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    const params = request.nextUrl.searchParams;
    const parsed = parseRecentOrdersRange(params.get('startDate'), params.get('endDate'));
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { db } = await connectToDatabase();
    const orders = await db
      .collection('orders')
      .find(parsed.filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(RECENT_ORDERS_LIMIT)
      .project(RECENT_ORDER_PROJECTION)
      .toArray();

    return NextResponse.json(
      {
        recentOrders: orders.map(mapRecentOrder),
        rangeLabel: parsed.rangeLabel,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('[Dashboard recent orders] Error:', error);
    return NextResponse.json({ error: 'Failed to load recent orders' }, { status: 500 });
  }
}
