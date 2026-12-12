/**
 * Platform WhatsApp QR API client.
 * All outbound messages use the single admin/platform token + from number.
 * Env: WHATSAPP_ENABLED, WHATSAPP_API_URL, WHATSAPP_API_TOKEN, WHATSAPP_FROM
 */

export function isWhatsAppConfigured(): boolean {
  if (process.env.WHATSAPP_ENABLED !== 'true') return false;
  return Boolean(
    process.env.WHATSAPP_API_URL?.trim() &&
      process.env.WHATSAPP_API_TOKEN?.trim() &&
      process.env.WHATSAPP_FROM?.trim()
  );
}

/** Digits only; Indian 10-digit numbers get 91 prefix. */
export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export async function sendWhatsAppText(options: {
  to: string;
  text: string;
}): Promise<boolean> {
  if (!isWhatsAppConfigured()) return false;

  const to = normalizePhone(options.to);
  const text = options.text?.trim();
  if (!to || !text) {
    console.warn('[WhatsApp] Skip send: missing phone or text');
    return false;
  }

  const url = process.env.WHATSAPP_API_URL!.trim();
  const token = process.env.WHATSAPP_API_TOKEN!.trim();
  const from =
    normalizePhone(process.env.WHATSAPP_FROM) ||
    process.env.WHATSAPP_FROM!.replace(/\D/g, '');

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        messageType: 'text',
        requestType: 'POST',
        token,
        from,
        to,
        text,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status === false || data.success === false || data.status === 'error') {
      console.error('[WhatsApp] Send failed:', data.message || data.error || res.status);
      return false;
    }
    console.log('[WhatsApp] Sent to', to);
    return true;
  } catch (error) {
    console.error('[WhatsApp] Send error:', error);
    return false;
  }
}
