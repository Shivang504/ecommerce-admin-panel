const cancellableStatuses = new Set(['pending', 'processing', 'packed', 'ready_for_pickup', 'cancellation_requested']);

export function canStaffCancelOrder(status?: string | null) {
  return cancellableStatuses.has(status?.toLowerCase() ?? '');
}
