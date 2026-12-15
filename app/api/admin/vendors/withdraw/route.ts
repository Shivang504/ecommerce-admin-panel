import { after, NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, isVendor } from '@/lib/auth';
import { openWithdrawalFilter, type Withdrawal } from '@/lib/models/withdrawal';
import { createNotification } from '@/lib/models/notification';
import { verifiedDestination, type VendorProfileRecord } from '@/lib/vendor-profile-review';
import { sendEmail } from '@/lib/email';
import { cleanEmailList, getAdminEmails } from '@/lib/email-routing';

// POST - Request withdrawal
export async function POST(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    
    if (!currentUser) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      );
    }

    // Only vendors can request withdrawal
    if (!isVendor(currentUser)) {
      return NextResponse.json(
        { error: 'Access denied. Vendor access required.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid withdrawal request.' }, { status: 400 });
    }
    const { amount, requestNote, paymentMethod } = body;

    if (typeof amount !== 'number' || !/^\d+(?:\.\d{1,2})?$/.test(String(amount)) ||
        !Number.isSafeInteger(Math.round(amount * 100))) {
      return NextResponse.json({ error: 'Enter a valid amount with at most two decimal places.' }, { status: 400 });
    }
    if (amount < 100) {
      return NextResponse.json({ error: 'Minimum withdrawal amount is ₹100.' }, { status: 400 });
    }
    if (paymentMethod !== undefined && paymentMethod !== 'bank' && paymentMethod !== 'upi') {
      return NextResponse.json({ error: 'Invalid payout method.' }, { status: 400 });
    }
    if (requestNote !== undefined && (typeof requestNote !== 'string' || requestNote.trim().length > 500)) {
      return NextResponse.json({ error: 'The request note must contain 500 characters or fewer.' }, { status: 400 });
    }

    if (!ObjectId.isValid(currentUser.id)) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
    const { db, client } = await connectToDatabase();
    const vendorId = new ObjectId(currentUser.id);
    const vendors = db.collection<VendorProfileRecord>('vendors');
    const withdrawals = db.collection<Omit<Withdrawal, '_id'>>('withdrawals');
    const session = client.startSession();
    const result = await session.withTransaction(async () => {
      const profile = await vendors.findOne({ _id: vendorId }, { session });
      if (!profile) return { error: 'Vendor not found.', code: 404 } as const;
      const open = await withdrawals.findOne(openWithdrawalFilter(vendorId), { session });
      if (open) {
        return { error: 'You already have a withdrawal awaiting review or payment.', code: 409, duplicate: true } as const;
      }
      const method = paymentMethod ?? (verifiedDestination(profile, 'bank') ? 'bank' : 'upi');
      const destination = verifiedDestination(profile, method);
      if (!destination) return { error: 'Submit payout details from your profile and wait for Super Admin verification.', code: 409 } as const;
      const walletBalance = profile.walletBalance ?? 0;
      if (!Number.isFinite(walletBalance) || amount > walletBalance) {
        return { error: 'Insufficient wallet balance.', code: 400 } as const;
      }
      const { upiId, ...bank } = destination;
      const vendorName = String(profile.storeName || profile.ownerName || 'Vendor');
      const now = new Date();
      const withdrawalId = new ObjectId();
      // Both submissions write the same vendor document. MongoDB retries a write conflict
      // with a fresh snapshot, so a concurrent submission sees the first open withdrawal.
      await vendors.updateOne({ _id: vendorId }, { $set: { lastWithdrawalRequestId: withdrawalId } }, { session });
      await withdrawals.insertOne({
        _id: withdrawalId, vendorId, vendorName, amount, status: 'pending', requestedAt: now,
        requestNote: requestNote?.trim() || '', paymentMethod: method,
        accountDetails: method === 'upi' ? { upiId } : bank,
      }, { session });
      return { withdrawalId, vendorName, email: profile.email } as const;
    }).finally(() => session.endSession());
    if ('error' in result) {
      return NextResponse.json({
        error: result.error, ...('duplicate' in result ? { code: 'WITHDRAWAL_ALREADY_OPEN' } : {}),
      }, { status: result.code });
    }
    const { withdrawalId, vendorName, email } = result;

    // Create notification for admin (admin notifications don't need orderId)
    try {
      await createNotification({
        isRead: false,
        type: 'withdrawal_request',
        title: 'New Withdrawal Request',
        message: `${vendorName} requested withdrawal of ₹${amount}`,
        metadata: {
          withdrawalId: withdrawalId.toString(),
          amount,
          vendorId: currentUser.id,
          vendorName,
        },
      });
    } catch (notifError) {
      console.error('[Withdrawal] Error creating notification:', notifError);
      // Don't fail withdrawal request if notification fails
    }

    after(async () => {
      try {
        const [vendorEmail] = cleanEmailList(email);
        const adminEmails = await getAdminEmails();
        const subject = 'Tryvvo withdrawal request received';
        const summary = `Withdrawal request ${withdrawalId.toString()} for ₹${amount.toFixed(2)} is pending review. No payout has been made.`;
        await sendEmail({
          category: vendorEmail ? 'vendor_support' : 'admin_alert',
          to: vendorEmail || adminEmails,
          cc: vendorEmail ? adminEmails : undefined,
          subject,
          text: summary,
          html: `<p>${summary}</p>`,
        });
      } catch (emailError) {
        console.error('[Withdrawal] Could not send request email:', withdrawalId.toString(), emailError);
      }
    });

    return NextResponse.json({
      success: true,
      message: 'Withdrawal request submitted successfully',
      withdrawalId: withdrawalId.toString(),
    }, { status: 201 });
  } catch (error: any) {
    console.error('[Withdrawal API] Error:', error);
    return NextResponse.json(
      { error: 'Failed to process withdrawal request', details: error.message },
      { status: 500 }
    );
  }
}

