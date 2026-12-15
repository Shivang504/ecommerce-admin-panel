import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, isVendor } from '@/lib/auth';
import { isValidIndianGstin, isValidIndianPan } from '@/lib/india-tax-ids';
import { emailMatcher } from '@/lib/duplicate-email';
import { createHash, randomUUID } from 'node:crypto';
import {
  profileSections, readProfile, payoutDestination, verifiedDestination, validDestination,
  accountNumberPattern, ifscPattern, upiPattern,
  type ProfileSection, type ProfileValues, type VendorProfileRecord,
} from '@/lib/vendor-profile-review';

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phoneRegex = /^[0-9]{10}$/;

export async function GET(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser || !isVendor(currentUser)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { db } = await connectToDatabase();
    const vendor = await db.collection<VendorProfileRecord>('vendors').findOne({ _id: new ObjectId(currentUser.id) });
    if (!vendor) {
      return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
    }

    return NextResponse.json({
      ...readProfile(vendor),
      storeName: vendor.storeName,
      merchantApproved: vendor.status === 'approved',
      emailVerified: vendor.emailVerified === true,
      payoutVerifiedAt: verifiedDestination(vendor, 'bank') || verifiedDestination(vendor, 'upi')
        ? vendor.payoutVerification?.verifiedAt : null,
      reviews: Object.fromEntries(Object.entries(vendor.profileReviews ?? {}).map(([key, review]) => [key, {
        status: review.status, submittedAt: review.submittedAt, reviewedAt: review.reviewedAt, reason: review.reason,
      }])),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: any) {
    console.error('[Vendor Profile] Failed to fetch profile:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch vendor profile' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser || !isVendor(currentUser)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const payload = body?.changes ?? body;
    const keys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload) : [];
    const section = (Object.keys(profileSections) as ProfileSection[]).find(key =>
      keys.length > 0 && keys.every(field => (profileSections[key] as readonly string[]).includes(field)));
    if (!section || (body.section !== undefined && body.section !== section) ||
      keys.some(key => typeof payload[key] !== 'string' || payload[key].length > 320)) {
      return NextResponse.json({ error: 'Submit one profile section at a time.' }, { status: 400 });
    }
    const { db } = await connectToDatabase();
    const vendors = db.collection<VendorProfileRecord>('vendors');
    const _id = new ObjectId(currentUser.id);
    const vendor = await vendors.findOne({ _id });
    if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
    const active = readProfile(vendor);
    const draft: ProfileValues = {};
    for (const field of profileSections[section]) {
      if (!Object.hasOwn(payload, field)) continue;
      let value = payload[field].trim() as string;
      if (field === 'email' || field === 'upiId') value = value.toLowerCase();
      if (field === 'panNumber' || field === 'gstNumber' || field === 'ifscCode') value = value.toUpperCase();
      if (value !== active[field]) draft[field] = value;
    }
    const errors: ProfileValues = {};
    if (draft.ownerName !== undefined && draft.ownerName.length < 2) errors.ownerName = 'Enter a full name.';
    if (draft.email !== undefined && !emailRegex.test(draft.email)) errors.email = 'Enter a valid email address.';
    if (draft.phone !== undefined && !phoneRegex.test(draft.phone)) errors.phone = 'Enter a 10-digit phone number.';
    if (draft.panNumber && !isValidIndianPan(draft.panNumber)) errors.panNumber = 'Enter a valid PAN.';
    if (draft.gstNumber && !isValidIndianGstin(draft.gstNumber)) errors.gstNumber = 'Enter a valid GSTIN.';
    let changes = draft;
    if (section === 'bank') {
      const bank = payoutDestination({ ...active, ...draft });
      if (bank.accountHolderName || bank.accountNumber || bank.ifscCode) {
        if (bank.accountHolderName.length < 2) errors.accountHolderName = 'Enter the account holder name.';
        if (!accountNumberPattern.test(bank.accountNumber)) errors.accountNumber = 'Enter a valid account number.';
        if (!ifscPattern.test(bank.ifscCode)) errors.ifscCode = 'Enter a valid IFSC code.';
      }
      if (bank.upiId && !upiPattern.test(bank.upiId)) errors.upiId = 'Enter a valid UPI ID.';
      if (!validDestination(bank, 'bank') && !validDestination(bank, 'upi') && !Object.keys(errors).length) {
        errors.accountNumber = 'Provide valid bank details or a UPI ID.';
      }
      // An unchanged legacy destination can be submitted for its first verification.
      if (Object.keys(draft).length || !vendor.payoutVerification ||
        JSON.stringify(bank) !== JSON.stringify(payoutDestination(vendor.payoutVerification.destination))) changes = bank;
    }
    if (Object.keys(errors).length) return NextResponse.json({ error: 'Check the highlighted fields.', fieldErrors: errors }, { status: 400 });
    if (!Object.keys(changes).length) return NextResponse.json({ error: 'No changes to submit.' }, { status: 400 });
    if (changes.email && await vendors.findOne({ _id: { $ne: _id }, email: emailMatcher(changes.email) }, { projection: { _id: 1 } })) {
      return NextResponse.json({ error: 'Email is already in use.', fieldErrors: { email: 'Email is already in use.' } }, { status: 409 });
    }
    const submittedAt = new Date();
    const path = `profileReviews.${section}`;
    const result = await vendors.updateOne({ _id, [`${path}.status`]: { $ne: 'pending' },
      updatedAt: vendor.updatedAt === undefined ? { $exists: false } : vendor.updatedAt,
    }, { $set: { [path]: { id: randomUUID(), status: 'pending', submittedAt, changes,
      baseFingerprint: createHash('sha256').update(JSON.stringify(profileSections[section].map(field => active[field]))).digest('hex'),
    } } });
    if (!result.matchedCount) return NextResponse.json({ error: 'A review is pending or the profile changed. Refresh and try again.' }, { status: 409 });
    return NextResponse.json({ success: true, review: { status: 'pending', submittedAt } }, { status: 202 });
  } catch (error: any) {
    console.error('[Vendor Profile] Failed to update profile:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to update vendor profile' },
      { status: 500 }
    );
  }
}

