import { NextRequest, NextResponse } from 'next/server';
import { getUserFromRequest, isAdmin, isVendor } from '@/lib/auth';
import { getOrderById } from '@/lib/models/order';
import { trackShiprocketShipment } from '@/lib/shiprocket';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (!isAdmin(currentUser) && !isVendor(currentUser)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { id } = await params;
    const order = await getOrderById(id);
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (isVendor(currentUser)) {
      const hasVendorItem = order.items?.some(
        (item: any) => item.vendorId?.toString() === currentUser.id
      );
      if (!hasVendorItem) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 });
      }
    }

    const shipmentId = Number((order.tracking as any)?.shiprocketShipmentId);
    if (!shipmentId) {
      return NextResponse.json(
        { error: 'Live tracking starts after a Shiprocket shipment is created.' },
        { status: 400 }
      );
    }

    const result = await trackShiprocketShipment(shipmentId);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Shiprocket tracking is temporarily unavailable.' },
        { status: 502 }
      );
    }

    const trackingNumber = order.tracking?.trackingNumber || '';
    const events = result.trackingData?.events || [];
    const currentLocation =
      result.trackingData?.currentLocation ||
      events.find((event: any) => event.location)?.location ||
      '';
    return NextResponse.json({
      shipmentId,
      courierName: order.tracking?.courierName || '',
      trackingNumber,
      trackingUrl:
        (order.tracking as any)?.trackingUrl ||
        (trackingNumber
          ? `https://shiprocket.co/tracking/${encodeURIComponent(trackingNumber)}`
          : ''),
      currentStatus: result.currentStatus || result.status || '',
      currentLocation,
      destination: [
        order.shippingAddress?.city,
        order.shippingAddress?.state,
        order.shippingAddress?.postalCode,
        order.shippingAddress?.country,
      ].filter(Boolean).join(', '),
      estimatedDelivery:
        result.trackingData?.estimatedDelivery || order.tracking?.estimatedDelivery || null,
      events,
      refreshedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Failed to load live tracking.' },
      { status: 500 }
    );
  }
}
