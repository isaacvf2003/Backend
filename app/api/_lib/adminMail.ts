import nodemailer from "nodemailer";
import {
  getAdminMailFrom,
  getMailProvider,
  getResendApiKey,
  getSmtpHost,
  getSmtpPass,
  getSmtpPort,
  getSmtpUser,
  isSmtpSecure,
} from "@/app/lib/adminSecurity";

type Locale = "es" | "en" | "pt" | "it";

function normalizeLocale(value?: string | null): Locale {
  const raw = String(value ?? "es").toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  if (raw.startsWith("it")) return "it";
  return "es";
}

function greetingByHour(locale: Locale, date = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" }).format(date));
  const slot = hour < 12 ? "morning" : hour < 20 ? "afternoon" : "night";
  const map = {
    es: { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches" },
    en: { morning: "Good morning", afternoon: "Good afternoon", night: "Good evening" },
    pt: { morning: "Bom dia", afternoon: "Boa tarde", night: "Boa noite" },
    it: { morning: "Buongiorno", afternoon: "Buon pomeriggio", night: "Buonasera" },
  } as const;
  return map[locale][slot];
}

async function sendEmail(params: { to: string; subject: string; html: string }) {
  const provider = getMailProvider();

  if (provider === "smtp") {
    const transporter = nodemailer.createTransport({
      host: getSmtpHost(),
      port: getSmtpPort(),
      secure: isSmtpSecure(),
      auth: {
        user: getSmtpUser(),
        pass: getSmtpPass(),
      },
    });

    await transporter.sendMail({
      from: getAdminMailFrom(),
      to: params.to,
      subject: params.subject,
      html: params.html,
    });
    return;
  }

  const apiKey = getResendApiKey();
  if (!apiKey) throw new Error("Missing SMTP config or RESEND_API_KEY");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: getAdminMailFrom(),
      to: [params.to],
      subject: params.subject,
      html: params.html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(body || "Email failed");
  }
}

export async function sendAdminPasswordResetCode(params: { email: string; code: string }) {
  await sendEmail({
    to: params.email,
    subject: "Codigo para cambiar tu contrasena de TravelGrin",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
        <div style="font-size:28px;font-weight:700;color:#0f172a;margin-bottom:20px">TravelGrin</div>
        <h1 style="font-size:24px;margin:0 0 12px">Cambio de contrasena</h1>
        <p style="font-size:16px;line-height:1.5;margin:0 0 12px">Recibimos una solicitud para cambiar la contrasena del panel admin.</p>
        <p style="font-size:16px;line-height:1.5;margin:0 0 16px">Tu codigo de verificacion es:</p>
        <div style="font-size:32px;font-weight:700;letter-spacing:8px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:16px;padding:18px;text-align:center;margin-bottom:18px">${params.code}</div>
        <p style="font-size:14px;line-height:1.5;color:#475569">El codigo vence en 15 minutos. Si no solicitaste este cambio, ignora este mensaje.</p>
      </div>
    `,
  });
}

export async function sendTravelServiceReceivedEmail(params: { email: string; locale?: string | null }) {
  const locale = normalizeLocale(params.locale);
  const subjectMap = {
    es: "Recibimos tu formulario en TravelGrin",
    en: "We received your TravelGrin form",
    pt: "Recebemos seu formulário na TravelGrin",
    it: "Abbiamo ricevuto il tuo modulo su TravelGrin",
  } as const;
  const messageMap = {
    es: "Gracias por tu registro. Estaremos revisando tu formulario y pronto nos pondremos en contacto contigo.",
    en: "Thank you for registering. We will review your form and contact you soon.",
    pt: "Obrigado pelo seu registro. Vamos revisar seu formulário e entraremos em contato em breve.",
    it: "Grazie per la registrazione. Esamineremo il tuo modulo e ti contatteremo presto.",
  } as const;

  await sendEmail({
    to: params.email,
    subject: subjectMap[locale],
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
        <div style="font-size:28px;font-weight:700;color:#0f172a;margin-bottom:20px">TravelGrin</div>
        <p style="font-size:16px;line-height:1.5;margin:0 0 12px">${greetingByHour(locale)},</p>
        <p style="font-size:16px;line-height:1.5;margin:0">${messageMap[locale]}</p>
      </div>
    `,
  });
}

export async function sendTravelServiceStatusEmail(params: {
  email: string;
  status: "aprobado" | "rechazado" | "falta info" | "pendiente";
  reason?: string;
  reapplyUrl?: string;
  locale?: string | null;
  recipientName?: string | null;
  keepFreeUrl?: string;
  featuredOneTimeUrl?: string;
  featuredMonthlyUrl?: string;
}) {
  if (getMailProvider() === "none") return;
  const locale = normalizeLocale(params.locale);
  const greeting = greetingByHour(locale);
  const person = params.recipientName?.trim();

  const dictionary = {
    es: {
      subject: {
        aprobado: "Tu publicación fue aceptada en TravelGrin",
        rechazado: "Actualización de tu publicación en TravelGrin",
        "falta info": "Tu solicitud necesita más información",
        pendiente: "Tu publicación está en revisión",
      },
      approved: "Tu publicación fue aceptada y pronto la verás publicada en la web.",
      rejected: "Tu publicación fue rechazada por el siguiente motivo:",
      missing: "Tu solicitud necesita más información para poder ser revisada correctamente.",
      reason: "Motivo / información faltante",
      reapply: "Te dejamos el enlace para que puedas completar nuevamente el formulario.",
      cta: "Completar nuevamente formulario",
      thanks: "Muchas gracias.",
      sign: "Saludos cordiales,<br/>Equipo de Travelgrin.",
      pending: "Tu publicación sigue en revisión.",
    },
    en: {
      subject: {
        aprobado: "Your publication was accepted on TravelGrin",
        rechazado: "Update about your TravelGrin publication",
        "falta info": "More information is needed for your request",
        pendiente: "Your publication is under review",
      },
      approved: "Your publication was accepted and you will see it published on the website soon.",
      rejected: "Your publication was rejected for the following reason:",
      missing: "Your request needs more information to be reviewed correctly.",
      reason: "Reason / missing information",
      reapply: "Here is the link so you can complete the form again.",
      cta: "Complete the form again",
      thanks: "Thank you very much.",
      sign: "Best regards,<br/>Travelgrin Team.",
      pending: "Your publication is still under review.",
    },
    pt: {
      subject: {
        aprobado: "Sua publicação foi aceita na TravelGrin",
        rechazado: "Atualização da sua publicação na TravelGrin",
        "falta info": "Sua solicitação precisa de mais informações",
        pendiente: "Sua publicação está em revisão",
      },
      approved: "Sua publicação foi aceita e em breve você a verá publicada no site.",
      rejected: "Sua publicação foi rejeitada pelo seguinte motivo:",
      missing: "Sua solicitação precisa de mais informações para ser revisada corretamente.",
      reason: "Motivo / informação faltante",
      reapply: "Deixamos o link para você preencher novamente o formulário.",
      cta: "Preencher formulário novamente",
      thanks: "Muito obrigado.",
      sign: "Atenciosamente,<br/>Equipe Travelgrin.",
      pending: "Sua publicação ainda está em revisão.",
    },
    it: {
      subject: {
        aprobado: "La tua pubblicazione è stata accettata su TravelGrin",
        rechazado: "Aggiornamento sulla tua pubblicazione TravelGrin",
        "falta info": "La tua richiesta necessita di più informazioni",
        pendiente: "La tua pubblicazione è in revisione",
      },
      approved: "La tua pubblicazione è stata accettata e presto la vedrai pubblicata sul sito.",
      rejected: "La tua pubblicazione è stata rifiutata per il seguente motivo:",
      missing: "La tua richiesta necessita di più informazioni per essere revisionata correttamente.",
      reason: "Motivo / informazioni mancanti",
      reapply: "Ti lasciamo il link per compilare nuovamente il modulo.",
      cta: "Compila di nuovo il modulo",
      thanks: "Grazie mille.",
      sign: "Cordiali saluti,<br/>Team Travelgrin.",
      pending: "La tua pubblicazione è ancora in revisione.",
    },
  } as const;

  const txt = dictionary[locale];
  const statusText = params.status === "aprobado" ? txt.approved : params.status === "rechazado" ? txt.rejected : params.status === "falta info" ? txt.missing : txt.pending;
  const reasonBlock = params.reason?.trim() && ["rechazado", "falta info"].includes(params.status)
    ? `<div style="margin-top:14px;padding:12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0"><div style="font-weight:600;margin-bottom:6px">${txt.reason}</div><div>${params.reason.trim()}</div></div>`
    : "";
  const reapplyBlock = params.reapplyUrl && ["rechazado", "falta info"].includes(params.status)
    ? `<p style="font-size:15px;line-height:1.5;margin:14px 0 0">${txt.reapply}</p><div style="margin-top:14px"><a href="${params.reapplyUrl}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:10px 14px;border-radius:10px;font-weight:600">${txt.cta}</a></div>`
    : "";
  const optionsBlock = params.status === "aprobado"
    ? `
      <div style="margin-top:14px;padding:12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0">
        <div style="font-weight:600;margin-bottom:10px">Opciones de plan</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${params.keepFreeUrl ? `<a href="${params.keepFreeUrl}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:8px 12px;border-radius:10px;font-weight:600">Seguir gratis</a>` : ""}
          ${params.featuredOneTimeUrl ? `<a href="${params.featuredOneTimeUrl}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:8px 12px;border-radius:10px;font-weight:600">Pagar 120 días</a>` : ""}
          ${params.featuredMonthlyUrl ? `<a href="${params.featuredMonthlyUrl}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:8px 12px;border-radius:10px;font-weight:600">Pagar mensual</a>` : ""}
        </div>
      </div>
    `
    : "";

  await sendEmail({
    to: params.email,
    subject: txt.subject[params.status],
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a"><div style="font-size:28px;font-weight:700;color:#0f172a;margin-bottom:20px">TravelGrin</div><p style="font-size:16px;line-height:1.5;margin:0 0 12px">${greeting}${person ? `, ${person}` : ""}.</p><p style="font-size:15px;line-height:1.5;margin:0">${statusText}</p>${reasonBlock}${reapplyBlock}${optionsBlock}<p style="font-size:15px;line-height:1.5;margin:16px 0 0">${txt.thanks}</p><p style="font-size:15px;line-height:1.5;margin:10px 0 0">${txt.sign}</p></div>`,
  }).catch(() => null);
}

export async function sendTravelServicePaymentAdminEmail(params: {
  serviceId: string;
  provider: string;
  status: string;
  payerEmail?: string | null;
  externalReference?: string | null;
  providerPaymentId?: string | null;
}) {
  if (getMailProvider() === "none") return;
  const to = process.env.ADMIN_ALERT_EMAIL?.trim();
  if (!to) return;
  const statusLabel = String(params.status ?? "").toUpperCase();
  await sendEmail({
    to,
    subject: `[TravelGrin] Pago ${statusLabel} - Publicacion ${params.serviceId}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a">
        <h2 style="margin:0 0 14px">Notificacion automatica de pago</h2>
        <p style="margin:0 0 10px"><strong>Estado:</strong> ${statusLabel}</p>
        <p style="margin:0 0 10px"><strong>Provider:</strong> ${params.provider}</p>
        <p style="margin:0 0 10px"><strong>Publicacion/Service ID:</strong> ${params.serviceId}</p>
        <p style="margin:0 0 10px"><strong>Email usuario:</strong> ${params.payerEmail ?? "-"}</p>
        <p style="margin:0 0 10px"><strong>Referencia externa:</strong> ${params.externalReference ?? "-"}</p>
        <p style="margin:0 0 10px"><strong>Payment ID provider:</strong> ${params.providerPaymentId ?? "-"}</p>
      </div>
    `,
  }).catch(() => null);
}

export async function sendTravelServiceExpiryReminderEmail(params: {
  email: string;
  locale?: string | null;
  publicationName?: string | null;
  expirationIso: string;
  keepFreeUrl: string;
  featuredOneTimeUrl: string;
  featuredMonthlyUrl: string;
}) {
  const locale = normalizeLocale(params.locale);
  const subjectMap = {
    es: "Tu publicación está por caducar en TravelGrin",
    en: "Your publication is about to expire on TravelGrin",
    pt: "Sua publicação está prestes a expirar na TravelGrin",
    it: "La tua pubblicazione sta per scadere su TravelGrin",
  } as const;
  const cta = {
    es: { free: "Seguir gratis", oneTime: "Pagar 120 días", monthly: "Pagar mensual" },
    en: { free: "Keep free", oneTime: "Pay 120 days", monthly: "Pay monthly" },
    pt: { free: "Continuar grátis", oneTime: "Pagar 120 dias", monthly: "Pagar mensal" },
    it: { free: "Continua gratis", oneTime: "Paga 120 giorni", monthly: "Paga mensile" },
  } as const;
  const label = cta[locale];
  await sendEmail({
    to: params.email,
    subject: subjectMap[locale],
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a">
        <h2 style="margin:0 0 12px">TravelGrin</h2>
        <p style="margin:0 0 10px">Tu publicación ${params.publicationName ? `<strong>${params.publicationName}</strong>` : ""} está por caducar el ${new Date(params.expirationIso).toLocaleString("es-AR")}.</p>
        <p style="margin:0 0 16px">Elegí cómo querés continuar:</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <a href="${params.keepFreeUrl}" style="padding:10px 14px;border-radius:10px;background:#0ea5b7;color:#fff;text-decoration:none;font-weight:600">${label.free}</a>
          <a href="${params.featuredOneTimeUrl}" style="padding:10px 14px;border-radius:10px;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:600">${label.oneTime}</a>
          <a href="${params.featuredMonthlyUrl}" style="padding:10px 14px;border-radius:10px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:600">${label.monthly}</a>
        </div>
      </div>
    `,
  }).catch(() => null);
}

export async function sendProviderPortalMagicLinkEmail(params: {
  email: string;
  locale?: string | null;
  magicLink: string;
}) {
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Acceso seguro a tu mini panel de TravelGrin",
      intro: "Te compartimos un acceso seguro para entrar a tu mini panel.",
      cta: "Entrar al mini panel",
      details: "Este enlace es personal, vence en 20 minutos y solo puede usarse una vez.",
      session: "Después de entrar, tu sesión quedará activa durante 15 días en este dispositivo.",
    },
    en: {
      subject: "Secure access to your TravelGrin mini panel",
      intro: "Here is your secure access link to enter your mini panel.",
      cta: "Open mini panel",
      details: "This personal link expires in 20 minutes and can only be used once.",
      session: "After signing in, your session will stay active for 15 days on this device.",
    },
    pt: {
      subject: "Acesso seguro ao seu mini painel da TravelGrin",
      intro: "Aqui está seu link seguro para entrar no mini painel.",
      cta: "Entrar no mini painel",
      details: "Este link pessoal expira em 20 minutos e só pode ser usado uma vez.",
      session: "Depois de entrar, sua sessão ficará ativa por 15 dias neste dispositivo.",
    },
    it: {
      subject: "Accesso sicuro al tuo mini pannello TravelGrin",
      intro: "Ti condividiamo il link sicuro per entrare nel tuo mini pannello.",
      cta: "Apri il mini pannello",
      details: "Questo link personale scade in 20 minuti e può essere usato una sola volta.",
      session: "Dopo l'accesso, la sessione resterà attiva per 15 giorni su questo dispositivo.",
    },
  } as const;

  const txt = copy[locale];

  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a">
        <div style="font-size:28px;font-weight:700;color:#0f172a;margin-bottom:20px">TravelGrin</div>
        <p style="font-size:16px;line-height:1.5;margin:0 0 12px">${greetingByHour(locale)},</p>
        <p style="font-size:15px;line-height:1.5;margin:0 0 18px">${txt.intro}</p>
        <a href="${params.magicLink}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:12px 18px;border-radius:12px;font-weight:700">${txt.cta}</a>
        <p style="font-size:14px;line-height:1.5;margin:18px 0 0;color:#475569">${txt.details}</p>
        <p style="font-size:14px;line-height:1.5;margin:8px 0 0;color:#475569">${txt.session}</p>
      </div>
    `,
  }).catch(() => null);
}
