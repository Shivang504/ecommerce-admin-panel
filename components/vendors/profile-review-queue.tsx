'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import type { ProfileField, ProfileSection, ProfileValues } from '@/lib/vendor-profile-review';

type Review = {
  id: string;
  vendorId: string;
  vendorName: string;
  section: ProfileSection;
  submittedAt: string;
  active: ProfileValues;
  changes: ProfileValues;
};

const labels: Record<ProfileField, string> = {
  ownerName: 'Full name', email: 'Email address', phone: 'Phone number', panNumber: 'PAN',
  gstNumber: 'GSTIN', accountHolderName: 'Account holder', accountNumber: 'Account number',
  ifscCode: 'IFSC', upiId: 'UPI ID',
};
const sections: Record<ProfileSection, string> = { personal: 'Personal details', business: 'Tax details', bank: 'Payout details' };

function authorization() {
  const token = localStorage.getItem('adminToken');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export function ProfileReviewQueue() {
  const { isSuperAdmin } = usePermissions();
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !isSuperAdmin) return;
    const controller = new AbortController();
    fetch('/api/admin/vendors/profile-reviews', { headers: authorization(), cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load profile approvals.');
        const result = await response.json();
        if (!controller.signal.aborted) setReviews(result.reviews);
      })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [open, isSuperAdmin, refresh]);

  if (!isSuperAdmin) return null;
  return <section aria-labelledby="profile-approvals" className="space-y-3 rounded-xl border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 id="profile-approvals" className="font-semibold">Profile &amp; payout approvals</h2>
        <p className="text-sm text-muted-foreground">Review vendor changes before they go live.</p></div>
      <Button variant="outline" type="button" aria-expanded={open} onClick={() => {
        setOpen(!open); setReviews(null); setError('');
      }}>{open ? 'Hide queue' : 'Open queue'}</Button>
    </div>
    {open && <>
      {error && <p role="alert" className="text-sm text-destructive">{error}{' '}
        <button className="underline" onClick={() => { setError(''); setRefresh(value => value + 1); }}>Retry</button></p>}
      {!reviews && !error && <p role="status" className="text-sm">Loading pending requests…</p>}
      {reviews?.length === 0 && <p className="text-sm text-muted-foreground">No pending profile changes.</p>}
      {reviews?.map(review => <ReviewCard key={review.id} review={review}
        onDecision={() => setReviews(current => current?.filter(row => row.id !== review.id) ?? null)} />)}
    </>}
  </section>;
}

function ReviewCard({ review, onDecision }: { review: Review; onDecision: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function decide(action: 'approve' | 'reject') {
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/admin/vendors/profile-reviews', {
        method: 'PATCH', headers: authorization(),
        body: JSON.stringify({ vendorId: review.vendorId, id: review.id, section: review.section, action, verified, reason: action === 'reject' ? reason : '' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save decision.');
      onDecision();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save decision.');
    } finally {
      setSaving(false);
    }
  }

  return <article className="space-y-3 rounded-lg border p-4">
    <h3 className="font-semibold">{review.vendorName || 'Vendor'} · {sections[review.section]}</h3>
    <time className="text-xs text-muted-foreground" dateTime={review.submittedAt}>
      {new Date(review.submittedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST
    </time>
    {!revealed ? <Button type="button" size="sm" variant="outline" className="block" onClick={() => setRevealed(true)}>Compare details</Button> : <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-72 text-left text-sm">
          <thead><tr className="border-b"><th className="p-2">Field</th><th className="p-2">Current</th><th className="p-2">Proposed</th></tr></thead>
          <tbody>{(Object.keys(review.changes) as ProfileField[]).map(field => <tr key={field} className="border-b">
            <th scope="row" className="p-2 font-medium">{labels[field]}</th>
            <td className="break-all p-2">{review.active[field] || '—'}</td>
            <td className="break-all p-2">{review.changes[field] || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {review.section === 'bank' && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={verified} disabled={saving} onChange={event => setVerified(event.target.checked)} />
        I independently verified that each submitted bank account or UPI ID belongs to this vendor.
      </label>}
      <label className="block text-sm">Reason for rejection
        <textarea value={reason} maxLength={400} disabled={saving} onChange={event => setReason(event.target.value)}
          className="mt-1 block w-full rounded-md border bg-background p-2" rows={2} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={saving || (review.section === 'bank' && !verified)} onClick={() => void decide('approve')}>Approve changes</Button>
        <Button type="button" size="sm" variant="outline" disabled={saving || !reason.trim()} onClick={() => void decide('reject')}>Reject changes</Button>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => { setRevealed(false); setVerified(false); }}>Hide details</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>}
  </article>;
}
