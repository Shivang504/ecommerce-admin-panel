import { after, NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, isVendor } from '@/lib/auth';
import { createWithdrawal, getVendorWithdrawals } from '@/lib/models/withdrawal';
import { getVendorById } from '@/lib/models/vendor';
import { getAllNotifications, createNotification } from '@/lib/models/notification';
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

    const { db } = await connectToDatabase();
    const body = await request.json();
    const { amount, requestNote, paymentMethod } = body;

    // Validation
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid withdrawal amount' },
        { status: 400 }
      );
    }

    // Get vendor details
    const vendor = await getVendorById(currentUser.id);
    if (!vendor) {
      return NextResponse.json(
        { error: 'Vendor not found' },
        { status: 404 }
      );
    }

    // Check wallet balance
    const walletBalance = vendor.walletBalance || 0;
    
    // Get pending withdrawals
    const withdrawals = await getVendorWithdrawals(currentUser.id);
    const pendingWithdrawals = withdrawals
      .filter(w => w.status === 'pending')
      .reduce((sum, w) => sum + w.amount, 0);

    const availableBalance = walletBalance - pendingWithdrawals;

    if (amount > availableBalance) {
      return NextResponse.json(
        { error: `Insufficient balance. Available: ₹${availableBalance.toFixed(2)}` },
        { status: 400 }
      );
    }

    // Minimum withdrawal amount
    const minWithdrawal = 100; // Minimum ₹100
    if (amount < minWithdrawal) {
      return NextResponse.json(
        { error: `Minimum withdrawal amount is ₹${minWithdrawal}` },
        { status: 400 }
      );
    }

    const profile = await db.collection<VendorProfileRecord>('vendors').findOne({ _id: new ObjectId(currentUser.id) });
    if (!profile) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
    const method = paymentMethod ?? (verifiedDestination(profile, 'bank') ? 'bank' : 'upi');
    if (method !== 'bank' && method !== 'upi') return NextResponse.json({ error: 'Invalid payout method.' }, { status: 400 });
    const destination = verifiedDestination(profile, method);
    if (!destination) return NextResponse.json({ error: 'Submit payout details from your profile and wait for Super Admin verification.' }, { status: 409 });
    const { upiId, ...bank } = destination;
    const accountDetails = method === 'upi' ? { upiId } : bank;

    // Create withdrawal request
    const withdrawalId = await createWithdrawal({
      vendorId: currentUser.id,
      vendorName: vendor.storeName || vendor.ownerName,
      amount,
      status: 'pending',
      requestNote: requestNote || '',
      paymentMethod: method,
      accountDetails,
    });

    // Create notification for admin (admin notifications don't need orderId)
    try {
      await createNotification({
        isRead: false,
        type: 'withdrawal_request',
        title: 'New Withdrawal Request',
        message: `${vendor.storeName || vendor.ownerName} requested withdrawal of ₹${amount}`,
        metadata: {
          withdrawalId: withdrawalId.toString(),
          amount,
          vendorId: currentUser.id,
          vendorName: vendor.storeName || vendor.ownerName,
        },
      });
    } catch (notifError) {
      console.error('[Withdrawal] Error creating notification:', notifError);
      // Don't fail withdrawal request if notification fails
    }

    after(async () => {
      try {
        const [vendorEmail] = cleanEmailList(vendor.email);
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

