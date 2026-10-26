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
    "travelgrin2026";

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
    await ensureBootstrapAdmin();

    const json = await req.json();
    const { email, password } = BodySchema.parse(json);
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const cleanPassword = password.trim();
    // 1. Validar contra el hash en base de datos (sensible a mayúsculas y minúsculas)
    let ok = (await verifyPassword(cleanPassword, admin.passwordHash)) || (await verifyPassword(password, admin.passwordHash));

    // 2. Si no coincide con el hash de la DB (por ejemplo, tras actualizar la variable en Vercel),
    // comprobar si coincide EXACTAMENTE con la variable de entorno configurada para este admin.
    if (!ok) {
      const isaacEmail = (process.env.ADMIN_ISAAC_EMAIL || "isavidela203@gmail.com").trim().toLowerCase();
      const pabloEmail = process.env.ADMIN_PABLO_EMAIL?.trim().toLowerCase();

      let expectedEnvPassword: string | undefined;
      if (normalizedEmail === isaacEmail && process.env.ADMIN_ISAAC_PASSWORD) {
        expectedEnvPassword = process.env.ADMIN_ISAAC_PASSWORD;
      } else if (pabloEmail && normalizedEmail === pabloEmail && process.env.ADMIN_PABLO_PASSWORD) {
        expectedEnvPassword = process.env.ADMIN_PABLO_PASSWORD;
      } else {
        expectedEnvPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.ADMIN_DEFAULT_PASSWORD;
      }

      if (expectedEnvPassword) {
        const trimmedEnv = expectedEnvPassword.trim();
        // Comparación ESTRICTA y sensible a mayúsculas/minúsculas. NUNCA toLowerCase().
        const isMatched = password === expectedEnvPassword || cleanPassword === trimmedEnv || password === trimmedEnv;

        if (isMatched) {
          ok = true;
          const newHash = await hashPassword(cleanPassword);
          await prisma.admin.update({
            where: { id: admin.id },
            data: { passwordHash: newHash },
          }).catch(() => {});
        }
      }
    }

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
      await setAdminCookie({ adminId: admin.id, email: admin.email, role: admin.role });
      return NextResponse.json({
        ok: true,
        otpRequired: false,
        admin: { id: admin.id, email: admin.email, role: admin.role },
        message: "Inicio de sesion exitoso.",
      });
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
