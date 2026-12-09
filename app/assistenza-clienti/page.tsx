import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { MessageCircle, Mail, Clock, ShieldCheck, Sparkles } from 'lucide-react';
import ContactForm from '@/components/ContactForm';
import FaqSection from '@/components/FaqSection';

export const metadata: Metadata = {
  title: 'Servizio Concierge & Assistenza Clienti Isabel Pepe',
  description:
    'Contatta il Concierge Isabel Pepe per consulenza personalizzata sui gioielli, consigli taglia, packaging regalo, ordini e assistenza post-vendita dedicata.',
  openGraph: {
    title: 'Concierge & Assistenza Clienti Dedicata | Isabel Pepe',
    description:
      'Il team Isabel Pepe è a tua disposizione per guidarti nella scelta del regalo ideale o assisterti con ordini, spedizioni e garanzie. Risposte in 24 ore.',
  },
  twitter: {
    title: 'Servizio Concierge & Assistenza Clienti | Isabel Pepe',
    description:
      'Consulenza personalizzata su gioielli, consigli regalo e supporto ordini da parte del nostro team concierge.',
  },
};

export default function AssistenzaClientiPage() {
  return (
    <div className="bg-white min-h-screen pt-28 sm:pt-32 pb-24 px-4 sm:px-6 text-[#1A1A1A]">
      <div className="max-w-5xl mx-auto">
        
        {/* HERO SECTION */}
        <div className="relative rounded-3xl overflow-hidden shadow-2xl border border-[#F0E6E1] mb-12 aspect-[16/9] sm:aspect-[21/9] bg-[#FAF8F5]">
          <img 
            src="https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev/brand/editorial/03_cofanetto-luxury-packaging.jpg" 
            alt="Isabel Pepe — Servizio Clienti & Cofanetto Luxury" 
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent"></div>
          
          <div className="absolute bottom-6 sm:bottom-10 left-6 sm:left-12 right-6 sm:right-12 text-white">
            <span className="font-sans text-[10px] sm:text-xs text-[#E8D7D3] uppercase tracking-[0.35em] font-semibold block mb-2">
              Servizio Clienti & Assistenza Dedicata
            </span>
            <h1 className="font-serif text-3xl sm:text-5xl lg:text-6xl tracking-widest uppercase leading-tight drop-shadow-md">
              Assistenza Clienti
            </h1>
            <p className="text-xs sm:text-sm text-gray-200 font-light max-w-xl mt-2 leading-relaxed hidden sm:block">
              Siamo a tua completa disposizione per consigli di stile, informazioni su ordini e supporto dedicato.
            </p>
          </div>
        </div>

        {/* BOX WHATSAPP - TEMPORANEAMENTE NASCOSTO IN ATTESA DI WHATSAPP BUSINESS API UFFICIALE META CON CHAT BACKEND */}
        {/*
        <div className="bg-[#FAF8F5] border border-[#F0E6E1] p-8 sm:p-10 rounded-3xl mb-16 shadow-sm flex flex-col md:flex-row items-center justify-between gap-8">
          <div className="flex items-center gap-6">
            <div className="w-16 h-16 rounded-full bg-[#25D366]/10 text-[#25D366] flex items-center justify-center flex-shrink-0 shadow-inner">
              <MessageCircle size={36} strokeWidth={1.5} />
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-[0.25em] text-[#C0A09A] font-semibold block mb-1">
                Risposta Istantanea
              </span>
              <h2 className="font-serif text-2xl text-gray-900 tracking-wider">
                Chatta con il Servizio Clienti
              </h2>
              <p className="font-sans text-xs text-gray-600 font-light mt-1">
                Contatta il nostro team per assistenza immediata.
              </p>
            </div>
          </div>
          
          <a 
            href="https://wa.me/393280000000?text=Ciao%20Isabel%20Pepe!%20Vorrei%20informazioni%20su%20un%20gioiello." 
            target="_blank"
            rel="noopener noreferrer"
            className="bg-[#25D366] hover:bg-[#20ba5a] text-white font-sans text-xs font-semibold uppercase tracking-[0.2em] px-8 py-4 rounded-full transition-all duration-300 flex items-center gap-3 shadow-lg hover:shadow-xl whitespace-nowrap"
          >
            <MessageCircle size={18} />
            Apri Chat WhatsApp
          </a>
        </div>
        */}

        {/* CANALI DI CONTATTO & INFO */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-20">
          
          <div className="border border-gray-100 p-8 rounded-2xl text-center hover:border-[#C0A09A]/50 transition-colors duration-300 bg-white shadow-sm flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-full bg-[#C0A09A]/10 text-[#C0A09A] flex items-center justify-center mx-auto mb-4">
                <Mail size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg tracking-wider text-gray-900 uppercase mb-2">Email Ufficiali</h3>
              <p className="text-xs text-gray-500 font-light mb-3">Scrivici per qualsiasi richiesta. Ti risponderemo entro 24 ore.</p>
            </div>
            <div className="space-y-1.5 text-xs font-mono font-medium text-[#C0A09A]">
              <div>
                <span className="text-[10px] text-gray-400 font-sans uppercase block">Assistenza Ordini:</span>
                <a href="mailto:info@isabelpepe.com" className="hover:underline">info@isabelpepe.com</a>
              </div>
              <div className="pt-1">
                <span className="text-[10px] text-gray-400 font-sans uppercase block">Resi & Garanzie:</span>
                <a href="mailto:info@isabelpepe.com" className="hover:underline">info@isabelpepe.com</a>
              </div>
              <div className="pt-1">
                <span className="text-[10px] text-gray-400 font-sans uppercase block">Info Generali:</span>
                <a href="mailto:info@isabelpepe.com" className="hover:underline">info@isabelpepe.com</a>
              </div>
            </div>
          </div>

          <div className="border border-gray-100 p-8 rounded-2xl text-center hover:border-[#C0A09A]/50 transition-colors duration-300 bg-white shadow-sm flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-full bg-[#C0A09A]/10 text-[#C0A09A] flex items-center justify-center mx-auto mb-4">
                <Clock size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg tracking-wider text-gray-900 uppercase mb-2">Orari & Disponibilità</h3>
              <p className="text-xs text-gray-500 font-light mb-4">Il nostro team è a tua completa disposizione per ogni richiesta.</p>
            </div>
            <div className="bg-[#FAF8F5] p-3.5 rounded-xl border border-[#F0E6E1]/60 text-xs text-gray-600 font-light space-y-1">
              <p className="font-medium text-gray-900">Supporto Clienti</p>
              <p>Lunedì – Sabato: 09:00 – 19:00</p>
              <p className="text-[10px] text-gray-400">Ordini online attivi 24/7</p>
            </div>
          </div>

          <div className="border border-gray-100 p-8 rounded-2xl text-center hover:border-[#C0A09A]/50 transition-colors duration-300 bg-white shadow-sm flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-full bg-[#C0A09A]/10 text-[#C0A09A] flex items-center justify-center mx-auto mb-4">
                <ShieldCheck size={22} strokeWidth={1.5} />
              </div>
              <h3 className="font-serif text-lg tracking-wider text-gray-900 uppercase mb-2">Garanzia & Autenticità</h3>
              <p className="text-xs text-gray-500 font-light mb-4">Ogni creazione include il certificato di autenticità e la garanzia legale di conformità 24 mesi.</p>
            </div>
            <Link href="/garanzia" className="text-xs uppercase tracking-widest text-[#C0A09A] font-semibold hover:underline block pt-2">
              Termini della Garanzia →
            </Link>
          </div>

        </div>

        {/* DOMANDE FREQUENTI (FAQ) */}
        <div className="mb-20">
          <div className="text-center mb-12">
            <h2 className="font-serif text-3xl tracking-widest uppercase text-gray-900 mb-3">
              Domande Frequenti
            </h2>
            <p className="text-xs text-gray-500 font-light tracking-wide uppercase">
              Tutto quello che c'è da sapere sulle nostre collezioni e sui servizi
            </p>
          </div>

          <FaqSection />
        </div>

        {/* FORM DI CONTATTO CLIENT COMPONENT */}
        <ContactForm />

        {/* Ritorna alla Home */}
        <div className="mt-16 text-center">
          <Link href="/" className="inline-block text-xs uppercase tracking-[0.25em] text-gray-400 hover:text-gray-900 transition-colors">
            ← Torna alla Home
          </Link>
        </div>

      </div>
    </div>
  );
}
