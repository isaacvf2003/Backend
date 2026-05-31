type CreateFeaturedCheckoutInput = {
  checkoutUrl?: string | null;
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

type CreateFeaturedCheckoutResult = {
  redirectUrl: string;
  providerMode: "link" | "api";
  externalId?: string | null;
  raw?: unknown;
};

function withParams(baseUrl: string, params: Record<string, string | number | undefined | null>) {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || String(value).trim() === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export async function createDlocalGoFeaturedCheckout(input: CreateFeaturedCheckoutInput): Promise<CreateFeaturedCheckoutResult> {
  const mode = String(process.env.DLOCALGO_PROVIDER_MODE ?? "link").trim().toLowerCase() === "api" ? "api" : "link";

  if (mode === "link") {
    const checkoutUrl = String(input.checkoutUrl ?? "").trim();
    if (!checkoutUrl) {
      throw new Error("No hay checkoutUrl configurado para la regla de precio.");
    }
    return {
      providerMode: "link",
      redirectUrl: withParams(checkoutUrl, {
        serviceId: input.serviceId,
        country: input.country,
        currency: input.currency,
        amount: input.amount,
        promoCode: input.promoCode,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        return_url: input.successUrl,
      }),
    };
  }

  const apiBase = String(process.env.DLOCALGO_API_BASE_URL ?? "").trim().replace(/\/$/, "");
  const checkoutPath = String(process.env.DLOCALGO_CHECKOUT_ENDPOINT ?? "").trim();
  const apiKey = String(process.env.DLOCALGO_API_KEY ?? "").trim();
  const apiSecret = String(process.env.DLOCALGO_API_SECRET ?? "").trim();
  const merchantId = String(process.env.DLOCALGO_MERCHANT_ID ?? "").trim();

  if (!apiBase || !checkoutPath || !apiKey || !apiSecret || !merchantId) {
    throw new Error("Faltan variables DLOCALGO_* para modo API.");
  }

  const endpoint = `${apiBase}${checkoutPath.startsWith("/") ? checkoutPath : `/${checkoutPath}`}`;
  const payload = {
    merchant_id: merchantId,
    external_reference: input.externalReference || input.serviceId || undefined,
    country: input.country || undefined,
    currency: input.currency,
    amount: input.amount,
    promo_code: input.promoCode || undefined,
    customer_email: input.email || undefined,
    title: input.title || "Plan destacado Travelgrin",
    description: input.description || "Pago unico de publicacion destacada",
    metadata: {
      serviceId: input.serviceId || null,
      externalReference: input.externalReference || null,
      country: input.country || null,
    },
    success_url: input.successUrl || undefined,
    cancel_url: input.cancelUrl || undefined,
    return_url: input.successUrl || undefined,
  };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Login": apiKey,
      "X-Trans-Key": apiSecret,
    },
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
