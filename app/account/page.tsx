import type { Metadata } from 'next';
import { createClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import AccountClient from './AccountClient';
import { supabaseAdmin } from '@/lib/supabase';
import { isAdminUser } from '@/lib/auth-guard';

export const metadata: Metadata = {
  title: 'Il Mio Account | Isabel Pepe Atelier',
  description:
    "Accedi all'area riservata Isabel Pepe per visualizzare lo stato dei tuoi ordini, i dettagli di spedizione e le impostazioni del tuo account.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AccountPage() {
  const supabase = await createClient();

  // 1. Verifica se l'utente è loggato
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    redirect('/login');
  }

  // 2. Recupera profilo utente (solo colonne pubbliche)
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('id, first_name, last_name, phone, address, created_at')
    .eq('id', user.id)
    .maybeSingle();

  // 3. Recupera gli ordini reali dell'utente (escludendo note interne admin e stripe_session_id)
  const normalizedEmail = (user.email || '').trim().toLowerCase();
  const { data: orders } = normalizedEmail
    ? await supabaseAdmin
        .from('orders')
        .select('id, customer_email, customer_name, amount_total, status, shipping_address, items, created_at, tracking_code, shipped_at')
        .ilike('customer_email', normalizedEmail)
        .order('created_at', { ascending: false })
    : { data: [] };

  return (
    <AccountClient
      user={{ id: user.id, email: user.email }}
      isAdmin={isAdminUser(user)}
      initialProfile={profile || null}
      initialOrders={orders || []}
    />
  );
}
