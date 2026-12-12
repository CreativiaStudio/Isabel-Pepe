'use client';

import React, { useState } from 'react';
import { useCartStore } from '@/store/cart';
import { X, Trash2, ShoppingBag, Gift } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';
import { trackAnalyticsEvent, trackBeginCheckout } from '@/lib/analytics-events';
import { getOrCreateSessionId } from '@/lib/session';
import { getMetaCookies, hasAnalyticsConsent, hasMarketingConsent, trackEcommerceEvent } from '@/lib/tracking';
import PackagingModal from './PackagingModal';

// Assicurati che in .env.local ci sia NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '');

export default function CartDrawer() {
  const { items, isOpen, setIsOpen, removeItem, updateQuantity, hydrateCart } = useCartStore();
  const [loading, setLoading] = useState(false);
  const [isPackagingModalOpen, setIsPackagingModalOpen] = useState(false);

  const [showEmailPrompt, setShowEmailPrompt] = useState(false);
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [isIdentified, setIsIdentified] = useState(false);
  const [recoveredViaEmail, setRecoveredViaEmail] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [unlockingLead, setUnlockingLead] = useState(false);
  const handledRecoveryTokenRef = React.useRef<string | null>(null);
  
  const [promoCode, setPromoCode] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<{ code: string, amount: number, percent: number } | null>(null);
  const [couponDismissed, setCouponDismissed] = useState(false);
  const [showAltPromoInput, setShowAltPromoInput] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [stockLimitHitIds, setStockLimitHitIds] = useState<Record<string, boolean>>({});

  const isValidLeadData = (name: string, email: string) => {
    const cleanEmail = email.trim();
    return name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
  };

  const getLeadValidationError = (name: string, email: string) => {
    if (name.trim().length < 2) return 'Inserisci il tuo nome';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Inserisci un indirizzo email valido';
    return '';
  };

  React.useEffect(() => {
    if (!isOpen) {
      setStockLimitHitIds({});
    }
  }, [isOpen]);

  // Ripristino istantaneo carrello e extra -10% (NATALE30) da link email ?recover=<token>
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('recover')?.trim();
    if (!token || handledRecoveryTokenRef.current === token) return;
    handledRecoveryTokenRef.current = token;

    fetch(`/api/cart/recover?token=${encodeURIComponent(token)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!data?.success) return;
        const recoveryCoupon = typeof data.couponCode === 'string' && data.couponCode.trim() ? data.couponCode.trim() : null;
        if (recoveryCoupon) {
          sessionStorage.setItem('isabel_recovery_coupon', recoveryCoupon);
        }
        setRecoveredViaEmail(true);
        setCouponDismissed(false);

        if (data.email) {
          setCustomerEmail(data.email);
          localStorage.setItem('isabel_customer_email', data.email);
        }
        if (data.phone) {
          setCustomerPhone(data.phone);
          localStorage.setItem('isabel_customer_phone', data.phone);
        }
        if (data.name) {
          setCustomerName(data.name);
          localStorage.setItem('isabel_customer_name', data.name);
        }

        setIsIdentified(true);
        setShowEmailPrompt(false);
        setIsEditingDetails(false);

        if (Array.isArray(data.items) && data.items.length > 0) {
          hydrateCart(data.items);
        } else {
          setIsOpen(true);
        }
      })
      .catch(() => {});
  }, [hydrateCart, setIsOpen]);

  // Auto-riconoscimento istantaneo dell'utente da localStorage e Database Identity (mai sovrascrivere un link ?recover=)
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('recover')) return;

    const savedEmail = localStorage.getItem('isabel_customer_email') || '';
    const savedPhone = localStorage.getItem('isabel_customer_phone') || '';
    const savedName = localStorage.getItem('isabel_customer_name') || '';

    if (savedEmail) setCustomerEmail(savedEmail);
    if (savedPhone) setCustomerPhone(savedPhone);
    if (savedName) setCustomerName(savedName);

    if (isValidLeadData(savedName, savedEmail)) {
      setIsIdentified(true);
    }

    const visitorId = localStorage.getItem('isabel_visitor_id');
    if (visitorId) {
      fetch(`/api/cart/identity?visitorId=${encodeURIComponent(visitorId)}`)
        .then(res => res.json())
        .then(data => {
          if (handledRecoveryTokenRef.current) return;
          const nextName = data?.name || savedName;
          const nextEmail = data?.email || savedEmail;
          if (data?.email) {
            setCustomerEmail(data.email);
            localStorage.setItem('isabel_customer_email', data.email);
          }
          if (data?.phone) {
            setCustomerPhone(data.phone);
            localStorage.setItem('isabel_customer_phone', data.phone);
          }
          if (data?.name) {
            setCustomerName(data.name);
            localStorage.setItem('isabel_customer_name', data.name);
          }
          if (isValidLeadData(nextName, nextEmail)) {
            setIsIdentified(true);
          }
        })
        .catch(() => {});
    }
  }, []);

  const subtotal = items.reduce((acc, item) => acc + item.price * item.quantity, 0);
  
  // Calcolo totale con sconto
  const discountValue = appliedDiscount ? (appliedDiscount.amount > 0 ? appliedDiscount.amount : subtotal * (appliedDiscount.percent / 100)) : 0;
  const total = Math.max(0, subtotal - discountValue);

  const hasCompleteLead = isValidLeadData(customerName, customerEmail);
  const canUnlockDiscount = recoveredViaEmail || (isIdentified && hasCompleteLead);

  // Applica automaticamente NATALE20 solo dopo inserimento di Nome + Email (o NATALE30 da recupero email)
  React.useEffect(() => {
    if (items.length === 0) return;
    if (!canUnlockDiscount) {
      if (appliedDiscount) setAppliedDiscount(null);
      return;
    }

    const recoveryCode =
      typeof window !== 'undefined' ? sessionStorage.getItem('isabel_recovery_coupon') : null;
    const autoCode = recoveryCode || 'NATALE20';

    if (couponDismissed) return;
    if (appliedDiscount && appliedDiscount.code === autoCode) return;
    if (appliedDiscount && !recoveryCode) return;

    let cancelled = false;
    fetch('/api/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: autoCode, email: customerEmail || undefined }),
    })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(async ({ ok, data }) => {
        if (cancelled) return;
        if (ok && data?.success) {
          setAppliedDiscount({
            code: data.code,
            amount: data.discount_amount,
            percent: data.discount_percent,
          });
          setPromoCode(data.code);
          return;
        }
        // Clear stale/unverified recovery coupon and cleanly fall back to public NATALE20
        if (recoveryCode && typeof window !== 'undefined') {
          sessionStorage.removeItem('isabel_recovery_coupon');
          if (recoveryCode.toUpperCase() !== 'NATALE20') {
            const fbRes = await fetch('/api/coupons/validate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code: 'NATALE20', email: customerEmail || undefined }),
            });
            const fbData = await fbRes.json();
            if (!cancelled && fbRes.ok && fbData?.success) {
              setAppliedDiscount({
                code: fbData.code,
                amount: fbData.discount_amount,
                percent: fbData.discount_percent,
              });
              setPromoCode(fbData.code);
            }
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [items.length, canUnlockDiscount, recoveredViaEmail, appliedDiscount, couponDismissed, customerEmail]);

  // Sincronizzazione automatica carrello abbandonato appena il cliente ha compilato i dati
  React.useEffect(() => {
    if (!isOpen || items.length === 0 || !customerEmail || !customerEmail.includes('@')) return;
    const timer = setTimeout(() => {
      const visitorId = typeof window !== 'undefined' ? localStorage.getItem('isabel_visitor_id') : null;
      const consentId = typeof window !== 'undefined' ? localStorage.getItem('isabel_consent_id') : null;
      fetch('/api/cart/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          customerName,
          customerEmail,
          customerPhone,
          visitorId,
          consentId,
        }),
      }).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [isOpen, items, customerName, customerEmail, customerPhone]);

  type AppliedDiscount = { code: string; amount: number; percent: number };

  const unlockDiscountAndSyncLead = async (): Promise<{ ok: boolean; discount: AppliedDiscount | null }> => {
    const err = getLeadValidationError(customerName, customerEmail);
    if (err) {
      setLeadError(err);
      return { ok: false, discount: null };
    }
    setLeadError('');
    setUnlockingLead(true);
    try {
      const cleanName = customerName.trim();
      const cleanEmail = customerEmail.trim();
      const cleanPhone = customerPhone.trim();

      if (typeof window !== 'undefined') {
        localStorage.setItem('isabel_customer_name', cleanName);
        localStorage.setItem('isabel_customer_email', cleanEmail);
        localStorage.setItem('isabel_customer_phone', cleanPhone);
      }

      const visitorId = typeof window !== 'undefined' ? localStorage.getItem('isabel_visitor_id') : null;
      const consentId = typeof window !== 'undefined' ? localStorage.getItem('isabel_consent_id') : null;

      await fetch('/api/cart/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          customerName: cleanName,
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
          visitorId,
          consentId,
        }),
      });

      const recoveryCode = typeof window !== 'undefined' ? sessionStorage.getItem('isabel_recovery_coupon') : null;
      const codeToApply = recoveryCode || 'NATALE20';
      let couponRes = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeToApply, email: cleanEmail }),
      });
      let couponData = await couponRes.json();

      if (!couponRes.ok && recoveryCode && typeof window !== 'undefined') {
        sessionStorage.removeItem('isabel_recovery_coupon');
        if (recoveryCode.toUpperCase() !== 'NATALE20') {
          couponRes = await fetch('/api/coupons/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: 'NATALE20', email: cleanEmail }),
          });
          couponData = await couponRes.json();
        }
      }

      setIsIdentified(true);
      setIsEditingDetails(false);
      setShowEmailPrompt(false);
      setCouponDismissed(false);

      let unlockedDiscount: AppliedDiscount | null = null;
      if (couponRes.ok && couponData?.success) {
        unlockedDiscount = {
          code: couponData.code,
          amount: couponData.discount_amount,
          percent: couponData.discount_percent,
        };
        setAppliedDiscount(unlockedDiscount);
        setPromoCode(couponData.code);
        trackAnalyticsEvent('apply_coupon', {
          coupon_code: couponData.code,
          discount_amount: couponData.discount_amount,
          discount_percent: couponData.discount_percent,
        });
      }

      return { ok: true, discount: unlockedDiscount };
    } catch {
      setLeadError('Errore di connessione, riprova tra un attimo');
      return { ok: false, discount: null };
    } finally {
      setUnlockingLead(false);
    }
  };

  const handleApplyPromo = async () => {
    if (!canUnlockDiscount) {
      setPromoError('Inserisci Nome ed Email qui sopra per sbloccare lo sconto');
      return;
    }
    if (!promoCode.trim()) {
      setPromoError('Inserisci un codice promo');
      return;
    }
    setApplyingPromo(true);
    setPromoError('');
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: promoCode.trim(), email: customerEmail || undefined }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCouponDismissed(false);
        setAppliedDiscount({
          code: data.code,
          amount: data.discount_amount,
          percent: data.discount_percent,
        });

        // Track apply_coupon event
        trackAnalyticsEvent('apply_coupon', {
          coupon_code: data.code,
          discount_amount: data.discount_amount,
          discount_percent: data.discount_percent,
        });
      } else {
        setPromoError(data.error || 'Codice non valido');
        setAppliedDiscount(null);
      }
    } catch (e) {
      setPromoError('Errore di connessione');
    } finally {
      setApplyingPromo(false);
    }
  };

  const handleRemovePromo = () => {
    setAppliedDiscount(null);
    setPromoCode('');
    setPromoError('');
    setCouponDismissed(true);
    setShowAltPromoInput(true);
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('isabel_recovery_coupon');
    }
  };

  const renderPromoAndTotals = () => (
    <div className="space-y-2">
      {/* Badge Sconto Automatico visibile su due righe dopo sblocco (zero parentesi spezzate) */}
      {appliedDiscount ? (
        <div className="bg-[#FAF3F0] border border-[#E6D1CA] px-3 py-2 rounded-sm flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-[#4A282D] font-medium">
          <div className="min-w-0 leading-tight">
            {recoveredViaEmail && appliedDiscount.percent >= 30 ? (
              <>
                <div className="font-semibold">✓ Promo Recupero attiva: -30%</div>
                <div className="text-[9px] text-[#8A5A5E] tracking-[0.1em] mt-0.5">
                  (-20% + Extra -10% · {appliedDiscount.code})
                </div>
              </>
            ) : (
              <>
                <div className="font-semibold">
                  ✓ Promo Natale attiva: -{appliedDiscount.percent > 0 ? `${appliedDiscount.percent}%` : `€${appliedDiscount.amount}`}
                </div>
                <div className="text-[9px] text-[#8A5A5E] tracking-[0.1em] mt-0.5">
                  ({appliedDiscount.code})
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowAltPromoInput((v) => !v)}
            className="text-[#8A5A5E] hover:text-gray-900 underline ml-2 text-[9px] tracking-wider shrink-0"
          >
            {showAltPromoInput ? 'Chiudi' : 'Altro codice?'}
          </button>
        </div>
      ) : canUnlockDiscount ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowAltPromoInput((v) => !v)}
            className="text-[10px] text-[#8A5A5E] hover:text-gray-900 underline uppercase tracking-widest"
          >
            {showAltPromoInput ? 'Chiudi codice' : 'Hai un codice sconto?'}
          </button>
        </div>
      ) : null}

      {showAltPromoInput && (
        <div>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="CODICE ALTERNATIVO"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              className="flex-1 border border-gray-200 px-3 py-1.5 text-base sm:text-xs focus:border-[#C0A09A] outline-none rounded-sm uppercase bg-white text-gray-900"
            />
            <button
              type="button"
              onClick={handleApplyPromo}
              disabled={applyingPromo || !promoCode}
              className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-3 py-1.5 text-[10px] uppercase tracking-widest rounded-sm disabled:opacity-50"
            >
              Applica
            </button>
            {appliedDiscount && (
              <button
                type="button"
                onClick={handleRemovePromo}
                className="text-[10px] text-gray-400 hover:text-red-500 px-1.5 uppercase"
                title="Rimuovi coupon"
              >
                ×
              </button>
            )}
          </div>
          {promoError && <p className="text-red-500 text-[10px] mt-1 uppercase tracking-widest">{promoError}</p>}
        </div>
      )}

      <div className="border-t border-gray-200 pt-2 space-y-1">
        <div className="flex justify-between items-center text-gray-500">
          <span className="font-sans text-[10px] uppercase tracking-widest">Subtotale</span>
          <span className="font-serif text-sm">€{subtotal.toFixed(2)}</span>
        </div>
        {appliedDiscount && (
          <div className="flex justify-between items-center text-[#8A5A5E] font-medium">
            <span className="font-sans text-[10px] uppercase tracking-widest">
              Sconto {appliedDiscount.code} (-{appliedDiscount.percent > 0 ? `${appliedDiscount.percent}%` : `€${appliedDiscount.amount}`})
            </span>
            <span className="font-serif text-sm">-€{discountValue.toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between items-center text-gray-500">
          <span className="font-sans text-[10px] uppercase tracking-widest">Spedizione Express 48h</span>
          <span className="font-sans text-[10px] uppercase tracking-wider text-green-600 font-semibold">Gratis</span>
        </div>
        <div className="flex justify-between items-center pt-0.5">
          <span className="font-sans text-[11px] uppercase tracking-widest text-gray-900 font-bold">Totale</span>
          <span className="font-serif text-xl text-gray-900">€{total.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );

  const handleRemoveItem = (item: any) => {
    removeItem(item.id);
    trackAnalyticsEvent('remove_from_cart', {
      product_id: item.id,
      product_name: item.name,
      price: item.price,
      quantity: item.quantity,
    });
  };

  const handleCheckout = async () => {
    const cleanName = customerName.trim();
    const cleanEmail = customerEmail.trim();
    const cleanPhone = customerPhone.trim();
    const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
    let activeDiscount: AppliedDiscount | null = appliedDiscount;

    if (!canUnlockDiscount || isEditingDetails) {
      if (isValidLeadData(cleanName, cleanEmail)) {
        const unlockResult = await unlockDiscountAndSyncLead();
        if (unlockResult.discount) {
          activeDiscount = unlockResult.discount;
        }
      } else {
        setLeadError('');
      }
    }

    // Salva in localStorage eventuali dati già inseriti dall'utente
    if (typeof window !== 'undefined') {
      if (cleanName) localStorage.setItem('isabel_customer_name', cleanName);
      if (hasValidEmail) localStorage.setItem('isabel_customer_email', cleanEmail);
      if (cleanPhone) localStorage.setItem('isabel_customer_phone', cleanPhone);
    }

    const effectiveCouponCode = activeDiscount?.code || undefined;

    const checkoutDiscountValue = activeDiscount
      ? activeDiscount.amount > 0
        ? activeDiscount.amount
        : subtotal * (activeDiscount.percent / 100)
      : 0;
    const checkoutTotal = Math.max(0, subtotal - checkoutDiscountValue);

    // Funnel Milestone Event Hook: begin_checkout
    trackBeginCheckout({
      cart_total: checkoutTotal,
      items_count: items.length,
      coupon_code: effectiveCouponCode,
    });

    const checkoutEventId = trackEcommerceEvent('begin_checkout', {
      value: checkoutTotal,
      coupon: effectiveCouponCode,
      customerEmail: hasValidEmail ? cleanEmail : undefined,
      customerPhone: cleanPhone || undefined,
      items: items.map((it) => ({
        id: it.id,
        name: it.name,
        price: it.price,
        quantity: it.quantity,
      })),
    });
    const { fbp, fbc } = getMetaCookies();
    const marketingConsent = hasMarketingConsent();

    setLoading(true);
    try {
      const visitorId = localStorage.getItem('isabel_visitor_id');
      const consentId = localStorage.getItem('isabel_consent_id');
      const sessionId = hasAnalyticsConsent() ? getOrCreateSessionId().sessionId : null;

      // 1. Sincronizza lo stato del carrello e del consenso sul server se l'email è presente
      if (hasValidEmail) {
        fetch('/api/cart/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items,
            customerName: cleanName,
            customerEmail: cleanEmail,
            customerPhone: cleanPhone,
            visitorId,
            sessionId,
            consentId,
          }),
        }).catch(() => {});
      }

      // 2. Avvia la sessione di checkout Stripe (senza bloccare chi vuole andare subito in cassa)
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          customerName: cleanName || undefined,
          customerEmail: hasValidEmail ? cleanEmail : undefined,
          customerPhone: cleanPhone || undefined,
          visitorId,
          sessionId,
          consentId,
          couponCode: effectiveCouponCode,
          tracking: {
            event_id: checkoutEventId,
            fbp,
            fbc,
            marketing_consent: marketingConsent,
            client_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          },
        }),
      });
      const data = await response.json();
      
      if (data.url) {
        window.location.href = data.url; // Reindirizza a Stripe
      } else if (data.sessionId) {
        const stripe = await stripePromise;
        await (stripe as any)?.redirectToCheckout({ sessionId: data.sessionId });
      } else {
        alert('Errore durante la creazione della sessione: ' + (data.error || 'Riprova'));
      }
    } catch (error) {
      console.error(error);
      alert('Errore di connessione a Stripe');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Overlay Sfondo */}
      <div 
        className="fixed inset-0 bg-black/40 backdrop-blur-sm transition-opacity" 
        onClick={() => setIsOpen(false)}
      />

      {/* Drawer */}
      <div className="relative w-full max-w-md h-[100dvh] max-h-[100dvh] bg-white shadow-2xl flex flex-col overflow-hidden transform transition-transform duration-500">
        
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between shrink-0 bg-white">
          <h2 className="font-serif text-xl tracking-widest text-gray-900 flex items-center gap-2">
            <ShoppingBag size={20} strokeWidth={1.2} />
            CARRELLO
          </h2>
          <button 
            onClick={() => setIsOpen(false)} 
            className="p-1.5 hover:bg-gray-100 rounded-full transition text-gray-400 hover:text-gray-900"
          >
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>

        {/* Corpo Unico Scorrevole (prodotti + promo -20% + riepilogo + cofanetto) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full min-h-[240px] px-5 py-8 text-gray-400 gap-4">
              <ShoppingBag size={48} strokeWidth={1} />
              <p className="font-sans text-[11px] uppercase tracking-widest">Il tuo carrello è vuoto</p>
              <button 
                onClick={() => setIsOpen(false)}
                className="mt-4 border-b border-gray-400 pb-1 text-gray-900 text-sm hover:border-gray-900 transition"
              >
                Torna allo shopping
              </button>
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 space-y-3.5">
                {items.map((item) => (
                  <div key={item.id} className="flex gap-3.5 group">
                    <div className="w-20 h-24 sm:w-24 sm:h-28 bg-[#F9F8F6] overflow-hidden shrink-0">
                      <img src={item.image} alt={item.name} className="w-full h-full object-cover group-hover:scale-105 transition duration-700" />
                    </div>
                    <div className="flex flex-col justify-between flex-1 py-0.5 min-w-0">
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <h3 className="font-serif text-base sm:text-lg text-gray-900 leading-snug">{item.name}</h3>
                          <button 
                            onClick={() => handleRemoveItem(item)}
                            className="text-gray-300 hover:text-red-500 transition shrink-0"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                        <p className="text-[11px] uppercase tracking-widest text-gray-500 mt-1">€{Number(item.price).toFixed(2)}</p>
                      </div>
                      
                      <div className="flex items-center gap-4 mt-3">
                        <div className="flex items-center border border-gray-200">
                          <button 
                            type="button"
                            className="px-3 py-1 hover:bg-gray-50"
                            onClick={() => {
                              setStockLimitHitIds((prev) => ({ ...prev, [item.id]: false }));
                              updateQuantity(item.id, Math.max(1, item.quantity - 1));
                            }}
                          >-</button>
                          <span className="text-sm px-2">{item.quantity}</span>
                          <button 
                            type="button"
                            className={`px-3 py-1 transition ${item.quantity >= item.stock ? 'opacity-40 cursor-not-allowed' : 'hover:bg-gray-50'}`}
                            onClick={() => {
                              if (item.quantity >= item.stock) {
                                setStockLimitHitIds((prev) => ({ ...prev, [item.id]: true }));
                                return;
                              }
                              setStockLimitHitIds((prev) => ({ ...prev, [item.id]: false }));
                              updateQuantity(item.id, item.quantity + 1);
                            }}
                          >+</button>
                        </div>
                      </div>
                      {stockLimitHitIds[item.id] && item.quantity >= item.stock && (
                        <p className="text-[10px] text-[#8A5A5E] uppercase mt-2 tracking-widest font-medium">
                          {item.stock <= 1
                            ? 'Ultimo pezzo disponibile'
                            : `Disponibilità massima raggiunta (${item.stock} pz)`}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Promo -20%, Riepilogo & Cofanetto */}
              <div className="border-t border-gray-100 px-5 py-3.5 bg-[#FAFAFA] space-y-2.5">
                {canUnlockDiscount && !isEditingDetails ? (
                  <div className="space-y-2">
                    <div className="bg-[#FAF7F5] border border-[#EADFD9] px-3 py-2 rounded-sm flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>
                          <span className="font-serif text-xs text-gray-900 font-semibold tracking-wide truncate">
                            {customerName ? `Bentornato/a, ${customerName}` : 'Cliente Riconosciuto'}
                          </span>
                        </div>
                        <p className="font-sans text-[10px] text-gray-600 truncate max-w-[230px]">
                          {customerEmail}{customerPhone ? ` · ${customerPhone}` : ''}
                        </p>
                      </div>
                      <button 
                        type="button"
                        onClick={() => setIsEditingDetails(true)}
                        className="text-[10px] text-[#C0A09A] hover:text-gray-900 underline uppercase tracking-widest font-semibold transition-colors shrink-0"
                      >
                        Modifica
                      </button>
                    </div>

                    {renderPromoAndTotals()}
                  </div>
                ) : (
                  <div className="space-y-2.5 animate-in slide-in-from-bottom-2 duration-300">
                    <div className="bg-[#FAF3F0] border border-[#E6D1CA] px-3 py-2.5 rounded-sm space-y-2">
                      <div className="flex justify-between items-center gap-2">
                        <div>
                          <h3 className="font-serif text-xs font-semibold text-[#4A282D] uppercase tracking-wider">
                            {isEditingDetails ? 'Aggiorna i tuoi dati' : 'Sblocca il -20% Promo Natale'}
                          </h3>
                          <p className="font-sans text-[10px] text-[#6E494E] mt-0.5">
                            Inserisci il tuo nome e la tua email per applicare il -20%:
                          </p>
                        </div>
                        {isEditingDetails && canUnlockDiscount && (
                          <button 
                            type="button" 
                            onClick={() => {
                              setIsEditingDetails(false);
                              setLeadError('');
                            }}
                            className="text-[10px] text-gray-500 hover:text-gray-900 uppercase tracking-widest underline shrink-0"
                          >
                            Annulla
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <input 
                          type="text" 
                          autoComplete="given-name"
                          placeholder="Il tuo nome *" 
                          value={customerName}
                          onChange={(e) => {
                            setCustomerName(e.target.value);
                            if (leadError) setLeadError('');
                          }}
                          className="w-full border border-[#DFC9C2] px-2.5 py-1.5 text-base sm:text-xs focus:border-[#8A5A5E] outline-none rounded-sm bg-white text-gray-900 placeholder:text-gray-500"
                        />
                        <input 
                          type="email" 
                          autoComplete="email"
                          placeholder="La tua email *" 
                          value={customerEmail}
                          onChange={(e) => {
                            setCustomerEmail(e.target.value);
                            if (leadError) setLeadError('');
                          }}
                          className="w-full border border-[#DFC9C2] px-2.5 py-1.5 text-base sm:text-xs focus:border-[#8A5A5E] outline-none rounded-sm bg-white text-gray-900 placeholder:text-gray-500"
                        />
                      </div>

                      {leadError && (
                        <p className="text-[10px] text-[#9E2A2B] font-medium">
                          {leadError}
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={unlockDiscountAndSyncLead}
                        disabled={unlockingLead}
                        className="w-full bg-[#8A5A5E] hover:bg-[#70464A] text-white uppercase tracking-widest text-[10px] py-2 rounded-sm font-medium transition disabled:opacity-60"
                      >
                        {unlockingLead ? 'Applicazione in corso...' : isEditingDetails ? 'Salva Dati e Aggiorna Sconto' : 'Sblocca il -20% Promo Natale'}
                      </button>
                    </div>

                    {renderPromoAndTotals()}
                  </div>
                )}

                {/* Banner Cofanetto Luxury Incluso */}
                <div className="bg-[#FAF7F5] border border-[#EADFD9] px-3 py-2 rounded-sm flex items-center justify-between text-xs text-gray-700">
                  <div className="flex items-center gap-2 min-w-0">
                    <Gift size={14} className="text-[#8A5E58] shrink-0" />
                    <span className="font-sans text-[10px] text-gray-800 font-medium truncate">Cofanetto Regalo Luxury &amp; Panno inclusi</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPackagingModalOpen(true)}
                    className="text-[9px] uppercase tracking-wider text-[#8A5E58] hover:text-[#1A1A1A] font-bold underline transition-colors cursor-pointer shrink-0 ml-2"
                  >
                    Vedi Foto ➔
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Sticky Checkout CTA Footer — sempre visibile su qualsiasi viewport mobile */}
        {items.length > 0 && (
          <div className="shrink-0 border-t border-gray-200 bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-6px_20px_-8px_rgba(0,0,0,0.12)]">
            <button 
              onClick={handleCheckout}
              disabled={loading || unlockingLead}
              className="w-full bg-[#1A1A1A] hover:bg-black text-white uppercase tracking-widest text-xs py-3.5 rounded transition duration-300 font-medium disabled:opacity-50 shadow-md"
            >
              {loading
                ? 'Elaborazione...'
                : canUnlockDiscount && !isEditingDetails
                  ? `⚡ Procedi al Pagamento (${appliedDiscount ? `-${appliedDiscount.percent}%` : '1-Clic'}) · €${total.toFixed(2)}`
                  : isValidLeadData(customerName, customerEmail)
                    ? 'Procedi alla Cassa con -20%'
                    : `Procedi alla Cassa · €${total.toFixed(2)}`}
            </button>
            <div className="flex items-center justify-center gap-2 mt-2">
              <span className="text-[9px] uppercase tracking-wider text-gray-500">3 rate:</span>
              <span className="bg-[#003087] text-white italic font-bold px-2 py-0.5 rounded text-[9px] tracking-wide">
                PayPal
              </span>
              <span className="bg-[#FFB3C7] text-black font-bold px-2 py-0.5 rounded-full text-[9px] tracking-wide">
                Klarna.
              </span>
              <span className="bg-[#FCE5E7] text-[#D81E5B] font-bold px-2 py-0.5 rounded-full text-[9px] tracking-wide">
                scalapay
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Modal Popup Cofanetto & Packaging */}
      <PackagingModal 
        isOpen={isPackagingModalOpen} 
        onClose={() => setIsPackagingModalOpen(false)} 
      />
    </div>
  );
}
