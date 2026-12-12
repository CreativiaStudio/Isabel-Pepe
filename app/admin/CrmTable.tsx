'use client';

import React, { useMemo, useState } from 'react';
import {
  Users,
  Search,
  MessageSquare,
  Phone,
  Crown,
  ShoppingBag,
  Mail,
  UserRound,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import type { CustomerDossierTarget } from './CustomerDossierDrawer';

interface CrmTableProps {
  customers: any[];
  crmContacts?: any[];
  carts?: any[];
  orders?: any[];
  newsletterSubscribers?: any[];
  identities?: any[];
  onOpenCustomerDossier?: (target: CustomerDossierTarget) => void;
}

interface UnifiedContact {
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string;
  visitorId: string | null;
  tags: string[];
  marketingConsent: boolean;
  source: string;
  campaignName: string | null;
  ordersCount: number;
  ltv: number;
  latestCart: any | null;
  lastActivityAt: string | null;
}

function parseTagList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean);
    } catch {
      return raw.split(',').map((t) => t.trim()).filter(Boolean);
    }
  }
  return [];
}

export default function CrmTable({
  customers = [],
  crmContacts = [],
  carts = [],
  orders = [],
  newsletterSubscribers = [],
  identities = [],
  onOpenCustomerDossier,
}: CrmTableProps) {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<
    'all' | 'abandoned' | 'privilege' | 'with_orders' | 'marketing_ok'
  >('all');

  const formatPrice = (num: number) =>
    new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(num || 0);

  const formatDate = (dateString?: string | null) => {
    if (!dateString) return '—';
    try {
      return new Intl.DateTimeFormat('it-IT', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Rome',
      }).format(new Date(dateString));
    } catch {
      return dateString;
    }
  };

  const unifiedContacts = useMemo<UnifiedContact[]>(() => {
    const map = new Map<string, UnifiedContact>();

    const ensure = (emailRaw?: string | null): UnifiedContact | null => {
      const email = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : '';
      if (!email || !email.includes('@')) return null;
      let existing = map.get(email);
      if (!existing) {
        existing = {
          email,
          firstName: '',
          lastName: '',
          fullName: '',
          phone: '',
          visitorId: null,
          tags: [],
          marketingConsent: false,
          source: 'Sito Web',
          campaignName: null,
          ordersCount: 0,
          ltv: 0,
          latestCart: null,
          lastActivityAt: null,
        };
        map.set(email, existing);
      }
      return existing;
    };

    const bumpActivity = (c: UnifiedContact, dt?: string | null) => {
      if (!dt) return;
      if (!c.lastActivityAt || new Date(dt) > new Date(c.lastActivityAt)) {
        c.lastActivityAt = dt;
      }
    };

    const mergeTags = (c: UnifiedContact, raw: unknown) => {
      c.tags = Array.from(new Set([...c.tags, ...parseTagList(raw)]));
    };

    for (const crm of crmContacts || []) {
      const c = ensure(crm.email);
      if (!c) continue;
      if (crm.first_name) c.firstName = crm.first_name;
      if (crm.last_name) c.lastName = crm.last_name;
      if (crm.phone) c.phone = crm.phone;
      if (crm.visitor_id) c.visitorId = crm.visitor_id;
      if (crm.marketing_consent) c.marketingConsent = true;
      mergeTags(c, crm.tags);
      if (crm.status === 'abandoned_cart') c.source = 'Carrello Checkout';
      bumpActivity(c, crm.updated_at || crm.last_synced_at || crm.created_at);
    }

    for (const cust of customers || []) {
      const c = ensure(cust.email);
      if (!c) continue;
      if (cust.first_name && !c.firstName) c.firstName = cust.first_name;
      if (cust.last_name && !c.lastName) c.lastName = cust.last_name;
      if (cust.phone && !c.phone) c.phone = cust.phone;
      mergeTags(c, cust.tags);
      if (cust.acquisition_source) c.source = cust.acquisition_source;
      if (cust.campaign_name) c.campaignName = cust.campaign_name;
      c.ordersCount = Math.max(c.ordersCount, Number(cust.orders_count || 0));
      c.ltv = Math.max(c.ltv, Number(cust.total_spent || 0));
      bumpActivity(c, cust.last_purchase_date || cust.created_at);
    }

    for (const cart of carts || []) {
      const c = ensure(cart.email);
      if (!c) continue;
      if (cart.phone && !c.phone) c.phone = cart.phone;
      if (cart.visitor_id && !c.visitorId) c.visitorId = cart.visitor_id;
      if (cart.marketing_consent) c.marketingConsent = true;
      if (
        !c.latestCart ||
        new Date(cart.last_active_at || cart.created_at) >
          new Date(c.latestCart.last_active_at || c.latestCart.created_at)
      ) {
        c.latestCart = cart;
      }
      if (c.source === 'Sito Web') c.source = 'Carrello Abbandonato';
      bumpActivity(c, cart.last_active_at || cart.updated_at || cart.created_at);
    }

    for (const ord of orders || []) {
      const c = ensure(ord.customer_email);
      if (!c) continue;
      if (ord.customer_name && !c.firstName) {
        const parts = String(ord.customer_name).trim().split(/\s+/);
        c.firstName = parts[0] || '';
        c.lastName = parts.slice(1).join(' ');
      }
      c.ordersCount += 1;
      c.ltv += Number(ord.amount_total || 0);
      c.source = 'Ordine Completato';
      bumpActivity(c, ord.created_at);
    }

    for (const sub of newsletterSubscribers || []) {
      const c = ensure(sub.email);
      if (!c) continue;
      if (sub.first_name && !c.firstName) c.firstName = sub.first_name;
      if (sub.last_name && !c.lastName) c.lastName = sub.last_name;
      if (sub.phone && !c.phone) c.phone = sub.phone;
      if (sub.visitor_id && !c.visitorId) c.visitorId = sub.visitor_id;
      if (sub.is_active) c.marketingConsent = true;
      mergeTags(c, ['privilege-club', 'newsletter']);
      if (c.source === 'Sito Web') c.source = sub.utm_source || sub.source || 'Privilege Club';
      if (sub.utm_campaign && !c.campaignName) c.campaignName = sub.utm_campaign;
      bumpActivity(c, sub.updated_at || sub.created_at);
    }

    for (const vid of identities || []) {
      const c = ensure(vid.email);
      if (!c) continue;
      if (vid.visitor_id && !c.visitorId) c.visitorId = vid.visitor_id;
      if (vid.name && !c.firstName) {
        const parts = String(vid.name).trim().split(/\s+/);
        c.firstName = parts[0] || '';
        c.lastName = parts.slice(1).join(' ');
      }
      if (vid.phone && !c.phone) c.phone = vid.phone;
      bumpActivity(c, vid.updated_at || vid.created_at);
    }

    const list = Array.from(map.values()).map((c) => ({
      ...c,
      fullName: [c.firstName, c.lastName].filter(Boolean).join(' ').trim(),
    }));

    list.sort((a, b) => {
      const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      return tb - ta;
    });

    return list;
  }, [customers, crmContacts, carts, orders, newsletterSubscribers, identities]);

  const isPrivilegeMember = (c: UnifiedContact) =>
    c.tags.some((t) =>
      ['club privé', 'club prive', 'privilege-club', 'privilege club', 'vip-club'].includes(
        t.toLowerCase().trim()
      )
    );

  const counts = useMemo(
    () => ({
      all: unifiedContacts.length,
      abandoned: unifiedContacts.filter(
        (c) =>
          c.latestCart &&
          (c.latestCart.status === 'abandoned' || c.latestCart.status === 'recovery_sent')
      ).length,
      privilege: unifiedContacts.filter(isPrivilegeMember).length,
      with_orders: unifiedContacts.filter((c) => c.ordersCount > 0).length,
      marketing_ok: unifiedContacts.filter((c) => c.marketingConsent).length,
    }),
    [unifiedContacts]
  );

  const filtered = useMemo(() => {
    return unifiedContacts.filter((c) => {
      if (search.trim()) {
        const term = search.trim().toLowerCase();
        const hay = `${c.fullName} ${c.email} ${c.phone} ${c.tags.join(' ')} ${c.source}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      if (
        filterType === 'abandoned' &&
        !(
          c.latestCart &&
          (c.latestCart.status === 'abandoned' || c.latestCart.status === 'recovery_sent')
        )
      ) {
        return false;
      }
      if (filterType === 'privilege' && !isPrivilegeMember(c)) return false;
      if (filterType === 'with_orders' && c.ordersCount <= 0) return false;
      if (filterType === 'marketing_ok' && !c.marketingConsent) return false;
      return true;
    });
  }, [unifiedContacts, search, filterType]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="p-2 bg-[#FAF4F2] text-[#C0A09A] rounded-md border border-[#C0A09A]/20">
              <Users className="w-5 h-5 text-[#C0A09A]" />
            </div>
            <h1 className="text-3xl font-serif tracking-widest text-[#1A1A1A]">
              Rubrica Clienti &amp; Lead (CRM 360°)
            </h1>
          </div>
          <p className="text-xs font-sans text-gray-500 tracking-wider">
            Clicca su un cliente per aprire la Scheda 360° con gioielli visitati, carrelli, stato email e cronologia movimenti.
          </p>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Cerca nome, email o tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-md font-sans text-xs focus:outline-none focus:border-[#C0A09A] w-full md:w-64"
          />
        </div>
      </header>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-3 rounded-xl border border-gray-100 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterType('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-sans font-medium transition-colors cursor-pointer ${
              filterType === 'all'
                ? 'bg-[#1A1A1A] text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Tutti ({counts.all})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('abandoned')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-sans font-semibold transition-colors cursor-pointer ${
              filterType === 'abandoned'
                ? 'bg-amber-50 text-amber-800 border border-amber-300'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Carrelli Abbandonati ({counts.abandoned})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('privilege')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-sans font-semibold transition-colors cursor-pointer ${
              filterType === 'privilege'
                ? 'bg-[#FAF4F2] text-[#8A5E58] border border-[#C0A09A]'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Crown className="w-3.5 h-3.5 text-[#C0A09A]" />
            Club Privé ({counts.privilege})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('with_orders')}
            className={`px-3 py-1.5 rounded-lg text-xs font-sans font-medium transition-colors cursor-pointer ${
              filterType === 'with_orders'
                ? 'bg-gray-900 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Con Ordini ({counts.with_orders})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('marketing_ok')}
            className={`px-3 py-1.5 rounded-lg text-xs font-sans font-medium transition-colors cursor-pointer ${
              filterType === 'marketing_ok'
                ? 'bg-emerald-700 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Consenso Marketing OK ({counts.marketing_ok})
          </button>
        </div>

        <div className="text-[11px] text-gray-400 font-sans">
          Mostrando {filtered.length} di {counts.all} contatti
        </div>
      </div>

      {/* Unified Contacts Table */}
      <div className="bg-white border border-gray-100 shadow-sm rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <Users className="w-12 h-12 text-gray-200 mb-4" />
            <p className="font-sans text-sm text-gray-500 uppercase tracking-widest">
              Nessun cliente trovato
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-sans text-xs">
              <thead className="bg-gray-50 text-[10px] uppercase tracking-[0.2em] text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-6 py-4 font-medium">Cliente / Contatto</th>
                  <th className="px-5 py-4 font-medium">Stato Percorso &amp; Carrello</th>
                  <th className="px-5 py-4 font-medium">Consenso &amp; Tag</th>
                  <th className="px-5 py-4 font-medium">Ultimo Movimento</th>
                  <th className="px-5 py-4 font-medium text-right">LTV / Valore</th>
                  <th className="px-6 py-4 font-medium text-right">Scheda</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((c) => {
                  const initials = c.fullName
                    ? c.fullName
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((p) => p[0])
                        .join('')
                        .toUpperCase()
                    : c.email.slice(0, 2).toUpperCase();

                  const openTarget: CustomerDossierTarget = {
                    email: c.email,
                    visitorId: c.visitorId,
                    name: c.fullName || c.email,
                  };

                  return (
                    <tr
                      key={c.email}
                      onClick={() => onOpenCustomerDossier?.(openTarget)}
                      className="hover:bg-[#FAF8F6] transition-colors cursor-pointer"
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <span className="w-9 h-9 rounded-full bg-[#4A282D] text-white font-serif text-xs flex items-center justify-center shrink-0">
                            {initials}
                          </span>
                          <div>
                            <div className="font-semibold text-gray-900 text-sm">
                              {c.fullName || c.email}
                            </div>
                            <div className="text-xs text-gray-500">{c.email}</div>
                            {c.phone && (
                              <div className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5 font-mono">
                                <Phone className="w-3 h-3 text-gray-400" /> {c.phone}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-4">
                        <div className="space-y-1">
                          <span className="inline-block uppercase tracking-wider bg-gray-100 text-gray-700 px-2 py-0.5 rounded-sm text-[10px] font-medium">
                            {c.source}
                          </span>
                          {c.latestCart && (
                            <div>
                              {c.latestCart.status === 'recovery_sent' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                  <CheckCircle2 className="w-3 h-3" /> Email Recupero Inviata
                                </span>
                              ) : c.latestCart.status === 'abandoned' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                  <Clock className="w-3 h-3" /> Carrello{' '}
                                  {formatPrice(c.latestCart.total_amount)} (7h)
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-5 py-4">
                        <div className="flex flex-wrap gap-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] uppercase font-semibold border ${
                              c.marketingConsent
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-gray-100 text-gray-500 border-gray-200'
                            }`}
                          >
                            {c.marketingConsent ? 'Marketing OK' : 'Solo Essenziali'}
                          </span>
                          {c.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-full text-[9px] bg-[#FAF4F2] text-[#8A5E58] border border-[#C0A09A]/30 font-medium"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="px-5 py-4 text-gray-600 text-xs whitespace-nowrap">
                        {formatDate(c.lastActivityAt)}
                      </td>

                      <td className="px-5 py-4 text-right whitespace-nowrap">
                        <div className="font-serif text-base text-[#1A1A1A] font-semibold">
                          {c.ltv > 0
                            ? formatPrice(c.ltv)
                            : c.latestCart
                            ? formatPrice(c.latestCart.total_amount)
                            : '€ 0,00'}
                        </div>
                        <div className="text-[10px] text-gray-400">
                          {c.ordersCount > 0
                            ? `${c.ordersCount} ordini`
                            : c.latestCart
                            ? 'Potenziale carrello'
                            : 'Lead'}
                        </div>
                      </td>

                      <td
                        className="px-6 py-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenCustomerDossier?.(openTarget)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#FAF3F0] hover:bg-[#4A282D] text-[#4A282D] hover:text-white border border-[#C8969A] text-[10px] font-semibold uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            <UserRound className="w-3.5 h-3.5" /> Scheda Cliente
                          </button>
                          <a
                            href={`mailto:${c.email}`}
                            className="p-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-600"
                            title="Invia Email"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </a>
                          {c.phone && (
                            <a
                              href={`https://wa.me/${c.phone.replace(/[^0-9]/g, '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white"
                              title="Contatta su WhatsApp"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
