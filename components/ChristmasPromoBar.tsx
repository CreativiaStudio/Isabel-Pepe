'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function ChristmasPromoBar() {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText('NATALE20').catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  };

  return (
    <div className="bg-[#4A282D] text-[#FAF6F4] text-[10px] sm:text-[11px] tracking-[0.1em] sm:tracking-[0.14em] uppercase py-2 sm:py-2.5 px-3 sm:px-4 text-center flex items-center justify-center gap-2 sm:gap-2.5 whitespace-nowrap overflow-hidden border-b border-[#C8969A]/30">
      <span className="font-medium sm:hidden">
        Natale · <strong className="text-[#E7C6C8]">-20%</strong> · Codice
      </span>
      <span className="font-medium hidden sm:inline">
        Natale in Atelier · <strong className="text-[#E7C6C8]">-20%</strong> su tutta la collezione con il codice
      </span>
      <button
        type="button"
        onClick={handleCopy}
        title="Copia codice sconto NATALE20"
        className="inline-flex items-center gap-1.5 bg-[#C8969A]/20 hover:bg-[#C8969A]/35 border border-[#C8969A]/60 text-white px-2.5 py-0.5 rounded-sm font-semibold tracking-[0.18em] transition cursor-pointer"
      >
        <span>NATALE20</span>
        {copied ? <Check size={11} className="text-[#E7C6C8]" /> : <Copy size={11} className="text-[#E7C6C8]" />}
      </button>
      <span className="hidden md:inline text-[#C8969A]/60">·</span>
      <span className="hidden md:inline text-[#FAF6F4]/85 normal-case tracking-[0.06em]">
        Cofanetto Regalo Luxury e Spedizione Express 48h inclusi (ordina entro il 18 Dicembre)
      </span>
    </div>
  );
}
