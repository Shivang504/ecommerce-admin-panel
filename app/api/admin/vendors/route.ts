import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { connectToDatabase } from '@/lib/mongodb';
import { hashVendorPassword } from '@/lib/models/vendor';
import { verifyVendorDetails } from '@/lib/cashfree-secure-id';
import { getUserFromRequest, isAdmin, isVendor } from '@/lib/auth';
import { sendVendorOnboardingEmail } from '@/lib/email-notices';
import { duplicateEmailBody, emailMatcher } from '@/lib/duplicate-email';

const SELF_SIGNUP_BLOCKED_FIELDS = [
  '_id',
  'walletBalance',
  'totalEarnings',
  'totalWithdrawn',
  'totalAdSpend',
  'verification',
  'documentsVerified',
  'role',
  'permissions',
];

export async function GET(request: NextRequest) {
  try {
    const currentUser = getUserFromRequest(request);
    if (!currentUser || (!isAdmin(currentUser) && !isVendor(currentUser))) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const { db } = await connectToDatabase();
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const search = searchParams.get('search');

    let query: any = {};

    if (isVendor(currentUser)) {
      if (!ObjectId.isValid(currentUser.id)) {
        return NextResponse.json({ vendors: [], total: 0, pending: 0 });
      }
      query._id = new ObjectId(currentUser.id);
    }

    if (status) {
      query.status = status;
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { storeName: { $regex: search, $options: 'i' } },
      ];
    }

    const vendors = await db.collection('vendors').find(query).sort({ createdAt: -1, _id: -1 }).toArray();

    const serializedVendors = vendors.map(v => {
      const { password, profileReviews, payoutVerification, ...vendorWithoutPassword } = v;
      return {
        ...vendorWithoutPassword,
        _id: v._id?.toString(),
      };
    });

    return NextResponse.json({
      vendors: serializedVendors,
      total: serializedVendors.length,
      pending: serializedVendors.filter((v: any) => v.status === 'pending').length,
    });
  } catch (error) {
    console.error('[v0] Error fetching vendors:', error);
    return NextResponse.json(
      { error: 'Failed to fetch vendors' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const { db } = await connectToDatabase();
    const body = await request.json();
    delete body.profileReviews;
    delete body.payoutVerification;
    const currentUser = getUserFromRequest(request);
    if (!isAdmin(currentUser)) {
      for (const field of SELF_SIGNUP_BLOCKED_FIELDS) delete body[field];
      body.status = 'pending';
      body.commissionRate = 0;
    }

    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (email) {
      body.email = email;
      const existingVendor = await db.collection('vendors').findOne({ email: emailMatcher(email) }, { projection: { _id: 1 } });
      if (existingVendor) {
        return NextResponse.json(duplicateEmailBody(), { status: 409 });
      }
    }

    // Hash the password if provided
    if (body.password) {
      body.password = await hashVendorPassword(body.password);
    }

    // Prepare vendor data with verification placeholder
    const vendorData = {
      ...body,
      status: body.status || 'pending',
      registrationDate: new Date().toISOString().split('T')[0],
      createdAt: new Date(),
      updatedAt: new Date(),
      verification: {
        bank: null,
        pan: null,
        gst: null,
        panGst: null,
        verified: false,
        reference_id: null,
      },
    };

    const result = await db.collection('vendors').insertOne(vendorData);
    const vendorId = result.insertedId.toString();

    try {
      await sendVendorOnboardingEmail({ email: vendorData.email, storeName: vendorData.storeName, ownerName: vendorData.ownerName, status: vendorData.status });
    } catch (emailError) {
      console.error('[Vendors] Onboarding email failed:', emailError);
    }

    // Trigger Cashfree verification asynchronously (don't block vendor creation)
    // Verification will be updated via webhook or can be checked later
    if (body.accountNumber || body.panNumber || body.gstNumber) {
      verifyVendorDetails({
        accountNumber: body.accountNumber,
        ifscCode: body.ifscCode,
        accountHolderName: body.accountHolderName,
        panNumber: body.panNumber,
        gstNumber: body.gstNumber,
      })
        .then(async (verificationResults) => {
          try {
            const updateData: any = {
              $set: {
                'verification.bank': verificationResults.bank || null,
                'verification.pan': verificationResults.pan || null,
                'verification.gst': verificationResults.gst || null,
                'verification.panGst': verificationResults.panGst || null,
                'verification.verified': !verificationResults.errors || verificationResults.errors.length === 0,
                'verification.verified_at': new Date(),
                updatedAt: new Date(),
              },
            };

            // Store reference IDs if available
            if (verificationResults.bank?.reference_id) {
              updateData.$set['verification.reference_id'] = verificationResults.bank.reference_id;
            } else if (verificationResults.pan?.reference_id) {
              updateData.$set['verification.reference_id'] = verificationResults.pan.reference_id;
            } else if (verificationResults.gst?.reference_id) {
              updateData.$set['verification.reference_id'] = verificationResults.gst.reference_id;
            }

            await db.collection('vendors').updateOne(
              { _id: result.insertedId },
              updateData
            );

            console.log('[Cashfree] Vendor verification completed:', {
              vendorId,
              verificationResults,
            });
          } catch (updateError) {
            console.error('[Cashfree] Error updating verification status:', updateError);
          }
        })
        .catch((verificationError) => {
          console.error('[Cashfree] Verification error (non-blocking):', verificationError);
          // Don't fail vendor creation if verification fails
        });
    }

    const { password: _password, ...safeVendor } = vendorData;
    return NextResponse.json(
      { _id: vendorId, ...safeVendor },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error('[v0] Error creating vendor:', error);

    // Handle duplicate email (MongoDB E11000)
    const mongoError = error as { code?: number; keyPattern?: Record<string, unknown> };
    if (mongoError?.code === 11000) {
      const isEmail = mongoError?.keyPattern && 'email' in (mongoError.keyPattern ?? {});
      if (isEmail) return NextResponse.json(duplicateEmailBody(), { status: 409 });
      return NextResponse.json({ error: 'A vendor record already exists with these details.' }, { status: 409 });
    }

    return NextResponse.json(
      { error: 'Failed to create vendor' },
      { status: 500 }
    );
  }
}
