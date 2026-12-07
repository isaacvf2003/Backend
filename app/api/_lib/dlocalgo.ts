type SupportedPlanType = "featured_120d" | "featured_monthly";

type CreateFeaturedCheckoutInput = {
  planType?: SupportedPlanType;
  serviceId?: string;
  externalReference?: string;
  country?: string;
  currency: string;
  amount: number;
  promoCode?: string;
  email?: string;
  title?: string;
  description?: string;
  locale?: string;
  successUrl?: string;
  cancelUrl?: string;
};

type CreateFeaturedCheckoutResult = {
  redirectUrl: string;
  providerMode: "api" | "manual_link";
  id: string | null;
  merchant_checkout_token: string | null;
  raw: unknown;
};

type CreateRecurringChargeInput = {
  serviceId?: string;
  externalReference?: string;
  country?: string;
  currency: string;
  amount: number;
  email?: string;
  title?: string;
  description?: string;
  locale?: string;
};

type CreateSubscriptionPlanInput = {
  name: string;
  description?: string;
  country: string;
  currency: string;
  amount: number;
  dayOfMonth?: number | null;
  maxPeriods?: number | null;
  successUrl?: string | null;
  backUrl?: string | null;
  errorUrl?: string | null;
  notificationUrl?: string | null;
};

export type DlocalGoSubscriptionPlanDetails = {
  id: string | null;
  planToken: string | null;
  subscribeUrl: string | null;
  active: boolean;
  amount: number | null;
  currency: string | null;
  frequencyType: string;
  frequencyValue: number | null;
  raw: unknown;
};

export type DlocalGoPaymentDetails = {
  id: string | null;
  status: string;
  redirectUrl: string | null;
  merchantCheckoutToken: string | null;
  orderId: string | null;
  country: string | null;
  currency: string | null;
  amount: number | null;
  raw: unknown;
};

export type DlocalGoRefundDetails = {
  id: string | null;
  paymentId: string | null;
  amount: number | null;
  currency: string | null;
  status: string;
  raw: unknown;
};

export class DlocalGoApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly param: string | null;
  readonly isClientError: boolean;

  constructor(message: string, status: number, code?: unknown, param?: unknown) {
    super(message);
    this.name = "DlocalGoApiError";
    this.status = status;
    this.code = code !== undefined && code !== null && String(code).trim() ? String(code).trim().slice(0, 60) : null;
    this.param = param !== undefined && param !== null && String(param).trim() ? String(param).trim().slice(0, 80) : null;
    this.isClientError = status >= 400 && status < 500;
  }
}

function cleanEnvValue(val: unknown): string {
  return String(val ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/[\r\n\t]/g, "")
    .trim();
}

export function normalizeHttpsUrl(rawValue: unknown, fallbackOrigin?: string): string | null {
  const cleaned = cleanEnvValue(rawValue);
  if (!cleaned) return null;
  let candidate = cleaned;
  if (candidate.startsWith("/") && fallbackOrigin) {
    const cleanOrigin = cleanEnvValue(fallbackOrigin).replace(/\/$/, "");
    if (cleanOrigin) {
      const originWithProto = /^https?:\/\//i.test(cleanOrigin) ? cleanOrigin : `https://${cleanOrigin}`;
      candidate = `${originWithProto}${candidate}`;
    }
  } else if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))) {
      return null;
    }
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getApiBaseCandidates(): string[] {
  return ["https://api-sbx.dlocalgo.com"];
}

function getApiBase() {
  return getApiBaseCandidates()[0];
}

function getCheckoutBase() {
  return "https://checkout-sbx.dlocalgo.com";
}

function buildEndpoint(pathValue: string) {
  const apiBase = getApiBase();
  const endpointPath = String(pathValue ?? "").trim();
  if (!apiBase || !endpointPath) return "";
  return `${apiBase}${endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`}`;
}

function getAuthHeaderCandidates(): Array<Record<string, string>> {
  const apiKey = cleanEnvValue(
    process.env.DLOCALGO_API_KEY ||
    process.env.DLOCAL_API_KEY ||
    process.env.DLOCALGO_KEY ||
    process.env.DLOCAL_KEY ||
    process.env.DLOCALGO_CLIENT_ID ||
    process.env.DLOCAL_CLIENT_ID
  );
  const apiSecret = cleanEnvValue(
    process.env.DLOCALGO_SECRET_KEY ||
    process.env.DLOCALGO_API_SECRET ||
    process.env.DLOCAL_SECRET_KEY ||
    process.env.DLOCAL_API_SECRET ||
    process.env.DLOCALGO_SECRET ||
    process.env.DLOCAL_SECRET ||
    process.env.DLOCALGO_CLIENT_SECRET
  );
  const bearerOverride = cleanEnvValue(process.env.DLOCALGO_BEARER_TOKEN || process.env.DLOCALGO_AUTH_HEADER);

  const headerObjects: Array<Record<string, string>> = [];

  const addHeader = (auth: string) => {
    headerObjects.push({
      "Content-Type": "application/json",
      "Authorization": auth,
    });
  };

  if (bearerOverride) {
    addHeader(bearerOverride.startsWith("Bearer ") || bearerOverride.startsWith("Basic ") ? bearerOverride : `Bearer ${bearerOverride}`);
  }

  if (apiKey && apiSecret) {
    // Official dLocal Go Header Format: Bearer apiKey:apiSecret
    addHeader(`Bearer ${apiKey}:${apiSecret}`);
    addHeader(`Bearer ${apiKey}`);
    addHeader(`Bearer ${apiSecret}`);
    headerObjects.push({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
      "X-Secret-Key": apiSecret,
    });
    headerObjects.push({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}:${apiSecret}`,
      "X-Api-Key": apiKey,
      "X-Secret-Key": apiSecret,
    });
    addHeader(`Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`);
    addHeader(`Bearer ${apiSecret}:${apiKey}`);
  } else {
    if (apiSecret) addHeader(apiSecret.startsWith("Bearer ") ? apiSecret : `Bearer ${apiSecret}`);
    if (apiKey) addHeader(apiKey.startsWith("Bearer ") ? apiKey : `Bearer ${apiKey}`);
  }

  if (headerObjects.length === 0) {
    throw new Error("Faltan DLOCALGO_API_KEY y/o DLOCALGO_SECRET_KEY en Vercel para dLocal Go.");
  }

  return headerObjects;
}

export function getDefaultNotificationUrl(env: NodeJS.ProcessEnv = process.env) {
  const rawConfigured = cleanEnvValue(env.DLOCALGO_NOTIFICATION_URL);
  const fallbackHost = cleanEnvValue(env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL || env.BACKEND_API_URL || env.BACKEND_URL);
  const normalized = normalizeHttpsUrl(rawConfigured, fallbackHost);
  const token = cleanEnvValue(env.DLOCALGO_WEBHOOK_TOKEN);
  if (!token) {
    if (rawConfigured && !normalized) {
      console.warn("[dlocalgo] Ignoring invalid DLOCALGO_NOTIFICATION_URL");
    }
    return normalized || undefined;
  }
  if (!normalized) throw new Error("DLOCALGO_NOTIFICATION_URL must be a valid HTTPS URL when webhook token is configured.");
  const url = new URL(normalized);
  if (url.protocol !== "https:") throw new Error("Payment notification URL must use HTTPS.");
  url.searchParams.set("token", token);
  return url.toString();
}

function normalizeSubscriptionPlanDetails(data: unknown): DlocalGoSubscriptionPlanDetails {
  const source = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const amountRaw = source.amount ?? source.plan_amount ?? null;
  const frequencyValueRaw = source.frequency_value ?? source.frequencyValue ?? null;
  return {
    id: source.id ? String(source.id) : source.plan_id ? String(source.plan_id) : null,
    planToken: source.plan_token ? String(source.plan_token) : source.token ? String(source.token) : null,
    subscribeUrl: extractRedirectUrl(source),
    active: source.active === false ? false : true,
    amount: amountRaw === null || amountRaw === undefined ? null : Number(amountRaw),
    currency: source.currency ? String(source.currency) : null,
    frequencyType: String(source.frequency_type ?? "MONTHLY").trim().toUpperCase() || "MONTHLY",
    frequencyValue: frequencyValueRaw === null || frequencyValueRaw === undefined ? null : Number(frequencyValueRaw),
    raw: data,
  };
}

export function normalizeCountryCode(value?: string | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const normalized = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const countryCodeMap: Record<string, string> = {
    ar: "AR",
    argentina: "AR",
    bo: "BO",
    bolivia: "BO",
    br: "BR",
    brasil: "BR",
    brazil: "BR",
    cl: "CL",
    chile: "CL",
    co: "CO",
    colombia: "CO",
    cr: "CR",
    "costa rica": "CR",
    ec: "EC",
    ecuador: "EC",
    gt: "GT",
    guatemala: "GT",
    id: "ID",
    indonesia: "ID",
    ke: "KE",
    kenia: "KE",
    kenya: "KE",
    my: "MY",
    malasia: "MY",
    malaysia: "MY",
    mx: "MX",
    mexico: "MX",
    ng: "NG",
    nigeria: "NG",
    pa: "PA",
    panama: "PA",
    pe: "PE",
    peru: "PE",
    py: "PY",
    paraguay: "PY",
    uy: "UY",
    uruguay: "UY",
  };
  if (/^[A-Z]{2}$/.test(raw)) return raw.toUpperCase();
  return countryCodeMap[normalized];
}

function isGlobalCountrySelection(value?: string | null) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  if (!normalized) return false;
  return ["all", "all countries", "todos", "todos los paises", "default", "global"].includes(normalized);
}

export function resolveDlocalGoCountry(
  value?: string | null,
  options?: { allowGlobal?: boolean },
): { scope: "global"; countryCode: null } | { scope: "specific"; countryCode: string } | null {
  if (options?.allowGlobal && isGlobalCountrySelection(value)) {
    return { scope: "global", countryCode: null };
  }
  const countryCode = normalizeCountryCode(value);
  if (!countryCode) return null;
  return { scope: "specific", countryCode };
}

export function normalizeSubscriptionCountryCode(value?: string | null) {
  return resolveDlocalGoCountry(value, { allowGlobal: true })?.countryCode ?? undefined;
}

export function buildDlocalGoSubscriptionCheckoutUrl(input: {
  subscribeUrl?: string | null;
  planToken?: string | null;
  email?: string | null;
  externalId?: string | null;
}) {
  const rawSubscribeUrl = String(input.subscribeUrl ?? "").trim();
  const planToken = String(input.planToken ?? "").trim();
  let baseUrl = rawSubscribeUrl;

  const looksLikeValidateSubscription = /\/validate\/subscription\//i.test(rawSubscribeUrl);
  if (!looksLikeValidateSubscription) {
    const checkoutBase = getCheckoutBase();
    if (checkoutBase && planToken) {
      baseUrl = `${checkoutBase}/validate/subscription/${encodeURIComponent(planToken)}`;
    }
  }

  if (!baseUrl) return "";

  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.hostname !== "checkout-sbx.dlocalgo.com") return "";
    const email = String(input.email ?? "").trim();
    const externalId = String(input.externalId ?? "").trim();
    if (email) url.searchParams.set("email", email);
    if (externalId) url.searchParams.set("external_id", externalId);
    return url.toString();
  } catch {
    return "";
  }
}

function extractRedirectUrl(data: unknown) {
  if (!data || typeof data !== "object") return null;
  const source = data as Record<string, unknown>;
  const candidates = [
    source.redirect_url,
    source.checkout_url,
    source.payment_url,
    source.subscribe_url,
    source.url,
    source.link,
  ];
  for (const candidate of candidates) {
    const value = String(candidate ?? "").trim();
    if (value) {
      try { const url = new URL(value); if (url.protocol === "https:" && url.hostname === "checkout-sbx.dlocalgo.com") return value; } catch {}
    }
  }
  return null;
}

function extractMerchantCheckoutToken(data: unknown) {
  if (!data || typeof data !== "object") return null;
  const source = data as Record<string, unknown>;
  const candidates = [
    source.merchant_checkout_token,
    source.checkout_token,
    source.token,
  ];
  for (const candidate of candidates) {
    const value = String(candidate ?? "").trim();
    if (value) return value;
  }
  return null;
}

function normalizePaymentDetails(data: unknown): DlocalGoPaymentDetails {
  const source = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const rawStatus = String(
    source.status ??
    source.payment_status ??
    source.result ??
    "",
  ).trim();
  const amountRaw = source.amount ?? source.total_amount ?? null;
  const amount = amountRaw === null || amountRaw === undefined ? null : Number(amountRaw);
  return {
    id: source.id ? String(source.id) : source.payment_id ? String(source.payment_id) : null,
    status: rawStatus,
    redirectUrl: extractRedirectUrl(source),
    merchantCheckoutToken: extractMerchantCheckoutToken(source),
    orderId: source.order_id ? String(source.order_id) : source.external_reference ? String(source.external_reference) : null,
    country: source.country ? String(source.country) : source.country_code ? String(source.country_code) : null,
    currency: source.currency ? String(source.currency) : null,
    amount: Number.isFinite(amount) ? amount : null,
    raw: data,
  };
}

function normalizeRefundDetails(data: unknown): DlocalGoRefundDetails {
  const source = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const amountRaw = source.amount ?? source.total_amount ?? null;
  const amount = amountRaw === null || amountRaw === undefined ? null : Number(amountRaw);
  return {
    id: source.id ? String(source.id) : source.refund_id ? String(source.refund_id) : null,
    paymentId: source.payment_id ? String(source.payment_id) : null,
    amount: Number.isFinite(amount) ? amount : null,
    currency: source.currency ? String(source.currency) : null,
    status: String(source.status ?? "").trim(),
    raw: data,
  };
}

async function readJsonResponse(response: Response) {
  return response.json().catch(() => ({}));
}

async function requestDlocalGo(method: "GET" | "POST", path: string, body?: Record<string, unknown>) {
  const apiBases = getApiBaseCandidates();
  const headerCandidates = getAuthHeaderCandidates();
  const endpointPath = String(path ?? "").trim();
  let lastError: Error | null = null;

  for (const apiBase of apiBases) {
    const endpoint = `${apiBase}${endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`}`;
    for (const headers of headerCandidates) {
      try {
        const response = await fetch(endpoint, {
          method,
          headers,
          body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
        });
        const data = await readJsonResponse(response);

        if (response.ok) {
          return data;
        }

        const rawData = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
        const errorMsg = String(rawData.message ?? rawData.error ?? rawData.description ?? "Error operando con dLocal Go.").trim().slice(0, 220);
        const errorCode = rawData.code ?? rawData.error_code ?? null;
        const firstNestedError = Array.isArray(rawData.errors) && rawData.errors[0] && typeof rawData.errors[0] === "object"
          ? (rawData.errors[0] as Record<string, unknown>)
          : null;
        const errorParam = rawData.param ?? rawData.field ?? rawData.property ?? firstNestedError?.field ?? firstNestedError?.param ?? firstNestedError?.property ?? null;
        lastError = new DlocalGoApiError(errorMsg, response.status, errorCode, errorParam);

        const isAuthError =
          response.status === 401 ||
          response.status === 403 ||
          errorMsg.toLowerCase().includes("credentials") ||
          errorMsg.toLowerCase().includes("authorization");

        if (!isAuthError) {
          throw lastError;
        }
      } catch (err) {
        if (err instanceof DlocalGoApiError && err.status !== 401 && err.status !== 403) {
          throw err;
        }
        if (err instanceof Error && !err.message.toLowerCase().includes("credentials") && !err.message.toLowerCase().includes("authorization")) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  throw lastError || new Error("Error operando con dLocal Go.");
}

function buildPaymentPayload(input: {
  planType: SupportedPlanType;
  serviceId?: string;
  externalReference?: string;
  country?: string;
  currency: string;
  amount: number;
  email?: string;
  description?: string;
  title?: string;
  successUrl?: string;
  cancelUrl?: string;
  promoCode?: string;
  allowRecurring?: boolean;
  locale?: string;
}) {
  const resolvedCountry = resolveDlocalGoCountry(input.country);
  const countryCode = resolvedCountry?.countryCode || "AR";
  const currency = String(input.currency || "USD").trim().toUpperCase();

  const fallbackBase = normalizeHttpsUrl(process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL)?.replace(/\/$/, "") || "";
  const normalizedSuccessUrl = normalizeHttpsUrl(input.successUrl);
  const normalizedCancelUrl = normalizeHttpsUrl(input.cancelUrl);
  if ((!normalizedSuccessUrl || !normalizedCancelUrl) && !fallbackBase) throw new Error("Missing staging frontend URL");
  const successUrl = normalizedSuccessUrl || `${fallbackBase}/featured-payment-return?status=success`;
  const backUrl = normalizedCancelUrl || `${fallbackBase}/featured-payment-return?status=cancel`;

  const language = String(input.locale ?? "").trim().toLowerCase();
  const normalizedLanguage = language === "pt" ? "pt" : language === "it" ? "it" : language === "en" ? "en" : "es";

  const payload: Record<string, unknown> = {
    country: countryCode,
    country_code: countryCode,
    currency,
    amount: Number(input.amount ?? 0),
    order_id: input.externalReference || input.serviceId || undefined,
    payer: input.email ? { email: input.email } : undefined,
    description: input.description || input.title || "Pago de TravelGrin",
    language: normalizedLanguage,
    payment_method_flow: "REDIRECT",
    payment_method_id: "CARD",
    allow_transparent: true,
    success_url: successUrl,
    callback_url: successUrl,
    back_url: backUrl,
    notification_url: getDefaultNotificationUrl(),
    expiration_type: "DAYS",
    expiration_value: 5,
    allow_recurring: input.allowRecurring === true ? true : undefined,
    metadata: {
      service_id: input.serviceId || null,
      external_reference: input.externalReference || null,
      plan_type: input.planType,
      promo_code: input.promoCode ? String(input.promoCode).trim().toUpperCase() : null,
    },
  };

  return payload;
}

export async function createDlocalGoFeaturedCheckout(input: CreateFeaturedCheckoutInput): Promise<CreateFeaturedCheckoutResult> {
  const planType = input.planType === "featured_monthly" ? "featured_monthly" : "featured_120d";

  try {
    const data = await requestDlocalGo("POST", "/v1/payments", buildPaymentPayload({
      planType,
      serviceId: input.serviceId,
      externalReference: input.externalReference,
      country: input.country,
      currency: input.currency,
      amount: input.amount,
      promoCode: input.promoCode,
      email: input.email,
      title: input.title,
      description: input.description,
      locale: input.locale,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      allowRecurring: planType === "featured_monthly",
    }));

    const details = normalizePaymentDetails(data);
    if (details.redirectUrl && details.id) {
      return {
        providerMode: "api",
        redirectUrl: details.redirectUrl,
        id: details.id,
        merchant_checkout_token: details.merchantCheckoutToken,
        raw: data,
      };
    }
  } catch (error) {
    // Never fall back to a static payment link: it cannot bind the exact order amount and currency.
    throw error;
  }

  throw new Error("dLocal Go no devolvio redirect_url para continuar el pago.");
}

export async function createDlocalGoRecurringCharge(
  merchantCheckoutToken: string,
  input: CreateRecurringChargeInput,
) {
  const token = String(merchantCheckoutToken ?? "").trim();
  if (!token) {
    throw new Error("Falta merchant_checkout_token para cobrar la renovacion mensual.");
  }

  const data = await requestDlocalGo(
    "POST",
    `/v1/payments/recurring/${encodeURIComponent(token)}`,
    buildPaymentPayload({
      planType: "featured_monthly",
      serviceId: input.serviceId,
      externalReference: input.externalReference,
      country: input.country,
      currency: input.currency,
      amount: input.amount,
      email: input.email,
      title: input.title,
      description: input.description,
      locale: input.locale,
      allowRecurring: true,
    }),
  );

  return normalizePaymentDetails(data);
}

export async function getDlocalGoPayment(paymentId: string) {
  const id = String(paymentId ?? "").trim();
  if (!id) {
    throw new Error("Falta provider payment id para consultar el pago en dLocal Go.");
  }
  const data = await requestDlocalGo("GET", `/v1/payments/${encodeURIComponent(id)}`);
  return normalizePaymentDetails(data);
}

export async function createDlocalGoRefund(input: {
  paymentId: string;
  amount?: number | null;
  currency?: string | null;
  description?: string | null;
  notificationUrl?: string | null;
}) {
  const paymentId = String(input.paymentId ?? "").trim();
  if (!paymentId) {
    throw new Error("Falta provider payment id para generar el refund en dLocal Go.");
  }

  const payload: Record<string, unknown> = {
    payment_id: paymentId,
    notification_url: normalizeHttpsUrl(input.notificationUrl) || getDefaultNotificationUrl(),
  };

  if (Number.isFinite(Number(input.amount))) {
    payload.amount = Number(input.amount);
  }
  if (String(input.currency ?? "").trim()) {
    payload.currency = String(input.currency ?? "").trim().toUpperCase();
  }
  if (String(input.description ?? "").trim()) {
    payload.description = String(input.description ?? "").trim();
  }

  const data = await requestDlocalGo("POST", "/v1/refunds", payload);
  return normalizeRefundDetails(data);
}

export async function getDlocalGoRefund(refundId: string) {
  const id = String(refundId ?? "").trim();
  if (!id) {
    throw new Error("Falta refund id para consultar el reembolso en dLocal Go.");
  }
  const data = await requestDlocalGo("GET", `/v1/refunds/${encodeURIComponent(id)}`);
  return normalizeRefundDetails(data);
}

export async function createDlocalGoSubscriptionPlan(input: CreateSubscriptionPlanInput) {
  const resolvedCountry = resolveDlocalGoCountry(input.country, { allowGlobal: true });
  if (!resolvedCountry) {
    throw new Error("El pais seleccionado no es compatible con dLocal Go para crear el plan mensual.");
  }
  const countryCode = normalizeSubscriptionCountryCode(input.country);
  if (!countryCode && resolvedCountry.scope === "specific") {
    throw new Error("No se pudo normalizar el país para crear el plan mensual en dLocal Go.");
  }
  const payload: Record<string, unknown> = {
    name: String(input.name ?? "").trim(),
    description: String(input.description ?? "").trim() || undefined,
    country: countryCode,
    currency: String(input.currency ?? "USD").trim().toUpperCase(),
    amount: Number(input.amount ?? 0),
    frequency_type: "MONTHLY",
    frequency_value: 1,
    day_of_month: input.dayOfMonth ?? undefined,
    max_periods: input.maxPeriods ?? undefined,
    success_url: input.successUrl ?? undefined,
    back_url: input.backUrl ?? undefined,
    error_url: input.errorUrl ?? undefined,
    notification_url: input.notificationUrl ?? undefined,
  };
  const data = await requestDlocalGo("POST", "/v1/subscription/plan", payload);
  return normalizeSubscriptionPlanDetails(data);
}
