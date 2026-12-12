import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';

export async function PUT(req: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
    }

    const body = await req.json();
    const cleanField = (val: unknown, maxLen: number): string | null => {
      if (val === undefined || val === null) return null;
      if (typeof val !== 'string') return null;
      const trimmed = val.trim();
      return trimmed ? trimmed.slice(0, maxLen) : null;
    };

    const firstName = cleanField(body?.firstName, 80);
    const lastName = cleanField(body?.lastName, 80);
    const phone = cleanField(body?.phone, 32);
    const address = cleanField(body?.address, 250);

    // 1. Aggiorna tabella profiles (solo campi validati)
    const { data: updatedProfile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .upsert({
        id: user.id,
        first_name: firstName,
        last_name: lastName,
        phone,
        address,
      })
      .select('id, first_name, last_name, phone, address, created_at')
      .single();

    if (profileError) {
      console.error('Error updating profile:', profileError);
      return NextResponse.json({ error: 'Impossibile aggiornare il profilo' }, { status: 500 });
    }

    // 2. Sincronizza anche la tabella customers se l'email esiste
    if (user.email) {
      await supabaseAdmin
        .from('customers')
        .update({
          first_name: firstName,
          last_name: lastName,
          phone,
        })
        .eq('email', user.email.toLowerCase().trim());
    }

    return NextResponse.json({ success: true, profile: updatedProfile });
  } catch (error) {
    console.error('Profile update error:', error);
    return NextResponse.json({ error: 'Errore interno del server' }, { status: 500 });
  }
}
