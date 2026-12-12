import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { isAdminUser } from '@/lib/auth-guard';

export const dynamic = 'force-dynamic';

/**
 * Returns only boolean auth/admin status for the currently authenticated session,
 * so client components never need hardcoded admin email lists.
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) {
      return NextResponse.json({ authenticated: false, isAdmin: false });
    }
    return NextResponse.json({
      authenticated: true,
      isAdmin: isAdminUser(user),
    });
  } catch {
    return NextResponse.json({ authenticated: false, isAdmin: false });
  }
}
