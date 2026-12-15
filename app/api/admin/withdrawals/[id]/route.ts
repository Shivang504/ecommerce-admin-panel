import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, isAdmin } from '@/lib/auth';
import type { Withdrawal } from '@/lib/models/withdrawal';
import { matchesPayout, type VendorProfileRecord } from '@/lib/vendor-profile-review';
import { createNotification } from '@/lib/models/notification';

// PUT - Approve, reject, or record a completed manual payout
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const currentUser = getUserFromRequest(request);
    
    if (!currentUser || !isAdmin(currentUser)) {
      return NextResponse.json(
        { error: 'Admin access required' },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await request.json().catch(() => null);
    const { status, adminNote, transferReference } = body ?? {};

    if (!['approved', 'rejected', 'paid'].includes(status)) {
      return NextResponse.json(
        { error: 'Invalid status. Use approved, rejected, or paid.' },
        { status: 400 }
      );
    }

    if (!ObjectId.isValid(id)) return NextResponse.json({ error: 'Withdrawal not found' }, { status: 404 });
    const { db, client } = await connectToDatabase();
    const withdrawals = db.collection<Omit<Withdrawal, '_id'>>('withdrawals');
    const vendors = db.collection<VendorProfileRecord>('vendors');
    const wallets = db.collection<{ walletBalance?: number; totalWithdrawn?: number; updatedAt?: Date }>('vendors');
    const _id = new ObjectId(id);
    if (status === 'paid') {
      const reference = typeof transferReference === 'string' ? transferReference.trim() : '';
      if (!/^[a-z0-9][a-z0-9 /_.-]{5,99}$/i.test(reference)) {
        return NextResponse.json({ error: 'Enter a valid transfer reference (6–100 characters).' }, { status: 400 });
      }
      const recorded = await withdrawals.updateOne({ _id, status: 'approved', paidAt: null }, {
        $set: { paidAt: new Date(), paidBy: new ObjectId(currentUser.id), transferReference: reference },
      });
      if (!recorded.matchedCount) {
        return NextResponse.json({ error: 'Only an approved, unpaid withdrawal can be marked paid.' }, { status: 409 });
      }
      return NextResponse.json({ success: true, message: 'Manual payout recorded.' });
    }
    const session = client.startSession();
    let result;
    try {
      result = await session.withTransaction(async () => {
        const withdrawal = await withdrawals.findOne({ _id }, { session });
        if (!withdrawal) return { error: 'Withdrawal not found.', code: 404 } as const;
        if (withdrawal.status !== 'pending') return { error: 'Withdrawal was already processed.', code: 409 } as const;
        const now = new Date();
        if (status === 'approved') {
          const vendorId = new ObjectId(withdrawal.vendorId.toString());
          const vendor = await vendors.findOne({ _id: vendorId }, { session });
          const method = withdrawal.paymentMethod;
          if (!vendor || (method !== 'bank' && method !== 'upi') || !matchesPayout(vendor, method, withdrawal.accountDetails)) {
            return { error: 'Payout destination is unverified or changed. Reject this withdrawal and ask the vendor to submit a new one.', code: 409 } as const;
          }
          if (!Number.isFinite(withdrawal.amount) || withdrawal.amount <= 0) return { error: 'Invalid withdrawal amount.', code: 409 } as const;
          // A concurrent payout-destination approval writes this same vendor and forces a retry.
          const debit = await wallets.updateOne({ _id: vendorId, walletBalance: { $gte: withdrawal.amount } }, {
            $inc: { walletBalance: -withdrawal.amount, totalWithdrawn: withdrawal.amount },
            $set: { updatedAt: now },
          }, { session });
          if (!debit.matchedCount) return { error: 'Vendor wallet balance is insufficient.', code: 409 } as const;
        }
        const decision = await withdrawals.updateOne({ _id, status: 'pending' }, { $set: {
          status, processedAt: now, processedBy: new ObjectId(currentUser.id),
          ...(typeof adminNote === 'string' ? { adminNote } : {}),
        } }, { session });
        if (!decision.matchedCount) throw new Error('Withdrawal changed during processing');
        return { withdrawal } as const;
      });
    } finally {
      await session.endSession();
    }
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.code });
    const { withdrawal } = result;
    try {
      await createNotification({
        isRead: false,
        type: status === 'approved' ? 'withdrawal_approved' : 'withdrawal_rejected',
        title: status === 'approved' ? 'Withdrawal Approved' : 'Withdrawal Rejected',
        message: `Your withdrawal request of ₹${withdrawal.amount} has been ${status}. ${status === 'rejected' ? adminNote || '' : ''}`,
        metadata: { withdrawalId: id, amount: withdrawal.amount, vendorId: withdrawal.vendorId.toString() },
      });
    } catch (notifError) {
      console.error('[Withdrawal] Error creating vendor notification:', notifError);
    }

    return NextResponse.json({
      success: true,
      message: `Withdrawal ${status} successfully`,
    });
  } catch (error: any) {
    console.error('[Withdrawal API] Error:', error);
    return NextResponse.json(
      { error: 'Failed to update withdrawal', details: error.message },
      { status: 500 }
    );
  }
}

