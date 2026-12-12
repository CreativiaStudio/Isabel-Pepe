// lib/packlink.ts
// Client per le API ufficiali di Packlink PRO per Isabel Pepe

const PACKLINK_API_KEY = process.env.PACKLINK_API_KEY || '';
const BASE_URL = 'https://api.packlink.com/v1';

export interface PacklinkAddress {
  name: string;
  first_name?: string;
  surname?: string;
  last_name?: string;
  company?: string;
  street1: string;
  street2?: string;
  zip_code: string;
  postal_code?: string;
  zip?: string;
  city: string;
  state?: string;
  country: string; // ISO 2 (es. 'IT')
  phone: string;
  email: string;
}

export interface PacklinkPackage {
  weight: number; // in kg (es. 0.2)
  length: number; // in cm (es. 15)
  width: number;  // in cm (es. 15)
  height: number; // in cm (es. 5)
}

export interface CreateShipmentPayload {
  content: string;
  source?: string;
  packages: PacklinkPackage[];
  from: PacklinkAddress;
  to: PacklinkAddress;
  additional_data?: Record<string, any>;
}

// Mittente Predefinito per Isabel Pepe (Separazione Nome/Cognome & CAP Garantiti)
export const DEFAULT_SENDER: PacklinkAddress = {
  name: process.env.PACKLINK_SENDER_FIRST_NAME || 'Isabel',
  first_name: process.env.PACKLINK_SENDER_FIRST_NAME || 'Isabel',
  surname: process.env.PACKLINK_SENDER_LAST_NAME || 'Pepe',
  last_name: process.env.PACKLINK_SENDER_LAST_NAME || 'Pepe',
  company: process.env.PACKLINK_SENDER_COMPANY || 'Isabel Pepe',
  street1: process.env.PACKLINK_SENDER_STREET || 'Atelier Isabel Pepe',
  zip_code: process.env.PACKLINK_SENDER_ZIP || '84133',
  city: process.env.PACKLINK_SENDER_CITY || 'Salerno',
  country: 'IT',
  phone: process.env.PACKLINK_SENDER_PHONE || '+393663568373',
  email: process.env.PACKLINK_SENDER_EMAIL || 'info@isabelpepe.com'
};

// Formatta l'indirizzo secondo lo standard rigoroso di Packlink PRO API
function formatPacklinkAddress(addr: any): any {
  const result: any = {
    name: addr.first_name || addr.name || '',
    surname: addr.surname || addr.last_name || '',
    company: addr.company || '',
    street1: addr.street1 || '',
    street2: addr.street2 || '',
    zip_code: String(addr.zip_code || addr.postal_code || addr.zip || '').trim(),
    city: addr.city || '',
    country: addr.country || 'IT',
    phone: addr.phone || '',
    email: addr.email || ''
  };
  // Nota: per l'Italia non inviare la sigla della provincia in 'state' (es. 'SP' o 'SA'),
  // altrimenti il modulo di verifica a cascata di Packlink rifiuta il Paese/Città considerandolo non conforme.
  if (addr.state && addr.country !== 'IT') {
    result.state = addr.state;
  }
  return result;
}

// Pacco Standard Predefinito per i gioielli (Box Magnetico Rigido 30x20x8 cm - ASIN B0GFD6XWB6)
export const DEFAULT_PACKAGE: PacklinkPackage = {
  weight: 0.5, // 500 grammi (Box lusso + cofanetto + gioiello + certificato)
  length: 30,  // 30 cm
  width: 20,   // 20 cm
  height: 8    // 8 cm (7.6 cm effettivi)
};

/**
 * Risolve l'ID univoco Packlink (zip_code_id) e la postal_zone per garantire
 * che l'interfaccia React di Packlink PRO pre-compili e validi Country e Città/CAP
 * senza mostrare errori di campo obbligatorio.
 */
const PACKLINK_REF_RE = /^[A-Z0-9_-]{4,40}$/i;
const ISO2_RE = /^[A-Z]{2}$/i;

function sanitizePacklinkReference(reference: string): string | null {
  if (typeof reference !== 'string') return null;
  const trimmed = reference.trim();
  return PACKLINK_REF_RE.test(trimmed) ? trimmed : null;
}

export async function resolvePacklinkLocation(country: string, postalCode: string, city?: string): Promise<{
  postal_zone_id?: number | string;
  postal_zone_name?: string;
  zip_code_id?: string;
}> {
  if (!PACKLINK_API_KEY) return {};
  try {
    const safeCountry = typeof country === 'string' && ISO2_RE.test(country.trim()) ? country.trim().toUpperCase() : 'IT';
    const q = encodeURIComponent(String(postalCode || '').trim());
    const res = await fetch(`${BASE_URL}/locations/postalcodes?platform=PRO&platform_country=${encodeURIComponent(safeCountry)}&postalzone=113&q=${q}`, {
      headers: { 'Authorization': PACKLINK_API_KEY }
    });
    if (!res.ok) return {};
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) return {};

    let match = list[0];
    if (city && list.length > 1) {
      const cityLower = city.trim().toLowerCase();
      const exact = list.find((item: any) => item.city && item.city.toLowerCase() === cityLower);
      if (exact) match = exact;
    }

    return {
      postal_zone_id: match.postal_zone_id || 113,
      postal_zone_name: match.state || 'Italia',
      zip_code_id: match.id
    };
  } catch (err) {
    console.warn('Errore risoluzione location Packlink:', err);
    return {};
  }
}

/**
 * Crea una spedizione bozza (Draft) su Packlink PRO
 */
export async function createPacklinkDraft(order: any): Promise<{ reference?: string; error?: string }> {
  if (!PACKLINK_API_KEY) {
    return { error: 'Chiave API Packlink PRO non configurata in .env.local' };
  }

  const shippingAddr = order.shipping_address || {};
  
  // Estrazione e separazione automatica Nome e Cognome per il destinatario
  let firstName = (shippingAddr.first_name || '').trim();
  let lastName = (shippingAddr.last_name || shippingAddr.surname || '').trim();

  if (!firstName || !lastName) {
    const fullName = (order.customer_name || `${firstName} ${lastName}`).trim();
    const nameParts = fullName.split(/\s+/);
    if (nameParts.length >= 2) {
      firstName = firstName || nameParts[0];
      lastName = lastName || nameParts.slice(1).join(' ');
    } else {
      firstName = firstName || fullName || 'Cliente';
      lastName = lastName || 'IsabelPepe';
    }
  }

  const postalCode = String(shippingAddr.postal_code || shippingAddr.zip_code || shippingAddr.zip || '00100').trim();
  const city = shippingAddr.city || 'Roma';
  const state = shippingAddr.state || shippingAddr.province || '';
  const recipientEmail = order.customer_email || 'cliente@isabelpepe.com';

  const recipient: PacklinkAddress = {
    name: firstName,
    first_name: firstName,
    surname: lastName,
    last_name: lastName,
    company: shippingAddr.company || '',
    street1: shippingAddr.line1 || shippingAddr.street || 'Indirizzo non fornito',
    street2: shippingAddr.line2 || '',
    zip_code: postalCode,
    city: city,
    state: state,
    country: shippingAddr.country || 'IT',
    phone: shippingAddr.phone || order.customer_phone || '+393400000000',
    email: recipientEmail
  };

  const firstItem = Array.isArray(order.items) && order.items.length > 0 ? order.items[0] : null;
  const contentDescription = firstItem ? `${firstItem.name} ${firstItem.sku || ''}`.trim() : 'Gioielli Isabel Pepe';

  // Risoluzione dinamica location destinatario per il frontend React di Packlink PRO
  const toLocation = await resolvePacklinkLocation(recipient.country, recipient.zip_code, recipient.city);

  const payload: CreateShipmentPayload = {
    content: contentDescription,
    source: 'API_ISABEL_PEPE',
    packages: [DEFAULT_PACKAGE],
    from: formatPacklinkAddress(DEFAULT_SENDER),
    to: formatPacklinkAddress(recipient),
    additional_data: {
      postal_zone_id_from: 113,
      postal_zone_name_from: 'Italia',
      zip_code_id_from: 'd186ebd4-b9b1-44a7-92e5-9edcfd3e52a6',
      ...(toLocation.zip_code_id ? {
        postal_zone_id_to: toLocation.postal_zone_id || 113,
        postal_zone_name_to: toLocation.postal_zone_name || 'Italia',
        zip_code_id_to: toLocation.zip_code_id
      } : {})
    }
  };

  try {
    const res = await fetch(`${BASE_URL}/shipments`, {
      method: 'POST',
      headers: {
        'Authorization': PACKLINK_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      console.error('Packlink API error:', errData);
      return { error: errData.message || `Errore Packlink (${res.status})` };
    }

    const data = await res.json();
    return { reference: data.reference || data.packlink_reference };
  } catch (err: any) {
    console.error('Errore chiamata Packlink:', err);
    return { error: err.message || 'Errore di connessione a Packlink' };
  }
}

/**
 * Recupera i dettagli ed il tracciamento di una spedizione da Packlink PRO
 */
export async function getPacklinkShipmentDetails(reference: string) {
  if (!PACKLINK_API_KEY) return null;
  const safeRef = sanitizePacklinkReference(reference);
  if (!safeRef) return null;

  try {
    const res = await fetch(`${BASE_URL}/shipments/${encodeURIComponent(safeRef)}`, {
      headers: {
        'Authorization': PACKLINK_API_KEY,
        'Content-Type': 'application/json'
      }
    });

    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error('Errore recupero dettagli Packlink:', err);
    return null;
  }
}

/**
 * Recupera l'URL dell'etichetta PDF di spedizione
 */
export async function getPacklinkLabelUrl(reference: string): Promise<string[] | null> {
  if (!PACKLINK_API_KEY) return null;
  const safeRef = sanitizePacklinkReference(reference);
  if (!safeRef) return null;

  try {
    const res = await fetch(`${BASE_URL}/shipments/${encodeURIComponent(safeRef)}/labels`, {
      headers: {
        'Authorization': PACKLINK_API_KEY,
        'Content-Type': 'application/json'
      }
    });

    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch (err) {
    console.error('Errore recupero etichetta Packlink:', err);
    return null;
  }
}
