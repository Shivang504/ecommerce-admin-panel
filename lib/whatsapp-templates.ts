const siteName = () => process.env.NEXT_PUBLIC_SITE_NAME || 'Tryvvo';

function storefront() {
  const raw = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_STOREFRONT_URL ||
    'https://www.tryvvo.com'
  )
    .trim()
    .replace(/\/$/, '');
  return raw || 'https://www.tryvvo.com';
}

function supplierPortal() {
  const raw = (process.env.NEXT_PUBLIC_SUPPLIER_APP_URL || 'https://supplier.tryvvo.com')
    .trim()
    .replace(/\/$/, '');
  return raw || 'https://supplier.tryvvo.com';
}

function inr(amount?: number) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '';
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function waCustomerOrderPlaced(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  total?: number;
  paymentMethod?: string;
}): string {
  const pay =
    params.paymentMethod?.toLowerCase() === 'cod'
      ? 'Payment: Cash on Delivery'
      : params.paymentMethod
        ? `Payment: ${params.paymentMethod}`
        : '';
  return [
    `Hi ${params.customerName || 'there'},`,
    `Your order ${params.orderNumber} is confirmed on ${siteName()}.`,
    params.total != null ? `Total: ${inr(params.total)}` : '',
    pay,
    `Track: ${storefront()}/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function waVendorNewOrder(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
  customerName: string;
  itemCount: number;
  subtotal?: number;
}): string {
  return [
    `Hi ${params.vendorName || 'Vendor'},`,
    `New order ${params.orderNumber} on ${siteName()}.`,
    `Customer: ${params.customerName}`,
    `Items: ${params.itemCount}`,
    params.subtotal != null ? `Your subtotal: ${inr(params.subtotal)}` : '',
    `Open: ${supplierPortal()}/supplier/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function waPaymentReceipt(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  amount: number;
  paymentId?: string;
}): string {
  return [
    `Hi ${params.customerName || 'there'},`,
    `Payment received for ${params.orderNumber}.`,
    `Amount: ${inr(params.amount)}`,
    params.paymentId ? `Payment ID: ${params.paymentId}` : '',
    `Receipt: ${storefront()}/api/receipt/${params.orderId}`,
    `Order: ${storefront()}/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const STATUS_LABEL: Record<string, string> = {
  processing: 'Processing',
  packed: 'Packed',
  ready_for_pickup: 'Ready for pickup',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  completed: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
  refunded: 'Refunded',
};

export function waCustomerOrderStatus(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  orderStatus: string;
  trackingNumber?: string;
}): string {
  const status = params.orderStatus.toLowerCase();
  const label = STATUS_LABEL[status] || params.orderStatus.replace(/_/g, ' ');
  const lines = [
    `Hi ${params.customerName || 'there'},`,
    `Order ${params.orderNumber} update: ${label}.`,
  ];
  if (params.trackingNumber) lines.push(`AWB: ${params.trackingNumber}`);
  if (status === 'delivered' || status === 'completed') {
    lines.push(`Invoice: ${storefront()}/api/invoice/${params.orderId}`);
  }
  lines.push(`Track: ${storefront()}/orders/${params.orderId}`);
  return lines.join('\n');
}

export function waCustomerCancelled(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  refundNote?: string;
}): string {
  return [
    `Hi ${params.customerName || 'there'},`,
    `Order ${params.orderNumber} has been cancelled.`,
    params.refundNote || '',
    `Details: ${storefront()}/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function waVendorOrderCancelled(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
  reason?: string;
}): string {
  return [
    `Hi ${params.vendorName || 'Vendor'},`,
    `Order ${params.orderNumber} was cancelled.`,
    params.reason ? `Reason: ${params.reason}` : '',
    `Open: ${supplierPortal()}/supplier/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function waCustomerReturnUpdate(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  status: 'approved' | 'rejected';
  rejectionReason?: string;
}): string {
  const ok = params.status === 'approved';
  return [
    `Hi ${params.customerName || 'there'},`,
    ok
      ? `Return approved for ${params.orderNumber}.`
      : `Return request rejected for ${params.orderNumber}.`,
    !ok && params.rejectionReason ? `Reason: ${params.rejectionReason}` : '',
    `Details: ${storefront()}/orders/${params.orderId}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function waVendorReturnApproved(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
}): string {
  return [
    `Hi ${params.vendorName || 'Vendor'},`,
    `Return approved for order ${params.orderNumber}.`,
    `Open: ${supplierPortal()}/supplier/orders/${params.orderId}`,
  ].join('\n');
}
