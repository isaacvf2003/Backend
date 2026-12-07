import { NextResponse } from "next/server";
import { consumeRenewalLink } from "@/app/api/_lib/providerRenewalLinks";
import { getFrontendBaseUrl, getPortalCookieOptions, getProviderPortalCookieName, signProviderPortalSession } from "@/app/api/_lib/providerPortal";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const securityHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const validToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
const copy = {
  es: ["Confirma tu acceso", "Continúa para verificar que eres el propietario y abrir la renovación. No se realizará ningún cobro en este paso.", "Continuar de forma segura", "El enlace no está disponible. Solicita un acceso nuevo desde tu panel.", "Ir al panel"],
  en: ["Confirm your access", "Continue to verify ownership and open the renewal. No charge will be made at this step.", "Continue securely", "This link is unavailable. Request new access from your portal.", "Open portal"],
  pt: ["Confirme seu acesso", "Continue para verificar a titularidade e abrir a renovação. Nenhuma cobrança será feita nesta etapa.", "Continuar com segurança", "O link não está disponível. Solicite novo acesso no painel.", "Abrir painel"],
  it: ["Conferma il tuo accesso", "Continua per verificare la titolarità e aprire il rinnovo. In questo passaggio non verrà effettuato alcun addebito.", "Continua in sicurezza", "Il link non è disponibile. Richiedi un nuovo accesso dal pannello.", "Apri pannello"],
} as const;
function localeOf(raw: string) { return raw === "en" || raw === "pt" || raw === "it" ? raw : "es"; }
function page(token: string, locale: keyof typeof copy, invalid = false) {
  const t = copy[locale];
  const body = invalid
    ? `<p>${t[3]}</p><a href="/panel-oferente">${t[4]}</a>`
    : `<p>${t[1]}</p><form method="POST" action="/api/provider-portal/renewal"><input type="hidden" name="token" value="${token}"><input type="hidden" name="locale" value="${locale}"><button type="submit">${t[2]}</button></form>`;
  return new NextResponse(`<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Travelgrin</title><style>body{margin:0;background:#f3f5f7;color:#273166;font:16px system-ui;display:grid;min-height:100vh;place-items:center}main{background:white;border:1px solid #dce3e8;border-radius:20px;padding:30px;max-width:420px;margin:16px;box-shadow:0 8px 30px #0001}p{line-height:1.6;color:#475569}button,a{display:inline-block;background:#087f91;color:white;border:0;border-radius:10px;padding:14px 18px;font:600 16px system-ui;text-decoration:none;cursor:pointer}h1{font-size:25px}</style><main><strong>Travelgrin</strong><h1>${t[0]}</h1>${body}</main></html>`, {status: invalid ? 400 : 200, headers: {...securityHeaders,"Content-Type":"text/html; charset=utf-8"}});
}
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  // No token consumption on GET: email security scanners and preview bots must not spend a link.
  return page(validToken(token) ? token : "", localeOf(url.searchParams.get("locale") ?? ""), !validToken(token));
}
export async function POST(req: Request) {
  let locale: keyof typeof copy = "es";
  try {
    const origin = req.headers.get("origin");
    const frontend = new URL(getFrontendBaseUrl());
    // Only the same website may submit this confirmation form.
    if (!origin || new URL(origin).origin !== new URL(req.url).origin && new URL(origin).origin !== frontend.origin) return page("", locale, true);
    if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return page("", locale, true);
    const raw = await req.text();
    if (raw.length > 512) return page("", locale, true);
    const form = new URLSearchParams(raw);
    locale = localeOf(form.get("locale") ?? "");
    const token = form.get("token") ?? "";
    if (!validToken(token)) return page("", locale, true);
    const renewal = await consumeRenewalLink(token);
    if (!renewal) return page("", locale, true);
    const target = new URL("/panel-oferente", frontend);
    target.searchParams.set("portal_status", "ok");
    target.searchParams.set("portal_action", renewal.action);
    target.searchParams.set("submission_id", renewal.service_id);
    target.searchParams.set("publication_id", renewal.publication_id);
    const response = NextResponse.redirect(target, { status: 303, headers: securityHeaders });
    response.cookies.set(getProviderPortalCookieName(), signProviderPortalSession(renewal.email), { ...getPortalCookieOptions(), maxAge: 15 * 24 * 60 * 60 });
    return response;
  } catch { return page("", locale, true); }
}
