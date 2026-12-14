import { sendWhatsAppTemplate } from '@/lib/whatsapp';
import {
  waCustomerCancelledParams,
  waCustomerOrderStatusParams,
  waCustomerReturnParams,
  waPaymentReceiptParams,
  waVendorOrderCancelledParams,
  waVendorReturnApprovedParams,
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
  const { template, params } = waCustomerOrderStatusParams({
    customerName: order.customerName || 'there',
    orderNumber: order.orderNumber,
    orderId,
    orderStatus,
    trackingNumber: order.tracking?.trackingNumber,
  });
  return sendWhatsAppTemplate({
    to: phone,
    templateName: template.name,
    language: template.language,
    params,
    recipientName: order.customerName,
    localMessageId: `${orderId}-${orderStatus}`,
    broadcastName: `Order ${orderStatus}`,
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
  const { template, params: tplParams } = waPaymentReceiptParams({
    customerName: params.customerName,
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    amount: params.amount,
  });
  return sendWhatsAppTemplate({
    to: params.customerPhone,
    templateName: template.name,
    language: template.language,
    params: tplParams,
    recipientName: params.customerName,
    localMessageId: `${params.orderId}-payment`,
    broadcastName: 'Payment received',
  });
}

export async function notifyCustomerCancelledWhatsApp(
  order: OrderLike,
  orderId: string,
  refundNote?: string
) {
  const phone = customerPhoneOf(order);
  if (!phone) return false;
  const { template, params } = waCustomerCancelledParams({
    customerName: order.customerName || 'there',
    orderNumber: order.orderNumber,
    refundNote,
  });
  return sendWhatsAppTemplate({
    to: phone,
    templateName: template.name,
    language: template.language,
    params,
    recipientName: order.customerName,
    localMessageId: `${orderId}-cancelled`,
    broadcastName: 'Order cancelled',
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
  const { template, params: tplParams } = waVendorOrderCancelledParams({
    vendorName: params.vendorName || 'Vendor',
    orderNumber: params.orderNumber,
    reason: params.reason,
  });
  return sendWhatsAppTemplate({
    to: params.vendorPhone,
    templateName: template.name,
    language: template.language,
    params: tplParams,
    recipientName: params.vendorName,
    localMessageId: `${params.orderId}-vendor-cancelled`,
    broadcastName: 'Vendor order cancelled',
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
  const { template, params } = waCustomerReturnParams({
    customerName: order.customerName || 'there',
    orderNumber: order.orderNumber,
    orderId,
    status,
    rejectionReason,
  });
  return sendWhatsAppTemplate({
    to: phone,
    templateName: template.name,
    language: template.language,
    params,
    recipientName: order.customerName,
    localMessageId: `${orderId}-return-${status}`,
    broadcastName: `Return ${status}`,
  });
}

export async function notifyVendorReturnApprovedWhatsApp(params: {
  vendorPhone?: string;
  vendorName?: string;
  orderNumber: string;
  orderId: string;
}) {
  if (!params.vendorPhone) return false;
  const { template, params: tplParams } = waVendorReturnApprovedParams({
    vendorName: params.vendorName || 'Vendor',
    orderNumber: params.orderNumber,
  });
  return sendWhatsAppTemplate({
    to: params.vendorPhone,
    templateName: template.name,
    language: template.language,
    params: tplParams,
    recipientName: params.vendorName,
    localMessageId: `${params.orderId}-vendor-return`,
    broadcastName: 'Vendor return approved',
  });
}
