import { NextResponse } from "next/server";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { sendProviderPortalMagicLinkEmail } from "@/app/api/_lib/adminMail";
import { createProviderPortalMagicLink, getProviderPortalProfileName, portalEmailExists } from "@/app/api/_lib/providerPortal";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type ProviderPortalLocale = keyof typeof messages;

function normalizeLocale(value: unknown): ProviderPortalLocale {
  const locale = String(value ?? "es").trim().toLowerCase().split("-")[0];
  return ["es", "en", "pt", "it"].includes(locale) ? locale as ProviderPortalLocale : "es";
}

const messages = {
  es: {
    invalidEmail: "Email invalido.",
    linkSent: "Si encontramos tu email, te enviamos un enlace seguro para entrar al mini panel.",
  },
  en: {
    invalidEmail: "Invalid email.",
    linkSent: "If we find your email, we will send you a secure link to access your mini panel.",
  },
  pt: {
    invalidEmail: "Email invalido.",
    linkSent: "Se encontrarmos seu email, enviaremos um link seguro para entrar no mini painel.",
  },
  it: {
    invalidEmail: "Email non valida.",
    linkSent: "Se troviamo la tua email, ti invieremo un link sicuro per accedere al mini pannello.",
  },
} as const;

export async function POST(req: Request) {
  try {
    const large=rejectLargeRequest(req,4096);if(large)return large;
    const limited = await rateLimitShared(req, "provider_request_access", 6, 60_000) ?? await rateLimitSharedGlobal("provider_request_access",120,60000);
    if (limited) return limited;

    await ensureSameOriginRequest();
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email ?? "").trim().toLowerCase();
    const locale = normalizeLocale(body?.locale);
    const copy = messages[locale];

    if (!email || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ ok: false, error: copy.invalidEmail }, { status: 400 });
    }

    const exists = await portalEmailExists(email);
    if (exists) {
      const result = await createProviderPortalMagicLink(email);
      if (!result.throttled && result.link) {
        const recipientName = await getProviderPortalProfileName(email).catch(() => "");
        // Preserve a uniform external response to avoid disclosing registered addresses.
        await sendProviderPortalMagicLinkEmail({ email, locale, magicLink: result.link, recipientName }).catch(() => { console.warn("Provider access mail delivery failed"); });
      }
    }

    return NextResponse.json({
      ok: true,
      message: copy.linkSent,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: "No se pudo procesar la solicitud de acceso." },
      { status: 500 },
    );
  }
}
