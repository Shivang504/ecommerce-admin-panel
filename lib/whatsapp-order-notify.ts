import { sendWhatsAppText } from '@/lib/whatsapp';
import {
  waCustomerCancelled,
  waCustomerOrderStatus,
  waCustomerReturnUpdate,
  waPaymentReceipt,
  waVendorOrderCancelled,
  waVendorReturnApproved,
} from '@/lib/whatsapp-templates';

type OrderLike = {
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  orderNumber: string;
  shippingAddress?: { phone?: string };
  tracking?: { trackingNumber?: string };
  items?: Array<{ vendorId?: string | { toString(): string } }>;
};

function customerPhoneOf(order: OrderLike) {
  return order.customerPhone || order.shippingAddress?.phone || '';
}

export async function notifyCustomerOrderStatusWhatsApp(
  order: OrderLike,
  orderId: string,
  orderStatus: string
) {
  const phone = customerPhoneOf(order);
  if (!phone) return false;
  return sendWhatsAppText({
    to: phone,
    text: waCustomerOrderStatus({
      customerName: order.customerName || 'there',
      orderNumber: order.orderNumber,
      orderId,
      orderStatus,
      trackingNumber: order.tracking?.trackingNumber,
    }),
  });
}

export async function notifyCustomerPaymentReceiptWhatsApp(params: {
  customerName: string;
  customerPhone?: string;
  orderNumber: string;
  orderId: string;
  amount: number;
  paymentId?: string;
}) {
  if (!params.customerPhone) return false;
  return sendWhatsAppText({
    to: params.customerPhone,
    text: waPaymentReceipt({
      customerName: params.customerName,
      orderNumber: params.orderNumber,
      orderId: params.orderId,
      amount: params.amount,
      paymentId: params.paymentId,
    }),
  });
}

export async function notifyCustomerCancelledWhatsApp(
  order: OrderLike,
  orderId: string,
  refundNote?: string
) {
  const phone = customerPhoneOf(order);
  if (!phone) return false;
  return sendWhatsAppText({
    to: phone,
    text: waCustomerCancelled({
      customerName: order.customerName || 'there',
      orderNumber: order.orderNumber,
      orderId,
      refundNote,
    }),
  });
}

export async function notifyVendorCancelledWhatsApp(params: {
  vendorPhone?: string;
  vendorName?: string;
  orderNumber: string;
  orderId: string;
  reason?: string;
}) {
  if (!params.vendorPhone) return false;
  return sendWhatsAppText({
    to: params.vendorPhone,
    text: waVendorOrderCancelled({
      vendorName: params.vendorName || 'Vendor',
      orderNumber: params.orderNumber,
      orderId: params.orderId,
      reason: params.reason,
    }),
  });
}

export async function notifyCustomerReturnWhatsApp(
  order: OrderLike,
  orderId: string,
  status: 'approved' | 'rejected',
  rejectionReason?: string
) {
  const phone = customerPhoneOf(order);
  if (!phone) return false;
  return sendWhatsAppText({
    to: phone,
    text: waCustomerReturnUpdate({
      customerName: order.customerName || 'there',
      orderNumber: order.orderNumber,
      orderId,
      status,
      rejectionReason,
    }),
  });
}

export async function notifyVendorReturnApprovedWhatsApp(params: {
  vendorPhone?: string;
  vendorName?: string;
  orderNumber: string;
  orderId: string;
}) {
  if (!params.vendorPhone) return false;
  return sendWhatsAppText({
    to: params.vendorPhone,
    text: waVendorReturnApproved({
      vendorName: params.vendorName || 'Vendor',
      orderNumber: params.orderNumber,
      orderId: params.orderId,
    }),
  });
}
