const TRUSTED_MEDIA_HOSTS = new Set<string>([
  'pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev',
  'www.isabelpepe.com',
  'isabelpepe.com',
]);

function getConfiguredR2Host(): string | null {
  try {
    const raw = (process.env.R2_PUBLIC_URL || '').trim();
    if (!raw) return null;
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Validates that an image/media URL uses HTTPS and belongs to our trusted R2/brand host.
 * Rejects javascript:, data:, http:, and arbitrary third-party hosts.
 */
export function isTrustedMediaUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return /^\/[^\r\n\0"<>]+$/.test(trimmed);
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (TRUSTED_MEDIA_HOSTS.has(host)) return true;
    const configured = getConfiguredR2Host();
    if (configured && host === configured) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Validates a relative site path (e.g. "/shop?category=anelli").
 * Prevents protocol-relative ("//evil.com"), javascript:, external URLs, and header/CRLF injection.
 */
export function isSafeRelativePath(raw?: string | null, maxLength = 2000): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return false;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return false;
  }
  if (/[\r\n\0]/.test(trimmed)) return false;
  return true;
}

export function sanitizeRelativePath(raw?: string | null, fallback = '/'): string {
  return isSafeRelativePath(raw) ? raw!.trim() : fallback;
}
