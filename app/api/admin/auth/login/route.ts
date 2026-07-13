import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import {
  createPasswordResetCode,
  createAdminLoginOtpToken,
  ensureSameOriginRequest,
  hashPassword,
  hashResetCode,
  isAllowedAdminEmail,
  verifyPassword,
} from "@/app/api/_lib/auth";
import { sendAdminLoginOtpCode } from "@/app/api/_lib/adminMail";
import { z } from "zod";

const BodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

async function ensureBootstrapAdmin() {
  const count = await prisma.admin.count();
  if (count > 0) return;

  const email = (process.env.ADMIN_BOOTSTRAP_EMAIL || "travelgrin@travelgrin.com").trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD || "travelgrin2026";

  await prisma.admin.create({
    data: {
      email,
      passwordHash: await hashPassword(password),
      role: "admin",
    },
  });
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    await ensureBootstrapAdmin();

    const json = await req.json();
    const { email, password } = BodySchema.parse(json);
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const ok = await verifyPassword(password, admin.passwordHash);
    if (!ok) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const code = createPasswordResetCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.$transaction([
      prisma.adminPasswordResetCode.updateMany({
        where: {
          adminId: admin.id,
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      }),
      prisma.adminPasswordResetCode.create({
        data: {
          adminId: admin.id,
          codeHash: hashResetCode(code),
          expiresAt,
        },
      }),
    ]);

    await sendAdminLoginOtpCode({ email: admin.email, code });

    const otpToken = createAdminLoginOtpToken({ adminId: admin.id, email: admin.email, role: admin.role });

    return NextResponse.json({
      ok: true,
      otpRequired: true,
      otpToken,
      message: "Te enviamos un codigo al correo admin. Vence en 10 minutos.",
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: "Login failed", message: err instanceof Error ? err.message : "Unknown error" },
      { status: 400 }
    );
  }
}
