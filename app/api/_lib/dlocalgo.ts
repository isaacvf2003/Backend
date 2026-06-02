type CreateFeaturedCheckoutInput = {
  planType?: "featured_120d" | "featured_monthly";
  providerCheckoutUrl?: string | null;
  providerResourceId?: string | null;
  providerRaw?: unknown;
  serviceId?: string;
  externalReference?: string;
  country?: string;
  currency: string;
  amount: number;
  promoCode?: string;
  email?: string;
  title?: string;
  description?: string;
  successUrl?: string;
  cancelUrl?: string;
};

type CreatePlanResourceInput = {
  planType: "featured_120d" | "featured_monthly";
  country?: string | null;
  currency: string;
  amount: number;
  successUrl?: string;
  backUrl?: string;
  errorUrl?: string;
  notificationUrl?: string;
};

type CreateFeaturedCheckoutResult = {
  redirectUrl: string;
  providerMode: "api";
  externalId?: string | null;
  raw?: unknown;
};

type CreatePlanResourceResult = {
  providerMode: "api";
  providerResourceId: string | null;
  providerCheckoutUrl: string | null;
  raw?: unknown;
};

function extractProviderCheckoutUrl(data: unknown) {
  if (!data || typeof data !== "object") return null;
  const source = data as Record<string, unknown>;
  const candidates = [
    source.checkout_url,
    source.redirect_url,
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

function withParams(baseUrl: string, params: Record<string, string | number | undefined | null>) {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || String(value).trim() === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function getApiBase() {
  return String(process.env.DLOCALGO_API_BASE_URL ?? "https://api-sbx.dlocalgo.com").trim().replace(/\/$/, "");
}

function buildEndpoint(pathValue: string, fallbackPath = "") {
  const apiBase = getApiBase();
  const endpointPath = String(pathValue ?? fallbackPath).trim();
  if (!apiBase || !endpointPath) return "";
  return `${apiBase}${endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`}`;
}

function getAuthHeaders() {
  const apiKey = String(process.env.DLOCALGO_API_KEY ?? "").trim();
  const apiSecret = String(process.env.DLOCALGO_API_SECRET ?? "").trim();
  if (!apiKey || !apiSecret) {
    throw new Error("Faltan DLOCALGO_API_KEY o DLOCALGO_API_SECRET para operar con la API de dLocal Go.");
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}:${apiSecret}`,
  } as const;
}

function normalizeCountryCode(value?: string | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const normalized = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const COUNTRY_CODE_MAP: Record<string, string> = {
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
  return COUNTRY_CODE_MAP[normalized];
}

export async function createDlocalGoPlanResource(input: CreatePlanResourceInput): Promise<CreatePlanResourceResult> {
  if (input.planType !== "featured_monthly") {
    return {
      providerMode: "api",
      providerResourceId: null,
      providerCheckoutUrl: null,
      raw: {
        source: "api_checkout_created_on_demand",
        planType: input.planType,
      },
    };
  }

  const endpoint = buildEndpoint(String(process.env.DLOCALGO_MONTHLY_PLAN_ENDPOINT ?? ""), "/v1/subscription/plan");
  if (!endpoint) {
    throw new Error("No se pudo construir el endpoint de dLocal Go para planes mensuales.");
  }

  const countryCode = normalizeCountryCode(input.country);
  const currency = String(input.currency || "USD").trim().toUpperCase();
  const payload = {
    name: countryCode ? `Travelgrin Mensual ${countryCode}` : "Travelgrin Plan mensual",
    description: "Plan mensual destacado de Travelgrin",
    country: countryCode,
    currency,
    amount: Number(input.amount ?? 0),
    frequency_type: "MONTHLY",
    frequency_value: 1,
    success_url: input.successUrl || undefined,
    back_url: input.backUrl || undefined,
    error_url: input.errorUrl || input.backUrl || undefined,
    notification_url: input.notificationUrl || undefined,
  };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(data?.error ?? data?.message ?? "Error creando recurso de precio/plan en dLocal Go."));
  }

  const providerCheckoutUrl = extractProviderCheckoutUrl(data);

  return {
    providerMode: "api",
    providerResourceId: data?.id ? String(data.id) : data?.plan_id ? String(data.plan_id) : null,
    providerCheckoutUrl,
    raw: data,
  };
}

export async function createDlocalGoFeaturedCheckout(input: CreateFeaturedCheckoutInput): Promise<CreateFeaturedCheckoutResult> {
  if (input.planType === "featured_monthly") {
    const fallbackNotificationUrl = String(process.env.DLOCALGO_NOTIFICATION_URL ?? "").trim() || undefined;
    const reusedCheckoutUrl =
      String(input.providerCheckoutUrl ?? "").trim() ||
      extractProviderCheckoutUrl(input.providerRaw) ||
      "";

    let subscribeUrl = reusedCheckoutUrl;
    let providerExternalId = input.providerResourceId || input.externalReference || input.serviceId || null;
    let raw: unknown = input.providerRaw ?? null;

    if (!subscribeUrl) {
      const createdPlan = await createDlocalGoPlanResource({
        planType: "featured_monthly",
        country: input.country,
        currency: input.currency,
        amount: input.amount,
        successUrl: input.successUrl,
        backUrl: input.cancelUrl,
        errorUrl: input.cancelUrl,
        notificationUrl: fallbackNotificationUrl,
      });
      subscribeUrl = String(createdPlan.providerCheckoutUrl ?? "").trim();
      providerExternalId = createdPlan.providerResourceId || providerExternalId;
      raw = createdPlan.raw ?? raw;
    }

    if (!subscribeUrl) {
      throw new Error("dLocal Go no devolvio un checkout para el plan mensual. Revisa el endpoint de suscripciones y las credenciales API.");
    }
    return {
      providerMode: "api",
      redirectUrl: withParams(subscribeUrl, {
        email: input.email,
        external_id: input.externalReference || input.serviceId,
        service_id: input.serviceId,
        plan_type: "featured_monthly",
      }),
      externalId: providerExternalId,
      raw,
    };
  }

  const endpoint = buildEndpoint(String(process.env.DLOCALGO_CHECKOUT_ENDPOINT ?? ""), "/v1/payments");
  if (!endpoint) {
    throw new Error("No se pudo construir el endpoint de pagos de dLocal Go.");
  }

  const countryCode = normalizeCountryCode(input.country);
  const payload = {
    country: countryCode,
    currency: input.currency,
    amount: input.amount,
    order_id: input.externalReference || input.serviceId || undefined,
    payer: input.email ? { email: input.email } : undefined,
    description: input.description || input.title || "Pago unico de publicacion destacada por 120 dias",
    success_url: input.successUrl || undefined,
    back_url: input.cancelUrl || undefined,
    notification_url: String(process.env.DLOCALGO_NOTIFICATION_URL ?? "").trim() || undefined,
    expiration_type: "DAYS",
    expiration_value: 5,
    metadata: {
      service_id: input.serviceId || null,
      external_reference: input.externalReference || null,
      plan_type: input.planType || "featured_120d",
    },
  };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(data?.error ?? data?.message ?? "Error creando checkout dLocal Go."));
  }

  const redirectUrl = String(
    data?.redirect_url ??
    data?.checkout_url ??
    data?.url ??
    "",
  ).trim();
  if (!redirectUrl) {
    throw new Error("dLocal Go no devolvio redirect_url.");
  }

  return {
    providerMode: "api",
    redirectUrl,
    externalId: data?.id ? String(data.id) : null,
    raw: data,
  };
}
