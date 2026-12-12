import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { isBotUserAgent } from '@/lib/bot-filter';
import { sendSupportAdminNotificationEmail } from '@/lib/email';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(req: Request) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'Formato richiesta non valido (JSON richiesto)' },
        { status: 400 }
      );
    }

    const {
      name,
      customer_name,
      customerName,
      email,
      customer_email,
      customerEmail,
      subject,
      message,
      privacy,
      gdpr_consent,
      consent,
      website_hp,
      website_url,
      confirm_hp,
      metadata = {},
    } = body || {};

    // 1. Honeypot & Bot Trapping
    const honeypot = website_hp || website_url || confirm_hp;
    const isHoneypotFilled = Boolean(honeypot && String(honeypot).trim().length > 0);

    const userAgent = (req.headers.get('user-agent') || '').slice(0, 500);
    const isBot = isBotUserAgent(userAgent);

    if (isHoneypotFilled || isBot) {
      return NextResponse.json({
        success: true,
        message: 'Messaggio inviato con successo',
      });
    }

    // 2. Trusted IP Extraction & Distributed Rate Limiting (max 5 requests / 10 min per IP)
    const ipAddress = getClientIp(req.headers);
    const rl = await checkRateLimit('contact_form', ipAddress, 5, 600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Troppe richieste. Riprova tra qualche minuto.' },
        { status: 429 }
      );
    }

    // 3. Strict Input Validation + Max Length Bounds
    const rawName = name || customer_name || customerName;
    const rawEmail = email || customer_email || customerEmail;
    const hasPrivacyConsent =
      privacy === true ||
      privacy === 'true' ||
      gdpr_consent === true ||
      consent === true;

    if (!hasPrivacyConsent) {
      return NextResponse.json(
        { error: "È necessario accettare l'informativa sulla privacy per inviare un messaggio." },
        { status: 400 }
      );
    }

    if (!rawName || typeof rawName !== 'string' || rawName.trim().length < 2 || rawName.trim().length > 120) {
      return NextResponse.json(
        { error: 'Il nome inserito non è valido (2–120 caratteri).' },
        { status: 400 }
      );
    }

    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (
      !rawEmail ||
      typeof rawEmail !== 'string' ||
      rawEmail.trim().length > 254 ||
      rawEmail.includes('..') ||
      !emailRegex.test(rawEmail.trim())
    ) {
      return NextResponse.json(
        { error: "L'indirizzo email inserito non è valido." },
        { status: 400 }
      );
    }

    if (!subject || typeof subject !== 'string' || subject.trim().length < 2 || subject.trim().length > 200) {
      return NextResponse.json(
        { error: "L'oggetto del messaggio è obbligatorio (2–200 caratteri)." },
        { status: 400 }
      );
    }

    if (!message || typeof message !== 'string' || message.trim().length < 5 || message.trim().length > 5000) {
      return NextResponse.json(
        { error: 'Il messaggio deve contenere tra 5 e 5000 caratteri.' },
        { status: 400 }
      );
    }

    const cleanName = rawName.trim();
    const cleanEmail = rawEmail.trim().toLowerCase();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    const effectiveUserAgent = userAgent || 'unknown';

    // Whitelist safe optional metadata fields only (prevents arbitrary JSONB bloat)
    const safeMetadata: Record<string, string> = {
      source: 'contact_form',
      submitted_at: new Date().toISOString(),
    };
    if (metadata && typeof metadata === 'object') {
      if (typeof (metadata as any).page === 'string') {
        safeMetadata.page = (metadata as any).page.trim().slice(0, 200);
      }
      if (typeof (metadata as any).order_id === 'string') {
        safeMetadata.order_id = (metadata as any).order_id.trim().slice(0, 64);
      }
    }

    // 4. Insert into Supabase support_messages table
    const insertPayload = {
      customer_name: cleanName,
      customer_email: cleanEmail,
      subject: cleanSubject,
      message: cleanMessage,
      status: 'unread',
      ip_address: ipAddress,
      user_agent: effectiveUserAgent,
      metadata: safeMetadata,
    };

    const { data: ticketRecord, error: dbError } = await supabaseAdmin
      .from('support_messages')
      .insert(insertPayload)
      .select()
      .single();

    if (dbError || !ticketRecord) {
      console.error('❌ Errore inserimento messaggio di supporto in Supabase:', dbError);
      return NextResponse.json(
        { error: "Si è verificato un errore durante l'invio del messaggio. Riprova più tardi." },
        { status: 500 }
      );
    }

    // 5. Send Admin Alert Email via Resend
    try {
      await sendSupportAdminNotificationEmail({
        ticketId: ticketRecord.id,
        customerName: cleanName,
        customerEmail: cleanEmail,
        subject: cleanSubject,
        message: cleanMessage,
        ipAddress,
        userAgent: effectiveUserAgent,
        createdAt: ticketRecord.created_at || safeMetadata.submitted_at,
      });
    } catch (emailError) {
      console.warn("⚠️ Errore non bloccante durante l'invio dell'email di notifica admin:", emailError);
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Messaggio inviato con successo',
        ticket_id: ticketRecord.id,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('❌ Eccezione non gestita in /api/contact:', error);
    return NextResponse.json(
      { error: 'Errore interno del server' },
      { status: 500 }
    );
  }
}
