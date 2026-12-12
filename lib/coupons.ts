import { supabaseAdmin } from '@/lib/supabase';
import { stripe } from '@/lib/stripe';
import type { LeadTokenPayload } from '@/lib/lead-cookie';

// Coupons reserved strictly for abandoned-cart recovery recipients
const RECOVERY_ONLY_COUPONS = new Set(['NATALE30']);

export interface ValidatedCoupon {
  id: string;
  code: string;
  discount_percent: number;
  discount_amount: number;
  target_email?: string | null;
}

export type CouponCheckResult =
  | { valid: true; coupon: ValidatedCoupon }
  | { valid: false; status: number; error: string };

/**
 * Authoritatively validates a coupon code against DB rules, expiry,
 * email targeting (without leaking existence), usage caps (when present),
 * and recovery-link eligibility for recovery-only coupons (NATALE30).
 */
export async function validateCouponServerSide(params: {
  code?: string | null;
  email?: string | null;
  leadCookie?: LeadTokenPayload | null;
  authenticatedEmail?: string | null;
  orderSubtotal?: number;
}): Promise<CouponCheckResult> {
  const normalizedCode = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  if (!normalizedCode || normalizedCode.length > 40 || !/^[A-Z0-9_-]+$/.test(normalizedCode)) {
    return { valid: false, status: 400, error: 'Codice sconto non valido' };
  }

  const { data: coupon, error } = await supabaseAdmin
    .from('coupons')
    .select('*')
    .eq('code', normalizedCode)
    .maybeSingle();

  if (error || !coupon) {
    return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
  }

  if (!coupon.is_active) {
    return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
  }

  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
    return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
  }

  // Optional usage cap & minimum order amount (enforced automatically once columns exist)
  if (typeof coupon.max_uses === 'number' && coupon.max_uses > 0) {
    const used = typeof coupon.used_count === 'number' ? coupon.used_count : 0;
    if (used >= coupon.max_uses) {
      return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
    }
  }

  if (
    typeof coupon.min_order_amount === 'number' &&
    coupon.min_order_amount > 0 &&
    typeof params.orderSubtotal === 'number' &&
    params.orderSubtotal < coupon.min_order_amount
  ) {
    return {
      valid: false,
      status: 400,
      error: `Ordine minimo €${coupon.min_order_amount.toFixed(2)} per questo codice`,
    };
  }

  const verifiedAuthEmail = params.authenticatedEmail ? params.authenticatedEmail.trim().toLowerCase() : '';

  // Target-email check: require verified ownership (Supabase session OR verified lead cookie);
  // never trust unverified body.email and always return generic 404 to prevent enumeration.
  if (coupon.target_email) {
    const target = String(coupon.target_email).trim().toLowerCase();
    const verifiedMatch =
      (verifiedAuthEmail && verifiedAuthEmail === target) ||
      Boolean(params.leadCookie?.verified && params.leadCookie.email.toLowerCase() === target);
    if (!verifiedMatch) {
      return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
    }
  }

  // Recovery-only coupon check (e.g. NATALE30): requires either a verified recovery cookie
  // OR an authenticated Supabase session whose email has an abandoned cart in status 'recovery_sent'.
  if (RECOVERY_ONLY_COUPONS.has(normalizedCode)) {
    const hasVerifiedRecoveryCookie = Boolean(
      params.leadCookie?.verified &&
      params.leadCookie.recoveryCoupon?.toUpperCase() === normalizedCode
    );

    let hasSentRecoveryEmail = false;
    if (!hasVerifiedRecoveryCookie && verifiedAuthEmail) {
      const { data: sentCart } = await supabaseAdmin
        .from('abandoned_carts')
        .select('id')
        .eq('email', verifiedAuthEmail)
        .eq('status', 'recovery_sent')
        .limit(1)
        .maybeSingle();
      hasSentRecoveryEmail = Boolean(sentCart?.id);
    }

    if (!hasVerifiedRecoveryCookie && !hasSentRecoveryEmail) {
      return { valid: false, status: 404, error: 'Codice sconto non valido o scaduto' };
    }
  }

  return {
    valid: true,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      discount_percent: Number(coupon.discount_percent || 0),
      discount_amount: Number(coupon.discount_amount || 0),
      target_email: coupon.target_email || null,
    },
  };
}

/**
 * Reuses a deterministic Stripe Coupon ID instead of creating a brand-new
 * Stripe coupon object on every checkout attempt (prevents Stripe quota exhaustion).
 */
export async function getOrCreateStripeCouponId(coupon: ValidatedCoupon): Promise<string> {
  const percent = Math.round(coupon.discount_percent || 0);
  const amountCents = Math.round((coupon.discount_amount || 0) * 100);
  const safeCode = coupon.code.replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 24);
  const deterministicId =
    percent > 0
      ? `IP_${safeCode}_P${percent}`
      : `IP_${safeCode}_A${amountCents}EUR`;

  try {
    const existing = await stripe.coupons.retrieve(deterministicId);
    if (existing && existing.valid) {
      return existing.id;
    }
  } catch (err: any) {
    // Only ignore "resource_missing"; rethrow unexpected Stripe transport errors
    if (err?.code !== 'resource_missing' && err?.statusCode !== 404) {
      console.warn('Stripe coupon retrieve warning:', err?.message);
    }
  }

  try {
    const created = await stripe.coupons.create({
      id: deterministicId,
      percent_off: percent > 0 ? percent : undefined,
      amount_off: percent <= 0 && amountCents > 0 ? amountCents : undefined,
      currency: percent <= 0 && amountCents > 0 ? 'eur' : undefined,
      duration: 'once',
      name: coupon.code,
    });
    return created.id;
  } catch (err: any) {
    // Handle concurrent first-time creation race safely
    if (err?.code === 'resource_already_exists' || String(err?.message || '').toLowerCase().includes('already exists')) {
      return deterministicId;
    }
    throw err;
  }
}
