'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { X, Sparkles, Check, Copy, AlertCircle, ShieldCheck, Gift, Clock, Loader2 } from 'lucide-react';

export default function PrivilegeClubModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [gdprConsent, setGdprConsent] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState(''); // Anti-bot honeypot
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [copied, setCopied] = useState(false);

  // Close & suppress modal
  const handleClose = useCallback(() => {
    setIsClosing(true);
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('isabel_privilege_dismissed', Date.now().toString());
      }
    } catch {
      // Storage fallback
    }
    setTimeout(() => {
      setIsOpen(false);
      setIsClosing(false);
    }, 280);
  }, []);

  // Triggering and suppression logic
  useEffect(() => {
    // Only run on client
    if (typeof window === 'undefined') return;

    // Check suppression criteria
    try {
      const isSubscribed = localStorage.getItem('isabel_subscribed') === 'true';
      const hasCustomerEmail = Boolean(localStorage.getItem('isabel_customer_email'));
      const dismissed = localStorage.getItem('isabel_privilege_dismissed');

      if (isSubscribed || hasCustomerEmail || dismissed) {
        return;
      }
    } catch {
      // Fallback
    }

    let hasTriggered = false;

    const triggerModal = () => {
      if (hasTriggered) return;
      hasTriggered = true;
      setIsOpen(true);
    };

    // 1. Timer trigger (10-12s, standard 11s)
    const timer = setTimeout(() => {
      triggerModal();
    }, 11000);

    // 2. Desktop Exit Intent trigger
    const handleMouseLeave = (e: MouseEvent) => {
      if (e.clientY <= 12 && !hasTriggered) {
        triggerModal();
      }
    };

    document.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, []);

  // ESC Key listener and body scroll lock
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleClose]);

  // Form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const normalizedEmail = email.trim();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setStatus('error');
      setErrorMessage('Inserisci un indirizzo email valido.');
      return;
    }

    if (!gdprConsent) {
      setStatus('error');
      setErrorMessage('È necessario accettare l’Informativa sulla Privacy per accedere al Club.');
      return;
    }

    setStatus('loading');
    setErrorMessage('');

    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          firstName: firstName.trim() || undefined,
          gdprConsent: true,
          source: 'popup_vip',
          website_url: websiteUrl,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setStatus('error');
        setErrorMessage(data.error || 'Si è verificato un errore durante l’iscrizione. Riprova più tardi.');
        return;
      }

      // Success
      setStatus('success');
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem('isabel_subscribed', 'true');
          localStorage.setItem('isabel_customer_email', normalizedEmail);
          if (firstName.trim()) {
            localStorage.setItem('isabel_customer_name', firstName.trim());
          }
        }
      } catch {
        // Fallback
      }
    } catch {
      setStatus('error');
      setErrorMessage('Connessione al server non riuscita. Riprova tra qualche istante.');
    }
  };

  const handleCopyCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText('NATALE20');
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privilege-modal-title"
      className={`fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-xs transition-opacity duration-300 ${
        isClosing ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Backdrop click */}
      <div
        className="absolute inset-0 cursor-pointer"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Modal Dialog Card — Edizione Natale */}
      <div
        className={`relative bg-[#FAF7F4] border border-[#D8BEB5] w-full max-w-3xl rounded-xs shadow-2xl z-10 max-h-[92dvh] flex flex-col md:flex-row overflow-y-auto md:overflow-hidden transition-all duration-300 ${
          isClosing ? 'scale-95 opacity-0' : 'scale-100 opacity-100 animate-in zoom-in-95'
        }`}
      >
        {/* Close button */}
        <button
          onClick={handleClose}
          type="button"
          aria-label="Chiudi invito"
          className="absolute top-3 right-3 z-30 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-[#3B151B] hover:text-[#1A1A1A] flex items-center justify-center transition-all duration-200 shadow-md cursor-pointer"
        >
          <X size={16} />
        </button>

        {/* Left / Top Editorial Portrait: Isabel Pepe Set Versailles */}
        <div className="relative h-44 sm:h-52 md:h-auto md:w-5/12 md:min-h-full shrink-0 bg-[#240B10] overflow-hidden">
          <img
            src="https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/products/isabel-pepe-set-versailles-slot1.webp"
            alt="Isabel Pepe — Set Versailles Edizione Natale"
            className="w-full h-full object-cover object-[center_20%] hover:scale-105 transition-transform duration-1000"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#240B10]/90 via-[#240B10]/20 to-[#240B10]/40 flex flex-col justify-between p-4 sm:p-6">
            <div className="inline-flex items-center gap-1.5 self-start bg-[#3B151B]/80 backdrop-blur-md border border-[#D4B07A]/60 text-[#F4E6D4] text-[9px] uppercase tracking-[0.22em] px-2.5 py-1 rounded-full font-semibold">
              <Sparkles size={11} className="text-[#D4B07A]" />
              <span>Edizione Natale · -20%</span>
            </div>

            <div className="space-y-1 text-white">
              <span className="font-serif text-base sm:text-lg tracking-wider block text-[#F4E6D4]">
                Isabel Pepe
              </span>
              <p className="font-sans text-[10px] sm:text-[11px] text-[#EDE3DC] font-light leading-relaxed tracking-wide hidden sm:block">
                Creazioni demi-fine in Argento 925, Oro 18K e pietre di pura luce, custodite nel cofanetto regalo rigido luxury.
              </p>
            </div>
          </div>
        </div>

        {/* Right Side: Festive Editorial Content & Form */}
        <div className="flex-1 flex flex-col bg-[#FAF7F4] md:overflow-y-auto">
          {/* Thin Christmas Couture Ribbon */}
          <div className="bg-gradient-to-r from-[#3B151B] via-[#5C242D] to-[#3B151B] px-4 py-1.5 text-center border-b border-[#C9A882]/40">
            <span className="font-sans text-[9px] uppercase tracking-[0.28em] text-[#E8D0B8] font-semibold">
              Speciale Natale · Privilegio Riservato -20%
            </span>
          </div>

          <div className="flex-1 p-5 sm:p-7 flex flex-col justify-center">
            {/* Header Monogram & Title */}
            <div className="text-center md:text-left space-y-1.5 mb-4">
              <div className="flex items-center justify-center md:justify-start gap-2">
                <span className="h-[1px] w-6 bg-[#8A5A5E]"></span>
                <span className="font-sans text-[10px] uppercase tracking-[0.28em] text-[#5C242D] font-bold">
                  Invito Natalizio
                </span>
                <span className="h-[1px] w-6 bg-[#8A5A5E] md:hidden"></span>
              </div>

              <h2
                id="privilege-modal-title"
                className="font-serif text-2xl sm:text-[27px] leading-tight uppercase tracking-wider text-[#1A1A1A] font-normal"
              >
                Un Dono di Natale:{' '}
                <span className="text-[#5C242D] font-semibold">-20%</span>
              </h2>

              <p className="font-sans text-xs sm:text-[13px] text-gray-600 leading-relaxed font-light">
                Iscriviti all&apos;Universo Isabel Pepe e sblocca subito il{' '}
                <strong className="text-[#4A1F26] font-semibold">20% di Natale</strong> sulla tua selezione di gioielleria demi-fine.
              </p>
            </div>

            {/* Success State */}
            {status === 'success' ? (
              <div className="bg-white border border-[#C8969A] p-5 rounded-xs space-y-4 animate-in fade-in zoom-in-95 duration-300 shadow-sm">
                <div className="flex items-center gap-2 text-[#5C242D]">
                  <Sparkles size={18} />
                  <h3 className="font-serif text-base uppercase tracking-widest font-semibold text-[#1A1A1A]">
                    Il tuo -20% di Natale è attivo
                  </h3>
                </div>

                <p className="font-sans text-xs text-gray-600 leading-relaxed">
                  Il tuo codice natalizio è pronto per essere usato subito nel carrello. Te lo abbiamo inviato anche via email.
                </p>

                {/* Coupon Box */}
                <div className="bg-[#FAF3F0] border-2 border-dashed border-[#8A5A5E] p-4 rounded-xs flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-center sm:text-left">
                    <span className="font-sans text-[9px] uppercase tracking-widest text-[#6E494E] block font-semibold">
                      Codice Regalo Natale -20%
                    </span>
                    <span className="font-mono text-xl tracking-widest text-[#4A1F26] font-black">
                      NATALE20
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 bg-[#4A1F26] hover:bg-[#321218] text-white px-5 py-2.5 text-xs uppercase font-sans tracking-[0.2em] font-semibold transition-all duration-300 rounded-xs cursor-pointer shadow-sm"
                  >
                    {copied ? (
                      <>
                        <Check size={14} className="text-green-400" />
                        <span>Codice Copiato!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} />
                        <span>Copia Codice</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-1 flex flex-col sm:flex-row gap-2">
                  <Link
                    href="/regali/natale"
                    onClick={handleClose}
                    className="w-full text-center py-3 bg-[#1A1A1A] hover:bg-[#4A1F26] text-white text-xs uppercase tracking-[0.2em] font-semibold rounded-xs transition-colors shadow-sm"
                  >
                    Scopri i Regali di Natale →
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* 4 Value Pillars */}
                <div className="grid grid-cols-2 gap-2 py-0.5">
                  <div className="flex items-start gap-2 bg-white/90 p-2.5 rounded-xs border border-[#E6D1CA]">
                    <Gift size={15} className="text-[#5C242D] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-serif text-[11px] font-bold uppercase tracking-wider text-gray-900 block leading-tight">
                        -20% di Natale
                      </span>
                      <span className="font-sans text-[10px] text-gray-500 font-light block leading-tight">
                        Codice NATALE20 subito
                      </span>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 bg-white/90 p-2.5 rounded-xs border border-[#E6D1CA]">
                    <Sparkles size={15} className="text-[#5C242D] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-serif text-[11px] font-bold uppercase tracking-wider text-gray-900 block leading-tight">
                        Cofanetto Luxury
                      </span>
                      <span className="font-sans text-[10px] text-gray-500 font-light block leading-tight">
                        Rigido &amp; panno inclusi
                      </span>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 bg-white/90 p-2.5 rounded-xs border border-[#E6D1CA]">
                    <Clock size={15} className="text-[#5C242D] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-serif text-[11px] font-bold uppercase tracking-wider text-gray-900 block leading-tight">
                        Spedizione 48h
                      </span>
                      <span className="font-sans text-[10px] text-gray-500 font-light block leading-tight">
                        Express gratuita in Italia
                      </span>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 bg-white/90 p-2.5 rounded-xs border border-[#E6D1CA]">
                    <ShieldCheck size={15} className="text-[#5C242D] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-serif text-[11px] font-bold uppercase tracking-wider text-gray-900 block leading-tight">
                        3 Rate Zero Interessi
                      </span>
                      <span className="font-sans text-[10px] text-gray-500 font-light block leading-tight">
                        PayPal, Klarna, Scalapay
                      </span>
                    </div>
                  </div>
                </div>

                {/* Privilege Registration Form */}
                <form onSubmit={handleSubmit} className="space-y-2.5" noValidate>
                  {/* Honeypot hidden input (anti-bot) */}
                  <input
                    type="text"
                    name="website_url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    style={{ display: 'none' }}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                  />

                  <div className="space-y-2">
                    <input
                      type="text"
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Il tuo nome (opzionale)"
                      className="w-full bg-white border border-[#DFC9C2] px-3.5 py-2.5 text-base sm:text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-[#5C242D] transition-colors rounded-xs"
                      disabled={status === 'loading'}
                    />

                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (status === 'error') setStatus('idle');
                      }}
                      placeholder="Il tuo indirizzo email *"
                      className="w-full bg-white border border-[#DFC9C2] px-3.5 py-2.5 text-base sm:text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-[#5C242D] transition-colors rounded-xs"
                      disabled={status === 'loading'}
                      required
                    />
                  </div>

                  {/* GDPR Consent Checkbox */}
                  <div className="flex items-start gap-2 pt-0.5">
                    <input
                      type="checkbox"
                      id="modal-gdpr-consent"
                      checked={gdprConsent}
                      onChange={(e) => {
                        setGdprConsent(e.target.checked);
                        if (status === 'error') setStatus('idle');
                      }}
                      className="mt-0.5 w-3.5 h-3.5 rounded-none border border-gray-300 text-[#5C242D] accent-[#5C242D] cursor-pointer shrink-0"
                      disabled={status === 'loading'}
                    />
                    <label
                      htmlFor="modal-gdpr-consent"
                      className="text-[10px] text-gray-600 leading-relaxed select-none cursor-pointer"
                    >
                      Accetto l&apos;
                      <Link
                        href="/privacy"
                        onClick={handleClose}
                        className="text-[#5C242D] underline hover:text-[#1A1A1A] ml-0.5 mr-0.5"
                      >
                        Informativa sulla Privacy
                      </Link>
                      e acconsento a ricevere il codice Natale e comunicazioni esclusive.
                    </label>
                  </div>

                  {/* Error Message */}
                  {status === 'error' && errorMessage && (
                    <div className="flex items-center gap-1.5 text-rose-600 text-xs pt-0.5 animate-in fade-in duration-200">
                      <AlertCircle size={14} className="shrink-0 text-rose-500" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={status === 'loading'}
                    className="w-full bg-[#4A1F26] hover:bg-[#321218] border border-[#C9A882]/40 text-white py-3 px-4 text-xs uppercase font-sans tracking-[0.22em] font-semibold transition-all duration-300 rounded-xs shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-1"
                  >
                    {status === 'loading' ? (
                      <>
                        <Loader2 size={14} className="animate-spin text-white" />
                        <span>Attivazione in corso...</span>
                      </>
                    ) : (
                      <span>Sblocca il -20% di Natale</span>
                    )}
                  </button>
                </form>

                {/* Dismiss link */}
                <div className="text-center pt-0.5">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="font-sans text-[10px] text-gray-400 hover:text-gray-700 tracking-wider uppercase underline transition-colors cursor-pointer"
                  >
                    Continua senza lo sconto -20%
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
