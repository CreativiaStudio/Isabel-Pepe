import { supabaseAdmin } from '@/lib/supabase';
import { isBotOrTestLead, shouldIgnoreTracking } from '@/lib/bot-filter';
import { ClientTelemetry } from '@/types/analytics';

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedInternalVids = new Set<string>();
let cacheExpiresAt = 0;

/**
 * Checks against `visitor_identities` (with a 5-minute TTL cache) whether a visitor ID
 * belongs to a founder/admin/internal device. Fails open on DB errors.
 */
export async function isInternalDatabaseVisitor(visitorId?: string | null): Promise<boolean> {
  if (!visitorId) return false;
  const cleanVid = visitorId.trim();
  if (!cleanVid) return false;

  const now = Date.now();
  if (now >= cacheExpiresAt) {
    try {
      const { data, error } = await supabaseAdmin
        .from('visitor_identities')
        .select('visitor_id')
        .in('role', ['founder', 'admin', 'internal']);

      if (!error && Array.isArray(data)) {
        cachedInternalVids = new Set(
          data
            .map((row: { visitor_id?: string | null }) => row.visitor_id?.trim())
            .filter((v): v is string => Boolean(v))
        );
        cacheExpiresAt = now + CACHE_TTL_MS;
      }
    } catch {
      return cachedInternalVids.has(cleanVid);
    }
  }

  return cachedInternalVids.has(cleanVid);
}

/**
 * Evaluates full server-side tracking/lead exclusion rules (headers, geo, bot leads, DB identities).
 */
export async function shouldIgnoreServerTracking(
  headers: Headers,
  options: {
    path?: string | null;
    visitorId?: string | null;
    clientTelemetry?: ClientTelemetry | null;
    email?: string | null;
    phone?: string | null;
  }
): Promise<{ ignore: boolean; reason?: string }> {
  if ((options.email || options.phone) && isBotOrTestLead(options.email, options.phone)) {
    return { ignore: true, reason: 'bot_or_test_lead' };
  }

  const userAgent = headers.get('user-agent') || '';
  const rawIp = headers.get('x-forwarded-for') || headers.get('x-real-ip') || '';
  const ip = rawIp.split(',')[0]?.trim() || '';
  const country = headers.get('x-vercel-ip-country') || headers.get('cf-ipcountry') || '';
  const city = headers.get('x-vercel-ip-city') || '';

  const baseResult = shouldIgnoreTracking({
    userAgent,
    ip,
    path: options.path,
    country,
    city,
    visitorId: options.visitorId,
    clientTelemetry: options.clientTelemetry,
  });

  if (baseResult.ignore) {
    return baseResult;
  }

  if (await isInternalDatabaseVisitor(options.visitorId)) {
    return { ignore: true, reason: 'internal_identity' };
  }

  return { ignore: false };
}
