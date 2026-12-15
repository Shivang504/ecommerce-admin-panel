export const profileSections = {
  personal: ['ownerName', 'email', 'phone'],
  business: ['panNumber', 'gstNumber'],
  bank: ['accountHolderName', 'accountNumber', 'ifscCode', 'upiId'],
} as const;

export type ProfileSection = keyof typeof profileSections;
export type ProfileField = typeof profileSections[ProfileSection][number];
export type ProfileValues = Partial<Record<ProfileField, string>>;
export type ProfileReview = {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: Date | string;
  reviewedAt?: Date | string;
  reviewedBy?: string;
  reason?: string;
  changes?: ProfileValues;
  baseFingerprint?: string;
};

export type VendorProfileRecord = Record<string, unknown> & {
  walletBalance?: number;
  totalWithdrawn?: number;
  profileReviews?: Partial<Record<ProfileSection, ProfileReview>>;
  payoutVerification?: { destination: ProfileValues; verifiedAt: Date | string; verifiedBy: string };
};

export const accountNumberPattern = /^[0-9]{6,18}$/;
export const ifscPattern = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const upiPattern = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/i;

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export function readProfile(vendor: VendorProfileRecord): Record<ProfileField, string> {
  const bank = vendor.bankDetails as Record<string, unknown> | undefined;
  const legacy = vendor.bank as Record<string, unknown> | undefined;
  const top = (key: ProfileField, ...fallbacks: unknown[]) =>
    typeof vendor[key] === 'string' ? text(vendor[key]) : fallbacks.map(text).find(Boolean) || '';
  const bankValue = (key: typeof profileSections.bank[number]) => vendor.payoutVerification
    ? text(vendor[key])
    : text(vendor[key]) || text(bank?.[key]) || text(legacy?.[key]);
  return {
    ownerName: top('ownerName'),
    email: top('email'),
    phone: top('phone'),
    panNumber: top('panNumber', vendor.pan, vendor.panCard, vendor.panNo),
    gstNumber: top('gstNumber', vendor.gstinNumber, vendor.gstNo),
    accountHolderName: bankValue('accountHolderName'),
    accountNumber: bankValue('accountNumber'),
    ifscCode: bankValue('ifscCode'),
    upiId: bankValue('upiId'),
  };
}

export function payoutDestination(profile: ProfileValues) {
  return {
    accountHolderName: text(profile.accountHolderName),
    accountNumber: text(profile.accountNumber),
    ifscCode: text(profile.ifscCode).toUpperCase(),
    upiId: text(profile.upiId).toLowerCase(),
  };
}

export function validDestination(profile: ProfileValues, method: 'bank' | 'upi') {
  const destination = payoutDestination(profile);
  return method === 'upi' ? upiPattern.test(destination.upiId) :
    destination.accountHolderName.length >= 2 && accountNumberPattern.test(destination.accountNumber) && ifscPattern.test(destination.ifscCode);
}

export function verifiedDestination(vendor: VendorProfileRecord, method: 'bank' | 'upi') {
  const verified = vendor.payoutVerification;
  const active = payoutDestination(readProfile(vendor));
  if (vendor.status !== 'approved' || !verified?.verifiedBy || !verified.verifiedAt || !validDestination(active, method)) return null;
  if (JSON.stringify(active) !== JSON.stringify(payoutDestination(verified.destination))) return null;
  return active;
}

export function matchesPayout(vendor: VendorProfileRecord, method: 'bank' | 'upi', snapshot?: ProfileValues) {
  const live = verifiedDestination(vendor, method);
  if (!live || !snapshot) return false;
  const requested = payoutDestination(snapshot);
  return method === 'upi' ? requested.upiId === live.upiId :
    requested.accountNumber === live.accountNumber && requested.ifscCode === live.ifscCode &&
    requested.accountHolderName === live.accountHolderName;
}
