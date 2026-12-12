-- =============================================================================
-- Migration 003: Security Hardening (RLS, Grants, Functions, Stock/RateLimit RPCs)
-- Safe, idempotent, zero-downtime migration for Isabel Pepe production DB
-- =============================================================================

-- 1. Explicitly ensure Row Level Security is enabled on all public tables
ALTER TABLE IF EXISTS public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.crm_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.abandoned_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.cookie_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.analytics_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.daily_analytics ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.visitor_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.jarvis_tasks ENABLE ROW LEVEL SECURITY;

-- 2. Remove open public INSERT policy on support_messages (/api/contact uses service_role)
DROP POLICY IF EXISTS "Public can insert support messages" ON public.support_messages;

-- 3. Restrict public product reads strictly to active catalog items
DROP POLICY IF EXISTS "Public profiles are viewable by everyone." ON public.products;
DROP POLICY IF EXISTS "Public can view active products" ON public.products;
CREATE POLICY "Public can view active products"
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

-- 4. Tighten profiles policies (restrict to authenticated role + explicit WITH CHECK)
DROP POLICY IF EXISTS "Utenti possono vedere il proprio profilo" ON public.profiles;
CREATE POLICY "Utenti possono vedere il proprio profilo"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Utenti possono aggiornare il proprio profilo" ON public.profiles;
CREATE POLICY "Utenti possono aggiornare il proprio profilo"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 5. Principle of Least Privilege: revoke broad GRANT ALL from anon/authenticated
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT SELECT ON public.products TO anon, authenticated;
GRANT SELECT, UPDATE (first_name, last_name, phone, address) ON public.profiles TO authenticated;

-- 6. Fix mutable search_path on trigger functions (guarded for idempotent environments)
DO $$
BEGIN
  IF to_regprocedure('public.handle_new_user()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.handle_new_user() SET search_path = public, pg_catalog';
  END IF;
  IF to_regprocedure('public.update_updated_at_column()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.update_updated_at_column() SET search_path = public, pg_catalog';
  END IF;
END $$;

-- 7. Populate app_metadata.role = 'admin' on confirmed administrator accounts
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
WHERE lower(email) IN (
  'sviluppo@creativiastudio.com',
  'info@isabelpepe.com',
  'mario@isabelpepe.com',
  'mariopepe9@hotmail.it'
);

-- 8. Harden coupons table: add optional usage/min-order controls & deactivate test coupons
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS max_uses integer,
  ADD COLUMN IF NOT EXISTS used_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS min_order_amount numeric(10, 2);

UPDATE public.coupons
SET is_active = false
WHERE upper(code) IN ('REGALO20', 'MARIOVIP');

-- 9. Atomic stock decrement RPC (service_role only)
CREATE OR REPLACE FUNCTION public.decrement_product_stock(
  p_product_id uuid,
  p_quantity integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_new_stock integer;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN NULL;
  END IF;

  UPDATE public.products
  SET stock = GREATEST(0, COALESCE(stock, 0) - p_quantity)
  WHERE id = p_product_id
  RETURNING stock INTO v_new_stock;

  RETURN v_new_stock;
END;
$$;

REVOKE ALL ON FUNCTION public.decrement_product_stock(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_product_stock(uuid, integer) TO service_role;

-- 10. Atomic coupon usage increment RPC (service_role only)
CREATE OR REPLACE FUNCTION public.increment_coupon_usage(
  p_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  UPDATE public.coupons
  SET used_count = COALESCE(used_count, 0) + 1
  WHERE upper(code) = upper(p_code);
END;
$$;

REVOKE ALL ON FUNCTION public.increment_coupon_usage(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_coupon_usage(text) TO service_role;

-- 11. Distributed serverless rate-limiting table & atomic RPC (service_role only)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL DEFAULT 1,
  reset_at timestamptz NOT NULL
);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rate_limits TO service_role;

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON public.rate_limits (reset_at);

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, remaining integer, reset_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, p_window_seconds));
  v_count integer;
  v_reset timestamptz;
BEGIN
  -- Probabilistic lightweight pruning of stale keys (~2% of calls)
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limits WHERE rate_limits.reset_at < v_now;
  END IF;

  INSERT INTO public.rate_limits AS rl (key, count, reset_at)
  VALUES (p_key, 1, v_now + v_window)
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE WHEN rl.reset_at <= v_now THEN 1 ELSE rl.count + 1 END,
    reset_at = CASE WHEN rl.reset_at <= v_now THEN v_now + v_window ELSE rl.reset_at END
  RETURNING rl.count, rl.reset_at INTO v_count, v_reset;

  RETURN QUERY SELECT (v_count <= p_limit), GREATEST(0, p_limit - v_count), v_reset;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- 12. Restrict legacy public storage bucket limits without removing existing 7 objects
UPDATE storage.buckets
SET
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
WHERE id = 'product-images';
