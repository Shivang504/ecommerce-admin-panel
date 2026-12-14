/**
 * Pingora WhatsApp public API client (platform / admin key).
 * Env: WHATSAPP_ENABLED, PINGORA_BASE_URL, PINGORA_API_KEY
 * Auth: Authorization: Bearer <PINGORA_API_KEY>
 * Spec: {PINGORA_BASE_URL}/openapi.json
 */

const DEFAULT_BASE = 'https://wa.nstackapp.com/api/public/v1';
/** Temporary hardcoded platform key — prefer PINGORA_API_KEY env in production. */
const HARDCODED_API_KEY = 'pk_live_X8VnC0-E108rUS9kIO8xzWHjDJY_aFoE';
const MAX_RETRIES = 4;

function baseUrl(): string {
  return (process.env.PINGORA_BASE_URL || DEFAULT_BASE).trim().replace(/\/$/, '');
}

function apiKey(): string | null {
  const key = process.env.PINGORA_API_KEY?.trim() || HARDCODED_API_KEY;
  return key || null;
}

export function isWhatsAppConfigured(): boolean {
  // Off only when explicitly disabled; hardcoded key keeps sends on for now.
  if (process.env.WHATSAPP_ENABLED === 'false') return false;
  return Boolean(apiKey());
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(res: Response, attempt: number): number {
  const header = res.headers.get('retry-after');
  if (header) {
    const sec = Number(header);
    if (Number.isFinite(sec) && sec >= 0) return Math.min(sec * 1000, 60_000);
  }
  // 1s, 2s, 4s, 8s (+ small jitter)
  return Math.min(1000 * 2 ** attempt + Math.floor(Math.random() * 250), 30_000);
}

async function pingoraFetch(
  path: string,
  init: RequestInit & { retryOn429?: boolean } = {}
): Promise<{ ok: boolean; status: number; data: any }> {
  const key = apiKey();
  if (!key) return { ok: false, status: 0, data: { error: 'missing_api_key' } };

  const { retryOn429 = true, ...rest } = init;
  const url = `${baseUrl()}${path.startsWith('/') ? path : `/${path}`}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        ...rest,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          ...(rest.headers || {}),
        },
        signal: rest.signal ?? AbortSignal.timeout(20_000),
      });

      if (res.status === 429 && retryOn429 && attempt < MAX_RETRIES) {
        const wait = retryAfterMs(res, attempt);
        console.warn(`[WhatsApp] 429 rate limit — retry in ${wait}ms (attempt ${attempt + 1})`);
        await sleep(wait);
        continue;
      }

      const data = await res.json().catch(() => ({}));
      const ok = res.ok && data?.ok !== false;
      return { ok, status: res.status, data };
    } catch (error) {
      if (attempt < MAX_RETRIES) {
        const wait = 1000 * 2 ** attempt;
        console.warn(`[WhatsApp] Network error — retry in ${wait}ms`, error);
        await sleep(wait);
        continue;
      }
      throw error;
    }
  }

  return { ok: false, status: 429, data: { error: 'rate_limited' } };
}

/** Workspace + channel status for this API key (no message sent). */
export async function getPingoraAccount(): Promise<{
  ok: boolean;
  connected?: boolean;
  mode?: string;
  phone?: string | null;
  name?: string;
  error?: string;
}> {
  if (!apiKey()) return { ok: false, error: 'missing_api_key' };
  try {
    const { ok, data, status } = await pingoraFetch('/account', { method: 'GET' });
    if (!ok) {
      return {
        ok: false,
        error: data?.error?.message || data?.error || `HTTP ${status}`,
      };
    }
    const channel = data?.data?.channel || {};
    return {
      ok: true,
      connected: Boolean(channel.connected),
      mode: channel.mode,
      phone: channel.phone ?? null,
      name: data?.data?.name,
    };
  } catch (error) {
    console.error('[WhatsApp] Account check failed:', error);
    return { ok: false, error: error instanceof Error ? error.message : 'account_error' };
  }
}

export async function sendWhatsAppText(options: {
  to: string;
  text: string;
  localMessageId?: string;
}): Promise<boolean> {
  if (!isWhatsAppConfigured()) return false;

  const phone = normalizePhone(options.to);
  const text = options.text?.trim();
  if (!phone || !text) {
    console.warn('[WhatsApp] Skip send: missing phone or text');
    return false;
  }

  try {
    const body: Record<string, string> = { phone, text };
    if (options.localMessageId) body.local_message_id = options.localMessageId;

    const { ok, data, status } = await pingoraFetch('/messages/text', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    if (!ok) {
      const msg = data?.error?.message || data?.error || data?.message || status;
      console.error('[WhatsApp] Send failed:', msg);
      return false;
    }

    console.log('[WhatsApp] Sent to', phone);
    return true;
  } catch (error) {
    console.error('[WhatsApp] Send error:', error);
    return false;
  }
}

/** Preferred path for cold numbers — Pingora /messages/template. */
export async function sendWhatsAppTemplate(options: {
  to: string;
  templateName: string;
  language?: string;
  params: string[];
  localMessageId?: string;
  recipientName?: string;
  broadcastName?: string;
}): Promise<boolean> {
  if (!isWhatsAppConfigured()) return false;

  const phone = normalizePhone(options.to);
  if (!phone || !options.templateName?.trim()) {
    console.warn('[WhatsApp] Skip template: missing phone or template name');
    return false;
  }

  try {
    const recipient: Record<string, unknown> = {
      phone,
      params: options.params.map((p) => String(p ?? '')),
    };
    if (options.recipientName) recipient.name = options.recipientName;
    if (options.localMessageId) recipient.local_message_id = options.localMessageId;

    const body: Record<string, unknown> = {
      template_name: options.templateName.trim(),
      language: options.language || 'en',
      recipients: [recipient],
    };
    if (options.broadcastName) body.broadcast_name = options.broadcastName;

    const { ok, data, status } = await pingoraFetch('/messages/template', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    const result = data?.data?.results?.[0];
    if (!ok || result?.ok === false) {
      const msg =
        result?.error?.message ||
        result?.error ||
        data?.error?.message ||
        data?.error ||
        data?.message ||
        status;
      console.error('[WhatsApp] Template send failed:', options.templateName, msg);
      return false;
    }

    console.log('[WhatsApp] Template', options.templateName, 'sent to', phone);
    return true;
  } catch (error) {
    console.error('[WhatsApp] Template send error:', error);
    return false;
  }
}
