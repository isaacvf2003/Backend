import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getAllowedAdminEmails } from "@/app/lib/adminSecurity";
import {
  createPasswordResetCode,
  createAdminLoginOtpToken,
  hashPassword,
  hashResetCode,
  isAllowedAdminEmail,
  setAdminCookie,
  verifyPassword,
} from "@/app/api/_lib/auth";
import { consumeActiveAdminCodes, createAdminCode } from "@/app/api/_lib/adminCodes";
import { sendAdminLoginOtpCode } from "@/app/api/_lib/adminMail";
import { rateLimitShared } from "@/app/api/_lib/security";
import { z } from "zod";

const BodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

async function ensureBootstrapAdmin() {
  const allowed = getAllowedAdminEmails();
  const defaultPassword =
    process.env.ADMIN_BOOTSTRAP_PASSWORD ||
    process.env.ADMIN_DEFAULT_PASSWORD ||
    process.env.ADMIN_ISAAC_PASSWORD ||
    process.env.ADMIN_PABLO_PASSWORD ||
    "";

  if (!defaultPassword) return;

  for (const email of allowed) {
    const normalized = email.trim().toLowerCase();

    const existing = await prisma.admin.findUnique({ where: { email: normalized } });
    if (!existing) {
      let targetPassword = defaultPassword;
      if (normalized === process.env.ADMIN_ISAAC_EMAIL?.trim().toLowerCase() && process.env.ADMIN_ISAAC_PASSWORD) {
        targetPassword = process.env.ADMIN_ISAAC_PASSWORD;
      } else if (normalized === process.env.ADMIN_PABLO_EMAIL?.trim().toLowerCase() && process.env.ADMIN_PABLO_PASSWORD) {
        targetPassword = process.env.ADMIN_PABLO_PASSWORD;
      }

      const passwordHash = await hashPassword(targetPassword);

      await prisma.admin.create({
        data: {
          email: normalized,
          passwordHash,
          role: "admin",
        },
      }).catch(() => {});
    }
  }
}

export async function POST(req: Request) {
  try {
    const limited = await rateLimitShared(req, "admin_login", 6, 60_000);
    if (limited) return limited;

    await ensureBootstrapAdmin();

    const json = await req.json();
    const { email, password } = BodySchema.parse(json);
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const cleanPassword = password.trim();
    const ok = (await verifyPassword(cleanPassword, admin.passwordHash)) || (await verifyPassword(password, admin.passwordHash));

    if (!ok) {
      return NextResponse.json({ error: "Credenciales invalidas: la contrasena ingresada no coincide." }, { status: 401 });
    }

    const code = createPasswordResetCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await consumeActiveAdminCodes(admin.id);
    await createAdminCode({
      adminId: admin.id,
      codeHash: hashResetCode(code),
      expiresAt,
    });

    let mailSent = true;
    try {
      await sendAdminLoginOtpCode({ email: admin.email, code });
    } catch (mailErr) {
      console.warn("[admin-login] Could not send OTP email via provider:", mailErr);
      mailSent = false;
    }

    if (!mailSent) {
      if (process.env.NODE_ENV !== "production") {
        console.warn(`[DEV ONLY] Admin OTP code for ${admin.email}: ${code}`);
      } else {
        return NextResponse.json({
          ok: false,
          error: "No se pudo enviar el codigo de verificacion al correo. Verifica la configuracion del servidor de correo.",
        }, { status: 500 });
      }
    }

    const otpToken = createAdminLoginOtpToken({ adminId: admin.id, email: admin.email, role: admin.role });

    return NextResponse.json({
      ok: true,
      otpRequired: true,
      otpToken,
      message: "Te enviamos un codigo al correo admin. Vence en 10 minutos.",
    });
  } catch (err: unknown) {
    console.error("[admin-login] Login failed", err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, error: `No se pudo iniciar sesion: ${msg}` },
      { status: 400 }
    );
  }
}
