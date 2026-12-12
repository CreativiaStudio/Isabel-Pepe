'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  RefreshCw,
  Mail,
  MessageSquare,
  ShoppingBag,
  Eye,
  Clock,
  CheckCircle2,
  ShieldCheck,
  MapPin,
  Smartphone,
  Sparkles,
  ExternalLink,
  Save,
  Tag,
  ChevronDown,
  Package,
} from 'lucide-react';

export interface CustomerDossierTarget {
  email?: string | null;
  visitorId?: string | null;
  name?: string | null;
}

interface CustomerDossierDrawerProps {
  target: CustomerDossierTarget | null;
  onClose: () => void;
  onSaved?: () => void;
}

function formatPrice(val?: number | null): string {
  return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(
    Number(val || 0)
  );
}

function formatItalianDateTime(dateInput?: string | null): string {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Rome',
  }).format(d);
}

function formatItalianTimeOnly(dateInput?: string | null): string {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Rome',
  }).format(d);
}

function getInitials(name?: string | null, email?: string | null): string {
  const n = (name || '').trim();
  if (n && !n.includes('@')) {
    const parts = n.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return n.slice(0, 2).toUpperCase();
  }
  if (email) return email.slice(0, 2).toUpperCase();
  return 'IP';
}

const TONE_CLASSES: Record<string, string> = {
  gold: 'bg-[#FAF3F0] border-[#C8969A] text-[#4A282D]',
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  blue: 'bg-sky-50 border-sky-200 text-sky-700',
  navy: 'bg-indigo-50 border-indigo-200 text-indigo-800',
  muted: 'bg-gray-100 border-gray-200 text-gray-600',
};

export default function CustomerDossierDrawer({
  target,
  onClose,
  onSaved,
}: CustomerDossierDrawerProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const loadDossier = useCallback(async () => {
    if (!target || (!target.email && !target.visitorId)) return;
    setLoading(true);
    setError(null);
    setSaveMessage(null);
    try {
      const qs = new URLSearchParams();
      if (target.email) qs.set('email', target.email);
      if (target.visitorId) qs.set('visitorId', target.visitorId);
      const res = await fetch(`/api/admin/customer-dossier?${qs.toString()}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setData(json);
      setEditFirstName(json?.profile?.firstName || '');
      setEditLastName(json?.profile?.lastName || '');
      setEditPhone(json?.profile?.phone || '');
      setEditTags(Array.isArray(json?.profile?.tags) ? json.profile.tags.join(', ') : '');
      setEditNotes(json?.profile?.notes || '');
    } catch (err: any) {
      setError(err?.message || 'Impossibile caricare la scheda cliente');
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    if (target) {
      loadDossier();
    } else {
      setData(null);
    }
  }, [target, loadDossier]);

  useEffect(() => {
    if (!target) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [target, onClose]);

  if (!target) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await fetch('/api/admin/customer-dossier', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data?.profile?.email || target.email || undefined,
          visitorId:
            data?.profile?.visitorIds?.[0] || target.visitorId || undefined,
          firstName: editFirstName,
          lastName: editLastName,
          phone: editPhone,
          tags: editTags,
          notes: editNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Errore salvataggio');
      }
      setSaveMessage('Scheda aggiornata');
      await loadDossier();
      onSaved?.();
    } catch (err: any) {
      setSaveMessage(`Errore: ${err?.message || 'salvataggio fallito'}`);
    } finally {
      setSaving(false);
    }
  };

  const profile = data?.profile;
  const kpis = data?.kpis;
  const firstTouch = data?.firstTouch;
  const carts = data?.carts || [];
  const orders = data?.orders || [];
  const viewedProducts = data?.viewedProducts || [];
  const emailHistory = data?.emailHistory || [];
  const timeline = data?.timeline || [];
  const consents = data?.consents || [];

  const displayName =
    profile?.displayName || target.name || target.email || target.visitorId || 'Cliente';
  const email = profile?.email || target.email || '';
  const phone = profile?.phone || '';
  const waDigits = phone ? phone.replace(/[^0-9]/g, '') : '';
  const latestCart = carts[0] || null;

  const cartJourneyValue = !latestCart
    ? 'Nessun carrello'
    : latestCart.status === 'recovered'
    ? 'Recuperato & Pagato'
    : latestCart.status === 'recovery_sent'
    ? 'Email 7h Inviata (NATALE30)'
    : `Abbandonato (${formatPrice(latestCart.total_amount)})`;

  const cartJourneySub = !latestCart
    ? 'Solo navigazione finora'
    : latestCart.status === 'recovery_sent'
    ? `Inviata il ${formatItalianDateTime(latestCart.updated_at)}`
    : latestCart.planned_email_7h_at
    ? `Email NATALE30 prevista ore ${formatItalianTimeOnly(latestCart.planned_email_7h_at)}`
    : latestCart.marketing_consent
    ? `Aggiornato: ${formatItalianDateTime(latestCart.last_active_at || latestCart.created_at)}`
    : 'Senza consenso marketing per invio automatico';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-5xl h-full bg-[#FAF8F6] shadow-2xl border-l border-[#E8D9D3] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Sticky Header Bar */}
        <div className="px-6 py-4 bg-white border-b border-[#EADFD9] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[10px] uppercase tracking-[0.25em] text-[#8A5E58] font-bold">
              Scheda Cliente 360°
            </span>
            <span className="text-gray-300">·</span>
            <span className="text-sm font-serif text-gray-900 truncate">{displayName}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadDossier}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-xs text-gray-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Aggiorna
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi scheda cliente"
              className="p-2 rounded-md border border-gray-200 bg-white hover:bg-gray-100 text-gray-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && !data ? (
            <div className="py-20 text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-[#C0A09A] animate-spin mx-auto" />
              <p className="text-xs uppercase tracking-[0.2em] text-gray-500">
                Caricamento movimenti e percorso cliente...
              </p>
            </div>
          ) : error ? (
            <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-md text-sm">
              {error}
            </div>
          ) : (
            <>
              {/* Hero Profilo Cliente */}
              <section className="bg-white border border-[#EADFD9] rounded-md p-6 shadow-2xs">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-14 h-14 rounded-full bg-[#4A282D] text-white font-serif text-lg flex items-center justify-center shrink-0 border-2 border-[#C8969A]">
                      {getInitials(displayName, email)}
                    </div>
                    <div>
                      <h2 className="font-serif text-2xl text-gray-900">{displayName}</h2>
                      <p className="text-xs text-gray-600 mt-0.5">
                        {email || 'Email non ancora acquisita'}
                        {phone ? ` · ${phone}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border ${
                            profile?.marketingConsent
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-gray-100 text-gray-600 border-gray-200'
                          }`}
                        >
                          {profile?.marketingConsent
                            ? 'Consenso Marketing Attivo'
                            : 'Solo Contatto Tecnico'}
                        </span>
                        {(profile?.tags || []).map((t: string) => (
                          <span
                            key={t}
                            className="px-2.5 py-0.5 rounded-full text-[10px] bg-[#FAF3F0] text-[#8A5E58] border border-[#C8969A]/40 font-medium"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {email && (
                      <a
                        href={`mailto:${email}?subject=Isabel Pepe — Un pensiero riservato per te`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#1A1A1A] hover:bg-[#4A282D] text-white text-xs font-medium transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" /> Scrivi Email
                      </a>
                    )}
                    {waDigits && (
                      <a
                        href={`https://wa.me/${waDigits}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> WhatsApp
                      </a>
                    )}
                  </div>
                </div>

                {/* 4 KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-5 border-t border-[#F2EAE5]">
                  <div className="bg-[#FAF8F6] p-3.5 rounded-md border border-[#EADFD9]">
                    <span className="text-[10px] uppercase tracking-[0.15em] text-[#8A5E58] font-semibold block">
                      Valore Acquisti (LTV)
                    </span>
                    <strong className="font-serif text-xl text-gray-900 mt-0.5 block">
                      {formatPrice(kpis?.ltv)}
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      {kpis?.ordersCount || 0} ordini completati
                    </span>
                  </div>

                  <div className="bg-[#FAF8F6] p-3.5 rounded-md border border-[#EADFD9]">
                    <span className="text-[10px] uppercase tracking-[0.15em] text-[#8A5E58] font-semibold block">
                      Carrello / Potenziale
                    </span>
                    <strong className="font-serif text-xl text-[#4A282D] mt-0.5 block">
                      {formatPrice(kpis?.activeCartValue)}
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      {carts.length} carrelli tracciati
                    </span>
                  </div>

                  <div className="bg-[#FAF8F6] p-3.5 rounded-md border border-[#EADFD9]">
                    <span className="text-[10px] uppercase tracking-[0.15em] text-[#8A5E58] font-semibold block">
                      Visite &amp; Gioielli Visti
                    </span>
                    <strong className="font-serif text-xl text-gray-900 mt-0.5 block">
                      {kpis?.sessionsCount || 0} sessioni · {kpis?.pageViewsCount || 0} pag.
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      {kpis?.viewedProductsCount || 0} prodotti osservati
                    </span>
                  </div>

                  <div className="bg-[#FAF8F6] p-3.5 rounded-md border border-[#EADFD9]">
                    <span className="text-[10px] uppercase tracking-[0.15em] text-[#8A5E58] font-semibold block">
                      Temperatura Interesse
                    </span>
                    <strong className="font-serif text-xl text-gray-900 mt-0.5 block">
                      {kpis?.interestScore || 0} / 100
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      Ultimo mov: {formatItalianDateTime(kpis?.lastActivityAt)}
                    </span>
                  </div>
                </div>
              </section>

              {/* Percorso del Cliente — Da Dove Arriva a Cosa Ha Fatto */}
              <section className="bg-white border border-[#EADFD9] border-l-4 border-l-[#4A282D] rounded-md p-5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                  <h3 className="font-serif text-lg text-gray-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#C0A09A]" />
                    Percorso del Cliente — Da Dove Arriva a Cosa Ha Fatto
                  </h3>
                  {firstTouch?.channel && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-[#FAF3F0] text-[#4A282D] border border-[#C8969A]">
                      Origine: {firstTouch.channel}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-md border border-[#C8969A] bg-[#FFFDFB]">
                    <div className="text-[10px] uppercase tracking-wider font-bold text-[#8A5E58] mb-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3" /> 1. Origine &amp; Arrivo
                    </div>
                    <div className="text-sm font-semibold text-gray-900">
                      {firstTouch?.channel || 'Direct'}
                    </div>
                    <div className="text-[11px] text-gray-600 mt-1 space-y-0.5">
                      {firstTouch?.city && (
                        <div>
                          📍 {firstTouch.city} ({firstTouch.country || 'IT'})
                        </div>
                      )}
                      {firstTouch?.deviceType && (
                        <div className="capitalize">
                          📱 {firstTouch.deviceType}
                          {firstTouch.os ? ` · ${firstTouch.os}` : ''}
                        </div>
                      )}
                      {firstTouch?.utmCampaign && (
                        <div className="font-mono text-[10px] text-[#8A5E58] truncate">
                          Campagna: {firstTouch.utmCampaign}
                        </div>
                      )}
                    </div>
                  </div>

                  <div
                    className={`p-3.5 rounded-md border ${
                      viewedProducts.length > 0
                        ? 'border-[#C8969A] bg-[#FFFDFB]'
                        : 'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="text-[10px] uppercase tracking-wider font-bold text-[#8A5E58] mb-1 flex items-center gap-1">
                      <Eye className="w-3 h-3" /> 2. Gioielli Osservati
                    </div>
                    <div className="text-sm font-semibold text-gray-900">
                      {viewedProducts.length > 0
                        ? viewedProducts.slice(0, 2).map((p: any) => p.name).join(', ')
                        : 'Nessun prodotto'}
                    </div>
                    <div className="text-[11px] text-gray-600 mt-1">
                      {viewedProducts.length > 0
                        ? `${viewedProducts.length} gioielli visitati sul catalogo`
                        : 'Navigazione generica'}
                    </div>
                  </div>

                  <div
                    className={`p-3.5 rounded-md border ${
                      latestCart
                        ? 'border-[#C8969A] bg-[#FFFDFB]'
                        : 'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="text-[10px] uppercase tracking-wider font-bold text-[#8A5E58] mb-1 flex items-center gap-1">
                      <ShoppingBag className="w-3 h-3" /> 3. Carrello &amp; Email 7h
                    </div>
                    <div className="text-sm font-semibold text-gray-900">{cartJourneyValue}</div>
                    <div className="text-[11px] text-gray-600 mt-1">{cartJourneySub}</div>
                  </div>

                  <div
                    className={`p-3.5 rounded-md border ${
                      orders.length > 0
                        ? 'border-emerald-300 bg-emerald-50/50'
                        : 'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="text-[10px] uppercase tracking-wider font-bold text-[#8A5E58] mb-1 flex items-center gap-1">
                      <Package className="w-3 h-3" /> 4. Acquisti Conclusi
                    </div>
                    <div className="text-sm font-semibold text-gray-900">
                      {orders.length > 0
                        ? `${orders.length} ordini · ${formatPrice(kpis?.ltv)}`
                        : 'Nessun acquisto finora'}
                    </div>
                    <div className="text-[11px] text-gray-600 mt-1">
                      {orders.length > 0
                        ? `Ultimo: ${formatItalianDateTime(orders[0].created_at)}`
                        : 'Lead pronta per recupero / follow-up'}
                    </div>
                  </div>
                </div>
              </section>

              {/* Griglia 2 Colonne */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Colonna Sinistra */}
                <div className="space-y-6">
                  {/* Card Gioielli che le interessano sul sito */}
                  <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                    <h3 className="font-serif text-lg text-gray-900 mb-3 flex items-center gap-2">
                      <Eye className="w-4 h-4 text-[#C0A09A]" />
                      Prodotti Visitati &amp; Interesse
                    </h3>
                    {viewedProducts.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        Nessuna scheda prodotto specifica registrata per questo visitatore.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {viewedProducts.map((prod: any) => (
                          <div
                            key={prod.id || prod.slug || prod.name}
                            className="flex items-center justify-between gap-3 p-3 rounded-md bg-[#FAF8F6] border border-[#EADFD9]"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {prod.image && (
                                <img
                                  src={prod.image}
                                  alt={prod.name}
                                  className="w-12 h-14 object-cover rounded-sm border border-[#EADFD9] bg-white shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-serif text-sm font-semibold text-gray-900 truncate">
                                    {prod.name}
                                  </span>
                                  {prod.addedToCart && (
                                    <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-amber-100 text-amber-800">
                                      Nel Carrello
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-gray-500 mt-0.5">
                                  {prod.category || 'Gioielli'} · {formatPrice(prod.price)} ·{' '}
                                  <strong>{prod.viewsCount}</strong>{' '}
                                  {prod.viewsCount === 1 ? 'visita' : 'visite'}
                                </div>
                                <div className="text-[10px] text-gray-400">
                                  Ultima visita: {formatItalianDateTime(prod.lastViewedAt)}
                                </div>
                              </div>
                            </div>

                            {prod.slug && (
                              <a
                                href={`/prodotto/${prod.slug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-2 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 shrink-0"
                                title="Apri scheda prodotto"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Card Carrelli & Automazione Email 7h */}
                  <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                    <h3 className="font-serif text-lg text-gray-900 mb-3 flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-[#C0A09A]" />
                      Carrelli &amp; Automazione Email 7h
                    </h3>
                    {carts.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        Nessun carrello salvato per questo contatto.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {carts.map((cart: any) => (
                          <div
                            key={cart.id}
                            className="p-4 rounded-md bg-[#FAF8F6] border border-[#EADFD9] space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              {cart.status === 'recovery_sent' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" /> Email 7h Inviata (NATALE30)
                                </span>
                              ) : cart.status === 'recovered' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                                  Recuperato con Ordine
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  <Clock className="w-3 h-3" /> Abbandonato · In attesa 7h
                                </span>
                              )}
                              <strong className="font-serif text-base text-gray-900">
                                {formatPrice(cart.total_amount)}
                              </strong>
                            </div>

                            <div className="space-y-2">
                              {(cart.cart_items || []).map((item: any, idx: number) => (
                                <div key={idx} className="flex items-center gap-2.5 text-xs">
                                  {item.image && (
                                    <img
                                      src={item.image}
                                      alt={item.name}
                                      className="w-10 h-12 object-cover rounded-sm border border-[#EADFD9] bg-white shrink-0"
                                    />
                                  )}
                                  <div>
                                    <div className="font-medium text-gray-900">
                                      {item.quantity || 1}× {item.name}
                                    </div>
                                    <div className="text-[11px] text-gray-500">
                                      {formatPrice(item.price)}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>

                            <div className="pt-2 border-t border-[#EADFD9] text-[11px] text-gray-600 space-y-0.5">
                              <div>
                                Abbandonato il:{' '}
                                <strong>
                                  {formatItalianDateTime(cart.last_active_at || cart.created_at)}
                                </strong>
                              </div>
                              {cart.status === 'abandoned' && cart.marketing_consent && (
                                <>
                                  <div>
                                    Sync 2h Meta/CRM:{' '}
                                    {cart.crm_synced
                                      ? `✓ Eseguito (${formatItalianTimeOnly(cart.crm_synced_at)})`
                                      : `⏳ Previsto alle ${formatItalianTimeOnly(cart.planned_sync_2h_at)}`}
                                  </div>
                                  <div className="text-[#4A282D] font-medium">
                                    Email NATALE30 (-30%):{' '}
                                    {`⏳ Partirà alle ${formatItalianTimeOnly(cart.planned_email_7h_at)}`}
                                  </div>
                                </>
                              )}
                              {cart.status === 'recovery_sent' && (
                                <div className="text-emerald-700 font-medium">
                                  ✓ Email NATALE30 inviata il{' '}
                                  {formatItalianDateTime(cart.emailTelemetry?.sentAt || cart.updated_at)}
                                </div>
                              )}
                            </div>

                            {/* 4-Stage Email Tracking Telemetry Grid */}
                            {(() => {
                              const et = cart.emailTelemetry;
                              const isSent = Boolean(et || cart.status === 'recovery_sent');
                              return (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#EADFD9]">
                                  <div className="p-2 rounded-sm bg-white border border-[#EADFD9]">
                                    <div className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold">
                                      📤 Invio 7h
                                    </div>
                                    <div className="text-[11px] font-semibold text-gray-900 mt-0.5">
                                      {isSent
                                        ? formatItalianTimeOnly(et?.sentAt || cart.updated_at)
                                        : cart.planned_email_7h_at
                                        ? `Ore ${formatItalianTimeOnly(cart.planned_email_7h_at)}`
                                        : 'Sospeso'}
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-sm bg-white border border-[#EADFD9]">
                                    <div className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold">
                                      ✅ Consegna
                                    </div>
                                    <div className="text-[11px] font-semibold mt-0.5">
                                      {et?.bouncedAt ? (
                                        <span className="text-red-600">Bounce</span>
                                      ) : et?.complainedAt ? (
                                        <span className="text-red-600">Spam</span>
                                      ) : et?.deliveredAt ? (
                                        <span className="text-emerald-700">
                                          {formatItalianTimeOnly(et.deliveredAt)}
                                        </span>
                                      ) : isSent ? (
                                        <span className="text-gray-600">In consegna</span>
                                      ) : (
                                        <span className="text-gray-400">In attesa</span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-sm bg-white border border-[#EADFD9]">
                                    <div className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold">
                                      👁️ Apertura
                                    </div>
                                    <div className="text-[11px] font-semibold mt-0.5">
                                      {et?.openedAt ? (
                                        <span className="text-[#4A282D]">
                                          {formatItalianTimeOnly(et.openedAt)}
                                          {et.openCount > 1 ? ` (${et.openCount}×)` : ''}
                                          {et.isMppOpen ? ' · Proxy' : ''}
                                        </span>
                                      ) : (
                                        <span className="text-gray-400">Non ancora</span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-sm bg-white border border-[#EADFD9]">
                                    <div className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold">
                                      🖱️ Click CTA
                                    </div>
                                    <div className="text-[11px] font-semibold mt-0.5">
                                      {et?.clickedAt || et?.landedAt ? (
                                        <span className="text-indigo-700">
                                          {formatItalianTimeOnly(et?.clickedAt || et?.landedAt)}
                                          {et.clickCount > 1 ? ` (${et.clickCount}×)` : ''}
                                          {et.landedAt ? ' · Sul sito' : ''}
                                        </span>
                                      ) : (
                                        <span className="text-gray-400">Non ancora</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Card Storico Email & Interazioni (Buonocore-style 4 colonne) */}
                  <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                      <h3 className="font-serif text-lg text-gray-900 flex items-center gap-2">
                        <Mail className="w-4 h-4 text-[#C0A09A]" />
                        Storico Email &amp; Interazioni
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Open &amp; Click Attivi Live
                      </span>
                    </div>

                    {emailHistory.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        Nessuna email ancora inviata a questo contatto (la prima partirà automaticamente allo scatto delle 7 ore se il consenso marketing è attivo).
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-[#EADFD9] text-[10px] uppercase tracking-wider text-gray-500 bg-[#FAF8F6]">
                              <th className="py-2 px-2.5 font-semibold">Tipo / Oggetto</th>
                              <th className="py-2 px-2.5 font-semibold">Consegna</th>
                              <th className="py-2 px-2.5 font-semibold">Apertura</th>
                              <th className="py-2 px-2.5 font-semibold">Click</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2EAE5]">
                            {emailHistory.map((em: any) => (
                              <tr key={em.id} className="align-top">
                                <td className="py-2.5 px-2.5 min-w-[160px]">
                                  <span className="px-2 py-0.5 rounded-sm bg-[#FAF3F0] border border-[#EADFD9] text-[9px] uppercase tracking-wider font-semibold text-[#8A5E58]">
                                    {em.type}
                                  </span>
                                  <div className="text-xs font-medium text-gray-900 mt-1 leading-snug">
                                    {em.subject}
                                  </div>
                                  {em.detail && (
                                    <div className="text-[10px] text-gray-400 mt-0.5">{em.detail}</div>
                                  )}
                                </td>

                                <td className="py-2.5 px-2.5 whitespace-nowrap">
                                  {em.status === 'bounced' || em.bouncedAt ? (
                                    <div title={em.bounceReason || undefined}>
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-semibold">
                                        ⚠️ Bounce
                                      </span>
                                      <div className="text-[10px] text-gray-400 mt-0.5">
                                        {formatItalianDateTime(em.bouncedAt || em.sentAt)}
                                      </div>
                                    </div>
                                  ) : em.status === 'complained' || em.complainedAt ? (
                                    <div>
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-semibold">
                                        🚫 Spam
                                      </span>
                                      <div className="text-[10px] text-gray-400 mt-0.5">
                                        {formatItalianDateTime(em.complainedAt || em.sentAt)}
                                      </div>
                                    </div>
                                  ) : em.deliveredAt || em.status === 'delivered' ? (
                                    <div>
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                        ✅ Consegnata
                                      </span>
                                      <div className="text-[10px] text-gray-500 mt-0.5">
                                        {formatItalianDateTime(em.deliveredAt || em.sentAt)}
                                      </div>
                                    </div>
                                  ) : em.status === 'delayed' ? (
                                    <div>
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                        ⏳ Ritardata
                                      </span>
                                      <div className="text-[10px] text-gray-400 mt-0.5">
                                        {formatItalianDateTime(em.sentAt)}
                                      </div>
                                    </div>
                                  ) : (
                                    <div>
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                                        📤 Inviata
                                      </span>
                                      <div className="text-[10px] text-gray-500 mt-0.5">
                                        {formatItalianDateTime(em.sentAt)}
                                      </div>
                                    </div>
                                  )}
                                </td>

                                <td className="py-2.5 px-2.5 whitespace-nowrap">
                                  {em.openedAt ? (
                                    <div>
                                      <strong className="text-[#4A282D] text-[11px]">
                                        👁️ {formatItalianDateTime(em.openedAt)}
                                      </strong>
                                      {em.openCount > 1 && (
                                        <span className="ml-1 text-[10px] text-gray-500">
                                          ({em.openCount}×)
                                        </span>
                                      )}
                                      {em.isMppOpen && (
                                        <div className="text-[9px] text-gray-400">
                                          Apple/Proxy
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-gray-300">—</span>
                                  )}
                                </td>

                                <td className="py-2.5 px-2.5">
                                  {em.clickedAt || em.landedAt ? (
                                    <div>
                                      <strong className="text-indigo-700 text-[11px] whitespace-nowrap">
                                        🖱️ {formatItalianDateTime(em.clickedAt || em.landedAt)}
                                      </strong>
                                      {em.clickCount > 1 && (
                                        <span className="ml-1 text-[10px] text-gray-500">
                                          ({em.clickCount}×)
                                        </span>
                                      )}
                                      {em.lastClickedUrl && (
                                        <div
                                          className="text-[10px] text-gray-500 font-mono truncate max-w-[140px]"
                                          title={em.lastClickedUrl}
                                        >
                                          {em.lastClickedUrl}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-gray-300">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {data && data.resendWebhookConfigured === false && (
                      <div className="mt-3 p-2.5 rounded-sm bg-amber-50/70 border border-amber-200 text-[11px] text-amber-900">
                        Aperture e Click CTA sono già attivi sul sito; collega il webhook Resend (<code>/api/webhooks/resend</code> + <code>RESEND_WEBHOOK_SECRET</code>) per ricevere anche Consegna SMTP, Bounce e Spam.
                      </div>
                    )}
                  </section>
                </div>

                {/* Colonna Destra */}
                <div className="space-y-6">
                  {/* Card Cronologia Movimenti sul Sito */}
                  <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                    <h3 className="font-serif text-lg text-gray-900 mb-3 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#C0A09A]" />
                      Cronologia Movimenti sul Sito
                    </h3>
                    {timeline.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        Nessun movimento recente registrato per questo visitatore.
                      </p>
                    ) : (
                      <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                        {timeline.map((item: any) => (
                          <div
                            key={item.id}
                            className="flex items-start gap-3 p-2.5 rounded-md border border-gray-100 bg-[#FAF8F6]/60"
                          >
                            <span
                              className={`w-7 h-7 rounded-full border flex items-center justify-center text-xs shrink-0 ${
                                TONE_CLASSES[item.tone] || TONE_CLASSES.muted
                              }`}
                            >
                              {item.icon}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <strong className="text-xs text-gray-900">{item.title}</strong>
                                <span className="text-[10px] text-gray-400 font-mono shrink-0">
                                  {formatItalianDateTime(item.timestamp)}
                                </span>
                              </div>
                              <p className="text-[11px] text-gray-600 mt-0.5 break-words">
                                {item.description}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Card Ordini Completati (se presenti) */}
                  {orders.length > 0 && (
                    <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                      <h3 className="font-serif text-lg text-gray-900 mb-3 flex items-center gap-2">
                        <Package className="w-4 h-4 text-[#C0A09A]" />
                        Ordini Effettuati
                      </h3>
                      <div className="space-y-3">
                        {orders.map((ord: any) => (
                          <div
                            key={ord.id}
                            className="p-3.5 rounded-md bg-[#FAF8F6] border border-[#EADFD9] space-y-2"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-mono font-semibold text-gray-800">
                                Ordine #{String(ord.id).slice(0, 8).toUpperCase()}
                              </span>
                              <strong className="font-serif text-sm text-gray-900">
                                {formatPrice(ord.amount_total)}
                              </strong>
                            </div>
                            <div className="space-y-1.5">
                              {(ord.items || []).map((it: any, idx: number) => (
                                <div key={idx} className="flex items-center gap-2 text-xs">
                                  {it.image && (
                                    <img
                                      src={it.image}
                                      alt={it.name}
                                      className="w-8 h-10 object-cover rounded-sm border border-[#EADFD9] shrink-0"
                                    />
                                  )}
                                  <span>
                                    {it.quantity || 1}× {it.name}
                                  </span>
                                </div>
                              ))}
                            </div>
                            <div className="text-[10px] text-gray-500">
                              {formatItalianDateTime(ord.created_at)} · Stato: {ord.status}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Card Anagrafica, Tag & Note Interne */}
                  <section className="bg-white border border-[#EADFD9] rounded-md p-5 shadow-2xs">
                    <h3 className="font-serif text-lg text-gray-900 mb-3 flex items-center gap-2">
                      <Tag className="w-4 h-4 text-[#C0A09A]" />
                      Dati Contatto, Tag &amp; Note Atelier
                    </h3>
                    <form onSubmit={handleSave} className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                            Nome
                          </label>
                          <input
                            type="text"
                            value={editFirstName}
                            onChange={(e) => setEditFirstName(e.target.value)}
                            className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-xs text-gray-900 focus:outline-none focus:border-[#C0A09A]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                            Cognome
                          </label>
                          <input
                            type="text"
                            value={editLastName}
                            onChange={(e) => setEditLastName(e.target.value)}
                            className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-xs text-gray-900 focus:outline-none focus:border-[#C0A09A]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                            Telefono / WhatsApp
                          </label>
                          <input
                            type="text"
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="+39 333 ..."
                            className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-xs text-gray-900 focus:outline-none focus:border-[#C0A09A]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                            Tag (separati da virgola)
                          </label>
                          <input
                            type="text"
                            value={editTags}
                            onChange={(e) => setEditTags(e.target.value)}
                            placeholder="VIP, Meta Ads, Collane..."
                            className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-xs text-gray-900 focus:outline-none focus:border-[#C0A09A]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] uppercase tracking-wider text-gray-500 font-semibold mb-1">
                          Note Interne Staff
                        </label>
                        <textarea
                          rows={3}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Preferenze gioielli, taglie, richieste particolari..."
                          className="w-full px-3 py-2 border border-gray-200 rounded-md text-xs text-gray-900 focus:outline-none focus:border-[#C0A09A]"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-1">
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#1A1A1A] hover:bg-[#4A282D] text-white text-xs font-semibold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {saving ? 'Salvataggio...' : 'Salva Scheda'}
                        </button>
                        {saveMessage && (
                          <span className="text-xs text-emerald-700 font-medium">
                            {saveMessage}
                          </span>
                        )}
                      </div>
                    </form>
                  </section>
                </div>
              </div>

              {/* Dettagli Tecnici Richiudibili */}
              <details className="bg-white border border-[#EADFD9] rounded-md p-4">
                <summary className="text-xs font-semibold text-gray-600 cursor-pointer flex items-center gap-2">
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                  <ShieldCheck className="w-4 h-4 text-[#C0A09A]" />
                  Dettagli Tecnici GDPR, Visitor ID &amp; Dispositivi
                </summary>
                <div className="mt-4 pt-3 border-t border-gray-100 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-gray-600">
                  <div>
                    <div className="font-semibold text-gray-800 mb-1">Visitor ID Associati</div>
                    {profile?.visitorIds?.length ? (
                      <ul className="space-y-1 font-mono text-[11px]">
                        {profile.visitorIds.map((vid: string) => (
                          <li key={vid}>{vid}</li>
                        ))}
                      </ul>
                    ) : (
                      <span>Nessun Visitor ID</span>
                    )}
                    {firstTouch?.browser && (
                      <div className="mt-2 flex items-center gap-1.5 text-[11px]">
                        <Smartphone className="w-3.5 h-3.5 text-gray-400" />
                        <span>
                          {firstTouch.deviceType || 'device'} · {firstTouch.os || ''} ·{' '}
                          {firstTouch.browser}
                          {firstTouch.screenResolution ? ` (${firstTouch.screenResolution})` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="font-semibold text-gray-800 mb-1">Prove Consenso GDPR</div>
                    {consents.length ? (
                      <ul className="space-y-1 text-[11px]">
                        {consents.map((cs: any) => (
                          <li key={cs.id}>
                            <span className="font-mono">{cs.consent_id}</span> ·{' '}
                            {cs.marketing ? 'Marketing OK' : 'Solo Essenziali'} ·{' '}
                            {formatItalianDateTime(cs.created_at)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span>Nessun log cookie consent collegato</span>
                    )}
                  </div>
                </div>
              </details>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
