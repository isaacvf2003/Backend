import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest, hashPassword, hashResetCode, isAllowedAdminEmail } from "@/app/api/_lib/auth";
import { rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";

const BodySchema = z.object({
  email: z.string().email(),
  code: z.string().length(6),
  password: z.string().min(10),
});

export async function POST(req: Request) {
  try {
    const tooLarge = rejectLargeRequest(req, 16 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "admin-reset-password", 8, 15 * 60 * 1000);
    if (limited) return limited;
    await ensureSameOriginRequest();
    const { email, code, password } = BodySchema.parse(await req.json());
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ ok: false, error: "Codigo o correo invalido." }, { status: 400 });
    }

    const resetCode = await prisma.adminPasswordResetCode.findFirst({
      where: {
        adminId: admin.id,
        codeHash: hashResetCode(code),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!resetCode) {
      return NextResponse.json({ ok: false, error: "Codigo o correo invalido." }, { status: 400 });
    }

    await prisma.$transaction([
      prisma.admin.update({
        where: { id: admin.id },
        data: { passwordHash: await hashPassword(password) },
      }),
      prisma.adminPasswordResetCode.update({
        where: { id: resetCode.id },
        data: { consumedAt: new Date() },
      }),
    ]);

    return NextResponse.json({ ok: true, message: "Contrasena actualizada correctamente." });
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error?.message ?? "No se pudo cambiar la contrasena." },
      { status: 400 }
    );
  }
}
