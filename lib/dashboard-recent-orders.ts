import { parseOrderDateRange } from '@/lib/order-date-range';

export const RECENT_ORDERS_LIMIT = 10;

export const RECENT_ORDER_PROJECTION = {
  _id: 1,
  orderNumber: 1,
  customerName: 1,
  customerEmail: 1,
  items: { $slice: 1 },
  pricing: 1,
  orderStatus: 1,
  createdAt: 1,
} as const;

type RecentOrderDoc = {
  _id?: { toString(): string };
  orderNumber?: string;
  customerName?: string;
  customerEmail?: string;
  items?: Array<{ productName?: string }>;
  pricing?: { total?: number };
  orderStatus?: string;
  createdAt?: Date | string;
};

export function formatRecentOrderDate(createdAt: Date | string | undefined) {
  const date = createdAt instanceof Date ? createdAt : new Date(String(createdAt || ''));
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function mapRecentOrder(order: RecentOrderDoc) {
  return {
    id: order.orderNumber || order._id?.toString().slice(-6).toUpperCase() || '—',
    customer: order.customerName || order.customerEmail || 'Unknown',
    product: order.items?.[0]?.productName || 'Multiple items',
    price: order.pricing?.total || 0,
    status: order.orderStatus || 'pending',
    date: formatRecentOrderDate(order.createdAt),
  };
}

export function parseRecentOrdersRange(startDate: string | null, endDate: string | null) {
  const range = parseOrderDateRange(startDate, endDate);
  if ('error' in range) return range;
  return {
    filter: { createdAt: range.filter },
    rangeLabel: `${startDate} to ${endDate}`,
  } as const;
}
