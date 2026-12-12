'use server';

import { supabaseAdmin } from '@/lib/supabase';
import { revalidatePath } from 'next/cache';
import { sendShippingNotificationEmail } from '@/lib/email';
import { requireAdminSession } from '@/lib/auth-guard';

// Fetch orders with optional status filter
export async function getOrders(status?: string) {
  await requireAdminSession();
  let query = supabaseAdmin
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  const { data, error } = await query;
  if (error) {
    console.error('Error fetching orders:', error);
    return [];
  }
  return data || [];
}

const ALLOWED_ORDER_STATUSES = new Set([
  'pending',
  'paid',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
]);

// Update order status
export async function updateOrderStatus(id: string, status: string, trackingCode?: string) {
  await requireAdminSession();

  if (!id || typeof id !== 'string' || !id.trim()) {
    return { success: false, error: 'ID ordine non valido' };
  }
  const cleanStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (!ALLOWED_ORDER_STATUSES.has(cleanStatus)) {
    return { success: false, error: 'Stato ordine non valido' };
  }

  const updates: Record<string, unknown> = { status: cleanStatus };

  if (cleanStatus === 'shipped') {
    updates.shipped_at = new Date().toISOString();
  }
  if (trackingCode !== undefined) {
    const cleanTracking = typeof trackingCode === 'string' ? trackingCode.trim().slice(0, 80) : '';
    updates.tracking_code = cleanTracking || null;
  }

  // Fetch dell'ordine corrente se dobbiamo mandare l'email
  let currentOrder = null;
  if (cleanStatus === 'shipped') {
    const { data } = await supabaseAdmin.from('orders').select('*').eq('id', id.trim()).single();
    currentOrder = data;
  }

  const { error } = await supabaseAdmin
    .from('orders')
    .update(updates)
    .eq('id', id.trim());

  if (error) {
    console.error('Error updating order status:', error);
    return { success: false, error: 'Errore aggiornamento stato ordine' };
  }

  // Invia l'email di conferma se spedito
  const finalTracking = typeof updates.tracking_code === 'string' ? updates.tracking_code : currentOrder?.tracking_code;
  if (cleanStatus === 'shipped' && currentOrder && finalTracking) {
    sendShippingNotificationEmail({
      customerEmail: currentOrder.customer_email,
      customerName: currentOrder.customer_name,
      orderId: currentOrder.id,
      trackingCode: finalTracking,
      courierName: 'GLS Express 24/48h',
    }).catch(err => console.error('Error sending shipping email:', err));
  }

  revalidatePath('/admin');
  return { success: true };
}

// Get dashboard stats
export async function getDashboardStats() {
  await requireAdminSession();
  const { data: orders } = await supabaseAdmin.from('orders').select('*');
  const { data: products } = await supabaseAdmin.from('products').select('stock, is_active');

  const stats = {
    totalRevenue: 0,
    totalOrders: 0,
    pendingShipments: 0,
    activeProducts: 0,
  };

  if (orders) {
    stats.totalOrders = orders.length;
    stats.totalRevenue = orders.reduce((sum, o) => sum + Number(o.amount_total || 0), 0);
    stats.pendingShipments = orders.filter((o) => o.status === 'paid').length;
  }

  if (products) {
    stats.activeProducts = products.filter((p) => p.is_active !== false).length;
  }

  return stats;
}
