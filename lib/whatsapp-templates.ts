/**
 * Pingora WhatsApp template catalog (Urbano-style copy).
 * Send via template name; IDs are for reference / Pingora dashboard.
 */

export const WA_TEMPLATES = {
  order_confirmed: {
    id: '6b1fd8c3c2390204157e29f4',
    name: 'order_confirmed',
    language: 'en',
  },
  payment_received: {
    id: '6b1fd8c3c2390204157e29f6',
    name: 'payment_received',
    language: 'en',
  },
  order_shipped: {
    id: '6b1fd8c3c2390204157e29f9',
    name: 'order_shipped',
    language: 'en',
  },
  order_out_for_delivery: {
    id: '6b1fd8c3c2390204157e29fb',
    name: 'order_out_for_delivery',
    language: 'en',
  },
  order_delivered: {
    id: '6b1fd8c4c2390204157e29fd',
    name: 'order_delivered',
    language: 'en',
  },
  order_cancelled: {
    id: '6b1fd8c4c2390204157e29ff',
    name: 'order_cancelled',
    language: 'en',
  },
  order_status_update: {
    id: '6b1fd8c4c2390204157e2a01',
    name: 'order_status_update',
    language: 'en',
  },
  order_return_approved: {
    id: '6b1fd8c4c2390204157e2a03',
    name: 'order_return_approved',
    language: 'en',
  },
  order_return_rejected: {
    id: '6b1fd8c4c2390204157e2a05',
    name: 'order_return_rejected',
    language: 'en',
  },
  vendor_new_order: {
    id: '6b1fd8c4c2390204157e2a07',
    name: 'vendor_new_order',
    language: 'en',
  },
  vendor_order_cancelled: {
    id: '6b1fd8c4c2390204157e2a09',
    name: 'vendor_order_cancelled',
    language: 'en',
  },
  vendor_return_approved: {
    id: '6b1fd8c4c2390204157e2a0b',
    name: 'vendor_return_approved',
    language: 'en',
  },
} as const;

export type WaTemplateKey = keyof typeof WA_TEMPLATES;

function firstName(name?: string) {
  const raw = (name || 'there').trim();
  if (!raw || raw.toLowerCase() === 'there') return 'there';
  return raw.split(/\s+/)[0] || raw;
}

function inr(amount?: number) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '—';
  return `₹${amount.toLocaleString('en-IN')}`;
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

export function waCustomerOrderPlacedParams(params: {
  customerName: string;
  orderNumber: string;
  total?: number;
}) {
  return {
    template: WA_TEMPLATES.order_confirmed,
    params: [
      firstName(params.customerName),
      params.orderNumber,
      params.total != null ? inr(params.total) : '—',
    ],
  };
}

export function waPaymentReceiptParams(params: {
  customerName: string;
  orderNumber: string;
  amount: number;
}) {
  return {
    template: WA_TEMPLATES.payment_received,
    params: [firstName(params.customerName), params.orderNumber, inr(params.amount)],
  };
}

export function waCustomerOrderStatusParams(params: {
  customerName: string;
  orderNumber: string;
  orderStatus: string;
  trackingNumber?: string;
}) {
  const status = params.orderStatus.toLowerCase();
  const name = firstName(params.customerName);
  const awb = params.trackingNumber || 'pending';

  if (status === 'shipped') {
    return {
      template: WA_TEMPLATES.order_shipped,
      params: [name, params.orderNumber, awb],
    };
  }
  if (status === 'out_for_delivery') {
    return {
      template: WA_TEMPLATES.order_out_for_delivery,
      params: [name, params.orderNumber, awb],
    };
  }
  if (status === 'delivered' || status === 'completed') {
    return {
      template: WA_TEMPLATES.order_delivered,
      params: [name, params.orderNumber],
    };
  }

  const label = STATUS_LABEL[status] || params.orderStatus.replace(/_/g, ' ');
  return {
    template: WA_TEMPLATES.order_status_update,
    params: [name, params.orderNumber, label],
  };
}

export function waCustomerCancelledParams(params: {
  customerName: string;
  orderNumber: string;
  refundNote?: string;
}) {
  return {
    template: WA_TEMPLATES.order_cancelled,
    params: [
      firstName(params.customerName),
      params.orderNumber,
      params.refundNote?.trim() || 'If you paid online, refund will be processed shortly.',
    ],
  };
}

export function waCustomerReturnParams(params: {
  customerName: string;
  orderNumber: string;
  status: 'approved' | 'rejected';
  rejectionReason?: string;
}) {
  if (params.status === 'approved') {
    return {
      template: WA_TEMPLATES.order_return_approved,
      params: [firstName(params.customerName), params.orderNumber],
    };
  }
  return {
    template: WA_TEMPLATES.order_return_rejected,
    params: [
      firstName(params.customerName),
      params.orderNumber,
      params.rejectionReason?.trim() || 'Not eligible for return',
    ],
  };
}

export function waVendorNewOrderParams(params: {
  vendorName: string;
  orderNumber: string;
  customerName: string;
  itemCount: number;
}) {
  return {
    template: WA_TEMPLATES.vendor_new_order,
    params: [
      firstName(params.vendorName) || 'Vendor',
      params.orderNumber,
      params.customerName || 'Customer',
      String(params.itemCount),
    ],
  };
}

export function waVendorOrderCancelledParams(params: {
  vendorName: string;
  orderNumber: string;
  reason?: string;
}) {
  return {
    template: WA_TEMPLATES.vendor_order_cancelled,
    params: [
      firstName(params.vendorName) || 'Vendor',
      params.orderNumber,
      params.reason?.trim() || 'Cancelled',
    ],
  };
}

export function waVendorReturnApprovedParams(params: {
  vendorName: string;
  orderNumber: string;
}) {
  return {
    template: WA_TEMPLATES.vendor_return_approved,
    params: [firstName(params.vendorName) || 'Vendor', params.orderNumber],
  };
}
