const siteName = () => process.env.NEXT_PUBLIC_SITE_NAME || 'Tryvvo';
const team = () => `*Team ${siteName()}*`;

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

function firstName(name?: string) {
  const raw = (name || 'there').trim();
  if (!raw || raw.toLowerCase() === 'there') return 'there';
  return raw.split(/\s+/)[0] || raw;
}

function inr(amount?: number) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '';
  return `₹${amount.toLocaleString('en-IN')}`;
}

function trackUrl(orderId: string) {
  return `${storefront()}/orders/${orderId}`;
}

function invoiceUrl(orderId: string) {
  return `${storefront()}/api/invoice/${orderId}`;
}

function receiptUrl(orderId: string) {
  return `${storefront()}/api/receipt/${orderId}`;
}

function wa(...parts: Array<string | false | null | undefined>) {
  return parts
    .filter((p): p is string => typeof p === 'string')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Urbano-style customer copy: bold heads, emoji, track link, team sign-off. */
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
        : null;
  return wa(
    `*Order Confirmed* ✅`,
    ``,
    `Hi ${firstName(params.customerName)}! 👋`,
    `Your order *${params.orderNumber}* is confirmed on ${siteName()}. We're getting it ready for you! 🛍️`,
    params.total != null ? `Total: *${inr(params.total)}*` : null,
    pay,
    ``,
    `Track anytime:`,
    trackUrl(params.orderId),
    ``,
    `Questions? Just reply here — we got you! 😊`,
    team()
  );
}

export function waVendorNewOrder(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
  customerName: string;
  itemCount: number;
  subtotal?: number;
}): string {
  return wa(
    `*New order* 🛒`,
    ``,
    `Hi ${firstName(params.vendorName) || 'Vendor'},`,
    `New order *${params.orderNumber}* on ${siteName()}.`,
    `Customer: ${params.customerName}`,
    `Items: ${params.itemCount}`,
    params.subtotal != null ? `Your subtotal: ${inr(params.subtotal)}` : null,
    ``,
    `Open:`,
    `${supplierPortal()}/supplier/orders/${params.orderId}`
  );
}

export function waPaymentReceipt(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  amount: number;
  paymentId?: string;
}): string {
  return wa(
    `*Payment Received* 💳`,
    ``,
    `Hi ${firstName(params.customerName)}! 👋`,
    `We've received your payment for order *${params.orderNumber}*.`,
    `Amount: *${inr(params.amount)}*`,
    params.paymentId ? `Payment ID: ${params.paymentId}` : null,
    ``,
    `Receipt:`,
    receiptUrl(params.orderId),
    ``,
    `Order:`,
    trackUrl(params.orderId),
    ``,
    `Thanks for shopping with ${siteName()}! 💙`,
    team()
  );
}

export function waCustomerOrderStatus(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  orderStatus: string;
  trackingNumber?: string;
}): string {
  const status = params.orderStatus.toLowerCase();
  const name = firstName(params.customerName);
  const order = params.orderNumber;
  const track = trackUrl(params.orderId);
  const awb = params.trackingNumber ? `AWB: ${params.trackingNumber}` : null;

  if (status === 'shipped') {
    return wa(
      `*Order Shipped* 🚚`,
      ``,
      `Hi ${name}! 👋`,
      `Great news—your order *${order}* from ${siteName()} has just left our facility and is on its way to you! ✨`,
      awb,
      ``,
      `Track your order in real-time:`,
      track,
      ``,
      `Got any questions? Just reply here—we got you! 😊`,
      `Have a fantastic day! 🌟`,
      team()
    );
  }

  if (status === 'out_for_delivery') {
    return wa(
      `*Your order is arriving today!* 🥳`,
      ``,
      `Hey ${name}!`,
      `Big news—your order *${order}* is *out for delivery* and will be with you today! 🚚💨`,
      `Keep your phone handy 📱 — our delivery partner may call when they're nearby. If you're not around, you can coordinate a better time with them! ⏳`,
      awb,
      ``,
      `Track live:`,
      track,
      ``,
      `Need anything? Just reply here—we got you! 😊`,
      `Happy unboxing! 🎁✨`,
      team()
    );
  }

  if (status === 'delivered' || status === 'completed') {
    return wa(
      `*Order Delivered* ✅`,
      ``,
      `Hey ${name}! 🥳`,
      `Your order has been *Delivered*! 🚚`,
      `🧾 Order ID: *${order}*`,
      ``,
      `We hope everything reached you safely. We'd love to hear about your experience—it helps us improve.`,
      `Again, a BIG thanks for choosing ${siteName()}! 💙`,
      ``,
      `Invoice:`,
      invoiceUrl(params.orderId),
      ``,
      `View order:`,
      track,
      ``,
      team()
    );
  }

  const STATUS_LABEL: Record<string, string> = {
    processing: 'Processing',
    packed: 'Packed',
    ready_for_pickup: 'Ready for pickup',
    cancelled: 'Cancelled',
    returned: 'Returned',
    refunded: 'Refunded',
  };
  const label = STATUS_LABEL[status] || params.orderStatus.replace(/_/g, ' ');

  return wa(
    `*Order Update*`,
    ``,
    `Hi ${name}! 👋`,
    `Order *${order}* update: *${label}*.`,
    awb,
    ``,
    `Track:`,
    track,
    ``,
    `Questions? Reply here anytime. 😊`,
    team()
  );
}

export function waCustomerCancelled(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  refundNote?: string;
}): string {
  return wa(
    `*Order Cancelled*`,
    ``,
    `Hi ${firstName(params.customerName)},`,
    `Your order *${params.orderNumber}* has been cancelled.`,
    params.refundNote || null,
    ``,
    `Details:`,
    trackUrl(params.orderId),
    ``,
    `Need help? Just reply here. 😊`,
    team()
  );
}

export function waVendorOrderCancelled(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
  reason?: string;
}): string {
  return wa(
    `*Order cancelled*`,
    ``,
    `Hi ${firstName(params.vendorName) || 'Vendor'},`,
    `Order *${params.orderNumber}* was cancelled.`,
    params.reason ? `Reason: ${params.reason}` : null,
    ``,
    `Open:`,
    `${supplierPortal()}/supplier/orders/${params.orderId}`
  );
}

export function waCustomerReturnUpdate(params: {
  customerName: string;
  orderNumber: string;
  orderId: string;
  status: 'approved' | 'rejected';
  rejectionReason?: string;
}): string {
  const ok = params.status === 'approved';
  return wa(
    ok ? `*Return Approved* ✅` : `*Return Update*`,
    ``,
    `Hi ${firstName(params.customerName)},`,
    ok
      ? `Good news—your return for order *${params.orderNumber}* is approved. We'll guide you on next steps. 📦`
      : `Your return request for order *${params.orderNumber}* was not approved.`,
    !ok && params.rejectionReason ? `Reason: ${params.rejectionReason}` : null,
    ``,
    `Details:`,
    trackUrl(params.orderId),
    ``,
    `Questions? Reply here. 😊`,
    team()
  );
}

export function waVendorReturnApproved(params: {
  vendorName: string;
  orderNumber: string;
  orderId: string;
}): string {
  return wa(
    `*Return approved*`,
    ``,
    `Hi ${firstName(params.vendorName) || 'Vendor'},`,
    `Return approved for order *${params.orderNumber}*.`,
    ``,
    `Open:`,
    `${supplierPortal()}/supplier/orders/${params.orderId}`
  );
}
