// app/api/generate-description/route.ts

function cleanText(value: unknown) {
  return (value || "").toString().trim();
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
    const {
      typeProfile,
      selectedCategory,
      actingAs,
      userMessage,
      currentDescription,
      language,
      fieldTarget,
      destinationCountry,
      baseDescription,
    } = await request.json();

    if (!userMessage) {
      return Response.json(
        { error: "Service information is required" },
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
