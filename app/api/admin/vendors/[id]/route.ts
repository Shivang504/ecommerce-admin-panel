import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { hashVendorPassword } from '@/lib/models/vendor';
import { getUserFromRequest, isAdmin, isVendor } from '@/lib/auth';
import { sendVendorApprovedEmail } from '@/lib/email-notices';
import { payoutDestination, readProfile, profileSections } from '@/lib/vendor-profile-review';

function denied() {
  return Response.json({ error: 'Admin login required' }, { status: 401 });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = getUserFromRequest(request as NextRequest);
    if (!isAdmin(user) && !(isVendor(user) && user?.id === id)) return denied();
    console.log('[v0] Fetching vendor with ID:', id);
    
    const { db } = await connectToDatabase();
    const vendor = await db.collection('vendors').findOne({ _id: new ObjectId(id) });

    if (!vendor) {
      console.log('[v0] Vendor not found');
      return Response.json({ error: 'Vendor not found' }, { status: 404 });
    }

    // Remove password from response for security
    const { password, profileReviews, payoutVerification, ...vendorWithoutPassword } = vendor;

    console.log('[v0] Vendor found:', vendor.storeName);
    return Response.json({ 
      vendor: {
        ...vendorWithoutPassword,
        _id: vendor._id.toString()
      }
    });
  } catch (error) {
    console.error('[v0] Error fetching vendor:', error);
    return Response.json({ error: 'Failed to fetch vendor' }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isAdmin(getUserFromRequest(request as NextRequest))) return denied();
    const { id } = await params;
    const body = await request.json();
    console.log('[v0] Updating vendor:', id);
    
    const { _id, createdAt, updatedAt, ...dataToUpdate } = body;
    if (Object.keys(dataToUpdate).some(key => key.startsWith('$') || key.includes('.') ||
      ['profileReviews', 'payoutVerification'].includes(key))) {
      return Response.json({ error: 'Protected vendor fields cannot be updated here.' }, { status: 400 });
    }
    
    // Hash the password if it's being updated
    if (dataToUpdate.password) {
      dataToUpdate.password = await hashVendorPassword(dataToUpdate.password);
    }
    
    const { db } = await connectToDatabase();
    
    const existingVendor = await db.collection('vendors').findOne({ _id: new ObjectId(id) });
    
    if (!existingVendor) {
      console.log('[v0] Vendor not found for update');
      return Response.json({ error: 'Vendor not found' }, { status: 404 });
    }
    const active = readProfile(existingVendor);
    const proposed = payoutDestination(readProfile({ ...existingVendor, ...dataToUpdate }));
    const current = payoutDestination(active);
    if (JSON.stringify(proposed) !== JSON.stringify(current)) {
      return Response.json({ error: 'Payout changes must be submitted from the vendor profile for Super Admin review.' }, { status: 409 });
    }
    for (const key of [...profileSections.bank, 'bankDetails', 'bank']) delete dataToUpdate[key];
    
    const result = await db.collection('vendors').updateOne(
      { _id: new ObjectId(id) },
      { 
        $set: { 
          ...dataToUpdate, 
          updatedAt: new Date() 
        } 
      }
    );

    if (result.matchedCount === 0) {
      console.log('[v0] Vendor not found during update');
      return Response.json({ error: 'Vendor not found' }, { status: 404 });
    }
    
    const updatedVendor = await db.collection('vendors').findOne({ _id: new ObjectId(id) });

    if (existingVendor.status !== 'approved' && updatedVendor?.status === 'approved') {
      try {
        await sendVendorApprovedEmail({
          email: updatedVendor.email, storeName: updatedVendor.storeName, ownerName: updatedVendor.ownerName,
        });
      } catch (emailError) {
        console.error('[Vendors] Approval email failed:', emailError);
      }
    }

    // Remove password from response for security
    const { password, profileReviews, payoutVerification, ...vendorWithoutPassword } = updatedVendor as any;

    console.log('[v0] Vendor updated successfully');
    return Response.json({
      ...vendorWithoutPassword,
      _id: updatedVendor!._id.toString()
    });
  } catch (error) {
    console.error('[v0] Error updating vendor:', error);
    return Response.json({ 
      error: 'Failed to update vendor',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isAdmin(getUserFromRequest(request as NextRequest))) return denied();
    const { id } = await params;
    console.log('[v0] Deleting vendor:', id);
    
    const { db } = await connectToDatabase();
    
    const result = await db.collection('vendors').deleteOne({ _id: new ObjectId(id) });

    if (result.deletedCount === 0) {
      console.log('[v0] Vendor not found for deletion');
      return Response.json({ error: 'Vendor not found' }, { status: 404 });
    }

    console.log('[v0] Vendor deleted successfully');
    return Response.json({ message: 'Vendor deleted' });
  } catch (error) {
    console.error('[v0] Error deleting vendor:', error);
    return Response.json({ error: 'Failed to delete vendor' }, { status: 500 });
  }
}
