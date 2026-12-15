import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getUserFromRequest, requireSuperAdminAuth } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { emailMatcher } from '@/lib/duplicate-email';
import { profileSections, readProfile, payoutDestination, validDestination, type ProfileSection, type VendorProfileRecord } from '@/lib/vendor-profile-review';

export async function GET(request: NextRequest) {
  const denied = requireSuperAdminAuth(request);
  if (denied) return denied;
  const { db } = await connectToDatabase();
  const sections = Object.keys(profileSections) as ProfileSection[];
  const vendors = await db.collection<VendorProfileRecord>('vendors').find({
    $or: sections.map(section => ({ [`profileReviews.${section}.status`]: 'pending' })),
  }).toArray();
  const reviews = vendors.flatMap(vendor => sections.flatMap(section => {
    const review = vendor.profileReviews?.[section];
    if (review?.status !== 'pending' || !review.changes) return [];
    const active = readProfile(vendor);
    return [{
      vendorId: vendor._id.toString(), vendorName: vendor.storeName || active.ownerName,
      section, id: review.id, submittedAt: review.submittedAt,
      changes: review.changes,
      active: Object.fromEntries(Object.keys(review.changes).map(key => [key, active[key as keyof typeof active]])),
    }];
  })).sort((a, b) => new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime());
  return NextResponse.json({ reviews }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PATCH(request: NextRequest) {
  const denied = requireSuperAdminAuth(request);
  if (denied) return denied;
  const reviewer = getUserFromRequest(request)!;
  const body = await request.json().catch(() => null);
  const { vendorId, id, section, action, verified, reason } = body ?? {};
  if (typeof vendorId !== 'string' || !ObjectId.isValid(vendorId) ||
    typeof id !== 'string' || typeof section !== 'string' || !Object.hasOwn(profileSections, section) ||
    !['approve', 'reject'].includes(action)) {
    return NextResponse.json({ error: 'Invalid review request.' }, { status: 400 });
  }
  const group = section as ProfileSection;
  const note = typeof reason === 'string' ? reason.trim().slice(0, 400) : '';
  if (action === 'reject' && !note) return NextResponse.json({ error: 'Enter a rejection reason.' }, { status: 400 });
  try {
    const { db } = await connectToDatabase();
    const vendors = db.collection<VendorProfileRecord>('vendors');
    const _id = new ObjectId(vendorId);
    const vendor = await vendors.findOne({ _id });
    const review = vendor?.profileReviews?.[group];
    if (!vendor || review?.id !== id || review.status !== 'pending' || !review.changes) {
      return NextResponse.json({ error: 'This request has already changed. Refresh the queue.' }, { status: 409 });
    }
    const path = `profileReviews.${group}`;
    const now = new Date();
    const update: Record<string, unknown> = {
      [path]: {
        id, submittedAt: review.submittedAt, reviewedAt: now, reviewedBy: reviewer.id,
        status: action === 'approve' ? 'approved' : 'rejected', ...(note ? { reason: note } : {}),
      },
    };
    if (action === 'approve') {
      const active = readProfile(vendor);
      const fingerprint = createHash('sha256').update(JSON.stringify(profileSections[group].map(field => active[field]))).digest('hex');
      if (fingerprint !== review.baseFingerprint) {
        return NextResponse.json({ error: 'Live details changed after submission. Reject this request and ask the vendor to resubmit.' }, { status: 409 });
      }
      for (const key of profileSections[group]) {
        if (typeof review.changes[key] === 'string') update[key] = review.changes[key];
      }
      if (group === 'bank') {
        const destination = payoutDestination({ ...active, ...review.changes });
        if (verified !== true || (!validDestination(destination, 'bank') && !validDestination(destination, 'upi'))) {
          return NextResponse.json({ error: 'Independently verify ownership of every submitted payout destination before approval.' }, { status: 400 });
        }
        update.payoutVerification = { destination, verifiedAt: now, verifiedBy: reviewer.id };
        // Free-text bank names from old records may no longer match the new IFSC.
        if (active.ifscCode !== destination.ifscCode) update.bankName = '';
      }
      if (typeof update.email === 'string' && update.email !== active.email) {
        if (await vendors.findOne({ _id: { $ne: _id }, email: emailMatcher(update.email) }, { projection: { _id: 1 } })) {
          return NextResponse.json({ error: 'The requested email is already in use.' }, { status: 409 });
        }
        update.emailVerified = false;
      }
      if (typeof update.phone === 'string' && update.phone !== active.phone) update.phoneVerified = false;
      update.updatedAt = now;
    }
    const result = await vendors.updateOne({
      _id, [`${path}.id`]: id, [`${path}.status`]: 'pending',
      ...(action === 'approve' ? { updatedAt: vendor.updatedAt === undefined ? { $exists: false } : vendor.updatedAt } : {}),
    }, { $set: update });
    if (!result.matchedCount) return NextResponse.json({ error: 'This request or profile changed. Refresh and retry.' }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: 'These details are already in use.' }, { status: 409 });
    }
    console.error('[Vendor profile review] Approval update failed');
    return NextResponse.json({ error: 'Unable to save the review.' }, { status: 500 });
  }
}
