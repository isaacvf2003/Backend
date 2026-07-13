import { NextResponse } from "next/server";
import {
  createFeaturedPlanPriceRule,
  deleteFeaturedPlanPriceRule,
  getFeaturedPlanPriceById,
  listFeaturedPlanPrices,
  normalizePricePlanType,
  updateFeaturedPlanPriceRule,
} from "@/app/api/_lib/featuredPlanPricing";
import {
  createDlocalSubscriptionPlanRecord,
  deactivateSubscriptionPlansForPriceRule,
  ensureDlocalSubscriptionPlansTable,
  getDlocalSubscriptionPlanById,
  listDlocalSubscriptionPlans,
  updateDlocalSubscriptionPlanRecord,
} from "@/app/api/_lib/dlocalSubscriptionPlans";
import { createDlocalGoSubscriptionPlan, resolveDlocalGoCountry } from "@/app/api/_lib/dlocalgo";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function normalizeBaseUrl(value: string | null | undefined) {
  return String(value ?? "").trim().replace(/\/$/, "");
}

function resolveOriginFromReferer(value: string | null | undefined) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function getFrontendBaseUrl(req: Request) {
  return normalizeBaseUrl(
    process.env.FRONTEND_URL
    || process.env.NEXT_PUBLIC_SITE_URL
    || process.env.NEXT_PUBLIC_APP_URL
    || req.headers.get("origin")
    || resolveOriginFromReferer(req.headers.get("referer"))
    || "",
  );
}

function getBackendBaseUrl(req: Request) {
  return normalizeBaseUrl(
    process.env.BACKEND_API_URL
    || process.env.BACKEND_URL
    || process.env.NEXT_PUBLIC_API_URL
    || new URL(req.url).origin
    || "",
  );
}

function buildInternalSubscriptionUrls(req: Request) {
  const frontendBase = getFrontendBaseUrl(req);
  const backendBase = getBackendBaseUrl(req);
  return {
    successUrl: frontendBase ? `${frontendBase}/featured-payment-return?status=success` : null,
    backUrl: frontendBase ? `${frontendBase}/featured-payment-return?status=cancel` : null,
    errorUrl: frontendBase ? `${frontendBase}/featured-payment-return?status=cancel` : null,
    notificationUrl: backendBase ? `${backendBase}/api/dlocalgo/webhook` : null,
  };
}

function normalizeCurrency(value: string) {
  return String(value ?? "").trim().toUpperCase() === "ARS" ? "ARS" : "USD";
}

function normalizeCountryInput(value: string) {
  const raw = String(value ?? "").trim();
  const normalized = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  if (!raw) return null;
  if (["-", "seleccionar pais", "seleccionar país", "todos", "todos los paises", "todos los países", "all", "default"].includes(normalized)) {
    return null;
  }
  return raw;
}

function normalizeProviderMode(value: string) {
  return String(value ?? "").trim().toLowerCase() === "manual" ? "manual" : "api";
}

function resolveDlocalSubscriptionCountry(input: { country: string | null; currency: string; providerCountry?: string | null }) {
  const explicitProviderCountry = normalizeCountryInput(input.providerCountry ?? "");
  if (explicitProviderCountry) return explicitProviderCountry;
  if (input.country) return input.country;
  if (String(input.currency ?? "USD").trim().toUpperCase() === "ARS") return "Argentina";
  return "Todos los países";
}

function normalizeNullableText(value: unknown) {
  const normalized = String(value ?? "").trim();
  return normalized || null;
}

function normalizeNullableNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function buildResponse() {
  const [items, priceItems] = await Promise.all([
    listDlocalSubscriptionPlans(),
    listFeaturedPlanPrices(),
  ]);
  return { ok: true, items, priceItems };
}

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureDlocalSubscriptionPlansTable();
    return NextResponse.json(await buildResponse());
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureDlocalSubscriptionPlansTable();
    const body = await req.json().catch(() => ({}));
    const providerMode = normalizeProviderMode(body?.providerMode ?? "api");
    const country = normalizeCountryInput(body?.country ?? "");
    const currency = normalizeCurrency(String(body?.currency ?? "USD"));
    const amount = Number(body?.amount ?? 0);
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;
    const planType = normalizePricePlanType(body?.planType ?? "featured_monthly");
    const name = normalizeNullableText(body?.name);
    const description = normalizeNullableText(body?.description);
    const manualSubscribeUrl = normalizeNullableText(body?.manualSubscribeUrl);
    const internalUrls = buildInternalSubscriptionUrls(req);
    const dayOfMonth = normalizeNullableNumber(body?.dayOfMonth);
    const maxPeriods = normalizeNullableNumber(body?.maxPeriods);
    const providerCountry = resolveDlocalSubscriptionCountry({
      country,
      currency,
      providerCountry: normalizeNullableText(body?.providerCountry),
    });
    const resolvedProviderCountry = providerMode === "api"
      ? resolveDlocalGoCountry(providerCountry, { allowGlobal: true })
      : null;

    if (planType !== "featured_monthly") {
      return NextResponse.json({ ok: false, error: "Este endpoint solo administra planes mensuales." }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ ok: false, error: "El precio mensual debe ser mayor a 0." }, { status: 400 });
    }
    if (providerMode === "manual" && !manualSubscribeUrl) {
      return NextResponse.json({ ok: false, error: "Debes indicar manual_subscribe_url para el modo manual." }, { status: 400 });
    }
    if (providerMode === "api" && !name) {
      return NextResponse.json({ ok: false, error: "El nombre del plan mensual es obligatorio." }, { status: 400 });
    }
    if (providerMode === "api" && !resolvedProviderCountry) {
      return NextResponse.json({ ok: false, error: "El país seleccionado no tiene código compatible con dLocal Go." }, { status: 400 });
    }

    const priceRule = await createFeaturedPlanPriceRule({
      country,
      planType: "featured_monthly",
      currency,
      amount,
      isDefault,
      isActive,
      providerMode: "api",
    });
    if (!priceRule?.id) {
      throw new Error("No se pudo crear la regla local del plan mensual.");
    }

    let remotePlan;
    if (providerMode === "api") {
      remotePlan = await createDlocalGoSubscriptionPlan({
        name: name!,
        description: description ?? undefined,
        country: providerCountry,
        currency,
        amount,
        dayOfMonth,
        maxPeriods,
        successUrl: internalUrls.successUrl ?? undefined,
        backUrl: internalUrls.backUrl ?? undefined,
        errorUrl: internalUrls.errorUrl ?? undefined,
        notificationUrl: internalUrls.notificationUrl ?? undefined,
      });
    }

    const record = await createDlocalSubscriptionPlanRecord({
      featuredPlanPriceId: priceRule.id,
      country,
      currency,
      name: name ?? `${isDefault ? "Plan mensual por defecto" : `Plan mensual ${country}`}`,
      description,
      amount,
      frequencyValue: 1,
      dayOfMonth,
      maxPeriods,
      successUrl: providerMode === "api" ? internalUrls.successUrl : null,
      backUrl: providerMode === "api" ? internalUrls.backUrl : null,
      errorUrl: providerMode === "api" ? internalUrls.errorUrl : null,
      notificationUrl: providerMode === "api" ? internalUrls.notificationUrl : null,
      manualSubscribeUrl,
      providerMode,
      dlocalPlanId: remotePlan?.id ?? null,
      planToken: remotePlan?.planToken ?? null,
      subscribeUrl: remotePlan?.subscribeUrl ?? manualSubscribeUrl ?? null,
      providerRaw: remotePlan?.raw ?? null,
      active: isActive,
    });

    if (record?.active) {
      await deactivateSubscriptionPlansForPriceRule(priceRule.id, record.id);
    }

    return NextResponse.json(await buildResponse());
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown", errorCode: "subscription_plan_create_failed" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureDlocalSubscriptionPlansTable();
    const body = await req.json().catch(() => ({}));
    const id = String(body?.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Falta id del plan mensual." }, { status: 400 });
    }

    const current = await getDlocalSubscriptionPlanById(id);
    if (!current) {
      return NextResponse.json({ ok: false, error: "Plan mensual no encontrado." }, { status: 404 });
    }

    const providerMode = normalizeProviderMode(body?.providerMode ?? current.providerMode);
    const country = normalizeCountryInput(body?.country ?? current.country ?? "");
    const currency = normalizeCurrency(String(body?.currency ?? current.currency ?? "USD"));
    const amount = Number(body?.amount ?? current.amount ?? 0);
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;
    const name = normalizeNullableText(body?.name ?? current.name);
    const description = normalizeNullableText(body?.description ?? current.description ?? "");
    const manualSubscribeUrl = normalizeNullableText(body?.manualSubscribeUrl ?? current.manualSubscribeUrl ?? "");
    const internalUrls = buildInternalSubscriptionUrls(req);
    const dayOfMonth = normalizeNullableNumber(body?.dayOfMonth ?? current.dayOfMonth);
    const maxPeriods = normalizeNullableNumber(body?.maxPeriods ?? current.maxPeriods);
    const providerCountry = resolveDlocalSubscriptionCountry({
      country,
      currency,
      providerCountry: normalizeNullableText(body?.providerCountry),
    });
    const resolvedProviderCountry = providerMode === "api"
      ? resolveDlocalGoCountry(providerCountry, { allowGlobal: true })
      : null;

    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ ok: false, error: "El precio mensual debe ser mayor a 0." }, { status: 400 });
    }
    if (providerMode === "manual" && !manualSubscribeUrl) {
      return NextResponse.json({ ok: false, error: "Debes indicar manual_subscribe_url para el modo manual." }, { status: 400 });
    }
    if (providerMode === "api" && !resolvedProviderCountry) {
      return NextResponse.json({ ok: false, error: "El país seleccionado no tiene código compatible con dLocal Go." }, { status: 400 });
    }

    let priceRule = current.featuredPlanPriceId ? await getFeaturedPlanPriceById(current.featuredPlanPriceId) : null;
    if (!priceRule) {
      priceRule = await createFeaturedPlanPriceRule({
        country,
        planType: "featured_monthly",
        currency,
        amount,
        isDefault,
        isActive,
        providerMode: "api",
      });
    } else {
      priceRule = await updateFeaturedPlanPriceRule({
        id: priceRule.id,
        country,
        planType: "featured_monthly",
        currency,
        amount,
        isDefault,
        isActive,
      });
    }
    if (!priceRule?.id) {
      throw new Error("No se pudo actualizar la regla local del plan mensual.");
    }

    let remotePlan = null;
    const shouldCreateRemotePlan =
      providerMode === "api" &&
      (!current.dlocalPlanId
        || body?.recreateRemote === true
        || name !== current.name
        || description !== current.description
        || currency !== current.currency
        || amount !== current.amount
        || dayOfMonth !== current.dayOfMonth
        || maxPeriods !== current.maxPeriods
        || internalUrls.successUrl !== current.successUrl
        || internalUrls.backUrl !== current.backUrl
        || internalUrls.errorUrl !== current.errorUrl
        || internalUrls.notificationUrl !== current.notificationUrl
        || country !== current.country
        || !current.country);

    if (shouldCreateRemotePlan) {
      remotePlan = await createDlocalGoSubscriptionPlan({
        name: name ?? current.name,
        description: description ?? undefined,
        country: providerCountry,
        currency,
        amount,
        dayOfMonth,
        maxPeriods,
        successUrl: internalUrls.successUrl ?? undefined,
        backUrl: internalUrls.backUrl ?? undefined,
        errorUrl: internalUrls.errorUrl ?? undefined,
        notificationUrl: internalUrls.notificationUrl ?? undefined,
      });
    }

    const record = await updateDlocalSubscriptionPlanRecord({
      id,
      featuredPlanPriceId: priceRule.id,
      country,
      currency,
      name: name ?? current.name,
      description,
      amount,
      frequencyValue: 1,
      dayOfMonth,
      maxPeriods,
      successUrl: providerMode === "api" ? internalUrls.successUrl : null,
      backUrl: providerMode === "api" ? internalUrls.backUrl : null,
      errorUrl: providerMode === "api" ? internalUrls.errorUrl : null,
      notificationUrl: providerMode === "api" ? internalUrls.notificationUrl : null,
      manualSubscribeUrl,
      providerMode,
      dlocalPlanId: remotePlan?.id ?? current.dlocalPlanId,
      planToken: remotePlan?.planToken ?? current.planToken,
      subscribeUrl: providerMode === "api"
        ? (remotePlan?.subscribeUrl ?? current.subscribeUrl)
        : manualSubscribeUrl,
      providerRaw: remotePlan?.raw ?? current.providerRaw,
      active: isActive,
    });

    if (record?.active) {
      await deactivateSubscriptionPlansForPriceRule(priceRule.id, record.id);
    }

    return NextResponse.json(await buildResponse());
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown", errorCode: "subscription_plan_create_failed" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureDlocalSubscriptionPlansTable();
    const url = new URL(req.url);
    const id = String(url.searchParams.get("id") ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Falta id del plan mensual." }, { status: 400 });
    }
    const current = await getDlocalSubscriptionPlanById(id);
    if (!current) {
      return NextResponse.json({ ok: false, error: "Plan mensual no encontrado." }, { status: 404 });
    }
    await updateDlocalSubscriptionPlanRecord({
      id,
      active: false,
      manualSubscribeUrl: current.manualSubscribeUrl,
      subscribeUrl: current.subscribeUrl,
      dlocalPlanId: current.dlocalPlanId,
      planToken: current.planToken,
      providerMode: current.providerMode,
    });
    if (current.featuredPlanPriceId) {
      await deleteFeaturedPlanPriceRule(current.featuredPlanPriceId);
    }
    return NextResponse.json(await buildResponse());
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
