'use client';

import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface FaqItem {
  question: string;
  answer: string;
}

const defaultFaqs: FaqItem[] = [
  {
    question: "Come posso tracciare il mio ordine?",
    answer: "Non appena il tuo ordine viene affidato al corriere espresso (Poste Italiane / SDA), riceverai una mail di conferma contenente il codice di tracciamento unico (Tracking Code). Potrai monitorare lo stato della consegna in tempo reale."
  },
  {
    question: "Quali sono i tempi e i costi di spedizione?",
    answer: "Spediamo in 48 ore lavorative in tutta Italia con corriere espresso (Poste Italiane / SDA). La spedizione express è SEMPRE GRATUITA su tutti gli ordini, senza alcun minimo di spesa."
  },
  {
    question: "Come posso effettuare un reso?",
    answer: "In conformità al Codice del Consumo, puoi restituire il gioiello entro 14 giorni di calendario dalla consegna. Eccezionalmente per i regali di Natale, il reso e il cambio misura per gli ordini di dicembre sono estesi fino al 30 Dicembre (o entro 14 giorni dalla consegna, se successivi). Il gioiello deve essere integro, mai indossato e nella sua confezione originale completa di Cofanetto Luxury e certificato. Per avviare la procedura ti basterà inviare un'email a info@isabelpepe.com indicando il tuo numero d'ordine."
  },
  {
    question: "La confezione regalo e la garanzia sono incluse?",
    answer: "Assolutamente sì. Ogni creazione Isabel Pepe include il Cofanetto Luxury: astuccio rigido di lusso, panno speciale in microfibra per la pulizia quotidiana e il Certificato Gemmologico Ufficiale GRA per tutte le creazioni con pietre Moissanite."
  },
  {
    question: "I gioielli sono resistenti all'acqua e anallergici?",
    answer: "Sì, tutti i nostri gioielli hanno una base in 100% Argento Sterling 925 anallergico e nichel-free. Per le versioni dorate utilizziamo una placcatura in Oro 18K da 1 Micron (fino a 20 volte più spessa della comune bigiotteria), mentre per le versioni silver utilizziamo una finitura a specchio in Rodio Puro. Il tutto è sigillato dallo scudo invisibile E-Coating, un nano-trattamento molecolare trasparente che protegge il metallo da acqua, sudore e ossidazione."
  },
  {
    question: "Quali gioielli Isabel Pepe sono più consigliati come regalo di Natale per una donna?",
    answer: "Per un regalo di Natale elegante e senza tempo, le nostre creazioni più scelte sono i punti luce e gli anelli solitari in Moissanite certificata GRA VVS1 D-Color, gli orecchini a goccia e le collane sottili in Argento Sterling 925 placcato Oro 18K. Ogni modello unisce design Old Money e luminosità da alta gioielleria."
  },
  {
    question: "Il regalo di Natale arriva già pronto da donare e in tempo per le feste?",
    answer: "Sì, ogni ordine viene spedito con corriere espresso gratuito in 48 ore lavorative in tutta Italia e arriva già all'interno del Cofanetto Luxury Isabel Pepe, completo di astuccio rigido, panno in microfibra e certificato di autenticità GRA per le creazioni con Moissanite."
  }
];

export default function FaqSection({ faqs = defaultFaqs }: { faqs?: FaqItem[] }) {
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const toggleFaq = (index: number) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      {faqs.map((faq, index) => (
        <div 
          key={index}
          className="border border-gray-200 rounded-lg overflow-hidden transition-all duration-300"
        >
          <button
            onClick={() => toggleFaq(index)}
            className="w-full p-6 text-left flex items-center justify-between bg-white hover:bg-[#FAF8F5] transition-colors cursor-pointer"
          >
            <span className="font-serif text-base text-gray-900 tracking-wide">
              {faq.question}
            </span>
            <ChevronDown 
              size={18} 
              className={`text-[#C0A09A] transition-transform duration-300 ${openFaq === index ? 'rotate-180' : ''}`} 
            />
          </button>
          {openFaq === index && (
            <div className="px-6 pb-6 pt-2 bg-[#FAF8F5] text-xs text-gray-600 leading-relaxed font-light border-t border-gray-100">
              {faq.answer}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
