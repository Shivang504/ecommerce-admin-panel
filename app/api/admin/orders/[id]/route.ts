import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getOrderById, updateOrderStatus, updatePaymentStatus, updateTrackingInfo, cancelOrder, approveReturn, rejectReturn } from '@/lib/models/order';
import { getPaymentByOrderId } from '@/lib/models/payment';
import { sendEmail } from '@/lib/email';
import { generateOrderStatusUpdateEmailHTML, generatePaymentStatusUpdateEmailHTML, generateCancelReturnStatusEmailHTML } from '@/lib/email-templates';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, isVendor, isAdmin } from '@/lib/auth';
import { isShiprocketEnabled } from '@/lib/shiprocket-env';
import { sanitizeOrderForApi, writeSystemLog } from '@/lib/system-log';
import { getVendorById } from '@/lib/models/vendor';

function orderApiPayload(order: any) {
  const safe = sanitizeOrderForApi(order);
  if (!safe) return null;
  return {
    ...safe,
    _id: order?._id?.toString?.() || safe._id?.toString?.() || safe._id,
  };
}

async function resolveOrderPrimaryDispatch(order: {
  items?: Array<{ vendorId?: string | { toString(): string } }>;
}) {
  const vendorId = order.items
    ?.map(item => (item.vendorId ? String(item.vendorId) : ''))
    .find(Boolean);
  if (!vendorId) return null;

  try {
    const vendor = await getVendorById(vendorId);
    if (!vendor) return null;

    const addresses = Array.isArray((vendor as any).pickupAddresses)
      ? (vendor as any).pickupAddresses
      : [];
    const primary =
      addresses.find((addr: any) => addr?.isDefault) ||
      addresses[0] ||
      ((vendor as any).address1 && (vendor as any).pinCode
        ? {
            label: (vendor as any).pickupLocation || (vendor as any).storeName || 'Primary Warehouse',
            address1: (vendor as any).address1,
            address2: (vendor as any).address2,
            city: (vendor as any).city,
            state: (vendor as any).state,
            pinCode: String((vendor as any).pinCode).replace(/\D/g, '').slice(0, 6),
            country: (vendor as any).country || 'India',
            phone: (vendor as any).phone,
            shiprocketVerified: false,
          }
        : null);

    if (!primary?.address1 || !primary?.pinCode) return null;

    return {
      vendorId,
      label: primary.label || (vendor as any).storeName || 'Primary Warehouse',
      address1: primary.address1,
      address2: primary.address2 || '',
      city: primary.city || '',
      state: primary.state || '',
      pinCode: String(primary.pinCode).replace(/\D/g, '').slice(0, 6),
      country: primary.country || 'India',
      phone: primary.phone || (vendor as any).phone || '',
      isPrimary: true,
      shiprocketVerified: !!primary.shiprocketVerified,
      shiprocketPickupCode: primary.shiprocketPickupCode || '',
      shiprocketSyncedAt: primary.shiprocketSyncedAt || '',
      shiprocketSyncError: primary.shiprocketSyncError || '',
    };
  } catch (error) {
    console.warn('[Order GET] Could not resolve primary dispatch address:', error);
    return null;
  }
}

interface ShiprocketSyncPayload {
  attempted: boolean;
  enabled: boolean;
  success: boolean;
  error?: string;
  warning?: string;
  shipmentId?: number;
  shiprocketOrderId?: number;
  awbCode?: string;
  courierName?: string;
}

async function saveShiprocketSync(orderId: string, sync: ShiprocketSyncPayload) {
  const { db } = await connectToDatabase();
  await db.collection('orders').updateOne(
    { _id: new ObjectId(orderId) },
    { $set: { shiprocketSync: { ...sync, at: new Date() }, updatedAt: new Date() } }
  );
}

function readyForPickupFailedResponse(
  currentOrder: Record<string, unknown>,
  error: string,
  shiprocket: ShiprocketSyncPayload
) {
  return NextResponse.json(
    {
      success: false,
      error,
      shiprocket,
      order: orderApiPayload(currentOrder),
    },
    { status: 422 }
  );
}

// GET - Get order details
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const started = Date.now();
  let currentUser: any = null;
  let id = '';
  try {
    ({ id } = await params);
    currentUser = getUserFromRequest(request);
    
    // Check authentication
    if (!currentUser) {
      await writeSystemLog({
        level: 'warn',
        source: 'admin-orders',
        action: 'order.get',
        message: 'Authentication required',
        path: `/api/admin/orders/${id}`,
        method: 'GET',
        statusCode: 401,
        orderId: id,
      });
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      );
    }

    const order = await getOrderById(id);

    if (!order) {
      await writeSystemLog({
        level: 'warn',
        source: 'admin-orders',
        action: 'order.get',
        message: 'Order not found',
        path: `/api/admin/orders/${id}`,
        method: 'GET',
        statusCode: 404,
        userId: currentUser.id,
        userRole: currentUser.role,
        orderId: id,
      });
      return NextResponse.json(
        { error: 'Order not found' },
        { status: 404 }
      );
    }

    // Check authorization
    // Vendors can only view orders containing their products
    if (isVendor(currentUser)) {
      const hasVendorItem = order.items?.some((item: any) => 
        item.vendorId && item.vendorId.toString() === currentUser.id
      );
      
      if (!hasVendorItem) {
        await writeSystemLog({
          level: 'warn',
          source: 'admin-orders',
          action: 'order.get',
          message: 'Vendor access denied for order',
          path: `/api/admin/orders/${id}`,
          method: 'GET',
          statusCode: 403,
          userId: currentUser.id,
          userRole: currentUser.role,
          orderId: id,
          orderNumber: (order as any).orderNumber,
        });
        return NextResponse.json(
          { error: 'Access denied. You can only view orders containing your products.' },
          { status: 403 }
        );
      }
    } else if (!isAdmin(currentUser)) {
      // Not admin or vendor
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 403 }
      );
    }
    // Admins can view all orders

    await writeSystemLog({
      level: 'info',
      source: 'admin-orders',
      action: 'order.get',
      message: 'Order details loaded',
      path: `/api/admin/orders/${id}`,
      method: 'GET',
      statusCode: 200,
      userId: currentUser.id,
      userRole: currentUser.role,
      orderId: id,
      orderNumber: (order as any).orderNumber,
      details: { durationMs: Date.now() - started },
    });

    const primaryDispatch = await resolveOrderPrimaryDispatch(order);
    const payload = orderApiPayload(order);

    return NextResponse.json({
      success: true,
      order: payload ? { ...payload, primaryDispatch } : payload,
    });
  } catch (error: any) {
    console.error('[Admin Order API] Error fetching order:', error);
    await writeSystemLog({
      level: 'error',
      source: 'admin-orders',
      action: 'order.get',
      message: error?.message || 'Failed to fetch order',
      path: id ? `/api/admin/orders/${id}` : '/api/admin/orders/[id]',
      method: 'GET',
      statusCode: 500,
      userId: currentUser?.id,
      userRole: currentUser?.role,
      orderId: id || undefined,
      error,
    });
    return NextResponse.json(
      { error: error.message || 'Failed to fetch order' },
      { status: 500 }
    );
  }
}

// PUT - Update order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let id = '';
  let currentUser: any = null;
  let requestedStatus: string | undefined;
  try {
    ({ id } = await params);
    currentUser = getUserFromRequest(request);
    
    // Check authentication
    if (!currentUser) {
      await writeSystemLog({
        level: 'warn',
        source: 'admin-orders',
        action: 'order.update',
        message: 'Authentication required',
        path: `/api/admin/orders/${id}`,
        method: 'PUT',
        statusCode: 401,
        orderId: id,
      });
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      );
    }
    
    // Only allow admins and vendors
    if (!isAdmin(currentUser) && !isVendor(currentUser)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { 
      orderStatus, 
      paymentStatus, 
      tracking, 
      adminNotes,
      refundAmount,
      refundReason,
      action, // 'approve_return', 'reject_return'
      rejectionReason,
    } = body;
    requestedStatus = orderStatus;

    // Get current order before updates
    const currentOrder = await getOrderById(id);
    if (!currentOrder) {
      return NextResponse.json(
        { error: 'Order not found' },
        { status: 404 }
      );
    }

    // Check authorization - vendors can only update orders containing their products
    if (isVendor(currentUser)) {
      const hasVendorItem = currentOrder.items?.some((item: any) => 
        item.vendorId && item.vendorId.toString() === currentUser.id
      );
      
      if (!hasVendorItem) {
        return NextResponse.json(
          { error: 'Access denied. You can only update orders containing your products.' },
          { status: 403 }
        );
      }
      // Vendors can do everything for their orders (status, payment, tracking, cancel, returns, etc.)
    }

    // Handle approval/rejection actions (only for returns now, cancellations are direct)
    if (action === 'approve_return') {
      const approvedOrder = await approveReturn(id, adminNotes);
      
      // Send email notification
      try {
        if (approvedOrder) {
          const emailHTML = generateCancelReturnStatusEmailHTML({
            customerName: approvedOrder.customerName,
            orderNumber: approvedOrder.orderNumber,
            type: 'return',
            status: 'approved',
            orderId: id,
          });

          await sendEmail({
            category: 'order',
            to: approvedOrder.customerEmail,
            subject: `Return Approved - ${approvedOrder.orderNumber}`,
            html: emailHTML,
          });

          const { notifyCustomerReturnWhatsApp } = await import(
            '@/lib/whatsapp-order-notify'
          );
          await notifyCustomerReturnWhatsApp(approvedOrder, id, 'approved');
        }
      } catch (emailError) {
        console.error('[Admin Order API] Error sending return approval email:', emailError);
      }

      return NextResponse.json({
        success: true,
        order: orderApiPayload(approvedOrder),
        message: 'Return approved successfully',
      });
    }

    if (action === 'reject_return') {
      if (!rejectionReason) {
        return NextResponse.json(
          { error: 'Rejection reason is required' },
          { status: 400 }
        );
      }
      const rejectedOrder = await rejectReturn(id, rejectionReason);
      
      // Send email notification
      try {
        if (rejectedOrder) {
          const emailHTML = generateCancelReturnStatusEmailHTML({
            customerName: rejectedOrder.customerName,
            orderNumber: rejectedOrder.orderNumber,
            type: 'return',
            status: 'rejected',
            rejectionReason: rejectionReason,
            orderId: id,
          });

          await sendEmail({
            category: 'order',
            to: rejectedOrder.customerEmail,
            subject: `Return Request Rejected - ${rejectedOrder.orderNumber}`,
            html: emailHTML,
          });

          const { notifyCustomerReturnWhatsApp } = await import(
            '@/lib/whatsapp-order-notify'
          );
          await notifyCustomerReturnWhatsApp(
            rejectedOrder,
            id,
            'rejected',
            rejectionReason
          );
        }
      } catch (emailError) {
        console.error('[Admin Order API] Error sending return rejection email:', emailError);
      }

      return NextResponse.json({
        success: true,
        order: orderApiPayload(rejectedOrder),
        message: 'Return rejected',
      });
    }

    // Update order status - prevent changes for cancelled orders
    if (orderStatus && orderStatus !== currentOrder.orderStatus) {
      if (currentOrder.orderStatus === 'cancelled') {
        return NextResponse.json(
          { error: 'Cannot update status for cancelled orders' },
          { status: 400 }
        );
      }
      
      // Handle cancellation - use cancelOrder function which handles Shiprocket cancellation
      if (orderStatus.toLowerCase() === 'cancelled') {
        const cancelledOrder = await cancelOrder(id, adminNotes);
        
        // Send email notification to customer
        try {
          if (cancelledOrder && cancelledOrder.customerEmail) {
            const isPaid = cancelledOrder.paymentStatus === 'paid';
            const emailHTML = generateCancelReturnStatusEmailHTML({
              customerName: cancelledOrder.customerName,
              orderNumber: cancelledOrder.orderNumber,
              type: 'cancel',
              status: 'approved',
              orderId: id,
              adminNotes: cancelledOrder.adminNotes || adminNotes || 'Order cancelled by admin',
              refundAmount: isPaid ? cancelledOrder.pricing?.total : undefined,
            });

            console.log('[Admin Order API] 📧 Sending cancellation email to customer:', cancelledOrder.customerEmail);
            
            const emailSent = await sendEmail({
              category: 'order',
              to: cancelledOrder.customerEmail,
              subject: `Order Cancelled - ${cancelledOrder.orderNumber}`,
              html: emailHTML,
            });

            if (emailSent) {
              console.log('[Admin Order API] ✅ Cancellation email sent successfully to:', cancelledOrder.customerEmail);
            } else {
              console.error('[Admin Order API] ❌ Failed to send cancellation email to:', cancelledOrder.customerEmail);
            }

            const { notifyCustomerCancelledWhatsApp } = await import(
              '@/lib/whatsapp-order-notify'
            );
            await notifyCustomerCancelledWhatsApp(
              cancelledOrder,
              id,
              isPaid
                ? `Refund of ₹${cancelledOrder.pricing?.total?.toLocaleString('en-IN') || ''} will be processed if payment was made.`
                : undefined
            );
          } else {
            console.warn('[Admin Order API] ⚠️ Cannot send email: cancelledOrder or customerEmail is missing', {
              hasOrder: !!cancelledOrder,
              customerEmail: cancelledOrder?.customerEmail,
            });
          }
        } catch (emailError: any) {
          console.error('[Admin Order API] ❌ Error sending cancellation email:', {
            error: emailError.message,
            stack: emailError.stack,
            customerEmail: cancelledOrder?.customerEmail,
          });
          // Don't fail the request if email fails
        }

        return NextResponse.json({
          success: true,
          order: orderApiPayload(cancelledOrder),
          message: 'Order cancelled successfully',
        });
      }

      await writeSystemLog({
        level: 'info',
        source: 'admin-orders',
        action: 'order.status_change',
        message: `Status change requested: ${currentOrder.orderStatus} → ${orderStatus}`,
        path: `/api/admin/orders/${id}`,
        method: 'PUT',
        userId: currentUser.id,
        userRole: currentUser.role,
        orderId: id,
        orderNumber: currentOrder.orderNumber,
        details: { from: currentOrder.orderStatus, to: orderStatus },
      });
      
      const statusNormalized = String(orderStatus || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '_');
      const isReadyForPickup = statusNormalized === 'ready_for_pickup';
      const shiprocketOn = isShiprocketEnabled();
      const deferStatusUpdate = isReadyForPickup && shiprocketOn;

      if (!deferStatusUpdate) {
        await updateOrderStatus(id, orderStatus, adminNotes);
      }

      if (isReadyForPickup && !shiprocketOn) {
        console.warn(
          '[Shiprocket] Status is Ready for Pickup but integration is OFF. Set SHIPROCKET_ENABLED=true in .env (e.g. Vercel → Settings → Environment Variables), plus SHIPROCKET_EMAIL and SHIPROCKET_API_KEY, then redeploy. Order saved in DB only — nothing is sent to Shiprocket until this is on.'
        );
      }

      // Handle "Ready for Pickup" status - Create Shiprocket order and schedule pickup
      if (isReadyForPickup && shiprocketOn) {
        const pickupStartTime = Date.now();
        console.log('[Ready for Pickup] ========== PICKUP GENERATION START ==========');
        console.log('[Ready for Pickup] Timestamp:', new Date().toISOString());
        console.log('[Ready for Pickup] 📦 Order Details:', {
          orderId: id,
          orderNumber: currentOrder.orderNumber,
          customerName: currentOrder.customerName,
          customerEmail: currentOrder.customerEmail,
          paymentMethod: currentOrder.payment?.paymentMethod,
          total: `₹${currentOrder.pricing?.total?.toLocaleString('en-IN')}`,
        });
        console.log('[Ready for Pickup] 📍 Shipping Address:', {
          name: currentOrder.shippingAddress?.name,
          city: currentOrder.shippingAddress?.city,
          state: currentOrder.shippingAddress?.state,
          pincode: currentOrder.shippingAddress?.postalCode,
          phone: currentOrder.shippingAddress?.phone,
        });
        
        try {
          const {
            createShiprocketOrder,
            requestShiprocketPickup,
            getShiprocketShipmentDetails,
            isCanceledShiprocketStatus,
            generateShiprocketAWB,
          } = await import('@/lib/shiprocket');
          const { db } = await connectToDatabase();
          
          // Check if Shiprocket order already exists (ignore canceled — must recreate)
          let existingShipmentId = (currentOrder.tracking as any)?.shiprocketShipmentId as
            | number
            | string
            | undefined;
          let forceNewShiprocketOrderId = false;
          if (existingShipmentId) {
            try {
              const existingDetails = await getShiprocketShipmentDetails(
                Number(existingShipmentId)
              );
              if (
                !existingDetails.success ||
                isCanceledShiprocketStatus(existingDetails.status)
              ) {
                console.warn(
                  '[Ready for Pickup] Existing shipment unusable — will create new Shiprocket order',
                  {
                    shipmentId: existingShipmentId,
                    status: existingDetails.status || existingDetails.error || 'unknown',
                  }
                );
                await db.collection('orders').updateOne(
                  { _id: new ObjectId(id) },
                  {
                    $unset: {
                      'tracking.shiprocketShipmentId': '',
                      'tracking.shiprocketOrderId': '',
                      'tracking.trackingNumber': '',
                      'tracking.labelPdfUrl': '',
                      'tracking.labelGeneratedAt': '',
                      'tracking.courierName': '',
                      'tracking.awbCode': '',
                    },
                    $set: { updatedAt: new Date() },
                  }
                );
                existingShipmentId = undefined;
                forceNewShiprocketOrderId = true;
                if (currentOrder.tracking) {
                  currentOrder.tracking = {
                    ...currentOrder.tracking,
                    shiprocketShipmentId: undefined,
                    shiprocketOrderId: undefined,
                    trackingNumber: undefined,
                    labelPdfUrl: undefined,
                    labelGeneratedAt: undefined,
                    courierName: undefined,
                  } as any;
                }
              }
            } catch (statusErr) {
              console.warn(
                '[Ready for Pickup] Could not verify existing shipment status:',
                statusErr
              );
            }
          }
          console.log('[Ready for Pickup] Existing Shipment ID:', existingShipmentId || 'None (New Order)');
          
          if (!existingShipmentId) {
            // Fetch product details for items
            const { db } = await connectToDatabase();
            const itemsWithProducts = await Promise.all(
              currentOrder.items.map(async (item: any) => {
                let product = null;
                if (item.productId) {
                  try {
                    product = await db.collection('products').findOne({
                      _id: new ObjectId(item.productId),
                    });
                  } catch (error) {
                    // Product not found, use defaults
                  }
                }
                
                return {
                  productName: item.productName,
                  sku: item.sku || product?.sku,
                  quantity: item.quantity,
                  price: item.price,
                  total: item.price * item.quantity,
                  weight: product?.weight || item.weight || 0.5,
                  dimensions: product?.dimensions || item.dimensions,
                  length: product?.length || item.length || 10,
                  breadth: product?.breadth || item.breadth || 10,
                  height: product?.height || item.height || 10,
                  hsn: product?.hsn || item.hsn,
                };
              })
            );
            
            console.log('[Ready for Pickup] 🛒 Order Items:', {
              itemsCount: itemsWithProducts.length,
              items: itemsWithProducts.map(item => ({
                name: item.productName,
                sku: item.sku,
                qty: item.quantity,
                price: item.price,
                weight: item.weight,
                dimensions: `${item.length}x${item.breadth}x${item.height} cm`,
              })),
            });
            
            // Check serviceability to get fastest courier
            const { checkShiprocketServiceability, generateShiprocketAWB } = await import('@/lib/shiprocket');
            
            // Calculate total weight
            const totalWeight = itemsWithProducts.reduce((sum, item) => {
              let itemWeight = item.weight || 0.5;
              if (itemWeight > 1000) itemWeight = itemWeight / 1000;
              if (itemWeight < 0.5) itemWeight = 0.5;
              return sum + (itemWeight * item.quantity);
            }, 0);
            
            console.log('[Ready for Pickup] ⚖️ Total Package Weight:', `${totalWeight.toFixed(2)} kg`);
            
            // Get warehouse + vendor from first product / order item
            let warehouseId: string | undefined = undefined;
            let vendorId: string | undefined =
              currentOrder.items[0]?.vendorId?.toString?.() ||
              currentOrder.items[0]?.vendorId ||
              undefined;
            if (itemsWithProducts.length > 0 && currentOrder.items[0]?.productId) {
              const firstProduct = await db.collection('products').findOne({
                _id: new ObjectId(currentOrder.items[0].productId),
              });
              warehouseId = firstProduct?.warehouseId?.toString?.() || firstProduct?.warehouseId;
              if (!vendorId && firstProduct?.vendorId) {
                vendorId = firstProduct.vendorId.toString();
              }
            }
            
            console.log('[Ready for Pickup] 🏭 Pickup source IDs:', {
              warehouseId: warehouseId || 'none',
              vendorId: vendorId || 'none',
            });
            
            // Check serviceability to get fastest courier
            console.log('[Ready for Pickup] 🔍 Checking courier serviceability...', {
              pincode: currentOrder.shippingAddress.postalCode,
              weight: totalWeight,
              codAmount: currentOrder.payment.paymentMethod === 'cod' ? currentOrder.pricing.total : 0,
              warehouseId,
              vendorId,
            });
            
            const serviceabilityResult = await checkShiprocketServiceability(
              currentOrder.shippingAddress.postalCode,
              undefined,
              totalWeight,
              currentOrder.payment.paymentMethod === 'cod' ? currentOrder.pricing.total : 0,
              warehouseId,
              vendorId
            );
            
            console.log('[Ready for Pickup] 📋 Serviceability Result:', {
              isServiceable: serviceabilityResult.isServiceable,
              couriersAvailable: serviceabilityResult.couriers.length,
              couriers: serviceabilityResult.couriers.slice(0, 5).map(c => ({
                id: c.courierId,
                name: c.courierName,
                days: c.estimatedDays,
                rate: `₹${c.rate}`,
              })),
              ...(serviceabilityResult.couriers.length > 5 && { moreAvailable: serviceabilityResult.couriers.length - 5 }),
            });
            
            // Lock to checkout-selected courier so customer shipping price does not change
            let fastestCourierId: number | undefined = undefined;
            let fastestCourierName: string | undefined = undefined;
            const checkoutCourier = (currentOrder as any).selectedCourier as
              | {
                  courierId?: number;
                  courierName?: string;
                  rate?: number;
                  estimatedDays?: number;
                }
              | undefined;
            const { resolveCourierForShipment } = await import('@/lib/shiprocket');
            const lockedCourier = resolveCourierForShipment(
              serviceabilityResult.couriers || [],
              checkoutCourier?.courierId,
              checkoutCourier
            );
            if (lockedCourier) {
              fastestCourierId = lockedCourier.courierId;
              fastestCourierName = lockedCourier.courierName;
              console.log('[Ready for Pickup] 🚚 Courier Selected:', {
                courierId: fastestCourierId,
                courierName: fastestCourierName,
                rate: lockedCourier.rate,
                source:
                  checkoutCourier?.courierId &&
                  fastestCourierId === checkoutCourier.courierId
                    ? 'checkout-locked'
                    : 'pickup-cheapest-fallback',
                checkoutCourierId: checkoutCourier?.courierId || 'none',
                checkoutRate: checkoutCourier?.rate ?? null,
              });
            } else {
              console.warn('[Ready for Pickup] ⚠️ No checkout courier and no serviceable couriers found!');
            }
            
            // Create Shiprocket order
            console.log('[Ready for Pickup] 📤 Creating Shiprocket order...');
            const shiprocketResult = await createShiprocketOrder({
              orderId: id,
              orderNumber: currentOrder.orderNumber,
              orderDate: currentOrder.createdAt,
              items: itemsWithProducts,
              shippingAddress: currentOrder.shippingAddress,
              billingAddress: currentOrder.billingAddress,
              pricing: currentOrder.pricing,
              paymentMethod: currentOrder.payment.paymentMethod,
              warehouseId,
              vendorId,
              forceNewShiprocketOrderId,
            });
            
            if (shiprocketResult.success && shiprocketResult.shipmentId) {
              // Refuse to continue if Shiprocket still handed back a canceled shipment
              const createdDetails = await getShiprocketShipmentDetails(
                Number(shiprocketResult.shipmentId)
              );
              if (isCanceledShiprocketStatus(createdDetails.status)) {
                console.error(
                  '[Ready for Pickup] ❌ Created shipment is still CANCELED — aborting',
                  {
                    shipmentId: shiprocketResult.shipmentId,
                    status: createdDetails.status,
                  }
                );
                shiprocketResult.success = false;
                shiprocketResult.error = `Shiprocket returned canceled shipment ${shiprocketResult.shipmentId}. Retry Ready for Pickup.`;
              }
            }

            if (shiprocketResult.success) {
              console.log('[Ready for Pickup] ✅ Shiprocket Order Created:', {
                shipmentId: shiprocketResult.shipmentId,
                shiprocketOrderId: shiprocketResult.shiprocketOrderId,
                courierName: shiprocketResult.courierName || 'Not assigned yet',
                awbCode: shiprocketResult.awbCode || 'Not assigned yet',
              });
            } else {
              console.error('[Ready for Pickup] ❌ Shiprocket Order Creation Failed:', {
                error: shiprocketResult.error,
              });
            }
            
            if (shiprocketResult.success && shiprocketResult.shipmentId) {
              // Assign AWB: checkout-locked courier first, then Shiprocket auto-assign fallback
              let assignedCourierName = shiprocketResult.courierName || fastestCourierName;
              let awbCode = shiprocketResult.awbCode;
              
              let awbResult: any = null;
              const tryAssignAwb = async (courierId?: number) => {
                console.log('[Ready for Pickup] 🎫 Generating AWB (Air Waybill)...', {
                  shipmentId: shiprocketResult.shipmentId,
                  courierId: courierId || 'auto',
                  courierName: fastestCourierName || 'auto',
                });
                const awbStartTime = Date.now();
                const result = await generateShiprocketAWB(
                  shiprocketResult.shipmentId!,
                  courierId
                );
                console.log('[Ready for Pickup] AWB attempt result:', {
                  success: result.success,
                  awbCode: result.awbCode || null,
                  error: result.error || null,
                  courierId: courierId || 'auto',
                  duration: `${Date.now() - awbStartTime}ms`,
                });
                return result;
              };

              if (fastestCourierId) {
                awbResult = await tryAssignAwb(fastestCourierId);
              }
              if ((!awbResult || !awbResult.success || !awbResult.awbCode) && !awbCode) {
                console.warn(
                  '[Ready for Pickup] ⚠️ Checkout courier AWB failed/missing — retrying Shiprocket auto-assign'
                );
                awbResult = await tryAssignAwb(undefined);
              }
              if (awbResult?.success) {
                if (awbResult.courierName) assignedCourierName = awbResult.courierName;
                if (awbResult.awbCode) awbCode = awbResult.awbCode;
              } else {
                console.error('[Ready for Pickup] ❌ AWB Generation Failed after retries:', {
                  error: awbResult?.error,
                  shipmentId: shiprocketResult.shipmentId,
                });
              }

              if (!awbCode) {
                const awbError =
                  awbResult?.error ||
                  'Shiprocket created the shipment but could not assign an AWB. Retry Ready for Pickup after resolving the courier error.';
                const sync: ShiprocketSyncPayload = {
                  attempted: true,
                  enabled: true,
                  success: false,
                  error: awbError,
                  shipmentId: shiprocketResult.shipmentId,
                  shiprocketOrderId:
                    awbResult?.orderId || shiprocketResult.shiprocketOrderId,
                  courierName: assignedCourierName,
                };
                await updateTrackingInfo(id, {
                  ...currentOrder.tracking,
                  shiprocketShipmentId: shiprocketResult.shipmentId,
                  shiprocketOrderId:
                    awbResult?.orderId || shiprocketResult.shiprocketOrderId,
                  courierName: assignedCourierName,
                });
                await saveShiprocketSync(id, sync);
                return readyForPickupFailedResponse(currentOrder, awbError, sync);
              }
              
              // Download and store shipping label PDF
              let labelPdfUrl: string | undefined = undefined;
              console.log('[Ready for Pickup] 🏷️ Downloading shipping label...');
              try {
                const { downloadShiprocketLabel } = await import('@/lib/shiprocket');
                // Pass AWB code if available
                const labelResult = await downloadShiprocketLabel(
                  shiprocketResult.shipmentId,
                  awbCode || undefined
                );
                
                if (labelResult.success) {
                  if (labelResult.labelUrl) {
                    labelPdfUrl = labelResult.labelUrl;
                  } else if (labelResult.labelPdf) {
                    // Store base64 PDF in database or convert to URL
                    // For now, we'll store the URL if available, otherwise we'll generate it on-demand
                    labelPdfUrl = labelResult.labelPdf; // Store as base64 for now
                  }
                  console.log('[Ready for Pickup] ✅ Shipping label downloaded');
                } else {
                  console.warn('[Ready for Pickup] ⚠️ Label download failed:', labelResult.error);
                }
              } catch (labelError) {
                console.error('[Ready for Pickup] ⚠️ Label download error (non-critical):', labelError);
                // Don't fail the update if label download fails - can be generated later
              }

              // Update tracking with Shiprocket shipment ID, order ID, courier, AWB, and label
              await updateTrackingInfo(id, {
                ...currentOrder.tracking,
                shiprocketShipmentId: shiprocketResult.shipmentId,
                shiprocketOrderId: awbResult?.orderId || shiprocketResult.shiprocketOrderId, // Store numeric order_id for cancellation
                courierName: assignedCourierName,
                trackingNumber: awbCode,
                labelPdfUrl: labelPdfUrl,
                labelGeneratedAt: labelPdfUrl ? new Date() : undefined,
              });
              
              // Request pickup
              console.log('[Ready for Pickup] 📅 Scheduling pickup...');
              const pickupResult = await requestShiprocketPickup(shiprocketResult.shipmentId);
              
              if (pickupResult.success) {
                await updateOrderStatus(id, orderStatus, adminNotes);
                // Store pickup schedule in order and ensure tracking info is updated
                await db.collection('orders').updateOne(
                  { _id: new ObjectId(id) },
                  {
                    $set: {
                      pickupScheduledDate: pickupResult.pickupScheduledDate,
                      pickupScheduledTime: pickupResult.pickupScheduledTime,
                      readyForPickupAt: new Date(),
                      'tracking.shiprocketShipmentId': shiprocketResult.shipmentId,
                      'tracking.shiprocketOrderId': awbResult?.orderId || shiprocketResult.shiprocketOrderId, // Store numeric order_id for cancellation
                      'tracking.courierName': assignedCourierName || pickupResult.courierName,
                      'tracking.trackingNumber': awbCode,
                      'tracking.labelPdfUrl': labelPdfUrl,
                      'tracking.labelGeneratedAt': labelPdfUrl ? new Date() : undefined,
                      updatedAt: new Date(),
                    },
                  }
                );
                
                const pickupEndTime = Date.now();
                const pickupDuration = pickupEndTime - pickupStartTime;
                
                console.log('[Ready for Pickup] 🎉 PICKUP GENERATION COMPLETE:', {
                  orderNumber: currentOrder.orderNumber,
                  shipmentId: shiprocketResult.shipmentId,
                  awbCode: awbCode,
                  courierName: assignedCourierName,
                  pickupDate: pickupResult.pickupScheduledDate,
                  pickupTime: pickupResult.pickupScheduledTime,
                  labelGenerated: !!labelPdfUrl,
                  duration: `${pickupDuration}ms`,
                });
                console.log('[Ready for Pickup] ==========================================');
                
                // Fetch initial tracking data after pickup is scheduled
                setImmediate(async () => {
                  try {
                    console.log('[Ready for Pickup] 📡 Fetching initial tracking data...');
                    const { trackShiprocketShipment } = await import('@/lib/shiprocket');
                    const trackingResult = await trackShiprocketShipment(shiprocketResult.shipmentId);
                    if (trackingResult.success && trackingResult.trackingData) {
                      await updateTrackingInfo(id, {
                        currentStatus: trackingResult.currentStatus || trackingResult.status,
                        trackingEvents: trackingResult.trackingData.events,
                        estimatedDelivery: trackingResult.trackingData.estimatedDelivery 
                          ? new Date(trackingResult.trackingData.estimatedDelivery) 
                          : undefined,
                      });
                      console.log('[Ready for Pickup] ✅ Initial tracking data updated');
                    }
                  } catch (trackingError) {
                    console.error('[Ready for Pickup] ⚠️ Error fetching initial tracking (non-critical):', trackingError);
                    // Don't fail the update if tracking fetch fails
                  }
                });
              } else {
                const pickupEndTime = Date.now();
                const pickupError = pickupResult.error || 'Pickup scheduling failed';
                console.error('[Ready for Pickup] ❌ Pickup Scheduling Failed:', {
                  error: pickupError,
                  shipmentId: shiprocketResult.shipmentId,
                  duration: `${pickupEndTime - pickupStartTime}ms`,
                });
                console.log('[Ready for Pickup] ==========================================');
                const sync: ShiprocketSyncPayload = {
                  attempted: true,
                  enabled: true,
                  success: false,
                  error: pickupError,
                  shipmentId: shiprocketResult.shipmentId,
                  awbCode,
                  courierName: assignedCourierName,
                };
                await saveShiprocketSync(id, sync);
                return readyForPickupFailedResponse(currentOrder, pickupError, sync);
              }
            } else {
              const pickupEndTime = Date.now();
              const creationError =
                shiprocketResult.error || 'Shiprocket order creation failed';
              console.error('[Ready for Pickup] ❌ Shiprocket order creation failed - cannot proceed:', {
                error: creationError,
                duration: `${pickupEndTime - pickupStartTime}ms`,
              });
              console.log('[Ready for Pickup] ==========================================');
              const sync: ShiprocketSyncPayload = {
                attempted: true,
                enabled: true,
                success: false,
                error: creationError,
              };
              await saveShiprocketSync(id, sync);
              return readyForPickupFailedResponse(currentOrder, creationError, sync);
            }
          } else {
            // Reuse the existing shipment, but never schedule pickup without an AWB.
            let existingAwbCode =
              (currentOrder.tracking as any)?.awbCode ||
              currentOrder.tracking?.trackingNumber;
            if (!existingAwbCode) {
              console.log('[Ready for Pickup] Existing shipment has no AWB — retrying assignment', {
                shipmentId: existingShipmentId,
              });
              const awbResult = await generateShiprocketAWB(Number(existingShipmentId));
              if (!awbResult.success || !awbResult.awbCode) {
                const awbError =
                  awbResult.error ||
                  'Shiprocket shipment is still NEW because no courier AWB could be assigned.';
                const sync: ShiprocketSyncPayload = {
                  attempted: true,
                  enabled: true,
                  success: false,
                  error: awbError,
                  shipmentId: Number(existingShipmentId),
                  courierName: awbResult.courierName,
                };
                await saveShiprocketSync(id, sync);
                return readyForPickupFailedResponse(currentOrder, awbError, sync);
              }
              existingAwbCode = awbResult.awbCode;
              await updateTrackingInfo(id, {
                ...currentOrder.tracking,
                shiprocketShipmentId: Number(existingShipmentId),
                trackingNumber: awbResult.awbCode,
                courierName:
                  awbResult.courierName || currentOrder.tracking?.courierName,
              });
            }

            console.log('[Ready for Pickup] ℹ️ Shipment and AWB exist, scheduling pickup...');
            const pickupResult = await requestShiprocketPickup(existingShipmentId);
            
            if (pickupResult.success) {
              await updateOrderStatus(id, orderStatus, adminNotes);
              await db.collection('orders').updateOne(
                { _id: new ObjectId(id) },
                {
                  $set: {
                    pickupScheduledDate: pickupResult.pickupScheduledDate,
                    pickupScheduledTime: pickupResult.pickupScheduledTime,
                    readyForPickupAt: new Date(),
                    updatedAt: new Date(),
                  },
                }
              );
              
              const pickupEndTime = Date.now();
              console.log('[Ready for Pickup] ✅ Existing Shipment - Pickup Rescheduled:', {
                shipmentId: existingShipmentId,
                pickupDate: pickupResult.pickupScheduledDate,
                pickupTime: pickupResult.pickupScheduledTime,
                duration: `${pickupEndTime - pickupStartTime}ms`,
              });
              console.log('[Ready for Pickup] ==========================================');
            } else {
              const pickupEndTime = Date.now();
              const pickupError = pickupResult.error || 'Pickup scheduling failed';
              console.error('[Ready for Pickup] ❌ Pickup Rescheduling Failed:', {
                error: pickupError,
                shipmentId: existingShipmentId,
                duration: `${pickupEndTime - pickupStartTime}ms`,
              });
              console.log('[Ready for Pickup] ==========================================');
              const sync: ShiprocketSyncPayload = {
                attempted: true,
                enabled: true,
                success: false,
                error: pickupError,
                shipmentId: Number(existingShipmentId),
                awbCode: existingAwbCode,
              };
              await saveShiprocketSync(id, sync);
              return readyForPickupFailedResponse(currentOrder, pickupError, sync);
            }
          }
        } catch (shiprocketError: any) {
          const pickupEndTime = Date.now();
          console.error('[Ready for Pickup] ❌ PICKUP GENERATION ERROR:', {
            error: shiprocketError.message,
            stack: shiprocketError.stack,
            orderNumber: currentOrder.orderNumber,
            duration: `${pickupEndTime - pickupStartTime}ms`,
          });
          console.log('[Ready for Pickup] ==========================================');
          const error = shiprocketError?.message || String(shiprocketError);
          const sync: ShiprocketSyncPayload = {
            attempted: true,
            enabled: true,
            success: false,
            error,
          };
          await saveShiprocketSync(id, sync);
          return readyForPickupFailedResponse(currentOrder, error, sync);
        }
      }
      
      // Auto-generate AWB when order is packed or shipped (if Shiprocket enabled and AWB not yet generated)
      if ((orderStatus === 'packed' || orderStatus === 'shipped') && isShiprocketEnabled()) {
        try {
          const shipmentId = (currentOrder.tracking as any)?.shiprocketShipmentId;
          const existingAwbCode = (currentOrder.tracking as any)?.awbCode || currentOrder.tracking?.trackingNumber;
          
          // Generate AWB only if shipment_id exists but AWB is not yet generated
          if (shipmentId && !existingAwbCode) {
            console.log('[Admin Order API] 🔄 Auto-generating AWB for order status change', {
              orderId: params.id,
              shipmentId,
              newStatus: updatedData.status,
              existingAwbCode: existingAwbCode || 'None',
              timestamp: new Date().toISOString(),
            });
            
            const { generateShiprocketAWB } = await import('@/lib/shiprocket');
            const awbAutoStartTime = Date.now();
            const awbResult = await generateShiprocketAWB(shipmentId);
            const awbAutoEndTime = Date.now();
            const awbAutoDuration = awbAutoEndTime - awbAutoStartTime;
            
            console.log('[Admin Order API] 📊 Auto AWB generation result', {
              orderId: params.id,
              success: awbResult.success,
              awbCode: awbResult.awbCode,
              courierId: awbResult.courierId,
              courierName: awbResult.courierName,
              error: awbResult.error,
              duration: `${awbAutoDuration}ms`,
              timestamp: new Date().toISOString(),
            });
            
            if (awbResult.success && awbResult.awbCode) {
              console.log('[Admin Order API] ✅ Auto AWB generated successfully, updating order tracking', {
                orderId: params.id,
                awbCode: awbResult.awbCode,
              });
              // Update tracking with AWB details
              await updateTrackingInfo(id, {
                trackingNumber: awbResult.awbCode,
                courierName: awbResult.courierName,
                estimatedDelivery: currentOrder.tracking?.estimatedDelivery,
                shippedAt: orderStatus === 'shipped' ? new Date() : currentOrder.tracking?.shippedAt,
                deliveredAt: currentOrder.tracking?.deliveredAt,
              });
              
              // Also update Shiprocket-specific fields
              const { db } = await connectToDatabase();
              await db.collection('orders').updateOne(
                { _id: new ObjectId(id) },
                {
                  $set: {
                    'tracking.awbCode': awbResult.awbCode,
                    'tracking.courierId': awbResult.courierId,
                    'tracking.courierName': awbResult.courierName,
                    updatedAt: new Date(),
                  },
                }
              );
            }
          }
        } catch (awbError) {
          console.error('[Admin Order API] ❌ Error auto-generating AWB:', {
            orderId: params.id,
            error: awbError,
            shipmentId,
            timestamp: new Date().toISOString(),
          });
          // Don't fail the status update if AWB generation fails
        }
      }
      
      // Await delivery so serverless runtimes do not stop before the email is sent.
      // Note: Cancellation emails are already sent in the cancellation handler above
      try {
        const updatedOrderForEmail = await getOrderById(id);
        if (updatedOrderForEmail) {
          // Skip email for cancelled status (already sent in cancellation handler)
          if (orderStatus && orderStatus.toLowerCase() === 'cancelled') {
            return;
          }
          
          // For other status changes, send regular status update email
          if (orderStatus) {
            // For other status changes, send regular status update email
            const emailHTML = generateOrderStatusUpdateEmailHTML({
              customerName: updatedOrderForEmail.customerName,
              orderNumber: updatedOrderForEmail.orderNumber,
              orderStatus: orderStatus,
              orderId: id,
              tracking: updatedOrderForEmail.tracking,
            });

              // Invoice is available as HTML at /api/invoice/[orderId] for shipped/delivered orders
              // Email already contains link to download invoice, no PDF attachment needed

            const emailSent = await sendEmail({
              category: 'order',
              to: updatedOrderForEmail.customerEmail,
              subject: `Order Status Update - ${updatedOrderForEmail.orderNumber}`,
              html: emailHTML,
            });

            if (emailSent) {
              console.log('[Admin Order API] Status update email sent to:', updatedOrderForEmail.customerEmail);
            } else {
              console.error('[Admin Order API] Status update email failed for:', updatedOrderForEmail.customerEmail);
            }

            const { notifyCustomerOrderStatusWhatsApp } = await import(
              '@/lib/whatsapp-order-notify'
            );
            await notifyCustomerOrderStatusWhatsApp(
              updatedOrderForEmail,
              id,
              orderStatus
            );
          }
        }
      } catch (emailError) {
        console.error('[Admin Order API] Error sending status update email:', emailError);
        // Don't fail the update if email fails
      }
    }

    // Update payment status
    if (paymentStatus && paymentStatus !== currentOrder.paymentStatus) {
      const paymentInfo: any = {};
      if (refundAmount) paymentInfo.refundAmount = refundAmount;
      if (refundReason) paymentInfo.refundReason = refundReason;
      
      await updatePaymentStatus(id, paymentStatus, paymentInfo);
      
      // Send email notification for payment status change (fire and forget)
      setImmediate(async () => {
      try {
        const updatedOrderForEmail = await getOrderById(id);
        const payment = await getPaymentByOrderId(id);
        
        if (updatedOrderForEmail) {
          const emailHTML = generatePaymentStatusUpdateEmailHTML({
            customerName: updatedOrderForEmail.customerName,
            orderNumber: updatedOrderForEmail.orderNumber,
            paymentStatus: paymentStatus,
            paymentMethod: updatedOrderForEmail.payment?.paymentMethod || 'cod',
              actualPaymentMethod: updatedOrderForEmail.payment?.actualPaymentMethod || (updatedOrderForEmail.payment?.paymentMethod === 'cod' ? 'Cash on Delivery' : 'COD'),
            amount: updatedOrderForEmail.pricing.total,
            orderId: id,
            paymentId: payment?.razorpayPaymentId || payment?.transactionId,
          });

          await sendEmail({
            category: 'order',
            to: updatedOrderForEmail.customerEmail,
            subject: `Payment Status Update - ${updatedOrderForEmail.orderNumber}`,
            html: emailHTML,
          });

          console.log('[Admin Order API] Payment status update email sent to:', updatedOrderForEmail.customerEmail);
        }
      } catch (emailError) {
        console.error('[Admin Order API] Error sending payment status update email:', emailError);
        // Don't fail the update if email fails
      }
      });
    }

    // Update tracking info
    if (tracking) {
      await updateTrackingInfo(id, tracking);
    }

    // Update admin notes if provided
    if (adminNotes !== undefined) {
      const { db } = await connectToDatabase();
      await db.collection('orders').updateOne(
        { _id: new ObjectId(id) },
        { 
          $set: { 
            adminNotes,
            updatedAt: new Date(),
          } 
        }
      );
    }

    // Fetch updated order
    const updatedOrder = await getOrderById(id);

    await writeSystemLog({
      level: 'info',
      source: 'admin-orders',
      action: 'order.update',
      message: 'Order updated successfully',
      path: `/api/admin/orders/${id}`,
      method: 'PUT',
      statusCode: 200,
      userId: currentUser.id,
      userRole: currentUser.role,
      orderId: id,
      orderNumber: (updatedOrder as any)?.orderNumber || currentOrder.orderNumber,
      details: {
        orderStatus: orderStatus || null,
        paymentStatus: paymentStatus || null,
        hadTrackingUpdate: !!tracking,
      },
    });

    return NextResponse.json({
      success: true,
      order: orderApiPayload(updatedOrder),
      message: 'Order updated successfully',
    });
  } catch (error: any) {
    console.error('[Admin Order API] Error updating order:', error);
    await writeSystemLog({
      level: 'error',
      source: 'admin-orders',
      action: 'order.update',
      message: error?.message || 'Failed to update order',
      path: id ? `/api/admin/orders/${id}` : '/api/admin/orders/[id]',
      method: 'PUT',
      statusCode: 500,
      userId: currentUser?.id,
      userRole: currentUser?.role,
      orderId: id || undefined,
      details: { requestedStatus: requestedStatus || null },
      error,
    });
    return NextResponse.json(
      { error: error.message || 'Failed to update order' },
      { status: 500 }
    );
  }
}

// DELETE - Cancel order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const currentUser = getUserFromRequest(request);
    
    // Check authentication
    if (!currentUser) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      );
    }
    
    // Only allow admins and vendors
    if (!isAdmin(currentUser) && !isVendor(currentUser)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 403 }
      );
    }
    
    // Check authorization - vendors can only cancel orders containing their products
    if (isVendor(currentUser)) {
      const currentOrder = await getOrderById(id);
      if (!currentOrder) {
        return NextResponse.json(
          { error: 'Order not found' },
          { status: 404 }
        );
      }
      
      const hasVendorItem = currentOrder.items?.some((item: any) => 
        item.vendorId && item.vendorId.toString() === currentUser.id
      );
      
      if (!hasVendorItem) {
        return NextResponse.json(
          { error: 'Access denied. You can only cancel orders containing your products.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json().catch(() => ({}));
    const { reason } = body;

    const cancelledOrder = await cancelOrder(id, reason);

    // Send email notification to customer
    try {
      if (cancelledOrder && cancelledOrder.customerEmail) {
        const isPaid = cancelledOrder.paymentStatus === 'paid';
        const emailHTML = generateCancelReturnStatusEmailHTML({
          customerName: cancelledOrder.customerName,
          orderNumber: cancelledOrder.orderNumber,
          type: 'cancel',
          status: 'approved',
          orderId: id,
          adminNotes: cancelledOrder.adminNotes || reason || 'Order cancelled by admin',
          refundAmount: isPaid ? cancelledOrder.pricing?.total : undefined,
        });

        console.log('[Admin Order API] 📧 Sending cancellation email to customer:', cancelledOrder.customerEmail);
        
        const emailSent = await sendEmail({
          category: 'order',
          to: cancelledOrder.customerEmail,
          subject: `Order Cancelled - ${cancelledOrder.orderNumber}`,
          html: emailHTML,
        });

        if (emailSent) {
          console.log('[Admin Order API] ✅ Cancellation email sent successfully to:', cancelledOrder.customerEmail);
        } else {
          console.error('[Admin Order API] ❌ Failed to send cancellation email to:', cancelledOrder.customerEmail);
        }

        const { notifyCustomerCancelledWhatsApp } = await import(
          '@/lib/whatsapp-order-notify'
        );
        await notifyCustomerCancelledWhatsApp(
          cancelledOrder,
          id,
          isPaid
            ? `Refund of ₹${cancelledOrder.pricing?.total?.toLocaleString('en-IN') || ''} will be processed if payment was made.`
            : undefined
        );
      } else {
        console.warn('[Admin Order API] ⚠️ Cannot send email: cancelledOrder or customerEmail is missing', {
          hasOrder: !!cancelledOrder,
          customerEmail: cancelledOrder?.customerEmail,
        });
      }
    } catch (emailError: any) {
      console.error('[Admin Order API] ❌ Error sending cancellation email:', {
        error: emailError.message,
        stack: emailError.stack,
        customerEmail: cancelledOrder?.customerEmail,
      });
      // Don't fail the request if email fails
    }

    return NextResponse.json({
      success: true,
      order: orderApiPayload(cancelledOrder),
      message: 'Order cancelled successfully',
    });
  } catch (error: any) {
    console.error('[Admin Order API] Error cancelling order:', error);
    await writeSystemLog({
      level: 'error',
      source: 'admin-orders',
      action: 'order.cancel',
      message: error?.message || 'Failed to cancel order',
      method: 'DELETE',
      statusCode: 500,
      error,
    });
    return NextResponse.json(
      { error: error.message || 'Failed to cancel order' },
      { status: 500 }
    );
  }
}

