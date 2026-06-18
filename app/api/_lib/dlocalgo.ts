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
  providerMode: "api";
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

function getApiBase() {
  return String(process.env.DLOCALGO_API_URL ?? process.env.DLOCALGO_API_BASE_URL ?? "").trim().replace(/\/$/, "");
}

function buildEndpoint(pathValue: string) {
  const apiBase = getApiBase();
  const endpointPath = String(pathValue ?? "").trim();
  if (!apiBase || !endpointPath) return "";
  return `${apiBase}${endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`}`;
}

function getAuthHeaders() {
  const apiKey = String(process.env.DLOCALGO_API_KEY ?? "").trim();
  const apiSecret = String(process.env.DLOCALGO_SECRET_KEY ?? process.env.DLOCALGO_API_SECRET ?? "").trim();
  if (!apiKey || !apiSecret) {
    throw new Error("Faltan DLOCALGO_API_KEY y/o DLOCALGO_SECRET_KEY (o DLOCALGO_API_SECRET) para operar con la API de dLocal Go.");
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}:${apiSecret}`,
  } as const;
}

function getDefaultNotificationUrl() {
  return String(process.env.DLOCALGO_NOTIFICATION_URL ?? "").trim() || undefined;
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
    argentina: "AR",
    bolivia: "BO",
    brasil: "BR",
    brazil: "BR",
    chile: "CL",
    colombia: "CO",
    "costa rica": "CR",
    ecuador: "EC",
    guatemala: "GT",
    indonesia: "ID",
    kenia: "KE",
    kenya: "KE",
    malasia: "MY",
    malaysia: "MY",
    mexico: "MX",
    nigeria: "NG",
    panama: "PA",
    peru: "PE",
    paraguay: "PY",
    uruguay: "UY",
  };
  if (/^[A-Z]{2}$/.test(raw)) return raw.toUpperCase();
  return countryCodeMap[normalized];
}

export function normalizeSubscriptionCountryCode(value?: string | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const normalized = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");

  if (["all", "all countries", "todos los paises", "todos los países", "default", "global"].includes(normalized)) {
    return "ALL";
  }

  return normalizeCountryCode(raw);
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
    if (value) return value;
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
  const endpoint = buildEndpoint(path);
  if (!endpoint) {
    throw new Error("No se pudo construir el endpoint de dLocal Go.");
  }
  const response = await fetch(endpoint, {
    method,
    headers: getAuthHeaders(),
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  const data = await readJsonResponse(response);
  if (!response.ok) {
    throw new Error(String((data as any)?.error ?? (data as any)?.message ?? "Error operando con dLocal Go."));
  }
  return data;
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
  const countryCode = normalizeCountryCode(input.country);
  const currency = String(input.currency || "USD").trim().toUpperCase();
  const language = String(input.locale ?? "").trim().toLowerCase();
  const normalizedLanguage = language === "pt" ? "pt" : language === "it" ? "it" : language === "en" ? "en" : "es";
  
  // Use successUrl as callback_url if provided, but prioritize back_url for cancellations
  // dLocal Go hosted checkout often requires these URLs to match the domain where checkout was initiated.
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
    expiration_type: "DAYS",
    expiration_value: 5,
    metadata: {
      service_id: input.serviceId || null,
      external_reference: input.externalReference || null,
      plan_type: input.planType,
      promo_code: input.promoCode ? String(input.promoCode).trim().toUpperCase() : null,
    },
  };

  if (input.successUrl) {
    payload.success_url = input.successUrl;
    payload.callback_url = input.successUrl;
  }
  
  if (input.cancelUrl) {
    payload.back_url = input.cancelUrl;
  }

  const notificationUrl = getDefaultNotificationUrl();
  if (notificationUrl) {
    payload.notification_url = notificationUrl;
  }

  if (input.allowRecurring === true) {
    payload.allow_recurring = true;
  }

  return payload;
}

export async function createDlocalGoFeaturedCheckout(input: CreateFeaturedCheckoutInput): Promise<CreateFeaturedCheckoutResult> {
  const planType = input.planType === "featured_monthly" ? "featured_monthly" : "featured_120d";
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
  if (!details.redirectUrl) {
    throw new Error("dLocal Go no devolvio redirect_url para continuar el pago.");
  }

  return {
    providerMode: "api",
    redirectUrl: details.redirectUrl,
    id: details.id,
    merchant_checkout_token: details.merchantCheckoutToken,
    raw: data,
  };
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
    notification_url: String(input.notificationUrl ?? "").trim() || getDefaultNotificationUrl(),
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
  const countryCode = normalizeSubscriptionCountryCode(input.country);
  if (!countryCode) {
    throw new Error("No se pudo normalizar el país para crear el plan mensual en dLocal Go.");
  }

  // Mandatory URLs for dLocal Go plan creation to avoid 403 on card fields.
  // IMPORTANT: We use the provided URLs from input if available. 
  // If not, we omit them to let dLocal Go use account-level defaults, 
  // as hardcoding a mismatched domain (like travelgrin.com in a sandbox env) can trigger 403s.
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
    success_url: input.successUrl || undefined,
    back_url: input.backUrl || undefined,
    error_url: input.errorUrl || undefined,
    notification_url: input.notificationUrl || getDefaultNotificationUrl() || undefined,
  };
  const data = await requestDlocalGo("POST", "/v1/subscription/plan", payload);
  return normalizeSubscriptionPlanDetails(data);
}

export async function cancelDlocalGoSubscription(subscriptionId: string) {
  const id = String(subscriptionId ?? "").trim();
  if (!id) {
    throw new Error("Falta id de suscripción para cancelar en dLocal Go.");
  }
  // Only attempt to call dLocal Go cancellation if it looks like a subscription ID (SUB_...)
  if (!id.startsWith("SUB_")) {
    return { ok: false, message: "Not a dLocal subscription ID", raw: null };
  }
  try {
    const data = await requestDlocalGo("POST", `/v1/subscription/${encodeURIComponent(id)}/cancel`);
    return { ok: true, raw: data };
  } catch (error) {
    throw error;
  }
}
