import { NextResponse } from "next/server";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { createHash } from "node:crypto";
import {
  verifyMfaVerifyToken,
  verifyTOTP,
  getProviderMfaSecret,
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
  const limited = await rateLimitShared(req, "provider_mfa_verify", 30, 5 * 60_000);
  if (limited) return limited;
  const globalLimited = await rateLimitSharedGlobal("provider_mfa_verify", 300, 5 * 60_000);
  if (globalLimited) return globalLimited;
  try {
    const { mfaToken, code } = await req.json();
    if (!mfaToken || !code) {
      return NextResponse.json({ ok: false, error: "Datos incompletos" }, { status: 400 });
    }

    const payload = verifyMfaVerifyToken(mfaToken);
    if (!payload) {
      return NextResponse.json({ ok: false, error: "Token de verificación inválido o vencido." }, { status: 400 });
    }

    const tokenHash = createHash("sha256").update(String(mfaToken)).digest("hex");
    const tokenLimited = await rateLimitSharedGlobal(`provider_mfa_verify_token:${tokenHash}`, 6, 5 * 60_000);
    if (tokenLimited) return tokenLimited;

    const mfaSecret = await getProviderMfaSecret(payload.email);
    if (!mfaSecret) {
      return NextResponse.json({ ok: false, error: "No se configuró doble factor para esta cuenta." }, { status: 400 });
    }

    const cleanedCode = String(code).trim().replace(/\s/g, "");
    const isValid = verifyTOTP(cleanedCode, mfaSecret);
    if (!isValid) {
      return NextResponse.json({ ok: false, error: "Código de verificación incorrecto. Intenta de nuevo." }, { status: 400 });
    }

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
    console.error("[MFA Verify] Error:", error);
    return NextResponse.json({ ok: false, error: "Error en el servidor al verificar MFA" }, { status: 500 });
  }
}
