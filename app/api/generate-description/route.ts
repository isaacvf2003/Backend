// app/api/generate-description/route.ts
import { getAdminFromCookie } from "@/app/api/_lib/auth";
import { authenticateAutomationRequest, extractBearerToken } from "@/app/api/_lib/automationAuth";
import { rateLimitShared, rateLimitSharedGlobal } from "@/app/api/_lib/security";

const OBVIOUS_BOT_UA =
  /bot|spider|crawler|curl|wget|python|aiohttp|httpclient|node-fetch|axios|postmanruntime|insomnia/i;

function normalizeOrigin(value: string | null) {
  if (!value) return "";
  try {
    return new URL(value).origin.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function isAllowedBrowserOrigin(req: Request): boolean {
  const origin = normalizeOrigin(req.headers.get("origin"));
  const referer = normalizeOrigin(req.headers.get("referer"));
  const requestOrigin = origin || referer;
  if (!requestOrigin) return false;

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const sameHostOrigin = host ? `${proto}://${host}`.replace(/\/$/, "") : "";

  const configured = [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.APP_URL,
    ...((process.env.API_CORS_ORIGINS || "").split(",")),
    "https://travelgrin.com",
    "https://www.travelgrin.com",
  ]
    .map((v) => normalizeOrigin(v ?? null))
    .filter(Boolean);

  const allowedOrigins = new Set([sameHostOrigin, ...configured].filter(Boolean));
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestOrigin);
  return allowedOrigins.has(requestOrigin) || isLocalhost;
}

function cleanText(value: unknown, maxLen = 500) {
  return (value || "").toString().trim().slice(0, maxLen);
}

function truncateDescription(description: string, max = 500) {
  const clean = cleanText(description).replace(/\s+/g, " ");

  if (clean.length <= max) {
    return clean;
  }

  const cutPoint = clean.lastIndexOf(".", max - 3);
  if (cutPoint > 250) {
    return clean.substring(0, cutPoint + 1);
  }

  return `${clean.substring(0, max - 3)}...`;
}

function localizedFieldCopy(language: string, fieldTarget: string) {
  const locale = cleanText(language).toLowerCase();
  const target = cleanText(fieldTarget).toLowerCase();

  if (locale === "en") {
    if (target === "included") {
      return {
        opening: ({ profile, role, category, destination }: Record<string, string>) =>
          `We are ${profile} and we work ${role} in ${category}${destination ? ` for travelers heading to ${destination}` : ""}.`,
        closing:
          "We explain clearly what is included, how the service works, and what kind of support travelers can expect.",
      };
    }
    return {
      opening: ({ profile, role, category, destination }: Record<string, string>) =>
        `We are ${profile || "a provider"} and we work ${role} in ${category}${destination ? ` for travelers heading to ${destination}` : ""}.`,
      closing:
        "We provide clear information and responsible guidance to build trust with international travelers.",
    };
  }

  if (locale === "pt") {
    if (target === "included") {
      return {
        opening: ({ profile, role, category, destination }: Record<string, string>) =>
          `Somos ${profile} e atuamos ${role} em ${category}${destination ? ` para viajantes com destino a ${destination}` : ""}.`,
        closing:
          "Explicamos com clareza o que esta incluido, como funciona o servico e que tipo de acompanhamento o viajante pode esperar.",
      };
    }
    return {
      opening: ({ profile, role, category, destination }: Record<string, string>) =>
        `Somos ${profile || "um oferente"} e atuamos ${role} em ${category}${destination ? ` para viajantes com destino a ${destination}` : ""}.`,
      closing:
        "Oferecemos informacoes claras e acompanhamento responsavel para gerar confianca em viajantes internacionais.",
    };
  }

  if (locale === "it") {
    if (target === "included") {
      return {
        opening: ({ profile, role, category, destination }: Record<string, string>) =>
          `Siamo ${profile} e operiamo ${role} in ${category}${destination ? ` per viaggiatori diretti a ${destination}` : ""}.`,
        closing:
          "Spieghiamo con chiarezza cosa e incluso, come funziona il servizio e quale supporto puo aspettarsi il viaggiatore.",
      };
    }
    return {
      opening: ({ profile, role, category, destination }: Record<string, string>) =>
        `Siamo ${profile || "un offerente"} e operiamo ${role} in ${category}${destination ? ` per viaggiatori diretti a ${destination}` : ""}.`,
      closing:
        "Forniamo informazioni chiare e un accompagnamento responsabile per generare fiducia nei viaggiatori internazionali.",
    };
  }

  if (target === "included") {
    return {
      opening: ({ profile, role, category, destination }: Record<string, string>) =>
        `Somos ${profile} y actuamos ${role} en ${category}${destination ? ` para viajeros que van a ${destination}` : ""}.`,
      closing:
        "Explicamos con claridad que esta incluido, como funciona el servicio y que tipo de acompanamiento puede esperar el viajero.",
    };
  }

  return {
    opening: ({ profile, role, category, destination }: Record<string, string>) =>
      `Somos ${profile || "un oferente"} y actuamos ${role} en ${category}${destination ? ` para viajeros que van a ${destination}` : ""}.`,
    closing:
      "Brindamos informacion clara y acompanamiento responsable para generar confianza en viajeros internacionales.",
  };
}

function buildDescription({
  typeProfile,
  selectedCategory,
  actingAs,
  userMessage,
  currentDescription,
  language,
  fieldTarget,
  destinationCountry,
  baseDescription,
}: {
  typeProfile?: string;
  selectedCategory?: string;
  actingAs?: string;
  userMessage?: string;
  currentDescription?: string;
  language?: string;
  fieldTarget?: string;
  destinationCountry?: string;
  baseDescription?: string;
}) {
  const profile = cleanText(typeProfile) || "oferente";
  const category = cleanText(selectedCategory) || "servicios para viajeros con proposito";
  const role = cleanText(actingAs) || "de forma directa";
  const baseText = cleanText(userMessage);
  const existing = cleanText(currentDescription);
  const sourceDescription = cleanText(baseDescription);
  const destination = cleanText(destinationCountry);
  const target = cleanText(fieldTarget) || "description";
  const copy = localizedFieldCopy(cleanText(language), target);

  const opening = copy.opening({ profile, role, category, destination });
  const seedText = existing || (target === "included" ? sourceDescription : "");
  const body = seedText ? `${seedText} ${baseText}` : baseText;
  const closing = copy.closing;

  return truncateDescription(`${opening} ${body} ${closing}`);
}

export async function POST(request: Request) {
  try {
    // 1. If a Bearer token is supplied, validate it strictly through automation auth
    const bearer = extractBearerToken(request);
    let isAuthorizedAdmin = false;
    if (bearer) {
      const automation = await authenticateAutomationRequest(request);
      if (automation.kind === "error") return automation.response;
      if (automation.kind === "authorized") isAuthorizedAdmin = true;
    }

    // 2. Check admin cookie session
    if (!isAuthorizedAdmin) {
      const admin = await getAdminFromCookie(request);
      if (admin) isAuthorizedAdmin = true;
    }

    // 3. Public visitors are ONLY allowed from the in-app ModalOferente assistant, with strict origin, header & rate limits
    if (!isAuthorizedAdmin) {
      const ua = request.headers.get("user-agent") || "";
      const assistantContext = (request.headers.get("x-tg-assistant-context") || "").trim().toLowerCase();
      if (!isAllowedBrowserOrigin(request) || assistantContext !== "modal-oferente" || !ua || OBVIOUS_BOT_UA.test(ua)) {
        return Response.json(
          { error: "Unauthorized" },
          { status: 401 }
        );
      }

      const ipLimited = await rateLimitShared(request, "generate_description_public", 6, 5 * 60_000);
      if (ipLimited) return ipLimited;

      const globalLimited = await rateLimitSharedGlobal("generate_description_global", 120, 60 * 60_000);
      if (globalLimited) return globalLimited;
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const typeProfile = cleanText(body.typeProfile, 120);
    const selectedCategory = cleanText(body.selectedCategory, 160);
    const actingAs = cleanText(body.actingAs, 80);
    const userMessage = cleanText(body.userMessage, 1500);
    const currentDescription = cleanText(body.currentDescription, 1500);
    const language = cleanText(body.language, 10);
    const fieldTarget = cleanText(body.fieldTarget, 40);
    const destinationCountry = cleanText(body.destinationCountry, 100);
    const baseDescription = cleanText(body.baseDescription, 1500);

    if (!userMessage || userMessage.length < 10) {
      return Response.json(
        { error: "Service information is required (minimum 10 characters)." },
        { status: 400 }
      );
    }

    const requiresTypeProfile = Boolean(fieldTarget && fieldTarget.toLowerCase() !== "description");
    if (!isAuthorizedAdmin && (!selectedCategory || (requiresTypeProfile && !typeProfile))) {
      return Response.json(
        { error: "Complete required form fields before using the assistant." },
        { status: 400 }
      );
    }

    const description = buildDescription({
      typeProfile,
      selectedCategory,
      actingAs,
      userMessage,
      currentDescription,
      language,
      fieldTarget,
      destinationCountry,
      baseDescription,
    });

    return Response.json({
      description,
      characterCount: description.length,
      generatedWith: "local-template",
    });
  } catch (error) {
    console.error("Error generating description:", error);

    return Response.json(
      { error: "Could not generate the description. Please try again." },
      { status: 500 }
    );
  }
}

export async function GET() {
  return Response.json(
    { error: "Method not allowed. Use POST." },
    { status: 405 }
  );
}
