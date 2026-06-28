import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest, hashPassword, setAdminCookie, verifyPassword } from "@/app/api/_lib/auth";
import { rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";
import { z } from "zod";

const BodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

async function ensureBootstrapAdmin() {
  const count = await prisma.admin.count();
  if (count > 0) return;

  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!email || !password) {
    if (process.env.NODE_ENV === "production") return;
    await prisma.admin.create({
      data: {
        email: "travelgrin@travelgrin.com",
        passwordHash: await hashPassword("travelgrin2026"),
        role: "admin",
      },
    });
    return;
  }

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
    const tooLarge = rejectLargeRequest(req, 16 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "admin-login", 8, 10 * 60 * 1000);
    if (limited) return limited;
    await ensureSameOriginRequest();
    await ensureBootstrapAdmin();

    const json = await req.json();
    const { email, password } = BodySchema.parse(json);
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const ok = await verifyPassword(password, admin.passwordHash);
    if (!ok) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    await setAdminCookie({ adminId: admin.id, email: admin.email, role: admin.role });

    return NextResponse.json({ ok: true, admin: { id: admin.id, email: admin.email, role: admin.role } });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: "Login failed", message: err instanceof Error ? err.message : "Unknown error" },
      { status: 400 }
    );
  }
}
