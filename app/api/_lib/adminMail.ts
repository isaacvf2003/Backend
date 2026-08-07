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
  getDefaultAdminEmail,
} from "@/app/lib/adminSecurity";

type Locale = "es" | "en" | "pt" | "it";

function normalizeLocale(value?: string | null): Locale {
  const raw = String(value ?? "es").toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  if (raw.startsWith("it")) return "it";
  return "es";
}

function resolveTimezone(email: string, locale: Locale): string {
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  
  if (cleanEmail.endsWith(".it")) return "Europe/Rome";
  if (cleanEmail.endsWith(".es")) return "Europe/Madrid";
  if (cleanEmail.endsWith(".br")) return "America/Sao_Paulo";
  if (cleanEmail.endsWith(".mx")) return "America/Mexico_City";
  if (cleanEmail.endsWith(".co")) return "America/Bogota";
  if (cleanEmail.endsWith(".cl")) return "America/Santiago";
  if (cleanEmail.endsWith(".uy")) return "America/Montevideo";
  if (cleanEmail.endsWith(".pe")) return "America/Lima";
  if (cleanEmail.endsWith(".ve")) return "America/Caracas";
  if (cleanEmail.endsWith(".ar")) return "America/Argentina/Buenos_Aires";
  if (cleanEmail.endsWith(".uk")) return "Europe/London";
  
  if (locale === "it") return "Europe/Rome";
  if (locale === "pt") return "America/Sao_Paulo";
  if (locale === "en") return "America/New_York";
  
  return "America/Argentina/Buenos_Aires";
}

function greetingByHour(locale: Locale, email?: string, date = new Date()) {
  const timeZone = resolveTimezone(email ?? "", locale);
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "2-digit", hour12: false, timeZone }).format(date));
  const slot = (hour >= 6 && hour < 12) ? "morning" : (hour >= 12 && hour < 20) ? "afternoon" : "night";
  const map = {
    es: { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches" },
    en: { morning: "Good morning", afternoon: "Good afternoon", night: "Good evening" },
    pt: { morning: "Bom dia", afternoon: "Boa tarde", night: "Boa noite" },
    it: { morning: "Buongiorno", afternoon: "Buon pomeriggio", night: "Buonasera" },
  } as const;
  return map[locale][slot];
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidEmailAddress(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "").trim());
}

function isAbsoluteUrl(value: string) {
  return /^https?:\/\//i.test(String(value ?? "").trim());
}

function normalizeMailHref(href: string) {
  const raw = String(href ?? "").trim();
  if (!raw) return "";
  if (/^(mailto:|tel:|https?:\/\/)/i.test(raw)) return raw;
  if (raw.includes("@") && !raw.includes(" ")) return `mailto:${raw}`;
  const digits = raw.replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (digits && raw.replace(/\D/g, "").length >= 6) return `tel:${digits}`;
  return `https://${raw.replace(/^\/+/, "")}`;
}

function periodLabel(period: string | null | undefined, locale: Locale) {
  const key = String(period ?? "month").toLowerCase();
  const labels = {
    es: { month: "por mes", week: "por semana", day: "por dia", year: "por ano", once: "pago unico" },
    en: { month: "per month", week: "per week", day: "per day", year: "per year", once: "one-time payment" },
    pt: { month: "por mes", week: "por semana", day: "por dia", year: "por ano", once: "pagamento unico" },
    it: { month: "al mese", week: "a settimana", day: "al giorno", year: "all'anno", once: "pagamento una tantum" },
  } as const;
  return labels[locale][key as keyof typeof labels.es] ?? labels[locale].month;
}

function getFrontendBaseUrl() {
  return String(
    process.env.FRONTEND_URL ??
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      process.env.APP_URL ??
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "") ??
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ??
      "",
  )
    .trim()
    .replace(/\/$/, "");
}

function getBrandLogoUrl() {
  const baseUrl = getFrontendBaseUrl();
  if (!baseUrl) return "";
  return `${baseUrl}/logo-phrase.png`;
}

function renderEmailShell(params: {
  locale: Locale;
  email?: string;
  title: string;
  intro?: string;
  recipientName?: string | null;
  bodyHtml: string;
}) {
  const greeting = greetingByHour(params.locale, params.email);
  const safeTitle = escapeHtml(params.title);
  const safeIntro = params.intro ? escapeHtml(params.intro) : "";
  const person = String(params.recipientName ?? "").trim();
  const logoUrl = getBrandLogoUrl();

  return `
    <div style="margin:0;padding:32px 16px;background:#f4f8fb;font-family:Arial,sans-serif;color:#0f172a">
      <div style="max-width:720px;margin:0 auto">
        <div style="overflow:hidden;border-radius:28px;border:1px solid #dbe7f0;background:#ffffff;box-shadow:0 26px 60px rgba(15,23,42,0.12)">
          <div style="background:linear-gradient(135deg,#19c6c2 0%,#1f54c6 100%);padding:28px 28px 26px">
            ${
              logoUrl
                ? `<img src="${escapeHtml(logoUrl)}" alt="TravelGrin" style="display:block;width:168px;max-width:100%;height:auto"/>`
                : `<div style="font-size:34px;font-weight:800;color:#ffffff;letter-spacing:-0.02em">TravelGrin</div>`
            }
          </div>
          <div style="padding:30px 28px 32px">
            <div style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 12px">${escapeHtml(greeting)}${person ? `, ${escapeHtml(person)}` : ""}.</div>
            <h1 style="margin:0 0 12px;font-size:31px;line-height:1.12;color:#0f172a;letter-spacing:-0.03em">${safeTitle}</h1>
            ${safeIntro ? `<p style="margin:0 0 22px;font-size:15px;line-height:1.7;color:#475569">${safeIntro}</p>` : ""}
            ${params.bodyHtml}
          </div>
        </div>
      </div>
    </div>
  `;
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
    html: renderEmailShell({
      locale: "es",
      title: "Cambio de contrasena",
      intro: "Recibimos una solicitud para cambiar la contrasena del panel admin.",
      bodyHtml: `
        <p style="margin:0 0 14px;font-size:16px;line-height:1.7;color:#334155">Tu codigo de verificacion es:</p>
        <div style="font-size:32px;font-weight:700;letter-spacing:8px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:18px;padding:18px;text-align:center;margin-bottom:18px">${escapeHtml(params.code)}</div>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#64748b">El codigo vence en 15 minutos. Si no solicitaste este cambio, ignora este mensaje.</p>
      `,
    }),
  });
}

export async function sendAdminLoginOtpCode(params: { email: string; code: string }) {
  await sendEmail({
    to: params.email,
    subject: "Codigo de acceso al panel admin de TravelGrin",
    html: renderEmailShell({
      locale: "es",
      title: "Verificacion de acceso",
      intro: "Recibimos un intento de acceso al panel admin.",
      bodyHtml: `
        <p style="margin:0 0 14px;font-size:16px;line-height:1.7;color:#334155">Tu codigo para completar el ingreso es:</p>
        <div style="font-size:32px;font-weight:700;letter-spacing:8px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:18px;padding:18px;text-align:center;margin-bottom:18px">${escapeHtml(params.code)}</div>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#64748b">El codigo vence en 10 minutos. Si no intentaste ingresar, cambia tu contrasena.</p>
      `,
    }),
  });
}

export async function sendRefundSuccessEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
}) {
  if (getMailProvider() === "none") return;
  if (!isValidEmailAddress(params.email)) return;
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Tu reembolso fue procesado exitosamente",
      title: "Tu reembolso fue procesado",
      body: "Tu reembolso ha sido procesado exitosamente. La solicitud fue reembolsada y no se requiere ninguna acción adicional de tu parte.",
    },
    en: {
      subject: "Your refund was processed successfully",
      title: "Your refund was processed",
      body: "Your refund has been processed successfully. The request was refunded and no further action is needed on your part.",
    },
    pt: {
      subject: "Seu reembolso foi processado com sucesso",
      title: "Seu reembolso foi processado",
      body: "Seu reembolso foi processado com sucesso. A solicitação foi reembolsada e nenhuma ação adicional é necessária de sua parte.",
    },
    it: {
      subject: "Il tuo rimborso è stato elaborato con successo",
      title: "Il tuo rimborso è stato elaborato",
      body: "Il tuo rimborso è stato elaborato con successo. La richiesta è stata rimborsata e non è richiesta alcuna ulteriore azione da parte tua.",
    },
  } as const;
  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      email: params.email,
      title: txt.title,
      recipientName: params.recipientName,
      bodyHtml: `<p style="margin:0;font-size:16px;line-height:1.7;color:#334155">${escapeHtml(txt.body)}</p>`,
    }),
  });
}

export async function sendMonthlySubscriptionCancelledEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
  publicationName?: string | null;
  expirationLabel?: string | null;
}) {
  if (getMailProvider() === "none") return;
  if (!isValidEmailAddress(params.email)) return;
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Tu plan mensual fue cancelado",
      title: "Plan mensual cancelado",
      body: "Tu suscripcion mensual quedo cancelada. No se haran renovaciones futuras.",
      until: "Tu publicacion seguira disponible hasta terminar el periodo ya pagado.",
      item: "Publicacion",
      expires: "Disponible hasta",
    },
    en: {
      subject: "Your monthly plan was cancelled",
      title: "Monthly plan cancelled",
      body: "Your monthly subscription has been cancelled. There will be no future renewals.",
      until: "Your publication will remain available until the already paid period ends.",
      item: "Publication",
      expires: "Available until",
    },
    pt: {
      subject: "Seu plano mensal foi cancelado",
      title: "Plano mensal cancelado",
      body: "Sua assinatura mensal foi cancelada. Nao havera renovacoes futuras.",
      until: "Sua publicacao continuara disponivel ate o fim do periodo ja pago.",
      item: "Publicacao",
      expires: "Disponivel ate",
    },
    it: {
      subject: "Il tuo piano mensile e stato cancellato",
      title: "Piano mensile cancellato",
      body: "Il tuo abbonamento mensile e stato cancellato. Non ci saranno rinnovi futuri.",
      until: "La tua pubblicazione restera disponibile fino alla fine del periodo gia pagato.",
      item: "Pubblicazione",
      expires: "Disponibile fino a",
    },
  } as const;
  const txt = copy[locale];
  const rows = [
    params.publicationName ? `<p style="margin:0 0 8px;font-size:14px;color:#475569"><strong>${escapeHtml(txt.item)}:</strong> ${escapeHtml(params.publicationName)}</p>` : "",
    params.expirationLabel ? `<p style="margin:0;font-size:14px;color:#475569"><strong>${escapeHtml(txt.expires)}:</strong> ${escapeHtml(params.expirationLabel)}</p>` : "",
  ].filter(Boolean).join("");

  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      email: params.email,
      title: txt.title,
      recipientName: params.recipientName,
      bodyHtml: `
        <p style="margin:0 0 12px;font-size:16px;line-height:1.7;color:#334155">${escapeHtml(txt.body)}</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#475569">${escapeHtml(txt.until)}</p>
        ${rows ? `<div style="border:1px solid #dbeafe;background:#eff6ff;border-radius:16px;padding:14px 16px">${rows}</div>` : ""}
      `,
    }),
  });
}

export async function sendTravelServiceReceivedEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
}) {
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
    html: renderEmailShell({
      locale,
      email: params.email,
      title: subjectMap[locale],
      recipientName: params.recipientName,
      bodyHtml: `<p style="margin:0;font-size:16px;line-height:1.7;color:#334155">${escapeHtml(messageMap[locale])}</p>`,
    }),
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
  portalPanelUrl?: string;
}) {
  if (getMailProvider() === "none") return;
  const locale = normalizeLocale(params.locale);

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
  const portalPanelCopy = {
    es: {
      intro: "Tambien podes acceder a tu panel de oferente para revisar tu solicitud, ver el estado y continuar gestionando tu publicacion.",
      cta: "Acceder a mi panel",
    },
    en: {
      intro: "You can also access your provider panel to review your request, check its status and continue managing your publication.",
      cta: "Access my panel",
    },
    pt: {
      intro: "Voce tambem pode acessar seu painel de ofertante para revisar sua solicitacao, ver o status e continuar gerenciando sua publicacao.",
      cta: "Acessar meu painel",
    },
    it: {
      intro: "Puoi anche accedere al tuo pannello offerente per rivedere la richiesta, controllare lo stato e continuare a gestire la pubblicazione.",
      cta: "Accedi al mio pannello",
    },
  } as const;
  const acceptedRequestCopy = {
    es: {
      subject: "Tu solicitud fue aceptada en TravelGrin",
      text: "Tu solicitud fue aceptada. Ya podes acceder a tu panel para revisar el estado y continuar con los proximos pasos.",
    },
    en: {
      subject: "Your request was accepted on TravelGrin",
      text: "Your request was accepted. You can now access your panel to review the status and continue with the next steps.",
    },
    pt: {
      subject: "Sua solicitacao foi aceita na TravelGrin",
      text: "Sua solicitacao foi aceita. Voce ja pode acessar seu painel para revisar o status e continuar com os proximos passos.",
    },
    it: {
      subject: "La tua richiesta e stata accettata su TravelGrin",
      text: "La tua richiesta e stata accettata. Ora puoi accedere al tuo pannello per controllare lo stato e continuare con i prossimi passi.",
    },
  } as const;
  const emailSubject = params.status === "aprobado" && params.portalPanelUrl
    ? acceptedRequestCopy[locale].subject
    : txt.subject[params.status];
  const statusText = params.status === "aprobado"
    ? (params.portalPanelUrl ? acceptedRequestCopy[locale].text : txt.approved)
    : params.status === "rechazado" ? txt.rejected : params.status === "falta info" ? txt.missing : txt.pending;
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
  const portalPanelBlock = params.status === "aprobado" && params.portalPanelUrl
    ? `
      <p style="font-size:15px;line-height:1.6;margin:14px 0 0;color:#334155">${portalPanelCopy[locale].intro}</p>
      <div style="margin-top:14px">
        <a href="${params.portalPanelUrl}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:10px 14px;border-radius:10px;font-weight:600">${portalPanelCopy[locale].cta}</a>
      </div>
    `
    : "";

  await sendEmail({
    to: params.email,
    subject: emailSubject,
    html: renderEmailShell({
      locale,
      email: params.email,
      title: emailSubject,
      recipientName: params.recipientName,
      bodyHtml: `
        <p style="margin:0;font-size:15px;line-height:1.7;color:#334155">${statusText}</p>
        ${reasonBlock}
        ${reapplyBlock}
        ${optionsBlock}
        ${portalPanelBlock}
        <p style="font-size:15px;line-height:1.7;margin:18px 0 0;color:#334155">${txt.thanks}</p>
        <p style="font-size:15px;line-height:1.7;margin:8px 0 0;color:#334155">${txt.sign}</p>
      `,
    }),
  }).catch(() => null);
}

export async function sendPublicationChangeStatusEmail(params: {
  email: string;
  status: "aprobado" | "rechazado" | "falta info";
  locale?: string | null;
  recipientName?: string | null;
  publicationTitle?: string | null;
  publicationUrl?: string | null;
  resumeUrl?: string | null;
  statusReason?: string | null;
  isRenewal?: boolean | null;
}) {
  if (getMailProvider() === "none") return;
  if (!isValidEmailAddress(params.email)) return;
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: {
        aprobado: params.isRenewal ? "Tu renovación de destacado fue aprobada en TravelGrin" : "Tus cambios fueron aprobados en TravelGrin",
        rechazado: params.isRenewal ? "Tu renovación de destacado no fue aprobada en TravelGrin" : "Tus cambios no fueron aprobados en TravelGrin",
        "falta info": params.isRenewal ? "Necesitamos más información para procesar tu renovación en TravelGrin" : "Necesitamos mas informacion para actualizar tu publicacion",
      },
      approved: params.isRenewal ? "El administrador aprobó tu solicitud de renovación de destacado y la publicación ya fue actualizada." : "El admin aprobo tu solicitud de cambios y la publicacion ya fue actualizada.",
      rejected: params.isRenewal ? "El administrador revisó tu solicitud de renovación de destacado y no fue aprobada." : "El admin reviso tu solicitud de cambios y no fue aprobada.",
      needsInfo: params.isRenewal ? "El administrador necesita que completes o corrijas información antes de aplicar la renovación de destacado." : "El admin necesita que completes o corrijas informacion antes de aplicar los cambios.",
      publication: "Publicación",
      reason: "Motivo",
      view: "Ver publicación",
      complete: "Completar información",
    },
    en: {
      subject: {
        aprobado: params.isRenewal ? "Your featured renewal was approved on TravelGrin" : "Your changes were approved on TravelGrin",
        rechazado: params.isRenewal ? "Your featured renewal was not approved on TravelGrin" : "Your changes were not approved on TravelGrin",
        "falta info": params.isRenewal ? "We need more information to process your renewal on TravelGrin" : "We need more information to update your publication",
      },
      approved: params.isRenewal ? "The admin approved your featured renewal request and the publication has been updated." : "The admin approved your change request and the publication has been updated.",
      rejected: params.isRenewal ? "The admin reviewed your featured renewal request and it was not approved." : "The admin reviewed your change request and it was not approved.",
      needsInfo: params.isRenewal ? "The admin needs you to complete or correct information before applying the featured renewal." : "The admin needs you to complete or correct information before applying the changes.",
      publication: "Publication",
      reason: "Reason",
      view: "View publication",
      complete: "Complete information",
    },
    pt: {
      subject: {
        aprobado: params.isRenewal ? "Sua renovação de destaque foi aprovada na TravelGrin" : "Suas alteracoes foram aprovadas na TravelGrin",
        rechazado: params.isRenewal ? "Sua renovação de destaque não foi aprovada na TravelGrin" : "Suas alteracoes nao foram aprovadas na TravelGrin",
        "falta info": params.isRenewal ? "Precisamos de mais informações para processar sua renovação na TravelGrin" : "Precisamos de mais informacoes para atualizar sua publicacao",
      },
      approved: params.isRenewal ? "O administrador aprovou sua solicitação de renovação de destaque e a publicação já foi atualizada." : "O admin aprovou sua solicitacao de alteracoes e a publicacao ja foi atualizada.",
      rejected: params.isRenewal ? "O administrador revisou sua solicitação de renovação de destaque e ela não foi aprovada." : "O admin revisou sua solicitacao de alteracoes e ela nao foi aprovada.",
      needsInfo: params.isRenewal ? "O administrador precisa que você complete ou corrija informações antes de aplicar la renovação de destaque." : "O admin precisa que voce complete ou corrija informacoes antes de aplicar as alteracoes.",
      publication: "Publicação",
      reason: "Motivo",
      view: "Ver publicação",
      complete: "Completar informações",
    },
    it: {
      subject: {
        aprobado: params.isRenewal ? "Il tuo rinnovo in evidenza è stato approvato su TravelGrin" : "Le tue modifiche sono state approvate su TravelGrin",
        rechazado: params.isRenewal ? "Il tuo rinnovo in evidenza non è stato approvato su TravelGrin" : "Le tue modifiche non sono state approvate su TravelGrin",
        "falta info": params.isRenewal ? "Abbiamo bisogno di più informazioni per elaborare il tuo rinnovo su TravelGrin" : "Abbiamo bisogno di piu informazioni per aggiornare la tua pubblicazione",
      },
      approved: params.isRenewal ? "L'amministratore ha approvato la tua richiesta di rinnovo in evidenza e la pubblicazione è stata aggiornata." : "L'admin ha approvato la tua richiesta di modifica e la pubblicazione e stata aggiornata.",
      rejected: params.isRenewal ? "L'amministratore ha esaminato la tua richiesta di rinnovo in evidenza e non è stata approvata." : "L'admin ha revisionato la tua richiesta di modifica e non e stata approvata.",
      needsInfo: params.isRenewal ? "L'amministratore ha bisogno che tu completi o corregga le informazioni prima di applicare il rinnovo in evidenza." : "L'admin ha bisogno che completi o correggi alcune informazioni prima di applicare le modifiche.",
      publication: "Pubblicazione",
      reason: "Motivo",
      view: "Vedi pubblicazione",
      complete: "Completa informazioni",
    },
  } as const;
  const txt = copy[locale];
  const subject = txt.subject[params.status];
  const message = params.status === "aprobado"
    ? txt.approved
    : params.status === "rechazado"
      ? txt.rejected
      : txt.needsInfo;
  const publicationBlock = params.publicationTitle
    ? `<div style="margin-top:14px;padding:12px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0"><strong>${escapeHtml(txt.publication)}:</strong> ${escapeHtml(params.publicationTitle)}</div>`
    : "";
  const reason = String(params.statusReason ?? "").trim();
  const reasonBlock = reason
    ? `<div style="margin-top:14px;padding:12px;border-radius:12px;background:#fff7ed;border:1px solid #fed7aa"><strong>${escapeHtml(txt.reason)}:</strong><br/>${escapeHtml(reason)}</div>`
    : "";
  const approvedCta = params.status === "aprobado" && params.publicationUrl && isAbsoluteUrl(params.publicationUrl)
    ? `<div style="margin-top:18px"><a href="${escapeHtml(params.publicationUrl)}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:12px 16px;border-radius:12px;font-weight:700">${escapeHtml(txt.view)}</a></div>`
    : "";
  const needsInfoCta = params.status === "falta info" && params.resumeUrl && isAbsoluteUrl(params.resumeUrl)
    ? `<div style="margin-top:18px"><a href="${escapeHtml(params.resumeUrl)}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:12px 16px;border-radius:12px;font-weight:700">${escapeHtml(txt.complete)}</a></div>`
    : "";

  await sendEmail({
    to: params.email,
    subject,
    html: renderEmailShell({
      locale,
      email: params.email,
      title: subject,
      recipientName: params.recipientName,
      bodyHtml: `
        <p style="margin:0;font-size:15px;line-height:1.7;color:#334155">${escapeHtml(message)}</p>
        ${publicationBlock}
        ${reasonBlock}
        ${approvedCta}
        ${needsInfoCta}
      `,
    }),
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
  recipientName?: string | null;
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
    html: renderEmailShell({
      locale,
      title: subjectMap[locale],
      recipientName: params.recipientName,
      bodyHtml: `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#334155">
          Tu publicacion ${params.publicationName ? `<strong>${escapeHtml(params.publicationName)}</strong>` : ""} esta por caducar el ${escapeHtml(new Date(params.expirationIso).toLocaleString("es-AR"))}.
        </p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#334155">Elegi como queres continuar:</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <a href="${escapeHtml(params.keepFreeUrl)}" style="padding:10px 14px;border-radius:12px;background:#0ea5b7;color:#fff;text-decoration:none;font-weight:600">${label.free}</a>
          <a href="${escapeHtml(params.featuredOneTimeUrl)}" style="padding:10px 14px;border-radius:12px;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:600">${label.oneTime}</a>
          <a href="${escapeHtml(params.featuredMonthlyUrl)}" style="padding:10px 14px;border-radius:12px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:600">${label.monthly}</a>
        </div>
      `,
    }),
  }).catch(() => null);
}

export async function sendProviderPortalMagicLinkEmail(params: {
  email: string;
  locale?: string | null;
  magicLink: string;
  recipientName?: string | null;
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
    html: renderEmailShell({
      locale,
      email: params.email,
      title: txt.subject,
      recipientName: params.recipientName,
      intro: txt.intro,
      bodyHtml: `
        <div style="margin-top:2px">
          <a href="${escapeHtml(params.magicLink)}" style="display:inline-block;background:linear-gradient(135deg,#12bfc4 0%,#1f56c6 100%);color:#ffffff;text-decoration:none;padding:14px 20px;border-radius:14px;font-weight:700">${escapeHtml(txt.cta)}</a>
        </div>
        <div style="margin-top:18px;padding:16px 18px;border-radius:18px;background:#f8fbfd;border:1px solid #dceaf5;color:#475569">
          <p style="margin:0;font-size:14px;line-height:1.7">${escapeHtml(txt.details)}</p>
          <p style="margin:8px 0 0;font-size:14px;line-height:1.7">${escapeHtml(txt.session)}</p>
        </div>
      `,
    }),
  }).catch(() => null);
}

export async function sendNeedsInfoEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
  statusReason: string;
  resumeUrl: string;
}) {
  if (getMailProvider() === "none") return;
  if (!isValidEmailAddress(params.email) || !isAbsoluteUrl(params.resumeUrl)) return;
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Necesitamos que completes informacion de tu publicacion",
      title: "Necesitamos que completes informacion de tu publicacion",
      reasonLabel: "Motivo",
      paidNotice: "Si ya pagaste, no tendras que pagar nuevamente.",
      cta: "Completar informacion",
    },
    en: {
      subject: "We need you to complete information about your publication",
      title: "We need you to complete information about your publication",
      reasonLabel: "Reason",
      paidNotice: "If you already paid, you will not have to pay again.",
      cta: "Complete information",
    },
    pt: {
      subject: "Precisamos que voce complete informacoes da sua publicacao",
      title: "Precisamos que voce complete informacoes da sua publicacao",
      reasonLabel: "Motivo",
      paidNotice: "Se voce ja pagou, nao tera que pagar novamente.",
      cta: "Completar informacoes",
    },
    it: {
      subject: "Abbiamo bisogno che completi le informazioni della tua pubblicazione",
      title: "Abbiamo bisogno che completi le informazioni della tua pubblicazione",
      reasonLabel: "Motivo",
      paidNotice: "Se hai gia pagato, non dovrai pagare di nuovo.",
      cta: "Completa le informazioni",
    },
  } as const;
  const txt = copy[locale];
  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      title: txt.title,
      recipientName: params.recipientName,
      bodyHtml: `
        <div style="padding:14px 16px;border-radius:16px;background:#f8fafc;border:1px solid #dbe7f0">
          <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px">${escapeHtml(txt.reasonLabel)}</div>
          <div style="font-size:15px;line-height:1.7;color:#334155">${escapeHtml(params.statusReason)}</div>
        </div>
        <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#334155">${escapeHtml(txt.paidNotice)}</p>
        <div style="margin-top:20px">
          <a href="${escapeHtml(params.resumeUrl)}" style="display:inline-block;background:linear-gradient(135deg,#12bfc4 0%,#1f56c6 100%);color:#ffffff;text-decoration:none;padding:14px 20px;border-radius:14px;font-weight:700">${escapeHtml(txt.cta)}</a>
        </div>
      `,
    }),
  });
}

export async function sendRejectedEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
  statusReason: string;
  paymentConfirmed?: boolean;
}) {
  if (getMailProvider() === "none") return;
  if (!isValidEmailAddress(params.email)) return;
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Tu solicitud fue rechazada",
      title: "Tu solicitud fue rechazada",
      reasonLabel: "Motivo",
      refundNotice: "Si ya realizaste el pago, podras solicitar un reembolso desde tu panel. El equipo revisara tu solicitud y, si corresponde, se procesara el reembolso mediante el proveedor de pago.",
    },
    en: {
      subject: "Your request was rejected",
      title: "Your request was rejected",
      reasonLabel: "Reason",
      refundNotice: "If you already completed the payment, you will be able to request a refund from your panel. The team will review your request and, if it applies, the refund will be processed through the payment provider.",
    },
    pt: {
      subject: "Sua solicitacao foi rejeitada",
      title: "Sua solicitacao foi rejeitada",
      reasonLabel: "Motivo",
      refundNotice: "Se voce ja realizou o pagamento, podera solicitar um reembolso pelo seu painel. A equipe revisara sua solicitacao e, se corresponder, o reembolso sera processado pelo provedor de pagamento.",
    },
    it: {
      subject: "La tua richiesta e stata rifiutata",
      title: "La tua richiesta e stata rifiutata",
      reasonLabel: "Motivo",
      refundNotice: "Se hai gia effettuato il pagamento, potrai richiedere un rimborso dal tuo pannello. Il team esaminera la tua richiesta e, se applicabile, il rimborso verra elaborato tramite il fornitore di pagamento.",
    },
  } as const;
  const txt = copy[locale];
  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      title: txt.title,
      recipientName: params.recipientName,
      bodyHtml: `
        <div style="padding:14px 16px;border-radius:16px;background:#f8fafc;border:1px solid #dbe7f0">
          <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px">${escapeHtml(txt.reasonLabel)}</div>
          <div style="font-size:15px;line-height:1.7;color:#334155">${escapeHtml(params.statusReason)}</div>
        </div>
        ${params.paymentConfirmed ? `<p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#334155">${escapeHtml(txt.refundNotice)}</p>` : ""}
      `,
    }),
  });
}

export async function sendMiPlanEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
  items: Array<{
    title: string;
    priceLabel?: string | null;
    note?: string | null;
    detailUrl?: string | null;
    imageUrl?: string | null;
    contacts?: Array<{ label?: string | null; href?: string | null }>;
  }>;
}) {
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Tu plan de Travelgrin ya esta en tu correo",
      title: "Te enviamos tu plan",
      intro: "Guardamos las publicaciones que seleccionaste junto con las notas que agregaste.",
      note: "Tu nota",
      open: "Ver publicacion",
      contacts: "Contactos disponibles",
    },
    en: {
      subject: "Your Travelgrin plan is in your inbox",
      title: "We sent your plan",
      intro: "We saved the publications you selected together with your notes.",
      note: "Your note",
      open: "Open publication",
      contacts: "Available contacts",
    },
    pt: {
      subject: "Seu plano Travelgrin ja esta no seu e-mail",
      title: "Enviamos seu plano",
      intro: "Salvamos as publicacoes selecionadas junto com suas anotacoes.",
      note: "Sua nota",
      open: "Ver publicacao",
      contacts: "Contatos disponiveis",
    },
    it: {
      subject: "Il tuo piano Travelgrin e gia nella tua email",
      title: "Ti abbiamo inviato il tuo piano",
      intro: "Abbiamo salvato le pubblicazioni selezionate insieme alle tue note.",
      note: "La tua nota",
      open: "Apri pubblicazione",
      contacts: "Contatti disponibili",
    },
  } as const;
  const txt = copy[locale];

  const cards = params.items
    .map((item) => {
      const contacts = Array.isArray(item.contacts) ? item.contacts : [];
      const contactsHtml = contacts.length
        ? `
          <div style="margin-top:10px">
            <div style="font-size:12px;font-weight:700;color:#0f172a;margin-bottom:6px">${txt.contacts}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${contacts
                .slice(0, 4)
                .map((contact) => {
                  const href = normalizeMailHref(String(contact.href ?? ""));
                  const label = escapeHtml(String(contact.label ?? "Contacto"));
                  if (!href) return "";
                  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:6px 10px;border-radius:999px;background:#ecfeff;border:1px solid #a5f3fc;color:#0f766e;text-decoration:none;font-size:12px;font-weight:600">${label}</a>`;
                })
                .join("")}
            </div>
          </div>
        `
        : "";
      const noteHtml = String(item.note ?? "").trim()
        ? `<div style="margin-top:12px;padding:10px 12px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0"><div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:4px">${txt.note}</div><div style="font-size:14px;line-height:1.5;color:#0f172a">${escapeHtml(String(item.note ?? ""))}</div></div>`
        : "";
      const cta = item.detailUrl && isAbsoluteUrl(String(item.detailUrl ?? ""))
        ? `<div style="margin-top:12px"><a href="${escapeHtml(String(item.detailUrl))}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:10px 14px;border-radius:10px;font-weight:700">${txt.open}</a></div>`
        : "";
      const image = item.imageUrl && isAbsoluteUrl(String(item.imageUrl ?? ""))
        ? `<img src="${escapeHtml(String(item.imageUrl))}" alt="${escapeHtml(item.title)}" style="width:100%;max-height:220px;object-fit:cover;border-radius:14px;border:1px solid #dbeafe"/>`
        : "";
      return `
        <div style="margin-top:18px;border:1px solid #dbeafe;border-radius:18px;padding:16px;background:#ffffff">
          ${image}
          <div style="font-size:19px;font-weight:700;color:#0f172a;margin-top:${image ? "14px" : "0"}">${escapeHtml(item.title)}</div>
          ${item.priceLabel ? `<div style="font-size:14px;color:#0f766e;margin-top:6px;font-weight:600">${escapeHtml(String(item.priceLabel))}</div>` : ""}
          ${noteHtml}
          ${contactsHtml}
          ${cta}
        </div>
      `;
    })
    .join("");

  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      title: txt.title,
      intro: txt.intro,
      recipientName: params.recipientName,
      bodyHtml: cards,
    }),
  });
}

export async function sendTravelInterestMatchesEmail(params: {
  email: string;
  locale?: string | null;
  recipientName?: string | null;
  matches: Array<{
    title: string;
    description?: string | null;
    priceLabel?: string | null;
    detailUrl: string;
    imageUrl?: string | null;
    country?: string | null;
  }>;
  moreUrl?: string | null;
  totalMatches?: number;
}) {
  const locale = normalizeLocale(params.locale);
  const copy = {
    es: {
      subject: "Encontramos nuevas publicaciones para vos en Travelgrin",
      title: "Ya encontramos publicaciones que pueden interesarte",
      intro: "Te avisamos porque aparecieron nuevas oportunidades relacionadas con lo que nos contaste.",
      open: "Ver detalle",
      more: "Ver mas oportunidades",
    },
    en: {
      subject: "We found new publications for you on Travelgrin",
      title: "We found new publications that may interest you",
      intro: "We are letting you know because new opportunities matching your interests are now available.",
      open: "View details",
      more: "See more opportunities",
    },
    pt: {
      subject: "Encontramos novas publicacoes para voce na Travelgrin",
      title: "Ja encontramos publicacoes que podem interessar voce",
      intro: "Estamos avisando porque surgiram novas oportunidades relacionadas ao que voce nos contou.",
      open: "Ver detalhes",
      more: "Ver mais oportunidades",
    },
    it: {
      subject: "Abbiamo trovato nuove pubblicazioni per te su Travelgrin",
      title: "Abbiamo trovato nuove pubblicazioni che potrebbero interessarti",
      intro: "Ti avvisiamo perche sono apparse nuove opportunita legate a cio che ci hai raccontato.",
      open: "Vedi dettagli",
      more: "Vedi piu opportunita",
    },
  } as const;
  const txt = copy[locale];
  const cards = params.matches
    .slice(0, 6)
    .map((match) => `
      <div style="margin-top:18px;border:1px solid #dbeafe;border-radius:18px;padding:16px;background:#ffffff">
        ${match.imageUrl && isAbsoluteUrl(String(match.imageUrl ?? "")) ? `<img src="${escapeHtml(String(match.imageUrl))}" alt="${escapeHtml(match.title)}" style="width:100%;max-height:220px;object-fit:cover;border-radius:14px;border:1px solid #dbeafe"/>` : ""}
        <div style="font-size:19px;font-weight:700;color:#0f172a;margin-top:${match.imageUrl ? "14px" : "0"}">${escapeHtml(match.title)}</div>
        ${match.country ? `<div style="font-size:13px;color:#475569;margin-top:6px">${escapeHtml(String(match.country))}</div>` : ""}
        ${match.priceLabel ? `<div style="font-size:14px;color:#0f766e;margin-top:6px;font-weight:600">${escapeHtml(String(match.priceLabel))}</div>` : ""}
        ${match.description ? `<div style="font-size:14px;line-height:1.6;color:#334155;margin-top:10px">${escapeHtml(String(match.description)).slice(0, 280)}</div>` : ""}
        <div style="margin-top:12px">
          <a href="${escapeHtml(String(match.detailUrl))}" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:10px 14px;border-radius:10px;font-weight:700">${txt.open}</a>
        </div>
      </div>
    `)
    .join("");
  const moreHtml = params.moreUrl && isAbsoluteUrl(String(params.moreUrl ?? "")) && Number(params.totalMatches ?? 0) > 6
    ? `<div style="margin-top:22px"><a href="${escapeHtml(String(params.moreUrl))}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:12px 16px;border-radius:12px;font-weight:700">${txt.more}</a></div>`
    : "";

  await sendEmail({
    to: params.email,
    subject: txt.subject,
    html: renderEmailShell({
      locale,
      title: txt.title,
      intro: txt.intro,
      recipientName: params.recipientName,
      bodyHtml: `${cards}${moreHtml}`,
    }),
  });
}

export async function sendAdminNewSubmissionAlert(params: {
  serviceId: string;
  email: string;
  profileName: string;
  isNewUser: boolean;
  plan: string;
  category: string;
}) {
  if (getMailProvider() === "none") return;
  const to = getDefaultAdminEmail();
  if (!to) return;
  
  const typeLabel = params.isNewUser ? "Nueva Solicitud / Registro" : "Resubida / Modificación de Solicitud";
  const frontendUrl = getFrontendBaseUrl() || "https://travelgrin.com";
  
  await sendEmail({
    to,
    subject: `[TravelGrin Admin] ${typeLabel} - ${params.profileName}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc;border:1px solid #cbd5e1;border-radius:18px">
        <h2 style="margin:0 0 16px;color:#0ea5b7;font-size:22px;border-bottom:2px solid #0ea5b7;padding-bottom:8px">${typeLabel}</h2>
        <p style="margin:0 0 10px;font-size:15px;line-height:1.5"><strong>Usuario (Oferente):</strong> ${escapeHtml(params.profileName)}</p>
        <p style="margin:0 0 10px;font-size:15px;line-height:1.5"><strong>Email:</strong> ${escapeHtml(params.email)}</p>
        <p style="margin:0 0 10px;font-size:15px;line-height:1.5"><strong>ID de la Solicitud:</strong> ${escapeHtml(params.serviceId)}</p>
        <p style="margin:0 0 10px;font-size:15px;line-height:1.5"><strong>Plan Solicitado:</strong> ${escapeHtml(params.plan)}</p>
        <p style="margin:0 0 10px;font-size:15px;line-height:1.5"><strong>Categoría:</strong> ${escapeHtml(params.category)}</p>
        <hr style="border:none;border-top:1px solid #cbd5e1;margin:18px 0" />
        <div style="margin-top:14px">
          <a href="${frontendUrl}/tgn-panel-control?section=usuarios" style="display:inline-block;background:#0ea5b7;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600;font-size:15px">Ver en el Panel de Control</a>
        </div>
      </div>
    `,
  }).catch(() => null);
}
