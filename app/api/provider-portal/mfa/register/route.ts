import { NextResponse } from "next/server";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { createHash } from "node:crypto";
import {
  verifyMfaSetupToken,
  verifyTOTP,
  saveProviderMfaSecret,
} from "@/app/api/_lib/providerMfa";
import {
  getProviderPortalCookieName,
  getProviderPortalCookieOptions,
  verifyProviderPortalResumeToken,
  signProviderPortalSession,
} from "@/app/api/_lib/providerPortal";

export async function POST(req: Request) {
  const large = rejectLargeRequest(req, 4096);
  if (large) return large;
  const limited = await rateLimitShared(req, "provider_mfa_register", 30, 5 * 60_000);
  if (limited) return limited;
  const globalLimited = await rateLimitSharedGlobal("provider_mfa_register", 300, 5 * 60_000);
  if (globalLimited) return globalLimited;
  try {
    const { mfaToken, code } = await req.json();
    if (!mfaToken || !code) {
      return NextResponse.json({ ok: false, error: "Datos incompletos" }, { status: 400 });
    }

    const payload = verifyMfaSetupToken(mfaToken);
    if (!payload) {
      return NextResponse.json({ ok: false, error: "Token de configuración inválido o vencido." }, { status: 400 });
    }

    const tokenHash = createHash("sha256").update(String(mfaToken)).digest("hex");
    const tokenLimited = await rateLimitSharedGlobal(`provider_mfa_register_token:${tokenHash}`, 6, 5 * 60_000);
    if (tokenLimited) return tokenLimited;

    const cleanedCode = String(code).trim().replace(/\s/g, "");
    const isValid = verifyTOTP(cleanedCode, payload.tempSecret);
    if (!isValid) {
      return NextResponse.json({ ok: false, error: "Código de verificación incorrecto. Intenta de nuevo." }, { status: 400 });
    }

    await saveProviderMfaSecret(payload.email, payload.tempSecret);

    let portalParams = "portal_status=ok";
    if (payload.resumeToken) {
      const resumePayload = verifyProviderPortalResumeToken(payload.resumeToken);
      if (resumePayload && resumePayload.email === payload.email) {
        portalParams += `&portal_action=resume_submission&submission_id=${resumePayload.submissionId}`;
      }
    }

    const response = NextResponse.json({ ok: true, redirectParams: portalParams });
    response.cookies.set(getProviderPortalCookieName(), signProviderPortalSession(payload.email), {
      ...getProviderPortalCookieOptions(),
      maxAge: 60 * 60 * 24 * 15,
    });
    return response;
  } catch (error) {
    console.error("[MFA Register] Error:", error);
    return NextResponse.json({ ok: false, error: "Error en el servidor al configurar MFA" }, { status: 500 });
  }
}
