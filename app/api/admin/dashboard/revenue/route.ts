import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getUserFromRequest, isAdmin } from '@/lib/auth';
import {
  fillRevenueSeries,
  parseRevenueQuery,
  revenueBucketExpression,
} from '@/lib/dashboard-revenue';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    if (!isAdmin(currentUser)) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    const params = request.nextUrl.searchParams;
    const parsed = parseRevenueQuery({
      groupBy: params.get('groupBy'),
      startDate: params.get('startDate'),
      endDate: params.get('endDate'),
      month: params.get('month'),
    });
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { groupBy, start, endExclusive, rangeLabel } = parsed.query;
    const { db } = await connectToDatabase();
    const rows = await db.collection('orders').aggregate([
      {
        $match: {
          createdAt: { $gte: start, $lt: endExclusive },
          orderStatus: { $ne: 'cancelled' },
        },
      },
      {
        $group: {
          _id: revenueBucketExpression(groupBy),
          income: { $sum: { $ifNull: ['$pricing.total', 0] } },
          expense: { $sum: { $ifNull: ['$pricing.shipping', 0] } },
        },
      },
    ]).toArray();

    return NextResponse.json({
      groupBy,
      rangeLabel,
      revenueData: fillRevenueSeries(groupBy, start, endExclusive, rows as Array<{ _id: string; income: number; expense: number }>),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[Dashboard revenue] Error:', error);
    return NextResponse.json({ error: 'Failed to load revenue and shipping.' }, { status: 500 });
  }
}
