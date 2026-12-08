import { supabaseAdmin } from '@/lib/supabase';
import { createClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import DashboardClientWrapper from './DashboardClientWrapper';
import { Package } from 'lucide-react';
import { EMAIL_TELEMETRY_EVENT_NAMES } from '@/lib/email-telemetry-shared';
import { isAdminEmail } from '@/lib/auth-guard';

export const revalidate = 0; // Evita la cache, mostra sempre i dati in tempo reale

export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  // PROTEZIONE SERVER-SIDE ATTIVA: Accesso consentito solo agli amministratori autorizzati
  const supabaseAuth = await createClient();
  const { data: { user } } = await supabaseAuth.auth.getUser();
  if (!user || !isAdminEmail(user.email)) {
    redirect('/login?redirect=/admin');
  }

  const resolvedParams = await searchParams;
  const editId = resolvedParams.edit;

  // Peschiamo i dati dal database con fallback in caso di Supabase in pausa/offline
  let products: any[] = [];
  let orders: any[] = [];
  let customers: any[] = [];
  let crmContacts: any[] = [];
  let carts: any[] = [];
  let recoveryEmailEvents: any[] = [];
  let consents: any[] = [];
  let pageViews: any[] = [];
  let dailyAnalytics: any[] = [];
  let identities: any[] = [];
  let newsletterSubscribers: any[] = [];
  let supportMessages: any[] = [];
  let totalViews = 0;

  try {
    const { data: p } = await supabaseAdmin
      .from('products')
      .select('*')
      .order('created_at', { ascending: false });
    products = p || [];

    const { data: o } = await supabaseAdmin
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });
    orders = o || [];

    const { data: c } = await supabaseAdmin
      .from('customers')
      .select('*')
      .order('last_purchase_date', { ascending: false, nullsFirst: false });
    customers = c || [];

    const { data: crmRows } = await supabaseAdmin
      .from('crm_contacts')
      .select('*')
      .order('updated_at', { ascending: false });
    crmContacts = crmRows || [];

    const { data: ca } = await supabaseAdmin
      .from('abandoned_carts')
      .select('*')
      .order('created_at', { ascending: false });
    carts = ca || [];

    const { data: recEvents } = await supabaseAdmin
      .from('analytics_events')
      .select('id, session_id, visitor_id, event_name, path, coupon_code, order_id, event_data, created_at')
      .in('event_name', [...EMAIL_TELEMETRY_EVENT_NAMES])
      .order('created_at', { ascending: false })
      .limit(500);
    recoveryEmailEvents = recEvents || [];

    const { data: cs } = await supabaseAdmin
      .from('cookie_consents')
      .select('*')
      .order('created_at', { ascending: false });
    consents = cs || [];

    const { data: da } = await supabaseAdmin
      .from('daily_analytics')
      .select('*')
      .order('date', { ascending: false })
      .limit(365);
    dailyAnalytics = da || [];

    const { data: idData } = await supabaseAdmin
      .from('visitor_identities')
      .select('*');
    identities = idData || [];

    const { data: subs } = await supabaseAdmin
      .from('newsletter_subscribers')
      .select('*')
      .order('created_at', { ascending: false });
    newsletterSubscribers = subs || [];

    const { data: msgs } = await supabaseAdmin
      .from('support_messages')
      .select('*')
      .order('created_at', { ascending: false });
    supportMessages = msgs || [];

    const { data: pv, count } = await supabaseAdmin
      .from('page_views')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .limit(10000);
    
    pageViews = pv || [];
    totalViews = count || pageViews.length || 0;
  } catch (err) {
    console.error('Supabase query error (project might be paused):', err);
  }

  const activeCartsCount = carts.filter(c => c.status === 'abandoned').length || 0;
  
  const today = new Date();
  today.setHours(0,0,0,0);
  const todaySales = orders.filter(o => new Date(o.created_at) >= today).reduce((acc, o) => acc + (o.amount_total || 0), 0) || 0;

  const stats = {
    totalViews: totalViews || 0,
    activeCarts: activeCartsCount,
    todaySales: todaySales
  };

  return (
    <div className="h-screen bg-[#FAFAFA] flex font-sans overflow-hidden">
      <DashboardClientWrapper 
        products={products || []} 
        orders={orders || []} 
        customers={customers || []}
        crmContacts={crmContacts || []}
        carts={carts || []}
        recoveryEmailEvents={recoveryEmailEvents || []}
        consents={consents || []}
        pageViews={pageViews || []}
        dailyAnalytics={dailyAnalytics || []}
        identities={identities || []}
        newsletterSubscribers={newsletterSubscribers || []}
        supportMessages={supportMessages || []}
        stats={stats}
        initialEditId={editId} 
      />
    </div>
  );
}
