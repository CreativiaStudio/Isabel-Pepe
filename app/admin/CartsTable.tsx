'use client';

import React, { useMemo, useState } from 'react';
import {
  ShoppingCart,
  MessageSquare,
  Mail,
  XCircle,
  Clock,
  CheckCircle2,
  UserRound,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { markCartAsLost } from './actions_carts';
import { aggregateEmailTelemetry, type AggregatedEmailRecord } from '@/lib/email-telemetry-shared';

interface CartsTableProps {
  carts: any[];
  crmContacts?: any[];
  recoveryEmailEvents?: any[];
  onOpenCustomerDossier?: (target: {
    email?: string | null;
    visitorId?: string | null;
    name?: string | null;
  }) => void;
}

const HOUR_MS = 60 * 60 * 1000;

function nextHourlyCronTick(anchorMs: number, delayHours: number): number {
  const readyAt = anchorMs + delayHours * HOUR_MS;
  return Math.ceil(readyAt / HOUR_MS) * HOUR_MS;
}

function formatItalianDateTime(dateInput?: string | number | null): string {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Rome',
  }).format(d);
}

function formatItalianTime(dateInput?: string | number | null): string {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Rome',
  }).format(d);
}

export default function CartsTable({
  carts = [],
  crmContacts = [],
  recoveryEmailEvents = [],
  onOpenCustomerDossier,
}: CartsTableProps) {
  const [filter, setFilter] = useState<'all' | 'abandoned' | 'recovery_sent' | 'recovered' | 'lost'>('all');
  const [isUpdating, setIsUpdating] = useState(false);

  const crmByEmail = useMemo(() => {
    const map = new Map<string, any>();
    for (const c of crmContacts || []) {
      const em = typeof c?.email === 'string' ? c.email.trim().toLowerCase() : '';
      if (em) map.set(em, c);
    }
    return map;
  }, [crmContacts]);

  const emailTelemetryList = useMemo(
    () => aggregateEmailTelemetry(recoveryEmailEvents || []),
    [recoveryEmailEvents]
  );

  const telemetryByCartId = useMemo(() => {
    const map = new Map<string, AggregatedEmailRecord>();
    for (const item of emailTelemetryList) {
      if (item.cartId && !map.has(item.cartId)) {
        map.set(item.cartId, item);
      }
    }
    return map;
  }, [emailTelemetryList]);

  const telemetryByEmail = useMemo(() => {
    const map = new Map<string, AggregatedEmailRecord>();
    for (const item of emailTelemetryList) {
      if (item.email && item.emailType === 'abandoned_cart_7h' && !map.has(item.email)) {
        map.set(item.email, item);
      }
    }
    return map;
  }, [emailTelemetryList]);

  const formatPrice = (num: number) =>
    new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(num || 0);

  const counts = useMemo(() => {
    const res = {
      all: carts.length,
      abandoned: 0,
      recovery_sent: 0,
      recovered: 0,
      lost: 0,
    };
    for (const c of carts) {
      if (c.status === 'abandoned') res.abandoned++;
      else if (c.status === 'recovery_sent') res.recovery_sent++;
      else if (c.status === 'recovered') res.recovered++;
      else if (c.status === 'lost') res.lost++;
    }
    return res;
  }, [carts]);

  const filtered = useMemo(() => {
    if (filter === 'all') return carts;
    return carts.filter((c) => c.status === filter);
  }, [carts, filter]);

  const handleMarkLost = async (id: string) => {
    if (confirm('Sei sicuro di voler contrassegnare questo carrello come perso?')) {
      setIsUpdating(true);
      await markCartAsLost(id);
      setIsUpdating(false);
    }
  };

  const potentialRevenue = carts
    .filter((c) => c.status === 'abandoned' || c.status === 'recovery_sent')
    .reduce((sum, c) => sum + Number(c.total_amount || 0), 0);

  const recoveredRevenue = carts
    .filter((c) => c.status === 'recovered')
    .reduce((sum, c) => sum + Number(c.total_amount || 0), 0);

  const renderAutomationStatus = (cart: any) => {
    const emailLower = (cart.email || '').trim().toLowerCase();
    const recTelemetry =
      telemetryByCartId.get(String(cart.id)) || telemetryByEmail.get(emailLower) || null;

    if (cart.status === 'recovery_sent') {
      const sentAt = recTelemetry?.sentAt || cart.updated_at;
      const resendId = recTelemetry?.resendId;
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <CheckCircle2 className="w-3 h-3" /> Email Inviata
            </span>
            {recTelemetry?.status === 'delivered' && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-100 text-emerald-800">
                ✅ Consegnata
              </span>
            )}
            {recTelemetry?.status === 'bounced' && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-red-50 text-red-700 border border-red-200">
                ⚠️ Bounce
              </span>
            )}
            {recTelemetry?.status === 'complained' && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-red-50 text-red-700 border border-red-200">
                🚫 Spam
              </span>
            )}
            {recTelemetry?.openedAt && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-[#FAF3F0] text-[#4A282D] border border-[#C8969A]">
                👁️ Aperta{recTelemetry.openCount > 1 ? ` (${recTelemetry.openCount}×)` : ''}
              </span>
            )}
            {recTelemetry?.clickedAt && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                🖱️ Cliccata{recTelemetry.clickCount > 1 ? ` (${recTelemetry.clickCount}×)` : ''}
              </span>
            )}
            {recTelemetry?.landedAt && (
              <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                🎯 Tornata sul sito
              </span>
            )}
          </div>
          <div className="text-[11px] text-gray-700 font-medium">
            Inviata: {formatItalianDateTime(sentAt)}
          </div>
          <div className="text-[10px] text-[#8A5E58] font-mono">
            Coupon: NATALE30 (-30%){resendId ? ` · ID ${String(resendId).slice(0, 8)}` : ''}
          </div>
        </div>
      );
    }

    if (cart.status === 'recovered') {
      return (
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
            <Sparkles className="w-3 h-3" /> Recuperato (Ordine)
          </span>
          <div className="text-[11px] text-gray-500">
            Aggiornato: {formatItalianDateTime(cart.updated_at)}
          </div>
        </div>
      );
    }

    if (cart.status === 'lost') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
          Segnato Perso
        </span>
      );
    }

    if (cart.marketing_consent !== true) {
      return (
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
            <ShieldAlert className="w-3 h-3 text-gray-500" /> Solo Contatto (No GDPR Email)
          </span>
          <div className="text-[10px] text-gray-400">
            Invio automatico sospeso (consenso marketing assente)
          </div>
        </div>
      );
    }

    const anchorMs = new Date(cart.last_active_at || cart.created_at).getTime();
    const sync2hTick = nextHourlyCronTick(anchorMs, 2);
    const email7hTick = nextHourlyCronTick(anchorMs, 7);
    const nowMs = Date.now();

    return (
      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
          <Clock className="w-3 h-3" /> In attesa di invio 7h
        </span>
        <div className="text-[11px] text-gray-600">
          {cart.crm_synced ? (
            <span className="text-emerald-700 font-medium">
              ✓ Sync 2h CRM/Meta ({formatItalianTime(cart.crm_synced_at)})
            </span>
          ) : (
            <span>⏳ Sync 2h: ore {formatItalianTime(sync2hTick)}</span>
          )}
        </div>
        <div className="text-[11px] font-medium text-[#4A282D]">
          {nowMs >= email7hTick
            ? '⏳ Email NATALE30 in coda prossimo ciclo (:00)'
            : `✉️ Email NATALE30 prevista: ore ${formatItalianTime(email7hTick)}`}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-serif tracking-widest text-[#1A1A1A]">
            Carrelli Abbandonati &amp; Automazione 7h
          </h1>
          <p className="text-sm font-sans text-gray-500 tracking-wider mt-1">
            Monitora stato sync Meta 2h, invii automatici email NATALE30 dopo 7 ore e scheda movimenti cliente
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 font-medium">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Cron Recupero 7h Attivo (Ogni ora al :00)</span>
        </div>
      </header>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-amber-50/70 p-5 rounded-md border border-amber-200/70">
          <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-amber-700 mb-1.5 font-semibold">
            Potenziale da Recuperare
          </p>
          <p className="font-serif text-3xl text-amber-900">{formatPrice(potentialRevenue)}</p>
          <p className="text-[11px] text-amber-700/80 mt-1">
            {counts.abandoned + counts.recovery_sent} carrelli in lavorazione
          </p>
        </div>

        <div className="bg-[#FAF3F0] p-5 rounded-md border border-[#C8969A]/40">
          <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-[#8A5E58] mb-1.5 font-semibold">
            Email Recupero Inviate (7h)
          </p>
          <p className="font-serif text-3xl text-[#4A282D]">{counts.recovery_sent}</p>
          <p className="text-[11px] text-[#8A5E58] mt-1">Offerta NATALE30 (-30%)</p>
        </div>

        <div className="bg-emerald-50/70 p-5 rounded-md border border-emerald-200">
          <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-emerald-700 mb-1.5 font-semibold">
            Fatturato Recuperato
          </p>
          <p className="font-serif text-3xl text-emerald-800">{formatPrice(recoveredRevenue)}</p>
          <p className="text-[11px] text-emerald-700 mt-1">{counts.recovered} ordini conclusi</p>
        </div>

        <div className="bg-white p-5 rounded-md border border-gray-200">
          <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-gray-500 mb-1.5 font-semibold">
            In Attesa di Scatto 7h
          </p>
          <p className="font-serif text-3xl text-gray-900">{counts.abandoned}</p>
          <p className="text-[11px] text-gray-500 mt-1">Consegna email via Resend</p>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-3 rounded-md border border-gray-100 shadow-2xs">
        {(
          [
            { key: 'all', label: `Tutti (${counts.all})` },
            { key: 'abandoned', label: `In Attesa 7h (${counts.abandoned})` },
            { key: 'recovery_sent', label: `Email Inviata (${counts.recovery_sent})` },
            { key: 'recovered', label: `Recuperati (${counts.recovered})` },
            { key: 'lost', label: `Persi (${counts.lost})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-sans font-medium transition-colors cursor-pointer ${
              filter === tab.key
                ? 'bg-[#1A1A1A] text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Carts Table */}
      <div className="bg-white border border-gray-100 shadow-sm rounded-md overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <ShoppingCart className="w-12 h-12 text-gray-200 mb-4" />
            <p className="font-sans text-sm text-gray-500 uppercase tracking-widest">
              Nessun carrello trovato in questa vista
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-sans text-sm">
              <thead className="bg-gray-50 text-[10px] uppercase tracking-[0.2em] text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-5 py-4 font-medium">Cliente &amp; Consenso</th>
                  <th className="px-5 py-4 font-medium">Abbandono</th>
                  <th className="px-5 py-4 font-medium">Prodotti nel Carrello</th>
                  <th className="px-5 py-4 font-medium">Valore</th>
                  <th className="px-5 py-4 font-medium">Automazione &amp; Email 7h</th>
                  <th className="px-5 py-4 font-medium text-right">Azioni &amp; Scheda</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((cart) => {
                  const emailLower = (cart.email || '').trim().toLowerCase();
                  const crm = crmByEmail.get(emailLower);
                  const fullName = [crm?.first_name, crm?.last_name].filter(Boolean).join(' ').trim();

                  return (
                    <tr key={cart.id} className="hover:bg-gray-50/70 transition-colors align-top">
                      <td className="px-5 py-4">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCustomerDossier?.({
                              email: cart.email,
                              visitorId: cart.visitor_id || crm?.visitor_id || null,
                              name: fullName || cart.email,
                            })
                          }
                          className="text-left group cursor-pointer"
                        >
                          {fullName && (
                            <div className="font-semibold text-gray-900 group-hover:text-[#8A5E58] transition-colors">
                              {fullName}
                            </div>
                          )}
                          <div
                            className={`text-xs ${
                              fullName ? 'text-gray-600' : 'font-medium text-gray-900'
                            } group-hover:underline`}
                          >
                            {cart.email}
                          </div>
                        </button>
                        {cart.phone && (
                          <div className="text-xs text-gray-500 mt-0.5 font-mono">{cart.phone}</div>
                        )}
                        <div className="mt-2 flex flex-wrap gap-1">
                          <span
                            className={`px-2 py-0.5 text-[9px] uppercase tracking-wider rounded-full font-semibold ${
                              cart.marketing_consent
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {cart.marketing_consent ? 'GDPR Marketing OK' : 'No Marketing'}
                          </span>
                        </div>
                      </td>

                      <td className="px-5 py-4 text-gray-600 text-xs whitespace-nowrap">
                        <div className="font-medium text-gray-800">
                          {formatItalianDateTime(cart.last_active_at || cart.created_at)}
                        </div>
                        <div className="text-[10px] text-gray-400 mt-0.5">
                          Creato: {formatItalianDateTime(cart.created_at)}
                        </div>
                      </td>

                      <td className="px-5 py-4 text-xs text-gray-700">
                        <ul className="space-y-2">
                          {(cart.cart_items || []).map((item: any, i: number) => (
                            <li key={i} className="flex items-center gap-2.5">
                              {item.image &&
                                typeof item.image === 'string' &&
                                (/^https?:\/\//i.test(item.image) || item.image.startsWith('/')) && (
                                  <img
                                    src={item.image}
                                    alt={item.name || 'Gioiello'}
                                    className="w-10 h-12 object-cover rounded-sm border border-[#EADFD9] bg-[#FAF8F6] shrink-0"
                                  />
                                )}
                              <div>
                                <div className="font-medium text-gray-900">
                                  {item.quantity || 1}x {item.name}
                                </div>
                                {item.price !== undefined && (
                                  <div className="text-[11px] text-gray-500">
                                    {formatPrice(Number(item.price))}
                                  </div>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </td>

                      <td className="px-5 py-4 font-serif text-base whitespace-nowrap text-gray-900">
                        {formatPrice(Number(cart.total_amount || 0))}
                      </td>

                      <td className="px-5 py-4">{renderAutomationStatus(cart)}</td>

                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {onOpenCustomerDossier && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenCustomerDossier({
                                  email: cart.email,
                                  visitorId: cart.visitor_id || crm?.visitor_id || null,
                                  name: fullName || cart.email,
                                })
                              }
                              className="inline-flex items-center gap-1 bg-[#FAF3F0] hover:bg-[#4A282D] text-[#4A282D] hover:text-white border border-[#C8969A]/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider transition-colors rounded-sm cursor-pointer"
                            >
                              <UserRound className="w-3 h-3" /> Scheda Cliente
                            </button>
                          )}

                          {(cart.status === 'abandoned' || cart.status === 'recovery_sent') && (
                            <>
                              <a
                                href={`mailto:${cart.email}?subject=Hai dimenticato qualcosa nel carrello?&body=Ciao! Abbiamo notato che hai lasciato alcuni gioielli nel carrello. Hai bisogno di aiuto?`}
                                className="inline-flex items-center gap-1 bg-gray-100 hover:bg-gray-200 text-gray-700 px-2.5 py-1.5 text-[10px] uppercase tracking-wider transition-colors rounded-sm"
                              >
                                <Mail className="w-3 h-3" /> Email
                              </a>
                              {cart.phone && (
                                <a
                                  href={`https://wa.me/${cart.phone.replace(/[^0-9]/g, '')}?text=Ciao!%20Ti%20scrivo%20da%20Isabel%20Pepe.%20Ho%20visto%20che%20non%20hai%20completato%20il%20tuo%20ordine,%20posso%20aiutarti?`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 text-[10px] uppercase tracking-wider transition-colors rounded-sm"
                                >
                                  <MessageSquare className="w-3 h-3" /> WA
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => handleMarkLost(cart.id)}
                                disabled={isUpdating}
                                className="inline-flex items-center gap-1 text-gray-400 hover:text-red-500 px-1.5 py-1.5 transition-colors cursor-pointer"
                                title="Segna come perso"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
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
