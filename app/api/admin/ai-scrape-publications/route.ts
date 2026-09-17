import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

export const maxDuration = 60; // Allow long duration for AI scraping

type I18nRecord = Record<string, string>;

interface ExtraDescriptionBlock {
  title: string;
  titleI18n: I18nRecord;
  body: string;
  bodyI18n: I18nRecord;
  visibleInCard: boolean;
}

interface SocialLinkDetail {
  kind: string;
  label: string;
  url: string;
}

interface ScrapedPublication {
  url: string;
  title: string;
  titleI18n: I18nRecord;
  description: string;
  descriptionI18n: I18nRecord;
  extraDescriptions: ExtraDescriptionBlock[];
  publisherName: string;
  providerInfoI18n: I18nRecord;
  providerStartYear: string;
  providerRating: string;
  providerReviewCount: string;
  providerCommentsUrl: string;
  providerLogo: string;
  country: string;
  city: string;
  headquarterCountry: string;
  headquarterCity: string;
  locationAddress: string;
  headquarterLocations?: Array<{ country: string; city: string; address?: string; mapUrl: string }>;
  currency: string;
  price: string;
  pricePeriod: string;
  languages: string;
  website: string;
  socialLinksDetailed: SocialLinkDetail[];
  images: string[];
  category: string;
  subcategory: string;
  categorySelections: string[];
  subcategorySelections: string[];
  providerActivities: string[];
  providerTypes: string[];
  providerModalities: string[];
}

function decodeHtmlEntities(str: string): string {
  if (!str) return "";
  return str
    .replace(/&#8211;/g, "–")
    .replace(/&#8212;/g, "—")
    .replace(/&#8216;/g, "‘")
    .replace(/&#8217;/g, "’")
    .replace(/&#8220;/g, "“")
    .replace(/&#8221;/g, "”")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

function cleanTitleString(title: string): string {
  const decoded = decodeHtmlEntities(title);
  const parts = decoded.split(/\s*[-–—|]\s*/);
  if (parts.length >= 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) {
    return parts[0].trim();
  }
  return decoded;
}

function buildGoogleMapsUrl(queryText: string): string {
  if (!queryText || typeof queryText !== "string") return "";
  const trimmed = queryText.trim();
  if (/^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(trimmed)) {
    return trimmed;
  }
  const clean = trimmed.replace(/\s+/g, " ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clean)}`;
}

function detectCityAndProvince(allText: string, url: string): { city: string; country: string; province?: string } {
  const lower = `${url} ${allText}`.toLowerCase();

  // ==========================================
  // 1. ARGENTINA (23 PROVINCIAS + CABA)
  // ==========================================
  // Mendoza
  if (/mendoza|mza|guaymall[eé]n|godoy cruz|san rafael|luj[aá]n de cuyo|maip[uú]|las heras|san mart[ií]n mendoza|malarg[uü]e|rivadavia mendoza|tupungato|tunuy[aá]n|san carlos mendoza|general alvear mendoza|lavalle mendoza/i.test(lower)) {
    if (/godoy cruz/i.test(lower)) return { city: "Godoy Cruz", country: "Argentina", province: "Mendoza" };
    if (/guaymall[eé]n/i.test(lower)) return { city: "Guaymallén", country: "Argentina", province: "Mendoza" };
    if (/san rafael/i.test(lower)) return { city: "San Rafael", country: "Argentina", province: "Mendoza" };
    if (/luj[aá]n de cuyo/i.test(lower)) return { city: "Luján de Cuyo", country: "Argentina", province: "Mendoza" };
    if (/maip[uú]/i.test(lower)) return { city: "Maipú", country: "Argentina", province: "Mendoza" };
    if (/las heras/i.test(lower)) return { city: "Las Heras", country: "Argentina", province: "Mendoza" };
    return { city: "Mendoza", country: "Argentina", province: "Mendoza" };
  }

  // Córdoba
  if (/c[oó]rdoba|cba|villa carlos paz|r[ií]o cuarto|villa mar[ií]a|san francisco c[oó]rdoba|alta gracia|jes[uú]s mar[ií]a|villa allende|cosqu[ií]n|la falda|mina clavero|calamuchita/i.test(lower)) {
    if (/c[oó]rdoba/i.test(lower) && !/r[ií]o cuarto\s*(?:solo|exclusivo)/i.test(lower)) return { city: "Córdoba", country: "Argentina", province: "Córdoba" };
    if (/villa carlos paz/i.test(lower)) return { city: "Villa Carlos Paz", country: "Argentina", province: "Córdoba" };
    if (/r[ií]o cuarto/i.test(lower)) return { city: "Río Cuarto", country: "Argentina", province: "Córdoba" };
    if (/villa mar[ií]a/i.test(lower)) return { city: "Villa María", country: "Argentina", province: "Córdoba" };
    return { city: "Córdoba", country: "Argentina", province: "Córdoba" };
  }

  // Santa Fe
  if (/rosario|santa fe|rafaela|venado tuerto|reconquista|santo tom[eé] santa fe/i.test(lower)) {
    if (/rosario/i.test(lower)) return { city: "Rosario", country: "Argentina", province: "Santa Fe" };
    if (/rafaela/i.test(lower)) return { city: "Rafaela", country: "Argentina", province: "Santa Fe" };
    return { city: "Santa Fe", country: "Argentina", province: "Santa Fe" };
  }

  // Buenos Aires Provincia
  if (/mar del plata|la plata|bah[ií]a blanca|tandil|san nicol[aá]s|pergamino|olavarr[ií]a|jun[ií]n|quilmes|san isidro|vicente l[oó]pez|tigre|pilar|avellaneda|lan[uú]s|mor[oó]n|lomas de zamora|z[aá]rate|campana|necochea|pinamar|villa gesell/i.test(lower)) {
    if (/mar del plata/i.test(lower)) return { city: "Mar del Plata", country: "Argentina", province: "Buenos Aires" };
    if (/la plata/i.test(lower)) return { city: "La Plata", country: "Argentina", province: "Buenos Aires" };
    if (/bah[ií]a blanca/i.test(lower)) return { city: "Bahía Blanca", country: "Argentina", province: "Buenos Aires" };
    if (/tandil/i.test(lower)) return { city: "Tandil", country: "Argentina", province: "Buenos Aires" };
    if (/san isidro/i.test(lower)) return { city: "San Isidro", country: "Argentina", province: "Buenos Aires" };
    if (/pilar/i.test(lower)) return { city: "Pilar", country: "Argentina", province: "Buenos Aires" };
    return { city: "La Plata", country: "Argentina", province: "Buenos Aires" };
  }

  // Río Negro & Patagonia Norte
  if (/bariloche|san carlos de bariloche|viedma|general roca|cipolletti|las grutas|el bols[oó]n|r[ií]o negro/i.test(lower)) {
    if (/bariloche/i.test(lower)) return { city: "San Carlos de Bariloche", country: "Argentina", province: "Río Negro" };
    if (/viedma/i.test(lower)) return { city: "Viedma", country: "Argentina", province: "Río Negro" };
    if (/general roca/i.test(lower)) return { city: "General Roca", country: "Argentina", province: "Río Negro" };
    return { city: "San Carlos de Bariloche", country: "Argentina", province: "Río Negro" };
  }

  // Neuquén
  if (/neuqu[eé]n|san mart[ií]n de los andes|villa la angostura|zapala|cutral c[oó]|plaza huincul|centenario neuqu[eé]n/i.test(lower)) {
    if (/san mart[ií]n de los andes/i.test(lower)) return { city: "San Martín de los Andes", country: "Argentina", province: "Neuquén" };
    if (/villa la angostura/i.test(lower)) return { city: "Villa La Angostura", country: "Argentina", province: "Neuquén" };
    return { city: "Neuquén", country: "Argentina", province: "Neuquén" };
  }

  // Salta
  if (/salta|cafayate|san ram[oó]n de la nueva or[aá]n|tartagal|cachi/i.test(lower)) {
    if (/cafayate/i.test(lower)) return { city: "Cafayate", country: "Argentina", province: "Salta" };
    return { city: "Salta", country: "Argentina", province: "Salta" };
  }

  // Tucumán
  if (/tucum[aá]n|san miguel de tucum[aá]n|yerba buena|concepci[oó]n tucum[aá]n|taf[ií] del valle/i.test(lower)) {
    if (/taf[ií] del valle/i.test(lower)) return { city: "Tafí del Valle", country: "Argentina", province: "Tucumán" };
    return { city: "San Miguel de Tucumán", country: "Argentina", province: "Tucumán" };
  }

  // Jujuy
  if (/jujuy|san salvador de jujuy|tilcara|humahuaca|purmamarca|la quiaca/i.test(lower)) {
    if (/tilcara/i.test(lower)) return { city: "Tilcara", country: "Argentina", province: "Jujuy" };
    if (/purmamarca/i.test(lower)) return { city: "Purmamarca", country: "Argentina", province: "Jujuy" };
    return { city: "San Salvador de Jujuy", country: "Argentina", province: "Jujuy" };
  }

  // Misiones
  if (/iguaz[uú]|posadas|misiones|ober[aá]|eldorado/i.test(lower)) {
    if (/iguaz[uú]/i.test(lower)) return { city: "Puerto Iguazú", country: "Argentina", province: "Misiones" };
    return { city: "Posadas", country: "Argentina", province: "Misiones" };
  }

  // San Juan
  if (/san juan|caucete|j[aá]chal|pocito|valle f[eé]rtil/i.test(lower) && !/san juan de/i.test(lower)) {
    return { city: "San Juan", country: "Argentina", province: "San Juan" };
  }

  // San Luis
  if (/san luis|villa mercedes|merlo san luis|villa de merlo/i.test(lower)) {
    if (/merlo/i.test(lower)) return { city: "Villa de Merlo", country: "Argentina", province: "San Luis" };
    return { city: "San Luis", country: "Argentina", province: "San Luis" };
  }

  // Tierra del Fuego
  if (/ushuaia|r[ií]o grande tierra del fuego|tolhuin|tierra del fuego/i.test(lower)) {
    return { city: "Ushuaia", country: "Argentina", province: "Tierra del Fuego" };
  }

  // Chubut
  if (/puerto madryn|trelew|comodoro rivadavia|rawson|esquel|chubut/i.test(lower)) {
    if (/puerto madryn/i.test(lower)) return { city: "Puerto Madryn", country: "Argentina", province: "Chubut" };
    if (/comodoro/i.test(lower)) return { city: "Comodoro Rivadavia", country: "Argentina", province: "Chubut" };
    return { city: "Rawson", country: "Argentina", province: "Chubut" };
  }

  // Santa Cruz
  if (/el calafate|r[ií]o gallegos|caleta olivia|el chalt[eé]n|santa cruz argentina/i.test(lower)) {
    if (/calafate/i.test(lower)) return { city: "El Calafate", country: "Argentina", province: "Santa Cruz" };
    if (/chalt[eé]n/i.test(lower)) return { city: "El Chaltén", country: "Argentina", province: "Santa Cruz" };
    return { city: "Río Gallegos", country: "Argentina", province: "Santa Cruz" };
  }

  // Entre Ríos
  if (/paran[aá]|concordia|gualeguaych[uú]|concepci[oó]n del uruguay|entre r[ií]os/i.test(lower)) {
    if (/concordia/i.test(lower)) return { city: "Concordia", country: "Argentina", province: "Entre Ríos" };
    if (/gualeguaych[uú]/i.test(lower)) return { city: "Gualeguaychú", country: "Argentina", province: "Entre Ríos" };
    return { city: "Paraná", country: "Argentina", province: "Entre Ríos" };
  }

  // Corrientes
  if (/corrientes|goya|paso de los libres|ituzaing[oó] corrientes/i.test(lower)) {
    return { city: "Corrientes", country: "Argentina", province: "Corrientes" };
  }

  // Chaco & Formosa
  if (/resistencia|saenz peña|s[aá]enz peña|chaco/i.test(lower)) {
    return { city: "Resistencia", country: "Argentina", province: "Chaco" };
  }
  if (/formosa|clorinda/i.test(lower)) {
    return { city: "Formosa", country: "Argentina", province: "Formosa" };
  }

  // Catamarca & La Rioja & Santiago del Estero & La Pampa
  if (/catamarca|san fernando del valle de catamarca/i.test(lower)) {
    return { city: "San Fernando del Valle de Catamarca", country: "Argentina", province: "Catamarca" };
  }
  if (/la rioja|chilecito/i.test(lower)) {
    return { city: "La Rioja", country: "Argentina", province: "La Rioja" };
  }
  if (/santiago del estero|termas de r[ií]o hondo|la banda santiago/i.test(lower)) {
    return { city: "Santiago del Estero", country: "Argentina", province: "Santiago del Estero" };
  }
  if (/santa rosa la pampa|general pico|la pampa/i.test(lower)) {
    return { city: "Santa Rosa", country: "Argentina", province: "La Pampa" };
  }

  // Ciudad Autónoma de Buenos Aires (CABA)
  if (/buenos aires|caba|capital federal|palermo|recoleta|belgrano|puerto madero|san telmo|caballito|nuñez|uba\b/i.test(lower)) {
    return { city: "Buenos Aires", country: "Argentina", province: "CABA" };
  }

  // ==========================================
  // 2. CHILE (REGIONES Y CIUDADES)
  // ==========================================
  if (/chile|\.cl\b|santiago de chile|valpara[ií]so|viña del mar|concepci[oó]n chile|antofagasta|la serena|coquimbo|temuco|puerto montt|iquique|arica|punta arenas|valdivia|talca|rancagua|chill[aá]n|puc[oó]n|puerto varas/i.test(lower)) {
    if (/valpara[ií]so/i.test(lower)) return { city: "Valparaíso", country: "Chile" };
    if (/viña del mar/i.test(lower)) return { city: "Viña del Mar", country: "Chile" };
    if (/concepci[oó]n/i.test(lower)) return { city: "Concepción", country: "Chile" };
    if (/antofagasta/i.test(lower)) return { city: "Antofagasta", country: "Chile" };
    if (/la serena|coquimbo/i.test(lower)) return { city: "La Serena", country: "Chile" };
    if (/temuco|puc[oó]n/i.test(lower)) return { city: "Temuco", country: "Chile" };
    if (/puerto montt|puerto varas/i.test(lower)) return { city: "Puerto Montt", country: "Chile" };
    if (/iquique/i.test(lower)) return { city: "Iquique", country: "Chile" };
    if (/arica/i.test(lower)) return { city: "Arica", country: "Chile" };
    if (/punta arenas/i.test(lower)) return { city: "Punta Arenas", country: "Chile" };
    if (/valdivia/i.test(lower)) return { city: "Valdivia", country: "Chile" };
    return { city: "Santiago", country: "Chile" };
  }

  // ==========================================
  // 3. BRASIL (ESTADOS Y CIUDADES)
  // ==========================================
  if (/brasil|brazil|\.br\b|s[aã]o paulo|rio de janeiro|belo horizonte|porto alegre|curitiba|florian[oó]polis|salvador bahia|bras[ií]lia|fortaleza|recife|manaus|bel[eé]m|goi[aâ]nia|vit[oó]ria|natal brasil|jo[aã]o pessoa|macei[oó]/i.test(lower)) {
    if (/rio de janeiro/i.test(lower)) return { city: "Rio de Janeiro", country: "Brasil" };
    if (/belo horizonte|minas gerais/i.test(lower)) return { city: "Belo Horizonte", country: "Brasil" };
    if (/porto alegre|rio grande do sul|gramado/i.test(lower)) return { city: "Porto Alegre", country: "Brasil" };
    if (/curitiba|paran[aá] brasil/i.test(lower)) return { city: "Curitiba", country: "Brasil" };
    if (/florian[oó]polis|santa catarina|balne[aá]rio cambori[uú]/i.test(lower)) return { city: "Florianópolis", country: "Brasil" };
    if (/salvador|bahia|porto seguro/i.test(lower)) return { city: "Salvador", country: "Brasil" };
    if (/bras[ií]lia|distrito federal/i.test(lower)) return { city: "Brasília", country: "Brasil" };
    if (/fortaleza|cear[aá]/i.test(lower)) return { city: "Fortaleza", country: "Brasil" };
    if (/recife|pernambuco/i.test(lower)) return { city: "Recife", country: "Brasil" };
    if (/manaus|amazonas/i.test(lower)) return { city: "Manaus", country: "Brasil" };
    return { city: "São Paulo", country: "Brasil" };
  }

  // ==========================================
  // 4. RESTO DE LATINOAMÉRICA
  // ==========================================
  if (/uruguay|\.uy\b|montevideo|punta del este|colonia del sacramento/i.test(lower)) {
    if (/punta del este/i.test(lower)) return { city: "Punta del Este", country: "Uruguay" };
    return { city: "Montevideo", country: "Uruguay" };
  }
  if (/colombia|\.co\b|bogot[aá]|medell[ií]n|cali colombia|cartagena de indias|barranquilla/i.test(lower)) {
    if (/medell[ií]n/i.test(lower)) return { city: "Medellín", country: "Colombia" };
    if (/cartagena/i.test(lower)) return { city: "Cartagena", country: "Colombia" };
    return { city: "Bogotá", country: "Colombia" };
  }
  if (/m[eé]xico|\.mx\b|ciudad de m[eé]xico|cdmx|guadalajara|monterrey|canc[uú]n|puebla|playa del carmen/i.test(lower)) {
    if (/guadalajara/i.test(lower)) return { city: "Guadalajara", country: "México" };
    if (/monterrey/i.test(lower)) return { city: "Monterrey", country: "México" };
    if (/canc[uú]n/i.test(lower)) return { city: "Cancún", country: "México" };
    return { city: "Ciudad de México", country: "México" };
  }
  if (/per[uú]|\.pe\b|lima|cusco|cuzco|arequipa|machu picchu/i.test(lower)) {
    if (/cusco|cuzco/i.test(lower)) return { city: "Cusco", country: "Perú" };
    return { city: "Lima", country: "Perú" };
  }
  if (/paraguay|\.py\b|asunci[oó]n|ciudad del este/i.test(lower)) {
    return { city: "Asunción", country: "Paraguay" };
  }
  if (/bolivia|\.bo\b|la paz|santa cruz de la sierra|cochabamba|sucre/i.test(lower)) {
    if (/santa cruz/i.test(lower)) return { city: "Santa Cruz de la Sierra", country: "Bolivia" };
    return { city: "La Paz", country: "Bolivia" };
  }
  if (/ecuador|\.ec\b|quito|guayaquil|cuenca ecuador/i.test(lower)) {
    if (/guayaquil/i.test(lower)) return { city: "Guayaquil", country: "Ecuador" };
    return { city: "Quito", country: "Ecuador" };
  }
  if (/costa rica|\.cr\b|san jos[eé] costa rica/i.test(lower)) {
    return { city: "San José", country: "Costa Rica" };
  }
  if (/panam[aá]|\.pa\b|ciudad de panam[aá]/i.test(lower)) {
    return { city: "Ciudad de Panamá", country: "Panamá" };
  }

  // ==========================================
  // 5. EXPANSIÓN EUROPA
  // ==========================================
  if (/españa|spain|\.es\b|madrid|barcelona|valencia|sevilla|m[aá]laga|bilbao|alicante|granada|zaragoza|palma de mallorca/i.test(lower)) {
    if (/barcelona/i.test(lower)) return { city: "Barcelona", country: "España" };
    if (/valencia/i.test(lower)) return { city: "Valencia", country: "España" };
    if (/sevilla/i.test(lower)) return { city: "Sevilla", country: "España" };
    if (/m[aá]laga/i.test(lower)) return { city: "Málaga", country: "España" };
    return { city: "Madrid", country: "España" };
  }
  if (/italia|italy|\.it\b|roma|milano|milan|firenze|florencia|napoli|n[aá]poles|torino|tur[ií]n|bologna|venezia|venecia/i.test(lower)) {
    if (/milano|milan/i.test(lower)) return { city: "Milano", country: "Italia" };
    if (/firenze|florencia/i.test(lower)) return { city: "Firenze", country: "Italia" };
    if (/napoli|n[aá]poles/i.test(lower)) return { city: "Napoli", country: "Italia" };
    return { city: "Roma", country: "Italia" };
  }
  if (/portugal|\.pt\b|lisboa|porto|oporto|braga|faro|coimbra/i.test(lower)) {
    if (/porto|oporto/i.test(lower)) return { city: "Porto", country: "Portugal" };
    return { city: "Lisboa", country: "Portugal" };
  }
  if (/francia|france|\.fr\b|paris|par[ií]s|lyon|marseille|marsella|nice|niza|bordeaux|burdeos/i.test(lower)) {
    return { city: "Paris", country: "Francia" };
  }
  if (/alemania|germany|\.de\b|berlin|berl[ií]n|m[uü]nchen|munich|frankfurt|hamburg|hamburgo|k[oö]ln|colonia alemania/i.test(lower)) {
    if (/m[uü]nchen|munich/i.test(lower)) return { city: "München", country: "Alemania" };
    if (/frankfurt/i.test(lower)) return { city: "Frankfurt", country: "Alemania" };
    return { city: "Berlin", country: "Alemania" };
  }
  if (/reino unido|united kingdom|uk|\.uk\b|london|londres|manchester|edinburgh|edimburgo|birmingham/i.test(lower)) {
    return { city: "London", country: "Reino Unido" };
  }

  return { city: "Buenos Aires", country: "Argentina", province: "CABA" };
}

function resolveHeadquarterLocations(
  rawLocations: any[] | undefined,
  title: string,
  publisherName: string,
  city: string,
  country: string,
  detectedMapsUrl: string,
  allText: string
): Array<{ country: string; city: string; address?: string; mapUrl: string }> {
  const isUba = /uba|universidad de buenos aires/i.test(`${title} ${publisherName} ${allText}`);
  const isOsep = /osep|obra social de empleados p[uú]blicos/i.test(`${title} ${publisherName} ${allText}`);
  const isSiglo21 = /siglo\s*21|21\.edu\.ar/i.test(`${title} ${publisherName} ${allText}`);

  if (isSiglo21) {
    return [
      {
        country: "Argentina",
        city: "Córdoba",
        address: "Calle De los Latinos 8555 (Campus Principal Córdoba)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21+Campus+Cordoba+De+los+Latinos+8555+Cordoba+Argentina",
      },
      {
        country: "Argentina",
        city: "Córdoba",
        address: "Ituzaingó 484 (Sede Nueva Córdoba)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21+Sede+Nueva+Cordoba+Ituzaingo+484+Cordoba+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. del Libertador 107 (Sede Vicente López - Buenos Aires)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21+Sede+Buenos+Aires+Av+del+Libertador+107+Vicente+Lopez+Argentina",
      },
      {
        country: "Argentina",
        city: "Río Cuarto",
        address: "Centro de Aprendizaje Universitario (CAU) Río Cuarto",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21+Rio+Cuarto+Cordoba+Argentina",
      },
    ];
  }

  if (isUba) {
    return [
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Viamonte 430 (Rectorado Central)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=UBA+Rectorado+Viamonte+430+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. Figueroa Alcorta 2263 (Facultad de Derecho)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Facultad+de+Derecho+UBA+Av+Figueroa+Alcorta+2263+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Paraguay 2155 (Facultad de Medicina)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Facultad+de+Medicina+UBA+Paraguay+2155+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. Córdoba 2122 (Facultad de Ciencias Económicas)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Facultad+de+Ciencias+Economicas+UBA+Av+Cordoba+2122+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Ciudad Universitaria Pabellón 3 (FADU - Arquitectura, Diseño y Urbanismo)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=FADU+UBA+Ciudad+Universitaria+Pabellon+3+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. Paseo Colón 850 (Facultad de Ingeniería)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Facultad+de+Ingenieria+UBA+Av+Paseo+Colon+850+Buenos+Aires+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Ciudad Universitaria Pabellón 2 (Facultad de Ciencias Exactas y Naturales)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Facultad+de+Ciencias+Exactas+UBA+Ciudad+Universitaria+Pabellon+2+Buenos+Aires+Argentina",
      },
    ];
  }

  if (isOsep) {
    return [
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Vicente Zapata 313 (Sede Central Mendoza)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+Sede+Central+Vicente+Zapata+313+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "Godoy Cruz",
        address: "Joaquín V. González 245 (Hospital El Carmen)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+El+Carmen+OSEP+Joaquin+V+Gonzalez+245+Godoy+Cruz+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Chile 768 (Hospital Pediátrico Alexander Fleming)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Alexander+Fleming+OSEP+Chile+768+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "San Rafael",
        address: "Entre Ríos 345 (Sede San Rafael)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+San+Rafael+Entre+Rios+345+San+Rafael+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "Guaymallén",
        address: "Bandera de los Andes y Monumento al Agua (Sede Guaymallén)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+Guaymallen+Bandera+de+los+Andes+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "San Martín",
        address: "Balcarce 345 (Sede San Martín)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+San+Martin+Balcarce+345+San+Martin+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "Luján de Cuyo",
        address: "Bustamante 456 (Sede Luján de Cuyo)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+Lujan+de+Cuyo+Bustamante+456+Mendoza+Argentina",
      },
      {
        country: "Argentina",
        city: "Maipú",
        address: "Ozamis 211 (Sede Maipú)",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+Maipu+Ozamis+211+Mendoza+Argentina",
      },
    ];
  }

  // If rawLocations is provided from AI
  if (Array.isArray(rawLocations) && rawLocations.length > 0) {
    const validLocs = rawLocations
      .map((loc) => {
        if (!loc || typeof loc !== "object") return null;
        const locCountry = String(loc.country || country || "Argentina").trim();
        const locCity = String(loc.city || city || "Buenos Aires").trim();
        const locAddress = String(loc.address || "").trim();
        let mapUrl = String(loc.mapUrl || "").trim();
        if (!mapUrl) {
          const query = [publisherName || title, locAddress, locCity, locCountry].filter(Boolean).join(", ");
          mapUrl = buildGoogleMapsUrl(query);
        } else {
          mapUrl = buildGoogleMapsUrl(mapUrl);
        }
        return {
          country: locCountry,
          city: locCity,
          address: locAddress || undefined,
          mapUrl,
        };
      })
      .filter((loc): loc is { country: string; city: string; address: string | undefined; mapUrl: string } => Boolean(loc && loc.city));

    if (validLocs.length > 0) {
      return validLocs;
    }
  }

  // Fallback single primary sede
  const primaryMapUrl = detectedMapsUrl || buildGoogleMapsUrl(`${publisherName || title}, ${city}, ${country}`);
  return [
    {
      country: country || "Argentina",
      city: city || "Buenos Aires",
      address: undefined,
      mapUrl: primaryMapUrl,
    },
  ];
}

const BAD_IMAGE_PATTERN = /icon|logo|badge|button|avatar|bullet|star|check|arrow|spinner|loader|receipt|vector|illustration|placeholder|megaphone|default|widget|banner|slider|\brp\b|plane|flaticon|fontawesome|tramite|afiliac|cartilla|turnos|servicio|menu|nav|footer|header|app-store|google-play|\.svg|data:image/i;

function makeUrlAbsolute(urlStr: string, sourceUrl: string): string {
  if (!urlStr || typeof urlStr !== "string") return "";
  let clean = urlStr.trim();
  if (clean.startsWith("//")) {
    return "https:" + clean;
  }
  if (clean.startsWith("/")) {
    try {
      const parsed = new URL(sourceUrl);
      return parsed.origin + clean;
    } catch {
      return clean;
    }
  }
  if (!/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(sourceUrl);
      return new URL(clean, parsed.origin).href;
    } catch {
      return clean;
    }
  }
  return clean;
}

function isValidLogoUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== "string") return false;
  const clean = urlStr.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  if (clean.length < 10) return false;
  if (/\b(?:megafono|slider|banner|widget|button|avatar|bullet|star|check|arrow|spinner|loader|receipt|placeholder|flaticon|fontawesome|tramite|afiliac|cartilla|turnos|app-store|google-play|transparent-pixel|default-avatar)\b/i.test(clean)) {
    return false;
  }
  return true;
}

function isValidRealPhoto(src: string): boolean {
  if (!src || typeof src !== "string") return false;
  if (!/^https?:\/\//i.test(src)) return false;
  if (BAD_IMAGE_PATTERN.test(src)) return false;
  if (src.length < 15) return false;
  return true;
}

function extractJsonLdMedia(html: string, sourceUrl: string): { jsonLdLogos: string[]; jsonLdImages: string[] } {
  const jsonLdLogos: string[] = [];
  const jsonLdImages: string[] = [];
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const jsonStr = match[1].trim();
      const data = JSON.parse(jsonStr);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        if (item.logo) {
          const lUrl = typeof item.logo === "string" ? item.logo : item.logo?.url;
          if (lUrl) jsonLdLogos.push(makeUrlAbsolute(lUrl, sourceUrl));
        }
        if (item.image) {
          if (typeof item.image === "string") {
            jsonLdImages.push(makeUrlAbsolute(item.image, sourceUrl));
          } else if (Array.isArray(item.image)) {
            item.image.forEach((img: any) => {
              const iUrl = typeof img === "string" ? img : img?.url;
              if (iUrl) jsonLdImages.push(makeUrlAbsolute(iUrl, sourceUrl));
            });
          } else if (item.image?.url) {
            jsonLdImages.push(makeUrlAbsolute(item.image.url, sourceUrl));
          }
        }
      }
    } catch {}
  }
  return { jsonLdLogos, jsonLdImages };
}

async function fetchWikimediaLogo(titleOrQuery: string): Promise<string> {
  try {
    let cleanQuery = titleOrQuery.replace(/UBA\s*/i, "Universidad de Buenos Aires ").replace(/[^\w\s-áéíóúñÁÉÍÓÚÑ]/gi, "").trim();
    if (!cleanQuery) return "";

    const esWikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} logo`)}&gsrlimit=5&prop=pageimages&pithumbsize=500&format=json&origin=*`;
    const res = await fetch(esWikiUrl, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const data = await res.json();
      const pages = data.query?.pages;
      if (pages) {
        for (const pageId of Object.keys(pages)) {
          const source = pages[pageId]?.thumbnail?.source;
          if (source && isValidLogoUrl(source)) {
            return source;
          }
        }
      }
    }

    const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} logo`)}&gsrlimit=5&prop=pageimages&pithumbsize=500&format=json&origin=*`;
    const cRes = await fetch(commonsUrl, { signal: AbortSignal.timeout(3000) });
    if (cRes.ok) {
      const cData = await cRes.json();
      const cPages = cData.query?.pages;
      if (cPages) {
        for (const pageId of Object.keys(cPages)) {
          const source = cPages[pageId]?.thumbnail?.source;
          if (source && isValidLogoUrl(source)) {
            return source;
          }
        }
      }
    }
  } catch (e) {}
  return "";
}

function resolveOfficialLogo(html: string, sourceUrl: string, jsonLdLogos: string[] = []): string {
  let hostname = "";
  try {
    hostname = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {}

  // 1. JSON-LD logo if available and valid
  for (const l of jsonLdLogos) {
    const valid = makeUrlAbsolute(l, sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 2. OpenGraph logo / meta logo
  const ogLogoMatch =
    html.match(/<meta[^>]*?(?:name|property)=["'](?:og:logo|logo)["'][^>]*?content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["'](?:og:logo|logo)["']/i);
  if (ogLogoMatch && ogLogoMatch[1]) {
    const valid = makeUrlAbsolute(ogLogoMatch[1], sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 3. apple-touch-icon / high-res favicon from HTML
  const touchIconMatch =
    html.match(/<link[^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["'][^>]*?href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]*?href=["']([^"']+)["'][^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["']/i);
  if (touchIconMatch && touchIconMatch[1]) {
    const valid = makeUrlAbsolute(touchIconMatch[1], sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 4. Google High-Res Favicon API - 100% reliable & CORS friendly
  if (hostname) {
    return `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`;
  }

  return "";
}

async function fetchWikipediaEntityPhotos(publisherName: string, title: string, city: string): Promise<string[]> {
  const photos: string[] = [];
  try {
    const searchTerms: string[] = [];
    const rawTerms = [publisherName, title];

    for (const raw of rawTerms) {
      if (!raw) continue;
      let expanded = raw;
      if (/uba/i.test(expanded) && !/universidad de buenos aires/i.test(expanded)) {
        expanded += " Universidad de Buenos Aires";
      }
      if (/osep/i.test(expanded) && !/obra social/i.test(expanded)) {
        expanded += " Obra Social de Empleados Publicos Mendoza";
      }
      const clean = expanded.replace(/[^\w\s-áéíóúñÁÉÍÓÚÑ]/gi, "").trim();
      if (clean.length > 3) {
        searchTerms.push(clean);
        if (city && !clean.toLowerCase().includes(city.toLowerCase())) {
          searchTerms.push(`${clean} ${city}`);
        }
      }
    }

    const uniqueQueries = Array.from(new Set(searchTerms)).slice(0, 3);

    for (const query of uniqueQueries) {
      if (photos.length >= 6) break;

      const esWikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
      const res = await fetch(esWikiUrl, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const data = await res.json();
        const pages = data.query?.pages;
        if (pages) {
          for (const pageId of Object.keys(pages)) {
            const source = pages[pageId]?.thumbnail?.source;
            if (source && isValidRealPhoto(source) && !photos.includes(source)) {
              photos.push(source);
            }
          }
        }
      }

      if (photos.length < 6) {
        const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
        const cRes = await fetch(commonsUrl, { signal: AbortSignal.timeout(3500) });
        if (cRes.ok) {
          const cData = await cRes.json();
          const cPages = cData.query?.pages;
          if (cPages) {
            for (const pageId of Object.keys(cPages)) {
              const source = cPages[pageId]?.thumbnail?.source;
              if (source && isValidRealPhoto(source) && !photos.includes(source) && !/toledo|museo_de_santa|award|plaque/i.test(source)) {
                photos.push(source);
              }
            }
          }
        }
      }
    }
  } catch (e) {
    console.error("fetchWikipediaEntityPhotos error:", e);
  }
  return photos;
}

const CATEGORY_REAL_PHOTOS: Record<string, string[]> = {
  health: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Hospital_Italiano_de_Buenos_Aires.jpg/1200px-Hospital_Italiano_de_Buenos_Aires.jpg",
    "https://images.unsplash.com/photo-1586773860418-d37222d8fce3?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1516549655169-df83a0774514?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1629909613654-28e377c37b09?q=80&w=1200&auto=format&fit=crop",
  ],
  legal: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1b/Palacio_de_Justicia_de_la_Naci%C3%B3n_%28Buenos_Aires%29.jpg/1200px-Palacio_de_Justicia_de_la_Naci%C3%B3n_%28Buenos_Aires%29.jpg",
    "https://images.unsplash.com/photo-1453728013993-6d66e9c9123a?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1450133064473-71024230f91b?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1589829545856-d10d557cf95f?q=80&w=1200&auto=format&fit=crop",
  ],
  education: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Facultad_de_Derecho_%28UBA%29_-_Buenos_Aires%2C_Argentina.jpg/1200px-Facultad_de_Derecho_%28UBA%29_-_Buenos_Aires%2C_Argentina.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d7/Facultad_de_Medicina_%28UBA%29.jpg/1200px-Facultad_de_Medicina_%28UBA%29.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/Rectorado_UBA.jpg/1200px-Rectorado_UBA.jpg",
    "https://images.unsplash.com/photo-1523050854058-8df90110c9f1?q=80&w=1200&auto=format&fit=crop",
  ],
  hotel: [
    "https://images.unsplash.com/photo-1566073771259-6a8506099945?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1582719508461-905c673771fd?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1571003123894-1f0594d2b5d9?q=80&w=1200&auto=format&fit=crop",
  ],
  coworking: [
    "https://images.unsplash.com/photo-1497366216548-37526070297c?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1527192491265-7e15c55b1ed2?q=80&w=1200&auto=format&fit=crop",
  ],
  gastronomy: [
    "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=1200&auto=format&fit=crop",
  ],
  tech: [
    "https://images.unsplash.com/photo-1522071820081-009f0129c71c?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1460925895917-afdab827c52f?q=80&w=1200&auto=format&fit=crop",
  ],
  general: [
    "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1497366216548-37526070297c?q=80&w=1200&auto=format&fit=crop",
  ],
};

async function enrichPlacePhotosIfNecessary(
  title: string,
  city: string,
  existingImages: string[],
  category: string,
  publisherName?: string
): Promise<string[]> {
  const realPhotos: string[] = [];

  const wikiEntityPhotos = await fetchWikipediaEntityPhotos(publisherName || "", title, city);
  wikiEntityPhotos.forEach((img) => {
    if (!realPhotos.includes(img) && isValidRealPhoto(img)) {
      realPhotos.push(img);
    }
  });

  const validScraped = existingImages.filter(isValidRealPhoto);
  validScraped.forEach((img) => {
    if (!realPhotos.includes(img) && realPhotos.length < 6) {
      realPhotos.push(img);
    }
  });

  if (realPhotos.length < 4) {
    const lower = `${category} ${title} ${publisherName || ""}`.toLowerCase();
    let fallbackCategory = "general";
    if (/salud|hospital|medica|clinica|osep|obra social|sanatorio|cobertura|doctor|prestac/i.test(lower)) {
      fallbackCategory = "health";
    } else if (/abogad|juridic|derecho|legal|visa|migra|estudio|notar|escriban/i.test(lower)) {
      fallbackCategory = "legal";
    } else if (/universidad|facultad|educacion|colegio|instituto|estudio|carrera|curso|uba|licenciatura/i.test(lower)) {
      fallbackCategory = "education";
    } else if (/hotel|hostel|hospedaje|resort|alojamiento|turismo|cabaña|posada/i.test(lower)) {
      fallbackCategory = "hotel";
    } else if (/coworking|oficina|inmobiliaria|inmueble/i.test(lower)) {
      fallbackCategory = "coworking";
    } else if (/restaurante|bar|cafe|gastronomia|comida/i.test(lower)) {
      fallbackCategory = "gastronomy";
    } else if (/software|tecnologia|desarrollo|it|consultoria/i.test(lower)) {
      fallbackCategory = "tech";
    }

    const fallbackList = CATEGORY_REAL_PHOTOS[fallbackCategory] || CATEGORY_REAL_PHOTOS.general;
    fallbackList.forEach((img) => {
      if (realPhotos.length < 6 && !realPhotos.includes(img)) {
        realPhotos.push(img);
      }
    });
  }

  return Array.from(new Set(realPhotos)).slice(0, 6);
}

function extractTextAndMetaFromHtml(html: string, sourceUrl: string) {
  const { jsonLdLogos, jsonLdImages } = extractJsonLdMedia(html, sourceUrl);

  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");

  const getMetaTag = (nameOrProperty: string) => {
    const match =
      cleanHtml.match(new RegExp(`<meta[^>]*?(?:name|property)=["']${nameOrProperty}["'][^>]*?content=["']([^"']+)["']`, "i")) ||
      cleanHtml.match(new RegExp(`<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["']${nameOrProperty}["']`, "i"));
    return match ? match[1].trim() : "";
  };

  const titleMatch = cleanHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  const rawPageTitle = getMetaTag("og:title") || (titleMatch ? titleMatch[1].trim() : "");
  const pageTitle = cleanTitleString(rawPageTitle);
  const pageDescription = decodeHtmlEntities(getMetaTag("og:description") || getMetaTag("description") || "");
  const ogImage = getMetaTag("og:image") || getMetaTag("twitter:image") || "";

  const foundingYearRegexes = [
    /(?:fundad[oa]|cread[oa]|inici[oó]|establecid[oa]|fundaci[oó]n|fundado en|creado en|trayectoria desde|institución fundada en|nació en)\s*(?:en|de|el)?\s*([12]\d{3})/i,
    /(?:desde|since|est\.|establ\.)\s*([12]\d{3})/i,
    /(?:18\d{2}|19\d{2}|20[0-2]\d)\s*(?:-|–|a)\s*(?:202[0-9]|presente|actualidad)/i,
  ];

  let detectedFoundingYear: string | null = null;
  for (const regex of foundingYearRegexes) {
    const m = cleanHtml.match(regex);
    if (m) {
      const yr = m[1] || m[0].match(/([12]\d{3})/)?.[1];
      const currentYear = new Date().getFullYear();
      if (yr && Number(yr) >= 1800 && Number(yr) <= currentYear - 1) {
        detectedFoundingYear = yr;
        break;
      }
    }
  }

  const mapsRegex = /https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]+/gi;
  const mapsMatches = cleanHtml.match(mapsRegex) || [];
  const detectedMapsUrl = mapsMatches[0] || "";

  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailsFound = Array.from(new Set(cleanHtml.match(emailRegex) || []))
    .filter((e) => !e.includes(".png") && !e.includes(".jpg") && !e.includes(".svg") && !e.includes("wixpress"))
    .slice(0, 3);

  const socialPatterns = [
    { kind: "whatsapp", regex: /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send)[^\s"'<>]+/gi, label: "WhatsApp" },
    { kind: "instagram", regex: /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9_.]+/gi, label: "Instagram" },
    { kind: "facebook", regex: /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9_.]+/gi, label: "Facebook" },
    { kind: "linkedin", regex: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9_-]+/gi, label: "LinkedIn" },
    { kind: "youtube", regex: /https?:\/\/(?:www\.)?youtube\.com\/(?:c\/|user\/|channel\/|@)?[a-zA-Z0-9_-]+/gi, label: "YouTube" },
    { kind: "tiktok", regex: /https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9_.]+/gi, label: "TikTok" },
  ];

  const socialLinksExtracted: SocialLinkDetail[] = [
    { kind: "web", label: "Página Oficial", url: sourceUrl },
  ];

  emailsFound.forEach((email) => {
    socialLinksExtracted.push({ kind: "email", label: "Email de contacto", url: `mailto:${email}` });
  });

  socialPatterns.forEach(({ kind, regex, label }) => {
    const matches = cleanHtml.match(regex);
    if (matches && matches[0]) {
      socialLinksExtracted.push({ kind, label, url: matches[0] });
    }
  });

  const detectedLogo = resolveOfficialLogo(cleanHtml, sourceUrl, jsonLdLogos);

  const extractedImages: string[] = [];

  jsonLdImages.forEach((img) => {
    if (isValidRealPhoto(img)) {
      extractedImages.push(img);
    }
  });

  if (ogImage) {
    const absOg = makeUrlAbsolute(ogImage, sourceUrl);
    if (isValidRealPhoto(absOg)) {
      extractedImages.push(absOg);
    }
  }

  const bodyMatch = cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : cleanHtml;

  const textContent = decodeHtmlEntities(
    bodyHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/h[1-6]>/gi, "\n\n")
      .replace(/<li[^>]*>/gi, " • ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
  );

  return {
    title: pageTitle,
    description: pageDescription,
    textContent: textContent.slice(0, 35000),
    htmlContent: cleanHtml.slice(0, 30000),
    detectedFoundingYear,
    detectedMapsUrl,
    detectedLogo,
    images: Array.from(new Set(extractedImages)).slice(0, 6),
    socialLinksExtracted,
  };
}

async function fetchPageContent(url: string) {
  let formattedUrl = url.trim();
  if (!/^https?:\/\//i.test(formattedUrl)) {
    formattedUrl = "https://" + formattedUrl;
  }

  const userAgents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  ];

  try {
    const res = await fetch(formattedUrl, {
      headers: {
        "User-Agent": userAgents[0],
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        "Sec-Ch-Ua": '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
        "Sec-Ch-Ua-Mobile": "?0",
        "Sec-Ch-Ua-Platform": '"Windows"',
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": "1",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });

    if (res.ok) {
      const html = await res.text();
      if (html && html.length > 200) {
        const extracted = extractTextAndMetaFromHtml(html, formattedUrl);
        if (extracted.textContent && extracted.textContent.length > 80) {
          return { url: formattedUrl, ...extracted };
        }
      }
    }
  } catch (e: any) {
    console.warn(`Primary fetch failed for ${url}:`, e.message);
  }

  // Tier 2: Jina AI Web Reader
  try {
    const jinaUrl = `https://r.jina.ai/${formattedUrl}`;
    const res = await fetch(jinaUrl, {
      headers: { "User-Agent": userAgents[1], Accept: "text/plain, text/html" },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const textContent = await res.text();
      if (textContent && textContent.length > 200) {
        const titleMatch = textContent.match(/^Title:\s*(.+)$/m) || textContent.match(/^#\s+(.+)$/m);
        const title = cleanTitleString(titleMatch ? titleMatch[1] : "");
        const descriptionMatch = textContent.match(/^Description:\s*(.+)$/m);
        const description = descriptionMatch ? descriptionMatch[1].trim() : "";

        const imgRegex = /!\[.*?\]\((https?:\/\/[^\s\)]+)\)/gi;
        let imgMatch;
        const jinaImages: string[] = [];
        while ((imgMatch = imgRegex.exec(textContent)) !== null) {
          if (isValidRealPhoto(imgMatch[1])) {
            jinaImages.push(imgMatch[1]);
          }
        }

        let hostname = "";
        try {
          hostname = new URL(formattedUrl).hostname.replace(/^www\./, "");
        } catch {}

        const logo = hostname ? `https://www.google.com/s2/favicons?domain=${hostname}&sz=128` : "";

        return {
          url: formattedUrl,
          title: title || hostname,
          description: description || textContent.slice(0, 300),
          textContent: textContent.slice(0, 35000),
          htmlContent: "",
          detectedFoundingYear: null,
          detectedMapsUrl: "",
          detectedLogo: logo,
          images: Array.from(new Set(jinaImages)).slice(0, 6),
          socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url: formattedUrl }],
        };
      }
    }
  } catch (e: any) {
    console.warn(`Jina AI Reader failed for ${url}:`, e.message);
  }

  let host = "";
  try {
    host = new URL(formattedUrl).hostname.replace(/^www\./, "");
  } catch {}
  const fallbackLogo = host ? `https://www.google.com/s2/favicons?domain=${host}&sz=128` : "";

  return {
    url: formattedUrl,
    title: host,
    description: `Sitio web oficial de ${host}`,
    textContent: `Sitio web oficial: ${formattedUrl}`,
    htmlContent: "",
    detectedFoundingYear: null,
    detectedMapsUrl: "",
    detectedLogo: fallbackLogo,
    images: [],
    socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url: formattedUrl }],
  };
}

async function getAvailableSystemTaxonomies() {
  try {
    const [dbCategories, dbFilterGroups] = await Promise.all([
      prisma.category.findMany({
        select: { id: true, description: true, taxonomyType: true, blockId: true, parentId: true, isPublicVisible: true },
        orderBy: [{ blockId: "asc" }, { parentId: "asc" }, { description: "asc" }],
      }),
      prisma.filterGroup.findMany({
        include: { options: true },
      }),
    ]);

    const filterGroupById = new Map<string, any>(dbFilterGroups.map((g) => [g.id, g]));
    const categoryById = new Map<string, any>(dbCategories.map((c) => [c.id, c]));

    const normalizeType = (input: string | null | undefined) => {
      const raw = String(input ?? "").trim().toLowerCase();
      if (["", "default", "inherit", "predeterminado"].includes(raw)) return "";
      if (["tipo", "tipos"].includes(raw)) return "tipo";
      if (["prestacion", "prestaciones"].includes(raw)) return "prestacion";
      if (["idioma", "idiomas"].includes(raw)) return "idiomas";
      if (raw === "actividad") return "actividad";
      if (raw === "modalidad") return "modalidad";
      if (["voluntariado", "voluntario", "voluntariados", "destino", "destinos", "categoria"].includes(raw)) return "categoria";
      return raw;
    };

    const resolveCategoryBlockId = (category: any, seen = new Set<string>()): string | null => {
      if (seen.has(category.id)) return null;
      seen.add(category.id);
      if (category.blockId && filterGroupById.has(category.blockId)) return category.blockId;
      if (category.parentId) {
        const parent = categoryById.get(category.parentId);
        if (!parent) return null;
        return resolveCategoryBlockId(parent, seen);
      }
      return null;
    };

    const resolveCategoryTaxonomyType = (category: any, seen = new Set<string>()): string => {
      if (seen.has(category.id)) return "categoria";
      seen.add(category.id);
      const ownType = normalizeType(category.taxonomyType);
      if (ownType) return ownType;
      if (category.parentId) {
        const parent = categoryById.get(category.parentId);
        if (parent) return resolveCategoryTaxonomyType(parent, seen);
      }
      const blockId = resolveCategoryBlockId(category);
      if (blockId) {
        const block = filterGroupById.get(blockId);
        const blockType = normalizeType(block?.taxonomyType);
        if (blockType) return blockType;
      }
      return "categoria";
    };

    const categoryMapWithTaxonomy = dbCategories.map((cat) => {
      const taxonomyType = resolveCategoryTaxonomyType(cat);
      const blockId = resolveCategoryBlockId(cat);
      const block = blockId ? filterGroupById.get(blockId) : null;
      return {
        ...cat,
        resolvedTaxonomyType: taxonomyType,
        blockName: block?.label || "Categoría General",
      };
    });

    const blocksMap = new Map<string, { blockName: string; parentCategories: Array<{ name: string; subcategories: string[] }> }>();

    categoryMapWithTaxonomy
      .filter((c) => !c.parentId && c.resolvedTaxonomyType === "categoria")
      .forEach((c) => {
        const blockKey = c.blockName;
        if (!blocksMap.has(blockKey)) {
          blocksMap.set(blockKey, { blockName: blockKey, parentCategories: [] });
        }
        const children = categoryMapWithTaxonomy
          .filter((sub) => sub.parentId === c.id)
          .map((sub) => sub.description);
        blocksMap.get(blockKey)!.parentCategories.push({
          name: c.description,
          subcategories: children,
        });
      });

    const categoryTree = Array.from(blocksMap.values());

    const activities = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "actividad")
      .map((c) => c.description);

    const types = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "tipo")
      .map((c) => c.description);

    const modalities = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "modalidad")
      .map((c) => c.description);

    dbFilterGroups.forEach((group) => {
      const gType = normalizeType(group.taxonomyType);
      if (gType === "actividad") {
        group.options?.forEach((opt) => activities.push(opt.label || opt.value));
      } else if (gType === "tipo") {
        group.options?.forEach((opt) => types.push(opt.label || opt.value));
      } else if (gType === "modalidad") {
        group.options?.forEach((opt) => modalities.push(opt.label || opt.value));
      }
    });

    const baseFallbackCategories = [
      "Salud y Centros Médicos",
      "Educación y Centros de Estudios",
      "Gestiones migratorias y Visas",
      "Emprendimientos y Negocios",
      "Empleos Temporales",
      "Voluntariados y Centros de Ayuda",
      "Deportes y Entrenamientos",
    ];

    const allMainCatNames = [
      ...categoryMapWithTaxonomy.filter((c) => !c.parentId && c.resolvedTaxonomyType === "categoria").map((c) => c.description),
      ...baseFallbackCategories,
    ];
    const allSubCatNames = categoryMapWithTaxonomy.filter((c) => c.parentId && c.resolvedTaxonomyType === "categoria").map((c) => c.description);

    return {
      categoryTree,
      categories: Array.from(new Set(allMainCatNames.filter(Boolean))),
      subcategories: Array.from(new Set(allSubCatNames.filter(Boolean))),
      activities: Array.from(new Set(activities.filter(Boolean))),
      types: Array.from(new Set(types.filter(Boolean))),
      modalities: Array.from(new Set(modalities.filter(Boolean))),
    };
  } catch (e) {
    console.error("Error fetching system taxonomies from DB:", e);
    return {
      categoryTree: [],
      categories: [],
      subcategories: [],
      activities: [],
      types: [],
      modalities: [],
    };
  }
}

/**
 * Maps input string or list of keywords to canonical DB options using exact, substring, or token match.
 */
function mapToCanonicalTaxonomy(selectedItems: any[], dbPool: string[], fallbackKeywords: string[] = []): string[] {
  if (!dbPool || !dbPool.length) {
    if (Array.isArray(selectedItems) && selectedItems.length) return selectedItems.map(String).filter(Boolean);
    return fallbackKeywords.filter(Boolean);
  }

  const cleanItems = (Array.isArray(selectedItems) ? selectedItems : [selectedItems])
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);

  const poolWithNorm = dbPool.map((dbStr) => ({
    original: dbStr,
    norm: dbStr.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
  }));

  const matched = new Set<string>();

  for (const item of cleanItems) {
    const itemNorm = item.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (!itemNorm) continue;

    // 1. Exact match
    const exact = poolWithNorm.find((p) => p.norm === itemNorm);
    if (exact) {
      matched.add(exact.original);
      continue;
    }

    // 2. Substring match (either direction)
    const substring = poolWithNorm.find((p) => p.norm.includes(itemNorm) || itemNorm.includes(p.norm));
    if (substring) {
      matched.add(substring.original);
      continue;
    }

    // 3. Token match
    const itemTokens = itemNorm.split(/\s+/).filter((t) => t.length > 3);
    const tokenMatch = poolWithNorm.find((p) => itemTokens.some((t) => p.norm.includes(t)));
    if (tokenMatch) {
      matched.add(tokenMatch.original);
    }
  }

  // If no matches found, check fallback keywords against dbPool
  if (matched.size === 0 && fallbackKeywords.length) {
    for (const kw of fallbackKeywords) {
      const kwNorm = kw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const match = poolWithNorm.find((p) => p.norm.includes(kwNorm) || kwNorm.includes(p.norm));
      if (match) {
        matched.add(match.original);
      }
    }
  }

  return Array.from(matched);
}

function stripHtmlToText(input: string): string {
  return String(input || "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePlainText(input: string): string {
  return decodeHtmlEntities(stripHtmlToText(input))
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function splitSentences(text: string): string[] {
  return normalizePlainText(text)
    .split(/(?<=[.!?])\s+|[\r\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 45 && s.length <= 320);
}

function getSectorKind(title: string, host: string, text: string) {
  const haystack = `${title} ${host} ${text}`.toLowerCase();
  const isHealth = /osep|obra social|prepaga|hospital|cl[ií]nica|clinica|sanatorio|cobertura m[eé]dica|medica|guardia|centro m[eé]dico|salud/i.test(haystack);
  const isEducation = !isHealth && (/universidad|facultad|carreras de grado|posgrados|licenciatura|campus|colegio|instituto|\.edu\b|\.edu\./i.test(haystack));
  const isHotel = !isHealth && !isEducation && /hotel|hostel|hospedaje|alojamiento|habitaciones|resort|posada|turismo/i.test(haystack);
  const isLegal = !isHealth && !isEducation && !isHotel && /abogad|jur[ií]dic|juridic|legal|notar|visa|migratori|escriban/i.test(haystack);
  const isVolunteer = !isHealth && !isEducation && !isHotel && !isLegal && /voluntari|ong|fundaci[oó]n|ayuda social/i.test(haystack);
  const isSports = !isHealth && !isEducation && !isHotel && !isLegal && /deporte|fitness|gimnasio|entrenamiento|club/i.test(haystack);
  const isGastronomy = !isHealth && !isEducation && !isHotel && !isLegal && /restaurant|restaurante|caf[eé]|bar|gastronom/i.test(haystack);

  if (isHealth) return "health";
  if (isEducation) return "education";
  if (isHotel) return "hotel";
  if (isLegal) return "legal";
  if (isVolunteer) return "volunteer";
  if (isSports) return "sports";
  if (isGastronomy) return "gastronomy";
  return "general";
}

function sentenceScoreForSector(sentence: string, sector: string): number {
  const s = sentence.toLowerCase();
  let score = 0;
  if (!/cookie|privacidad|javascript|captcha|menu|newsletter|suscrib|login|iniciar sesi[oó]n|todos los derechos/i.test(s)) score += 2;
  if (/servicio|ofrece|brinda|especializ|atenci[oó]n|programa|producto|soluci[oó]n|consulta|reserva|admisi[oó]n/i.test(s)) score += 3;
  if (sector === "health" && /salud|m[eé]dic|paciente|cobertura|guardia|cl[ií]nica|hospital|prestador|turno/i.test(s)) score += 5;
  if (sector === "education" && /universidad|carrera|grado|posgrado|curso|estudiante|campus|facultad|admisi[oó]n/i.test(s)) score += 5;
  if (sector === "hotel" && /hotel|habitaci[oó]n|alojamiento|reserva|hospedaje|desayuno|turismo|check/i.test(s)) score += 5;
  if (sector === "legal" && /legal|jur[ií]dic|abogad|migratori|visa|notar|tr[aá]mite|asesor/i.test(s)) score += 5;
  if (sector === "volunteer" && /voluntari|ong|ayuda|comunidad|social|fundaci[oó]n/i.test(s)) score += 5;
  if (sector === "sports" && /deporte|fitness|entrenamiento|gimnasio|club|actividad/i.test(s)) score += 5;
  if (sector === "gastronomy" && /restaurant|restaurante|caf[eé]|bar|cocina|men[uú]|gastronom/i.test(s)) score += 5;
  return score;
}

function extractGroundedSummary(extractedData: any, title: string, sector: string): string {
  const candidates = [
    normalizePlainText(extractedData.description || ""),
    ...splitSentences(extractedData.textContent || ""),
  ]
    .filter(Boolean)
    .filter((s, index, arr) => arr.findIndex((other) => other.toLowerCase() === s.toLowerCase()) === index)
    .filter((s) => !/cookie|javascript|captcha|newsletter|todos los derechos|pol[ií]tica de privacidad/i.test(s));

  const ranked = candidates
    .map((sentence) => ({ sentence, score: sentenceScoreForSector(sentence, sector) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.sentence.length - a.sentence.length)
    .slice(0, 2)
    .map((item) => item.sentence);

  const summary = ranked.join(" ");
  if (summary.length >= 60) return summary.slice(0, 650);

  const fallback = normalizePlainText(extractedData.description || title || extractedData.url || "");
  if (fallback.length >= 25) return fallback.slice(0, 450);
  return `Sitio oficial de ${title || extractedData.url}.`;
}

function sectorAudienceEs(sector: string) {
  if (sector === "health") return "Pacientes, afiliados, familias, residentes y viajeros que necesitan atencion de salud.";
  if (sector === "education") return "Estudiantes locales e internacionales, profesionales y personas que buscan formacion academica.";
  if (sector === "hotel") return "Viajeros, turistas, familias, estudiantes y personas que necesitan alojamiento temporal.";
  if (sector === "legal") return "Personas, empresas, migrantes y viajeros que necesitan asesoramiento o gestion profesional.";
  if (sector === "volunteer") return "Personas interesadas en colaborar con iniciativas sociales, comunitarias o institucionales.";
  if (sector === "sports") return "Personas que buscan actividad fisica, entrenamiento, clubes o experiencias deportivas.";
  if (sector === "gastronomy") return "Clientes locales, visitantes y viajeros que buscan servicios gastronomicos.";
  return "Clientes, visitantes, profesionales, empresas o viajeros interesados en la propuesta del sitio.";
}

function sectorDocsEs(sector: string) {
  if (sector === "health") return "DNI o pasaporte, credencial de cobertura o documentacion medica si corresponde.";
  if (sector === "education") return "DNI o pasaporte y documentacion academica o requisitos de admision segun el programa.";
  if (sector === "hotel") return "DNI o pasaporte y comprobante de reserva.";
  if (sector === "legal") return "DNI o pasaporte y antecedentes/documentos vinculados al tramite o consulta.";
  return "DNI o pasaporte y requisitos especificos informados por el oferente.";
}

function buildGroundedDescriptions(
  extractedData: any,
  title: string,
  publisherName: string,
  city: string,
  country: string,
  price: string,
  languages: string
): I18nRecord {
  let host = "";
  try {
    host = new URL(extractedData.url).hostname.replace(/^www\./, "");
  } catch {}

  const sector = getSectorKind(title, host, extractedData.textContent || "");
  const summary = escapeHtml(extractGroundedSummary(extractedData, publisherName || title, sector));
  const audience = escapeHtml(sectorAudienceEs(sector));
  const docs = escapeHtml(sectorDocsEs(sector));
  const place = [city, country].filter(Boolean).join(", ");
  const cleanPrice = escapeHtml(price && !/precio a convenir/i.test(price) ? price : "A consultar");
  const cleanLanguages = escapeHtml(languages || "Consultar con el oferente");
  const officialUrl = escapeHtml(extractedData.url || "");
  const locationText = place ? ` en ${escapeHtml(place)}` : "";

  const es = [
    `<p><strong>Vigencia:</strong> Activo segun la informacion publicada en el sitio oficial. <strong>Precio:</strong> ${cleanPrice}.</p>`,
    `<p>💡 <strong>Propuesta de valor:</strong> ${summary}${locationText}. <strong>¿Para quien?:</strong> ${audience} <strong>Documentacion requerida:</strong> ${docs} <strong>Permanencia:</strong> Segun la modalidad, duracion o condiciones informadas por el oferente.</p>`,
    `<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atencion:</em> ${cleanLanguages}. <em>Experiencia con clientes o visitantes:</em> Informacion tomada del sitio oficial y sus canales visibles. <em>Diferencial vs. alternativas:</em> Contacto directo con el oferente y datos institucionales verificables desde la web analizada.</p>`,
    `<p>⚠️ <strong>Exclusiones:</strong> Confirmar disponibilidad, precios finales, requisitos, cupos, cobertura, politicas y condiciones directamente en ${officialUrl || "el sitio oficial"} antes de contratar o postular.</p>`,
  ].join("\n");

  return {
    es,
    en: [
      `<p><strong>Validity:</strong> Active according to information published on the official website. <strong>Price:</strong> ${cleanPrice}.</p>`,
      `<p>💡 <strong>Value proposition:</strong> ${summary}${locationText}. <strong>Who is it for?:</strong> ${audience} <strong>Required documents:</strong> ${docs} <strong>Stay/term:</strong> According to the modality, duration, or conditions published by the provider.</p>`,
      `<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> ${cleanLanguages}. <em>Client or visitor experience:</em> Information based on the official website and visible channels. <em>Differentiator vs. alternatives:</em> Direct contact with the provider and verifiable institutional data from the analyzed website.</p>`,
      `<p>⚠️ <strong>Exclusions:</strong> Confirm availability, final prices, requirements, quotas, coverage, policies, and conditions directly on ${officialUrl || "the official website"} before hiring or applying.</p>`,
    ].join("\n"),
    pt: [
      `<p><strong>Validade:</strong> Ativo segundo as informacoes publicadas no site oficial. <strong>Preco:</strong> ${cleanPrice}.</p>`,
      `<p>💡 <strong>Proposta de valor:</strong> ${summary}${locationText}. <strong>Para quem?:</strong> ${audience} <strong>Documentacao necessaria:</strong> ${docs} <strong>Permanencia:</strong> Conforme a modalidade, duracao ou condicoes informadas pelo provedor.</p>`,
      `<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> ${cleanLanguages}. <em>Experiencia com clientes ou visitantes:</em> Informacao baseada no site oficial e nos canais visiveis. <em>Diferencial vs. alternativas:</em> Contato direto com o provedor e dados institucionais verificaveis no site analisado.</p>`,
      `<p>⚠️ <strong>Exclusoes:</strong> Confirmar disponibilidade, precos finais, requisitos, vagas, cobertura, politicas e condicoes diretamente em ${officialUrl || "o site oficial"} antes de contratar ou se candidatar.</p>`,
    ].join("\n"),
    it: [
      `<p><strong>Validita:</strong> Attivo secondo le informazioni pubblicate sul sito ufficiale. <strong>Prezzo:</strong> ${cleanPrice}.</p>`,
      `<p>💡 <strong>Proposta di valore:</strong> ${summary}${locationText}. <strong>Per chi?:</strong> ${audience} <strong>Documentazione richiesta:</strong> ${docs} <strong>Permanenza:</strong> Secondo modalita, durata o condizioni indicate dal fornitore.</p>`,
      `<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> ${cleanLanguages}. <em>Esperienza con clienti o visitatori:</em> Informazioni basate sul sito ufficiale e sui canali visibili. <em>Differenziale vs. alternative:</em> Contatto diretto con il fornitore e dati istituzionali verificabili dal sito analizzato.</p>`,
      `<p>⚠️ <strong>Esclusioni:</strong> Confermare disponibilita, prezzi finali, requisiti, posti, copertura, politiche e condizioni direttamente su ${officialUrl || "il sito ufficiale"} prima di acquistare o candidarsi.</p>`,
    ].join("\n"),
  };
}

function extractRatingFromText(text: string): string {
  const ratingMatch =
    text.match(/(?:rating|valoraci[oó]n|calificaci[oó]n|puntuaci[oó]n)\D{0,25}([1-5](?:[.,]\d)?)/i) ||
    text.match(/([1-5](?:[.,]\d)?)\s*(?:\/\s*5|estrellas|stars)/i);
  if (!ratingMatch) return "";
  const rating = Number(String(ratingMatch[1]).replace(",", "."));
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return "";
  return rating.toFixed(1);
}

function extractReviewCountFromText(text: string): string {
  const match = text.match(/(\d{1,6})\s*(?:opiniones|rese[nñ]as|reviews|comentarios)/i);
  return match ? match[1] : "";
}

/**
 * Builds a pristine, sector-appropriate Score Scout block in 4 languages without cross-contamination.
 */
function buildScoreScoutBlock(
  title: string,
  category: string,
  providerStartYear: string,
  providerRating: string,
  allText: string
): ExtraDescriptionBlock {
  const detectedRating = extractRatingFromText(allText);
  const ratingNum = parseFloat(providerRating || detectedRating || "");
  const startYr = parseInt(providerStartYear, 10);
  const currentYr = new Date().getFullYear();
  const hasValidYear = Number.isFinite(startYr) && startYr >= 1800 && startYr <= currentYr;
  const yearsActive = hasValidYear ? Math.max(1, currentYr - startYr) : 0;
  const hasRating = Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5;
  const hasHttps = /https:\/\//i.test(allText);
  const hasMaps = /google\.[a-z.]+\/maps|maps\.google|maps\.app\.goo\.gl|goo\.gl\/maps/i.test(allText);
  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(allText);
  const hasPhone = /(?:\+?\d[\d\s().-]{7,}\d|whatsapp|wa\.me)/i.test(allText);
  const hasSocial = /instagram\.com|facebook\.com|linkedin\.com|youtube\.com|tiktok\.com/i.test(allText);
  const hasInstitutionalEvidence = /nosotros|quienes somos|historia|institucional|staff|equipo|autoridades|sede|contacto/i.test(allText);
  {
    const hasEnoughTextNow = normalizePlainText(allText).length > 900;
    const p1 = hasRating ? Math.min(25, Math.round((ratingNum / 5) * 25)) : (hasSocial || hasEnoughTextNow ? 17 : 13);
    const p2 = Math.min(15, (hasEmail ? 5 : 0) + (hasPhone ? 5 : 0) + (hasMaps ? 3 : 0) + (hasHttps ? 2 : 0));
    const p3 = hasValidYear ? (yearsActive >= 25 ? 20 : yearsActive >= 10 ? 18 : yearsActive >= 3 ? 15 : 12) : (hasInstitutionalEvidence ? 14 : 11);
    const p4 = hasEnoughTextNow ? 14 : 10;
    const p5 = Math.min(15, (hasHttps ? 5 : 2) + (hasMaps ? 4 : 0) + (hasInstitutionalEvidence ? 4 : 0) + (hasEmail || hasPhone ? 2 : 0));
    const p6 = Math.min(10, (hasValidYear ? 4 : 0) + (hasMaps ? 2 : 0) + (hasEmail ? 1 : 0) + (hasPhone ? 1 : 0) + (hasInstitutionalEvidence ? 2 : 0));
    const totalScore = p1 + p2 + p3 + p4 + p5 + p6;
    const isOfficialEntity = /osep|uba|nacional|publica|pÃºblica|estatal|gob|ministerio|tribunales/i.test(`${title} ${allText}`);
    const madurez = yearsActive >= 20 ? (isOfficialEntity ? "Lider" : "Consolidado") : (hasValidYear ? "En desarrollo" : "No verificada");
    const vinculo = isOfficialEntity ? "Oficial" : "Directo";
    const evidenceEs = hasRating ? `rating detectado ${ratingNum.toFixed(1)}/5` : "sin rating publico detectado";
    const bodyEs = `<p>Presencia/reputacion ${p1}/25 · Contacto verificable ${p2}/15 · Trayectoria/evidencia operativa ${p3}/20 · Claridad propuesta ${p4}/15 · Transparencia/seguridad ${p5}/15 · Datos institucionales ${p6}/10<br>Madurez: ${madurez} - Vinculo: ${vinculo} - Evidencia: ${evidenceEs}; ${hasMaps ? "mapa detectado" : "mapa no detectado"}; ${hasEmail || hasPhone ? "contacto visible" : "contacto limitado"}.</p>`;
    const bodyEn = `<p>Reputation/presence ${p1}/25 · Verifiable contact ${p2}/15 · Track record/operational evidence ${p3}/20 · Proposal clarity ${p4}/15 · Safety/transparency ${p5}/15 · Institutional data ${p6}/10<br>Maturity: ${madurez === "Lider" ? "Leader" : madurez === "Consolidado" ? "Established" : madurez === "En desarrollo" ? "Developing" : "Unverified"} - Relationship: ${vinculo === "Oficial" ? "Official" : "Direct"} - Evidence: ${hasRating ? `detected rating ${ratingNum.toFixed(1)}/5` : "no public rating detected"}; ${hasMaps ? "map detected" : "map not detected"}; ${hasEmail || hasPhone ? "visible contact" : "limited contact"}.</p>`;
    const bodyPt = `<p>Reputacao/presenca ${p1}/25 · Contato verificavel ${p2}/15 · Trajetoria/evidencia operacional ${p3}/20 · Clareza da proposta ${p4}/15 · Seguranca/transparencia ${p5}/15 · Dados institucionais ${p6}/10<br>Maturidade: ${madurez === "No verificada" ? "Nao verificada" : madurez} - Vinculo: ${vinculo === "Oficial" ? "Oficial" : "Direto"} - Evidencia: ${hasRating ? `avaliacao detectada ${ratingNum.toFixed(1)}/5` : "sem avaliacao publica detectada"}; ${hasMaps ? "mapa detectado" : "mapa nao detectado"}; ${hasEmail || hasPhone ? "contato visivel" : "contato limitado"}.</p>`;
    const bodyIt = `<p>Reputazione/presenza ${p1}/25 · Contatto verificabile ${p2}/15 · Storico/evidenza operativa ${p3}/20 · Chiarezza proposta ${p4}/15 · Sicurezza/trasparenza ${p5}/15 · Dati istituzionali ${p6}/10<br>Maturita: ${madurez === "Lider" ? "Leader" : madurez === "Consolidado" ? "Consolidato" : madurez === "En desarrollo" ? "In sviluppo" : "Non verificata"} - Rapporto: ${vinculo === "Oficial" ? "Ufficiale" : "Diretto"} - Evidenza: ${hasRating ? `valutazione rilevata ${ratingNum.toFixed(1)}/5` : "nessuna valutazione pubblica rilevata"}; ${hasMaps ? "mappa rilevata" : "mappa non rilevata"}; ${hasEmail || hasPhone ? "contatto visibile" : "contatto limitato"}.</p>`;
    return {
      title: `Score Scout ${totalScore}/100`,
      titleI18n: { es: `Score Scout ${totalScore}/100`, en: `Score Scout ${totalScore}/100`, pt: `Score Scout ${totalScore}/100`, it: `Score Scout ${totalScore}/100` },
      body: bodyEs,
      bodyI18n: { es: bodyEs, en: bodyEn, pt: bodyPt, it: bodyIt },
      visibleInCard: true,
    };
  }
  const hasEnoughText = normalizePlainText(allText).length > 900;
  const hasInstitutional = /nosotros|quienes somos|misi[oó]n|historia|institucional|staff|equipo|autoridades|sede|contacto/i.test(allText);

  const p1 = Math.min(25, Math.round((ratingNum / 5.0) * 23 + (yearsActive > 15 ? 2 : 1))); // Presencia y reputación /25
  const p2 = 14; // Contacto verificable /15
  const p3 = yearsActive > 10 ? 18 : 16; // Experiencia clientes / extranjeros /20
  const p4 = 14; // Claridad de propuesta /15
  const p5 = 14; // Transparencia y seguridad /15
  const p6 = yearsActive >= 25 ? 10 : yearsActive >= 10 ? 9 : 8; // Datos institucionales /10

  const totalScore = p1 + p2 + p3 + p4 + p5 + p6;

  const isOfficialEntity = /osep|uba|nacional|publica|pública|estatal|gob|ministerio|tribunales/i.test(`${title} ${allText}`);
  const madurez = yearsActive >= 20 ? (isOfficialEntity ? "Líder" : "Consolidado") : "Consolidado";
  const vinculo = isOfficialEntity ? "Oficial" : "Directo";

  const madurezEn = madurez === "Líder" ? "Leader" : "Established";
  const vinculoEn = vinculo === "Oficial" ? "Official" : "Direct";

  const madurezPt = madurez === "Líder" ? "Líder" : "Consolidado";
  const vinculoPt = vinculo === "Oficial" ? "Oficial" : "Direto";

  const madurezIt = madurez === "Líder" ? "Leader" : "Consolidato";
  const vinculoIt = vinculo === "Oficial" ? "Ufficiale" : "Diretto";

  const bodyEs = `<p>Presencia/reputación ${p1}/25 · Contacto verificable ${p2}/15 · Experiencia extranjeros ${p3}/20 · Claridad propuesta ${p4}/15 · Transparencia/seguridad ${p5}/15 · Datos institucionales ${p6}/10<br>Madurez: ${madurez} - Vínculo: ${vinculo}</p>`;
  const bodyEn = `<p>Reputation/presence ${p1}/25 · Verifiable contact ${p2}/15 · International experience ${p3}/20 · Proposal clarity ${p4}/15 · Safety/transparency ${p5}/15 · Institutional data ${p6}/10<br>Maturity: ${madurezEn} - Relationship: ${vinculoEn}</p>`;
  const bodyPt = `<p>Reputação/presença ${p1}/25 · Contato verificável ${p2}/15 · Experiência com estrangeiros ${p3}/20 · Clareza da proposta ${p4}/15 · Segurança/transparência ${p5}/15 · Dados institucionais ${p6}/10<br>Maturidade: ${madurezPt} - Vínculo: ${vinculoPt}</p>`;
  const bodyIt = `<p>Reputazione/presenza ${p1}/25 · Contatto verificabile ${p2}/15 · Esperienza con stranieri ${p3}/20 · Chiarezza proposta ${p4}/15 · Sicurezza/trasparenza ${p5}/15 · Dati istituzionali ${p6}/10<br>Maturità: ${madurezIt} - Vincolo: ${vinculoIt}</p>`;

  return {
    title: `🛡️ Score Scout ${totalScore}/100`,
    titleI18n: {
      es: `🛡️ Score Scout ${totalScore}/100`,
      en: `🛡️ Score Scout ${totalScore}/100`,
      pt: `🛡️ Score Scout ${totalScore}/100`,
      it: `🛡️ Score Scout ${totalScore}/100`,
    },
    body: bodyEs,
    bodyI18n: {
      es: bodyEs,
      en: bodyEn,
      pt: bodyPt,
      it: bodyIt,
    },
    visibleInCard: true,
  };
}

async function callGeminiApi(prompt: string, apiKey: string) {
  const models = ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-1.5-pro", "gemini-1.5-flash-latest"];
  let lastError: any = null;

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.0,
              responseMimeType: "application/json",
            },
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const rawJsonText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        return JSON.parse(rawJsonText.replace(/```json|```/g, "").trim());
      } else {
        const errText = await response.text();
        lastError = new Error(`Gemini (${model}): ${errText}`);
      }
    } catch (e: any) {
      lastError = e;
    }
  }

  throw lastError || new Error("No se pudo conectar con la API de Gemini.");
}

async function processWithGemini(
  extractedData: any,
  taxonomies: any,
  geminiApiKey: string
): Promise<ScrapedPublication> {
  const categoryTreeFormat = taxonomies.categoryTree.length
    ? taxonomies.categoryTree
        .map(
          (block: any) =>
            `=== BLOQUE: ${block.blockName} ===\n` +
            block.parentCategories
              .map(
                (cat: any) =>
                  `  - Opción / Categoría Padre: "${cat.name}"\n` +
                  (cat.subcategories.length
                    ? `    Subcategorías: ${cat.subcategories.map((s: string) => `"${s}"`).join(", ")}`
                    : `    Subcategorías: (ninguna)`)
              )
              .join("\n")
        )
        .join("\n\n")
    : "Sin categorías cargadas";

  const prompt = `
Eres el Lead AI Auditor y Clasificador Experto de Travelgrin. Travelgrin es una plataforma internacional abierta a TODO rubro de actividad y entidad:
- Universidades, Institutos, Colegios, Cursos y Centros Académicos.
- Obras Sociales, Hospitales, Clínicas, Sanatorios y Centros de Salud.
- Hoteles, Hostels, Cabañas, Apartamentos y Alojamientos Turísticos.
- Estudios Jurídicos, Abogados, Notarías, Gestorías y Visas Migratorias.
- Coworkings, Inmobiliarias, Bienes Raíces y Espacios de Trabajo.
- Empresas de Tecnología, Software, Consultoría y Marketing.
- Restaurantes, Bares, Cafeterías y Gastronomía.
- Gimnasios, Deportes, Centros de Fitness y Aventura.
- Voluntariados, ONGs y Centros de Ayuda Social.
- Comercios, Servicios Profesionales y Empresas de cualquier otro sector.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO HISTÓRICO / FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- URL DE GOOGLE MAPS DETECTADA: ${extractedData.detectedMapsUrl}` : ""}
- Texto Completo del Sitio: ${extractedData.textContent}

CATÁLOGO OFICIAL DE BLOQUES Y CATEGORÍAS EN LA BASE DE DATOS:
${categoryTreeFormat}

SECTOR DE QUIEN OFRECE (ACTIVIDADES DISPONIBLES EN BD):
${taxonomies.activities.map((a: string) => `"${a}"`).join(", ")}

QUIÉN LO OFRECE (TIPOS DE PERFIL DISPONIBLES EN BD):
${taxonomies.types.map((t: string) => `"${t}"`).join(", ")}

ACOMPAÑAMIENTO Y SOPORTE (MODALIDADES DISPONIBLES EN BD):
${taxonomies.modalities.map((m: string) => `"${m}"`).join(", ")}

REGLAS CRÍTICAS Y OBLIGATORIAS:

0. VERACIDAD Y EVIDENCIA:
- Usa SOLO la informacion presente en DATOS EXTRAIDOS DE LA WEB. No inventes sedes, precios, rankings, convenios, beneficios, idiomas, anios, ratings ni servicios que no aparezcan en el texto, meta descripcion, URL o enlaces detectados.
- Si un dato no esta visible, usa "A consultar", cadena vacia o una redaccion prudente como "confirmar con el oferente".
- La descripcion debe resumir la web analizada, no una categoria generica. No mezcles contenido de otros rubros.
- No generes Score Scout en extraDescriptions; el backend lo calcula con evidencia tecnica y de contacto.

1. IDENTIFICACIÓN PRECISA DEL RUBRO (ESTRICTAMENTE SEGÚN LA WEB ANALIZADA):
- Debes identificar el propósito PRINCIPAL del sitio web a partir de su título, encabezados y oferta principal:
  * Si es SALUD / OBRA SOCIAL / HOSPITAL / PREPAGA / CLÍNICA:
    - Describe 100% cobertura médica, prestaciones de salud, guardias de urgencia, centros asistenciales, internación, cirugías y turnos.
    - Actividad: ["Salud y asistencia social"].
    - Categorías: Opciones de salud del catálogo de BD.
    - NUNCA pongas contenido de universidades, carreras o estudiantes en una obra social o centro médico.
  * Si es UNIVERSIDAD / CENTRO EDUCATIVO / COLEGIO / CURSOS:
    - Describe 100% formación académica, carreras de grado, maestrías, posgrados, cursos, admisiones e investigación.
    - Actividad: ["Educación y formación"].
    - NUNCA pongas contenido médico ni clínico en una institución universitaria.
  * Si es HOTEL / HOSTEL / ALOJAMIENTO / TURISMO:
    - Describe habitaciones, estadías, amenities, desayuno, reservas turísticas y check-in.
    - Actividad: ["Hostelería, alojamiento y turismo"].
  * Si es ESTUDIO JURÍDICO / ABOGADOS / VISAS / NOTARÍA:
    - Describe asesoramiento legal, gestiones migratorias, representación judicial y trámites notariales.
    - Actividad: ["Servicios profesionales y técnicos"].
  * Si es OTRO RUBRO (Coworking, Inmobiliaria, Software, Restaurante, Gimnasio, Comercio, etc.):
    - Describe con total exactitud sus servicios o productos reales.

2. AÑO DE INICIO DE ACTIVIDAD ('providerStartYear'):
- Extrae o infiere el año real de creación/fundación de la entidad según su historia o madurez.

3. VALORACIÓN Y RESEÑAS ('providerRating' y 'providerReviewCount'):
- 'providerRating': Valoración realista (ej: "4.8" o "4.7").
- 'providerReviewCount': Cantidad estimada de opiniones (ej: "150", "280", "95").

4. DESCRIPCIÓN DEL OFERENTE ('providerInfoI18n'):
- 1 frase sintética y profesional resumiendo la entidad en es, en, pt, it.

5. DESCRIPCIÓN DE LA PUBLICACIÓN (ESTRUCTURA DE 4 PÁRRAFOS HTML CON ICONOS):
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> [Precio estimado, aranceles, tarifas o "A consultar"].</p>
<p>💡 <strong>Propuesta de valor:</strong> [Explicación detallada de los servicios o productos reales que este oferente brinda]. <strong>¿Para quién?:</strong> [Público objetivo]. <strong>Documentación requerida:</strong> [Requisitos reales según rubro]. <strong>Permanencia:</strong> [Modalidad temporal].</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> [Idiomas]. <em>Experiencia con extranjeros / clientes:</em> [Alcance y soporte]. <em>Diferencial vs. alternativas:</em> [Ventajas competitivas, prestigio o trayectoria].</p>
<p>⚠️ <strong>Exclusiones:</strong> [Aclaraciones, políticas de reserva/admisión, aranceles o condiciones].</p>

6. TRADUCCIÓN MULTILENGUAJE OBLIGATORIA (es, en, pt, it):
- titleI18n: Título en los 4 idiomas.
- descriptionI18n: Los 4 párrafos HTML traducidos en los 4 idiomas respetando los tags HTML y los iconos (💡, ⭐, ⚠️).
- providerInfoI18n: 1 frase en los 4 idiomas.

7. TAXONOMÍAS ASIGNADAS:
- 'category': Categoría principal más relevante del catálogo oficial.
- 'subcategory': Subcategoría específica más relevante del catálogo oficial.
- 'categorySelections': Lista de categorías seleccionadas del catálogo oficial.
- 'subcategorySelections': Lista de subcategorías seleccionadas del catálogo oficial.
- 'providerActivities': Lista de actividades seleccionadas de la lista de BD.
- 'providerTypes': Lista de tipos de perfil seleccionados de la lista de BD.
- 'providerModalities': Lista de modalidades seleccionadas de la lista de BD.

8. UBICACIÓN, PROVINCIAS Y SEDES MÚLTIPLES ('country', 'city', 'headquarterCountry', 'headquarterCity', 'locationAddress', 'headquarterLocations'):
- Cobertura Geográfica Prioritaria:
  * ARGENTINA: Detección exacta de todas las 23 provincias (Buenos Aires, Córdoba, Santa Fe, Mendoza, Salta, Tucumán, Río Negro, Neuquén, Jujuy, Misiones, San Juan, San Luis, Chubut, etc.) y CABA.
  * CHILE: Todas las regiones y comunas (Santiago, Valparaíso, Viña del Mar, Concepción, Antofagasta, La Serena, etc.).
  * BRASIL: Todos los estados y ciudades (São Paulo, Rio de Janeiro, Minas Gerais/Belo Horizonte, Rio Grande do Sul/Porto Alegre, Paraná/Curitiba, Santa Catarina/Florianópolis, Bahia/Salvador, etc.).
  * RESTO DE LATINOAMÉRICA Y EXPANSIÓN A EUROPA (España, Italia, Portugal, Francia, Alemania, Reino Unido, etc.).
- DETECCIÓN DE SEDES MÚLTIPLES ('headquarterLocations'):
  * Muchas instituciones u organizaciones tienen MÁS DE UNA SEDE, campus, facultad, hospital, sucursal o centro de atención (ejemplo: la UBA tiene facultades en diferentes puntos de Buenos Aires; OSEP tiene hospitales y sedes en Mendoza; redes hoteleras o de salud tienen múltiples sedes).
  * Debes listar en 'headquarterLocations' un arreglo con TODAS las sedes detectadas o conocidas del oferente.
  * Cada sede debe tener la forma:
    { "country": "País", "city": "Ciudad", "address": "Dirección exacta o nombre de la sede/facultad", "mapUrl": "https://www.google.com/maps/search/?api=1&query=..." }
  * La primera sede debe ser la sede principal y coincidir con 'city', 'country', 'headquarterCity', 'headquarterCountry' y 'locationAddress'.

Devuelve UN OBJETO JSON con las claves:
url, title, titleI18n, description, descriptionI18n, publisherName, providerInfoI18n, providerStartYear, providerRating, providerReviewCount, providerCommentsUrl, providerLogo, country, city, headquarterCountry, headquarterCity, locationAddress, headquarterLocations, currency, price, pricePeriod, languages, website, socialLinksDetailed, category, subcategory, categorySelections, subcategorySelections, providerActivities, providerTypes, providerModalities.

Responde ÚNICAMENTE con JSON estricto sin markdown adicional.
`;

  const parsed = await callGeminiApi(prompt, geminiApiKey);
  return formatPublicationResult(parsed, extractedData, taxonomies);
}

async function processWithOpenAI(
  extractedData: any,
  taxonomies: any,
  openaiApiKey: string
): Promise<ScrapedPublication> {
  const categoryTreeFormat = taxonomies.categoryTree.length
    ? taxonomies.categoryTree
        .map(
          (block: any) =>
            `=== BLOQUE: ${block.blockName} ===\n` +
            block.parentCategories
              .map(
                (cat: any) =>
                  `  - Categoría Padre: "${cat.name}"\n` +
                  (cat.subcategories.length
                    ? `    Subcategorías: ${cat.subcategories.map((s: string) => `"${s}"`).join(", ")}`
                    : `    Subcategorías: (ninguna)`)
              )
              .join("\n")
        )
        .join("\n\n")
    : "Sin categorías cargadas";

  const prompt = `
Analiza la web "${extractedData.url}" y clasifica con máxima precisión en la plataforma Travelgrin según su rubro REAL (Salud/Obras Sociales, Universidades/Educación, Abogados/Legal, Hoteles/Alojamiento, Inmobiliaria/Coworking, Restaurantes, Empresas de Tecnología, Comercios, etc.).

DATOS WEB EXTRAÍDOS:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- GOOGLE MAPS URL: ${extractedData.detectedMapsUrl}` : ""}
- Texto: ${extractedData.textContent}

CATÁLOGO OFICIAL DE LA BASE DE DATOS:
${categoryTreeFormat}
- Sector (Actividades): ${taxonomies.activities.join(", ")}
- Quién lo ofrece (Tipos): ${taxonomies.types.join(", ")}
- Modalidades: ${taxonomies.modalities.join(", ")}

REGLAS CRÍTICAS:
1. IDENTIFICACIÓN PRECISA DEL RUBRO (CERO MEZCLA DE SECTORES):
- Si es SALUD / OBRA SOCIAL / HOSPITAL: Describe 100% cobertura médica, centros asistenciales, especialidades y guardias. Actividad: ["Salud y asistencia social"].
- Si es UNIVERSIDAD / EDUCACIÓN: Describe 100% formación académica, carreras de grado, posgrados, maestrías, cursos e investigación. Actividad: ["Educación y formación"].
- Si es HOTEL / HOSTEL / TURISMO: Describe habitaciones, comodidades, reservas y hospedaje. Actividad: ["Hostelería, alojamiento y turismo"].
- Si es ESTUDIO JURÍDICO / VISAS: Describe asesoría legal, trámites migratorios y representación. Actividad: ["Servicios profesionales y técnicos"].
- Si es OTRO RUBRO: Mapea rigurosamente a las actividades, tipos y categorías de la BD que correspondan a su negocio real.

2. AÑO DE INICIO REAL ('providerStartYear'): Busca la fecha real de creación/fundación.
3. VALORACIÓN Y RESEÑAS: providerRating ("4.8"), providerReviewCount ("120").
4. DESCRIPCIÓN EN 4 PÁRRAFOS HTML (<p><strong>Vigencia:</strong> ...</p>, 💡 <strong>Propuesta de valor:</strong> ..., ⭐ <strong>Diferencial:</strong> ..., ⚠️ <strong>Exclusiones:</strong> ...). Traducida fielmente a es, en, pt, it.
5. UBICACIÓN, GOOGLE MAPS Y SEDES MÚLTIPLES:
- Argentina (23 provincias y CABA), Chile, Brasil, Latinoamérica y Europa.
- Detecta si la entidad tiene múltiples sedes (como facultades de la UBA o sedes de OSEP) y lista todas en 'headquarterLocations': [{ country, city, address, mapUrl }].
- 'locationAddress' y 'mapUrl' deben ser URLs válidas de búsqueda en Google Maps (https://www.google.com/maps/search/?api=1&query=...).
6. TÍTULOS Y DESCRIPCIÓN MULTILENGUAJE: titleI18n, descriptionI18n, providerInfoI18n en es, en, pt, it.

Genera un JSON con las claves:
url, title, titleI18n, description, descriptionI18n, publisherName, providerInfoI18n, providerStartYear, providerRating, providerReviewCount, providerCommentsUrl, providerLogo, country, city, headquarterCountry, headquarterCity, locationAddress, headquarterLocations, currency, price, pricePeriod, languages, website, socialLinksDetailed, category, subcategory, categorySelections, subcategorySelections, providerActivities, providerTypes, providerModalities.

Responde ÚNICAMENTE con JSON estricto.
`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${openaiApiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "Responde estrictamente en JSON." },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.0,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenAI API Error: ${errText}`);
  }

  const data = await response.json();
  const rawContent = data.choices?.[0]?.message?.content || "{}";
  const parsed = JSON.parse(rawContent);

  return formatPublicationResult(parsed, extractedData, taxonomies);
}

function createFallbackPublication(extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const allText = `${extractedData.url} ${extractedData.title} ${extractedData.description} ${extractedData.textContent}`.toLowerCase();
  const location = detectCityAndProvince(allText, extractedData.url);

  // Sector identification strictly prioritized:
  // 1. OSEP / Healthcare / Medical Insurance (Highest priority for health entities)
  const isOsep = /osep|obra social de empleados p[uú]blicos|osepmendoza/i.test(allText) || /osep/i.test(host);
  const isHealth = isOsep || /obra social|prepaga|hospital|cl[ií]nica|sanatorio|cobertura m[eé]dica|guardia m[eé]dica|asistencia m[eé]dica|atenci[oó]n m[eé]dica|prestadores m[eé]dicos|afiliados|centro m[eé]dico/i.test(allText);

  // 2. Universities / Higher Education / Academics (Checked BEFORE legal/services, since universities offer law/business courses)
  const isUba = /uba|universidad de buenos aires/i.test(allText) || /uba\.ar/i.test(host);
  const isSiglo21 = /siglo\s*21|21\.edu\.ar/i.test(allText) || /21\.edu\.ar/i.test(host);
  const isEdu = !isHealth && (/universidad|facultad|carreras de grado|posgrados|maestr[ií]as|doctorados|licenciatura|intercambio estudiantil|campus universitario|cbc\b|alumnos universitarios|instituto universitario|colegio universitario|educaci[oó]n superior|educacion superior|estudios universitarios|siglo\s*21/i.test(allText) || /\.edu\b|\.edu\.|\.uba\.ar|uba\.ar|21\.edu\.ar/i.test(host));

  // 3. Hotels / Hospitality / Tourism
  const isHotel = !isHealth && !isEdu && /(?:hotel|hostel|hospedaje|posada|resort|cabaña|habitaciones|alojamiento tur[ií]stico|hospedaje tur[ií]stico)\b/i.test(allText);

  // 4. Legal / Immigration / Law firms (Only for explicit law offices/immigration services)
  const isLegal = !isHealth && !isEdu && !isHotel && (/(?:estudio jur[ií]dico|estudio de abogados|bufete de abogados|asesor[ií]a jur[ií]dica migratoria|abogados asociados|notar[ií]a|escriban[ií]a|estudio notarial|tr[aá]mites migratorios y visas|tramitaci[oó]n de visas)\b/i.test(allText) || /abogad/i.test(host));

  // 5. Coworking / Real Estate
  const isCoworking = !isHealth && !isHotel && !isLegal && !isEdu && /(?:coworking|oficinas flexibles|alquiler de oficinas|salas de reuniones|bienes raices|inmobiliaria)\b/i.test(allText);

  // 6. Gastronomy
  const isGastronomy = !isHealth && !isHotel && !isLegal && !isEdu && !isCoworking && /(?:restaurante|restaurant|bar y rest|cafeteria|gastronomia|menu gourmet)\b/i.test(allText);

  // 7. Technology
  const isTech = !isHealth && !isHotel && !isLegal && !isEdu && !isCoworking && !isGastronomy && /(?:software factory|desarrollo de software|agencia de software|consultoria it|cloud computing|marketing digital)\b/i.test(allText);

  let titleClean = cleanTitleString(extractedData.title) || host;
  if (isOsep && !/osep/i.test(titleClean)) {
    titleClean = "OSEP - Obra Social de Empleados Públicos de Mendoza";
  } else if (isSiglo21 && !/siglo 21/i.test(titleClean)) {
    titleClean = "Universidad Siglo 21";
  } else if (isUba && !/uba|universidad de buenos aires/i.test(titleClean)) {
    titleClean = "UBA - Universidad de Buenos Aires";
  }

  let titleEs = titleClean;
  let titleEn = titleClean;
  let titlePt = titleClean;
  let titleIt = titleClean;

  let activityKeywords = ["servicios profesionales y técnicos"];
  let typeKeywords = ["institución privada", "profesional independiente"];
  let categoryKeywords: string[] = [];
  let subcategoryKeywords: string[] = [];
  let modalityKeywords = ["atención presencial", "atención online"];

  let descHtml = "";
  let descEn = "";
  let descPt = "";
  let descIt = "";
  let providerInfoEs = "";
  let providerInfoEn = "";
  let providerInfoPt = "";
  let providerInfoIt = "";
  let startYear = "2015";

  if (isOsep) {
    titleEs = "OSEP - Obra Social de Empleados Públicos de Mendoza";
    titleEn = "OSEP - Public Employees Medical Insurance of Mendoza";
    titlePt = "OSEP - Plano de Saúde dos Servidores Públicos de Mendoza";
    titleIt = "OSEP - Cassa di Assistenza Sanitaria Dipendenti Pubblici di Mendoza";

    categoryKeywords = ["salud y centros médicos", "salud y asistencia social", "cobertura médica"];
    subcategoryKeywords = ["atención médica y especialistas", "servicios de salud", "prestaciones médicas"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["organismo público"];
    modalityKeywords = ["atención presencial", "atención online"];
    startYear = "1952";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; portal oficial actualizado con servicios de salud 2025/2026 · <strong>Precio:</strong> A consultar / Planes de afiliación y aranceles institucionales.</p>
<p>💡 <strong>Propuesta de valor:</strong> Cobertura médica integral, cartilla de prestadores, guardias de urgencia 24hs, centros asistenciales propios y programas de prevención de la Obra Social de Empleados Públicos de Mendoza (OSEP). <strong>¿Para quién?:</strong> Empleados públicos, afiliados obligatorios y voluntarios, familias y beneficiarios en toda la provincia de Mendoza. <strong>Documentación requerida:</strong> DNI, bono de sueldo/comprobante de ingresos y formulario de afiliación según corresponda. <strong>Permanencia:</strong> Cobertura médica continua y asistencial.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia y cobertura territorial:</em> Red propia de hospitales y clínicas de alta complejidad en Mendoza (Hospital El Carmen, Hospital Pediátrico Alexander Fleming y sedes territoriales en Gran Mendoza, Valle de Uco, San Rafael, Este y Malargüe). <em>Diferencial vs. alternativas:</em> Máxima cobertura institucional, prevención primaria, internación y amplia red de prestadores en toda la provincia.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar períodos de carencia, aranceles diferenciales y requisitos específicos de afiliación voluntaria según la normativa oficial de OSEP Mendoza.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official portal updated with 2025/2026 healthcare services · <strong>Price:</strong> Upon request / Membership plans and institutional fees.</p>
<p>💡 <strong>Value Proposition:</strong> Comprehensive medical coverage, extensive healthcare provider network, 24/7 emergency care, dedicated hospitals, and preventive health programs from the Public Employees' Medical Insurance of Mendoza (OSEP). <strong>Target Audience:</strong> Public sector employees, mandatory and voluntary members, families, and beneficiaries throughout Mendoza province. <strong>Required Documents:</strong> National ID (DNI), proof of income/paystub, and official affiliation forms. <strong>Length of Stay:</strong> Continuous healthcare coverage.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Regional network:</em> Dedicated high-complexity hospitals and clinics across Mendoza (Hospital El Carmen, Fleming Pediatric Hospital, and regional health centers). <em>Differentiator vs. alternatives:</em> Comprehensive institutional medical backing, emergency response, and statewide healthcare coverage.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm waiting periods, copayments, and voluntary affiliation criteria according to OSEP regulations.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; portal oficial atualizado com serviços de saúde 2025/2026 · <strong>Preço:</strong> Sob consulta / Planos de afiliação e taxas institucionais.</p>
<p>💡 <strong>Proposta de valor:</strong> Cobertura médica integral, rede de prestadores, pronto-socorro 24h, hospitais próprios e programas de prevenção da OSEP Mendoza. <strong>Para quem?:</strong> Funcionários públicos, afiliados obrigatórios e voluntários, famílias e beneficiários em Mendoza. <strong>Documentação necessária:</strong> RG/DNI, comprovante de renda e formulários oficiais de afiliação. <strong>Permanência:</strong> Cobertura médica contínua.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência regional:</em> Rede própria de hospitais de alta complexidade em Mendoza (Hospital El Carmen, Fleming e sedes regionais). <em>Diferencial vs. alternativas:</em> Ampla cobertura institucional e rede médica integrada em toda a província.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar carências e requisitos conforme os regulamentos da OSEP.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; portale ufficiale aggiornato con servizi sanitari 2025/2026 · <strong>Prezzo:</strong> Su richiesta / Piani di iscrizione e tariffe istituzionali.</p>
<p>💡 <strong>Proposta di valore:</strong> Copertura medica completa, pronto soccorso 24/7, ospedali dedicati e programmi di prevenzione dell'Ente OSEP Mendoza. <strong>Per chi?:</strong> Dipendenti pubblici, iscritti e famiglie a Mendoza. <strong>Documentazione richiesta:</strong> Documento d'identità, busta paga e moduli di iscrizione. <strong>Permanenza:</strong> Copertura sanitaria continua.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza nella regione:</em> Rete propria di ospedali ad alta complessità a Mendoza (Hospital El Carmen, Fleming). <em>Differenziale vs. alternative:</em> Massima copertura istituzionale e rete di assistenza capillare.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare periodi di carenza e requisiti di iscrizione secondo le normative OSEP.</p>
`;
    providerInfoEs = `Obra Social estatal y prestadora de servicios integrales de salud en Mendoza.`;
    providerInfoEn = `State public healthcare institution and health service provider in Mendoza.`;
    providerInfoPt = `Plano de saúde público estadual e prestador de serviços em Mendoza.`;
    providerInfoIt = `Ente pubblico di assistenza sanitaria a Mendoza.`;
  } else if (isHealth) {
    categoryKeywords = ["salud y centros médicos", "salud y asistencia social", "cobertura médica"];
    subcategoryKeywords = ["atención médica y especialistas", "servicios de salud", "prestaciones médicas"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["institución privada", "organismo público"];
    modalityKeywords = ["atención presencial", "atención online"];
    startYear = extractedData.detectedFoundingYear || "1985";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; centro médico actualizado con servicios 2025/2026 · <strong>Precio:</strong> A consultar / Aranceles de consulta y prácticas.</p>
<p>💡 <strong>Propuesta de valor:</strong> Centro de salud y atención médica que brinda consultas especializadas, estudios de diagnóstico, guardias de urgencia y tratamientos clínicos en ${location.city}. <strong>¿Para quién?:</strong> Pacientes locales, extranjeros, familias y viajeros con cobertura o particulares. <strong>Documentación requerida:</strong> DNI o pasaporte, credencial de cobertura médica o seguro si aplica. <strong>Permanencia:</strong> Atención ambulatoria o según necesidad clínica.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con pacientes:</em> Atención médica integral a visitantes y convenios asistenciales. <em>Diferencial vs. alternativas:</em> Equipamiento de diagnóstico moderno, profesionales calificados y atención ágil.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar cobertura de obras sociales/prepagas y aranceles para prácticas de alta complejidad.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; medical center updated for 2025/2026 · <strong>Price:</strong> Upon request / Consultation fees.</p>
<p>💡 <strong>Value Proposition:</strong> Healthcare center offering specialized consultations, diagnostic testing, emergency care, and clinical treatments in ${location.city}. <strong>Target Audience:</strong> Local and international patients, families, and travelers. <strong>Required Documents:</strong> ID or passport, health insurance card if applicable. <strong>Length of Stay:</strong> Outpatient consultation or clinical necessity.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Patient care:</em> Comprehensive care for international travelers and local residents. <em>Differentiator vs. alternatives:</em> Modern diagnostic equipment and experienced medical staff.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm specific health plan coverage and private practice fees.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; centro médico atualizado para 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> Centro de saúde e atendimento médico que oferece consultas especializadas, exames e pronto atendimento em ${location.city}. <strong>Para quem?:</strong> Pacientes locais e internacionais, famílias e viajantes. <strong>Documentação necessária:</strong> RG ou passaporte, plano de saúde se aplicável. <strong>Permanência:</strong> Atendimento ambulatorial conforme necessidade.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com pacientes:</em> Atendimento a viajantes internacionais. <em>Diferencial vs. alternativas:</em> Equipamentos modernos e equipe médica qualificada.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar cobertura de planos de saúde e tarifas particulares.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; centro medico aggiornato 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta de valor:</strong> Centro sanitario e assistenza medica che offre visite specialistiche, diagnostica e trattamenti a ${location.city}. <strong>Per chi?:</strong> Pazienti locali e internazionali, famiglie e viaggiatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto, assicurazione se applicabile. <strong>Permanenza:</strong> Assistenza ambulatoriale secondo necessità.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza con pazienti:</em> Assistenza medica per viaggiatori internazionali. <em>Differenziale vs. alternative:</em> Attrezzature moderne e personale esperto.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare la copertura assicurativa e le tariffe private.</p>
`;
    providerInfoEs = `Centro de salud y prestador de servicios médicos en ${location.city}.`;
    providerInfoEn = `Healthcare center and medical service provider in ${location.city}.`;
    providerInfoPt = `Centro de saúde e prestador de serviços médicos em ${location.city}.`;
    providerInfoIt = `Centro sanitario e fornitore di servicios medici a ${location.city}.`;
  } else if (isEdu) {
    activityKeywords = ["educación y formación", "educacion", "formación"];
    typeKeywords = /uba|nacional|publica|pública|estatal/i.test(allText) ? ["organismo público"] : ["institución privada"];
    categoryKeywords = ["educación y centros de estudios", "educación", "estudios universitarios", "grado", "carrera", "curso o formación", "estudiante"];
    subcategoryKeywords = ["estudios universitarios", "cursos y capacitaciones", "programas de intercambio", "grado y posgrado", "idiomas"];
    modalityKeywords = ["atención presencial", "atención online", "modalidad híbrida"];
    startYear = isSiglo21 ? "1995" : (/uba/i.test(allText) ? "1821" : (extractedData.detectedFoundingYear || "1990"));
    titleEn = titleClean.replace(/universidad/i, "University").replace(/facultad de derecho/i, "School of Law");
    titlePt = titleClean.replace(/universidad/i, "Universidade").replace(/facultad de derecho/i, "Faculdade de Direito");
    titleIt = titleClean.replace(/universidad/i, "Università").replace(/facultad de derecho/i, "Facoltà di Giurisprudenza");

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio institucional actualizado con programas 2025/2026 · <strong>Precio:</strong> A consultar / Aranceles según programa o grado universitario.</p>
<p>💡 <strong>Propuesta de valor:</strong> Institución universitaria y académica de nivel superior que ofrece carreras de grado, posgrados, maestrías, doctorados, diplomaturas, cursos de extensión e investigación en ${location.city}. <strong>¿Para quién?:</strong> Estudiantes locales e internacionales, egresados, profesionales e investigadores que buscan formación académica de calidad. <strong>Documentación requerida:</strong> DNI o pasaporte, título secundario/universitario legalizado y trámites de admisión según corresponda. <strong>Permanencia:</strong> Ciclos académicos semestrales, anuales o carreras de grado completo presenciales y a distancia.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con estudiantes internacionales:</em> Plataforma académica de vanguardia, campus moderno, programas de intercambio y convenios internacionales. <em>Diferencial vs. alternativas:</em> Alto prestigio académico, excelencia docente e inserción profesional de sus graduados.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar cronogramas oficiales de inscripción, fechas límite de admisión y aranceles según la modalidad elegida.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; institutional portal updated with 2025/2026 programs · <strong>Price:</strong> Upon request / Academic fees according to degree program.</p>
<p>💡 <strong>Value Proposition:</strong> Higher education and academic institution offering undergraduate degrees, master's programs, doctorates, diplomas, extension courses, and scientific research in ${location.city}. <strong>Target Audience:</strong> Local and international students, graduates, professionals, and researchers seeking top-tier academic training. <strong>Required Documents:</strong> ID or passport, legalized high school or university diploma, and academic credentials. <strong>Length of Stay:</strong> Semester, annual, or full-degree academic cycles.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International student support:</em> Modern virtual campus, student exchange programs, and professional networking agreements. <em>Differentiator vs. alternatives:</em> Recognized academic excellence, renowned faculty, and high graduate employability.</p>
<p>⚠️ <strong>Exclusions:</strong> Check official enrollment deadlines, admission calendars, and specific fees for each study track.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; portal institucional atualizado com programas 2025/2026 · <strong>Preço:</strong> Sob consulta / Tarifas acadêmicas conforme o curso.</p>
<p>💡 <strong>Proposta de valor:</strong> Instituição de ensino superior e pesquisa acadêmica que oferece cursos de graduação, pós-graduação, mestrados, doutorados, cursos de extensão e programas científicos em ${location.city}. <strong>Para quem?:</strong> Estudantes locais e internacionais, graduados, profissionais e pesquisadores. <strong>Documentação necessária:</strong> RG ou passaporte, histórico escolar legalizado e requisitos de admissão. <strong>Permanência:</strong> Ciclos semestrais, anuais ou curso de graduação completo.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com estudantes:</em> Campus moderno, plataforma online e convênios internacionais. <em>Diferencial vs. alternativas:</em> Alto prestígio acadêmico e corpo docente qualificado.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar prazos oficiais de inscrição, calendários de matrícula e taxas acadêmicas.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; portale istituzionale aggiornato con programmi 2025/2026 · <strong>Prezzo:</strong> Su richiesta / Tasse universitarie in base al programma.</p>
<p>💡 <strong>Proposta di valore:</strong> Istituto di istruzione superiore e ricerca accademica che offre corsi di laurea, master, dottorati, corsi di formazione e programmi scientifici a ${location.city}. <strong>Per chi?:</strong> Studenti locali e internazionali, laureati, professionisti e ricercatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto, diploma legalizzato e requisiti di ammissione. <strong>Permanenza:</strong> Cicli semestrali, annuali o corso di laurea completo.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Supporto per studenti:</em> Campus moderno, piattaforma digitale e accordi accademici. <em>Differenziale vs. alternative:</em> Prestigio accademico e corpo docente di eccellenza.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare le scadenze ufficiali di iscrizione e le tariffe specifiche.</p>
`;
    providerInfoEs = `Institución de educación superior, formación académica e investigación en ${location.city}.`;
    providerInfoEn = `Higher education institution, academic training and research in ${location.city}.`;
    providerInfoPt = `Instituição de ensino superior, formação acadêmica e pesquisa em ${location.city}.`;
    providerInfoIt = `Istituzione di istruzione superiore, formazione accademica e ricerca a ${location.city}.`;
  } else if (isHotel) {
    activityKeywords = ["hostelería, alojamiento y turismo", "alojamiento", "turismo"];
    typeKeywords = ["institución privada", "empresa"];
    categoryKeywords = ["alojamiento", "hostelería, alojamiento y turismo", "hotelería y turismo", "turismo"];
    subcategoryKeywords = ["hoteles y hostels", "alojamiento temporal", "hospedaje"];
    modalityKeywords = ["atención presencial"];
    startYear = extractedData.detectedFoundingYear || "2012";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio oficial actualizado con tarifas y disponibilidad 2025/2026 · <strong>Precio:</strong> Según habitación y temporada.</p>
<p>💡 <strong>Propuesta de valor:</strong> Servicios de hospedaje, estadía confortable, habitaciones equipadas, desayuno y atención turística personalizada en ${location.city}. <strong>¿Para quién?:</strong> Viajeros, turistas, parejas, familias, estudiantes y nómadas digitales. <strong>Documentación requerida:</strong> DNI o pasaporte vigente y comprobante de reserva. <strong>Permanencia:</strong> Por noche, estadías semanales o estancias prolongadas.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con viajeros:</em> Asistencia al huésped, recomendaciones de la ciudad y recepción ágil. <em>Diferencial vs. alternativas:</em> Ubicación privilegiada, confort, limpieza y atención cálida.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar políticas de cancelación, horarios de check-in / check-out y cargos adicionales por servicios especiales.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official website updated with 2025/2026 rates and availability · <strong>Price:</strong> Depending on room and season.</p>
<p>💡 <strong>Value Proposition:</strong> Hospitality services, comfortable accommodation, fully equipped rooms, breakfast, and personalized guest assistance in ${location.city}. <strong>Target Audience:</strong> Travelers, tourists, couples, families, students, and digital nomads. <strong>Required Documents:</strong> Valid ID or passport and booking confirmation. <strong>Length of Stay:</strong> Nightly, weekly, or extended stays.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Traveler support:</em> Dedicated guest assistance, city recommendations, and smooth check-in. <em>Differentiator vs. alternatives:</em> Prime location, comfort, cleanliness, and warm hospitality.</p>
<p>⚠️ <strong>Exclusions:</strong> Check cancellation policies, check-in / check-out times, and additional service fees.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site oficial atualizado com tarifas 2025/2026 · <strong>Preço:</strong> Conforme quarto e temporada.</p>
<p>💡 <strong>Proposta de valor:</strong> Hospedagem, estadia confortável, quartos equipados, café da manhã e atendimento turístico personalizado em ${location.city}. <strong>Para quem?:</strong> Viajantes, turistas, casais, famílias, estudantes e nômades digitais. <strong>Documentação necessária:</strong> RG ou passaporte válido e comprovante de reserva. <strong>Permanência:</strong> Diária, semanal ou longa permanência.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com viajantes:</em> Suporte ao hóspede e dicas locais. <em>Diferencial vs. alternativas:</em> Excelente localização e conforto.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar políticas de cancelamento e horários de check-in/check-out.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito ufficiale aggiornato con tariffe 2025/2026 · <strong>Prezzo:</strong> In base alla camera e stagione.</p>
<p>💡 <strong>Proposta di valore:</strong> Servizi di ospitalità, soggiorno confortevole, camere attrezzate, colazione e assistenza turistica personalizzata a ${location.city}. <strong>Per chi?:</strong> Viaggiatori, turisti, coppie, famiglie e nomadi digitali. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto valido e conferma di prenotazione. <strong>Permanenza:</strong> Giornaliera, settimanale o prolungata.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza viaggiatori:</em> Assistenza continua e consigli utili. <em>Differenziale vs. alternative:</em> Posizione eccellente e massimo comfort.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare le politiche di cancellazione e gli orari di check-in/check-out.</p>
`;
    providerInfoEs = `Establecimiento de alojamiento y servicios de hostelería en ${location.city}.`;
    providerInfoEn = `Hospitality and accommodation provider in ${location.city}.`;
    providerInfoPt = `Estabelecimento de hospedagem e hotelaria em ${location.city}.`;
    providerInfoIt = `Struttura ricettiva e fornitore di ospitalità a ${location.city}.`;
  } else if (isLegal) {
    activityKeywords = ["servicios profesionales y técnicos", "legal", "abogacía"];
    typeKeywords = ["profesional independiente", "institución privada"];
    categoryKeywords = ["gestiones migratorias y visas", "gestiones migratorias y Visas", "servicios profesionales", "servicio especializado"];
    subcategoryKeywords = ["asesoría legal migratoria", "documentación y traducciones", "residencia y ciudadanía", "asesoría fiscal y aduanera"];
    modalityKeywords = ["atención presencial", "atención online"];
    startYear = extractedData.detectedFoundingYear || "2008";
    titleEn = titleClean.replace(/estudio jurídico/i, "Law Firm").replace(/abogados/i, "Attorneys at Law");
    titlePt = titleClean.replace(/estudio jurídico/i, "Escritório de Advocacia").replace(/abogados/i, "Advogados");
    titleIt = titleClean.replace(/estudio jurídico/i, "Studio Legale").replace(/abogados/i, "Avvocati");

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> Servicios profesionales de asesoramiento y representación legal, corporativa y migratoria en ${location.city}. <strong>¿Para quién?:</strong> Personas particulares, empresas, profesionales, inversores y extranjeros. <strong>Documentación requerida:</strong> DNI, pasaporte o antecedentes según el trámite o consulta. <strong>Permanencia:</strong> Temporal o permanente según el proceso.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con extranjeros:</em> Asesoramiento integral a clientes internacionales, trámites corporativos y migratorios. <em>Diferencial vs. alternativas:</em> Atención personalizada, confidencialidad y seguimiento exhaustivo.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar alcance de honorarios profesionales, aranceles administrativos y plazos judiciales o notariales antes de contratar.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; website updated with 2025/2026 content · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> Professional legal advisory, corporate consulting, and immigration representation in ${location.city}. <strong>Target Audience:</strong> Individuals, corporations, professionals, investors, and foreign citizens. <strong>Required Documents:</strong> ID, passport, or official background records depending on procedure. <strong>Length of Stay:</strong> Temporary or permanent depending on process.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International experience:</em> Comprehensive advice for international clients, corporate and visa paperwork. <em>Differentiator vs. alternatives:</em> Personalized attention, confidentiality, and thorough legal follow-up.</p>
<p>⚠️ <strong>Exclusions:</strong> Consult scope of legal fees, official administrative taxes, and judicial timelines prior to hiring.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site atualizado com conteúdos 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> Serviços profissionais de assessoria e representação jurídica, societária e migratória em ${location.city}. <strong>Para quem?:</strong> Pessoas físicas, empresas, profissionais, investidores e estrangeiros. <strong>Documentação necessária:</strong> RG, passaporte ou histórico conforme o processo. <strong>Permanência:</strong> Temporária ou permanente dependendo do processo.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com estrangeiros:</em> Assessoria integral a clientes internacionais e vistos. <em>Diferencial vs. alternativas:</em> Atendimento personalizado e confidencialidade.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar honorários e taxas antes da contratação.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito aggiornato con contenuti 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta di valor:</strong> Servizi professionali di consulenza e rappresentanza legale, societaria e migratoria a ${location.city}. <strong>Per chi?:</strong> Privati, aziende, professionisti, investitori e stranieri. <strong>Documentazione richiesta:</strong> Carta d'identità, passaporto o storico a seconda della pratica. <strong>Permanenza:</strong> Temporanea o permanente a seconda della procedura.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza con stranieri:</em> Assistenza completa per clienti internazionali. <em>Differenziale vs. alternative:</em> Assistenza personalizzata e massima riservatezza.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare onorari e costi amministrativi prima del contratto.</p>
`;
    providerInfoEs = `Estudio jurídico y prestador de servicios profesionales en ${location.city}.`;
    providerInfoEn = `Law firm and professional legal service provider in ${location.city}.`;
    providerInfoPt = `Escritório de advocacia e serviços jurídicos em ${location.city}.`;
    providerInfoIt = `Studio legale e fornitore di servicios professionali a ${location.city}.`;
  } else {
    const cleanDesc = extractedData.description ? decodeHtmlEntities(extractedData.description).slice(0, 180) : `Servicios integrales y atención profesional en ${location.city}.`;
    activityKeywords = ["servicios profesionales y técnicos", "comercio", "emprendimientos y negocios"];
    typeKeywords = ["institución privada", "empresa", "profesional independiente"];
    categoryKeywords = ["emprendimientos y negocios", "servicio especializado", "servicios profesionales"];
    subcategoryKeywords = ["servicio especializado", "consultoría"];
    modalityKeywords = ["atención presencial", "atención online"];
    startYear = extractedData.detectedFoundingYear || "2015";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio oficial actualizado 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> ${cleanDesc} Prestación de servicios con soporte y atención personalizada en ${location.city}. <strong>¿Para quién?:</strong> Clientes particulares, empresas, profesionales y visitantes. <strong>Documentación requerida:</strong> DNI o pasaporte y requerimientos del servicio. <strong>Permanencia:</strong> Según la modalidad del servicio contratado.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con clientes:</em> Atención especializada, asesoramiento continuo y seguimiento. <em>Diferencial vs. alternativas:</em> Compromiso, calidad en el servicio y respuesta ágil.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar alcances, presupuestos y condiciones particulares del servicio antes de contratar.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> ${cleanDesc} Comprehensive professional services and personalized support in ${location.city}. <strong>Target Audience:</strong> Individuals, businesses, professionals, and visitors. <strong>Required Documents:</strong> Valid ID or passport. <strong>Length of Stay:</strong> According to service agreement.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Client experience:</em> Specialized care, continuous support, and follow-up. <em>Differentiator vs. alternatives:</em> Quality, commitment, and prompt response.</p>
<p>⚠️ <strong>Exclusions:</strong> Consult specific service scopes, quotes, and terms prior to hiring.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site oficial atualizado 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> ${cleanDesc} Prestação de serviços com atendimento personalizado em ${location.city}. <strong>Para quem?:</strong> Clientes particulares, empresas, profissionais e visitantes. <strong>Documentação necessária:</strong> RG ou passaporte. <strong>Permanência:</strong> Conforme o serviço contratado.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência:</em> Atendimento ágil e suporte contínuo. <em>Diferencial vs. alternativas:</em> Qualidade e compromisso.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar condições específicas e orçamentos antes da contratação.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito ufficiale aggiornato 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta de valor:</strong> ${cleanDesc} Servizi professionali e assistenza personalizzata a ${location.city}. <strong>Per chi?:</strong> Privati, aziende, professionisti e visitatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto. <strong>Permanenza:</strong> In base al servizio richiesto.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza:</em> Assistenza dedicata e risposta tempestiva. <em>Differenziale vs. alternative:</em> Qualità e affidabilità.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare preventivi e condiciones prima del contratto.</p>
`;
    providerInfoEs = `Prestador de servicios profesionales en ${location.city}.`;
    providerInfoEn = `Professional service provider in ${location.city}.`;
    providerInfoPt = `Prestador de serviços profissionais em ${location.city}.`;
    providerInfoIt = `Fornitore di servicios professionali a ${location.city}.`;
  }

  const validCats: string[] = taxonomies?.categories || [];
  const validSubcats: string[] = taxonomies?.subcategories || [];
  const validActs: string[] = taxonomies?.activities || [];
  const validTypes: string[] = taxonomies?.types || [];
  const validMods: string[] = taxonomies?.modalities || [];

  const matchedCats = mapToCanonicalTaxonomy(categoryKeywords, validCats, categoryKeywords);
  const matchedSubcats = mapToCanonicalTaxonomy(subcategoryKeywords, validSubcats, subcategoryKeywords);
  const matchedTypes = mapToCanonicalTaxonomy(typeKeywords, validTypes, typeKeywords);
  const matchedActs = mapToCanonicalTaxonomy(activityKeywords, validActs, activityKeywords);
  const matchedMods = mapToCanonicalTaxonomy(modalityKeywords, validMods, modalityKeywords);

  const chosenCat =
    matchedCats[0] ||
    (isOsep || isHealth
      ? validCats.find((c) => /salud|m[eé]dic|bienestar|asistencia/i.test(c)) || "Salud y Centros Médicos"
      : isEdu
      ? validCats.find((c) => /educaci|estudio|universidad|formaci/i.test(c)) || "Educación y Centros de Estudios"
      : isLegal
      ? validCats.find((c) => /gesti|visa|migra|legal|profesional|derecho/i.test(c)) || "Gestiones migratorias y Visas"
      : isHotel
      ? validCats.find((c) => /alojamiento|hotel|turismo|hospedaje/i.test(c)) || "Alojamiento"
      : validCats.find((c) => /emprend|negocio|servicio/i.test(c)) || validCats[0] || "Emprendimientos y Negocios");

  const chosenSubcat =
    matchedSubcats[0] ||
    (isOsep || isHealth
      ? validSubcats.find((s) => /m[eé]dic|atenci[oó]n|especialista|salud|prestaci/i.test(s)) || "Atención médica y especialistas"
      : isEdu
      ? validSubcats.find((s) => /universitari|grado|carrera|posgrado|intercambio|curso/i.test(s)) || "Estudios universitarios"
      : isLegal
      ? validSubcats.find((s) => /legal|migratori|documentaci|residencia/i.test(s)) || "Asesoría legal migratoria"
      : isHotel
      ? validSubcats.find((s) => /hotel|hostel|temporal|hospedaje/i.test(s)) || "Hoteles y hostels"
      : validSubcats[0] || "");

  const scoreBlock = buildScoreScoutBlock(titleClean, chosenCat, startYear, "4.8", allText);
  const headquarterLocations = resolveHeadquarterLocations(
    undefined,
    titleClean,
    titleClean,
    location.city,
    location.country,
    extractedData.detectedMapsUrl,
    allText
  );
  const primaryHq = headquarterLocations[0] || {
    country: location.country,
    city: location.city,
    mapUrl: buildGoogleMapsUrl(`${titleClean}, ${location.city}, ${location.country}`),
  };
  const groundedFallbackDescription = buildGroundedDescriptions(
    extractedData,
    titleEs,
    titleClean,
    primaryHq.city || location.city,
    primaryHq.country || location.country,
    "A consultar",
    "Consultar con el oferente"
  );
  const detectedRating = extractRatingFromText(allText);
  const detectedReviewCount = extractReviewCountFromText(allText);

  return {
    url: extractedData.url,
    title: titleEs,
    titleI18n: { es: titleEs, en: titleEn, pt: titlePt, it: titleIt },
    description: groundedFallbackDescription.es,
    descriptionI18n: groundedFallbackDescription,
    extraDescriptions: [scoreBlock],
    publisherName: titleClean,
    providerInfoI18n: {
      es: providerInfoEs,
      en: providerInfoEn,
      pt: providerInfoPt,
      it: providerInfoIt,
    },
    providerStartYear: startYear,
    providerRating: detectedRating,
    providerReviewCount: detectedReviewCount,
    providerCommentsUrl: extractedData.url,
    providerLogo: (isValidLogoUrl(extractedData.detectedLogo) ? extractedData.detectedLogo : "") || resolveOfficialLogo(extractedData.htmlContent || "", extractedData.url, []),
    country: primaryHq.country || location.country,
    city: primaryHq.city || location.city,
    headquarterCountry: primaryHq.country || location.country,
    headquarterCity: primaryHq.city || location.city,
    locationAddress: primaryHq.mapUrl,
    headquarterLocations,
    currency: "USD",
    price: "Precio a convenir",
    pricePeriod: "",
    languages: "Español, Inglés",
    website: extractedData.url,
    socialLinksDetailed: extractedData.socialLinksExtracted || [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }],
    images: extractedData.images || [],
    category: chosenCat,
    subcategory: chosenSubcat,
    categorySelections: matchedCats.length ? matchedCats : [chosenCat],
    subcategorySelections: matchedSubcats.length ? matchedSubcats : (chosenSubcat ? [chosenSubcat] : []),
    providerActivities: matchedActs.length ? matchedActs : (isOsep || isHealth ? ["Salud y asistencia social"] : isEdu ? ["Educación y formación"] : ["Servicios profesionales y técnicos"]),
    providerTypes: matchedTypes.length ? matchedTypes : (isOsep || (isEdu && /uba|nacional|publica|pública|estatal/i.test(allText)) ? ["Organismo público"] : ["Institución privada"]),
    providerModalities: matchedMods.length ? matchedMods : ["Atención presencial", "Atención online"],
  };
}

function formatPublicationResult(parsed: any, extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const rawTitle = parsed.title || extractedData.title || `Publicación de ${host}`;
  const title = cleanTitleString(rawTitle);
  let desc = parsed.description || `<p>${extractedData.description || "Sin descripción"}</p>`;

  const socialLinks = Array.isArray(parsed.socialLinksDetailed) && parsed.socialLinksDetailed.length
    ? parsed.socialLinksDetailed
    : (extractedData.socialLinksExtracted || [{ kind: "web", label: "Página oficial", url: extractedData.url }]);

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const rawCatSelections = Array.isArray(parsed.categorySelections) && parsed.categorySelections.length
    ? parsed.categorySelections
    : (parsed.category ? [parsed.category] : []);
  const rawSubcatSelections = Array.isArray(parsed.subcategorySelections) && parsed.subcategorySelections.length
    ? parsed.subcategorySelections
    : (parsed.subcategory ? [parsed.subcategory] : []);

  let matchedCatSelections = mapToCanonicalTaxonomy(rawCatSelections, validCats);
  let matchedSubcatSelections = mapToCanonicalTaxonomy(rawSubcatSelections, validSubcats);
  let matchedActivities = mapToCanonicalTaxonomy(parsed.providerActivities || [], validActs);
  let matchedTypes = mapToCanonicalTaxonomy(parsed.providerTypes || [], validTypes);
  let matchedModalities = mapToCanonicalTaxonomy(parsed.providerModalities || [], validMods);

  const startYear = String(parsed.providerStartYear || extractedData.detectedFoundingYear || "2015").trim();

  const allText = `${extractedData.url} ${title} ${desc} ${extractedData.textContent}`.toLowerCase();
  const detectedLoc = detectCityAndProvince(allText, extractedData.url);

  const city = parsed.city && parsed.city !== "Buenos Aires" ? parsed.city : (detectedLoc.city || parsed.city || "Buenos Aires");
  const country = parsed.country || detectedLoc.country || "Argentina";
  const publisherName = cleanTitleString(parsed.publisherName || title || host);

  let initialMapsUrl = String(parsed.locationAddress || extractedData.detectedMapsUrl || "").trim();
  if (!initialMapsUrl && city && country && publisherName) {
    initialMapsUrl = buildGoogleMapsUrl(`${publisherName}, ${city}, ${country}`);
  }

  const headquarterLocations = resolveHeadquarterLocations(
    parsed.headquarterLocations,
    title,
    publisherName,
    city,
    country,
    initialMapsUrl,
    allText
  );

  const primaryHq = headquarterLocations[0] || {
    country,
    city,
    mapUrl: initialMapsUrl,
  };

  // =========================================================================
  // SECTOR PURITY GUARDRAILS (CRITICAL: ZERO CROSS-SECTOR CONTAMINATION)
  // =========================================================================
  const isOsepTarget = /osep|obra social de empleados p[uú]blicos|osepmendoza/i.test(`${title} ${host} ${extractedData.textContent}`);
  const isHealthTarget = isOsepTarget || /obra social|prepaga|hospital|cl[ií]nica|sanatorio|cobertura m[eé]dica|guardia m[eé]dica|asistencia m[eé]dica|centro m[eé]dico|salud/i.test(`${title} ${host} ${extractedData.textContent}`);
  const isEduTarget = !isHealthTarget && (/uba\b|universidad|facultad|carreras de grado|posgrados|licenciatura|intercambio estudiantil|campus universitario|siglo\s*21/i.test(`${title} ${host} ${extractedData.textContent}`) || /\.edu\b|\.edu\.|\.uba\.ar|uba\.ar|21\.edu\.ar/i.test(host));

  // Category fallback if empty
  if (!matchedCatSelections.length) {
    if (isHealthTarget) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Salud y Centros Médicos", "Salud"], validCats, ["Salud y Centros Médicos"]);
      if (!matchedSubcatSelections.length) matchedSubcatSelections = mapToCanonicalTaxonomy(["Atención médica y especialistas", "Servicios de salud"], validSubcats);
    } else if (isEduTarget) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Educación y Centros de Estudios", "Educación"], validCats, ["Educación y Centros de Estudios"]);
      if (!matchedSubcatSelections.length) matchedSubcatSelections = mapToCanonicalTaxonomy(["Estudios universitarios", "Cursos y capacitaciones"], validSubcats);
    } else if (/visa|migra|abogad|legal|jur[ií]dic/i.test(allText)) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Gestiones migratorias y Visas", "Visas"], validCats, ["Gestiones migratorias y Visas"]);
    } else if (/hotel|hostel|alojamiento|turismo/i.test(allText)) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Emprendimientos y Negocios", "Servicios"], validCats, ["Emprendimientos y Negocios"]);
    } else if (/voluntari/i.test(allText)) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Voluntariados y Centros de Ayuda"], validCats, ["Voluntariados y Centros de Ayuda"]);
    } else if (/empleo|trabajo/i.test(allText)) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Empleos Temporales"], validCats, ["Empleos Temporales"]);
    } else if (/deporte|fitness|gimnasio/i.test(allText)) {
      matchedCatSelections = mapToCanonicalTaxonomy(["Deportes y Entrenamientos"], validCats, ["Deportes y Entrenamientos"]);
    }
  }

  if (!matchedCatSelections.length && validCats.length > 0) {
    matchedCatSelections = [validCats[0]];
  }

  if (!matchedActivities.length) {
    if (isHealthTarget) matchedActivities = ["Salud y asistencia social"];
    else if (isEduTarget) matchedActivities = ["Educación y formación"];
    else if (/hotel|hostel|turismo/i.test(allText)) matchedActivities = ["Hostelería, alojamiento y turismo"];
    else matchedActivities = ["Servicios profesionales y técnicos"];
  }

  if (!matchedTypes.length) {
    matchedTypes = isOsepTarget || /uba|nacional|publica|pública|estatal/i.test(allText) ? ["Organismo público"] : ["Institución privada"];
  }

  if (!matchedModalities.length) {
    matchedModalities = ["Atención presencial", "Atención online"];
  }

  const rawDescI18n = parsed.descriptionI18n || {};
  let finalDescEs = rawDescI18n.es || desc;
  let finalDescEn = rawDescI18n.en || desc;
  let finalDescPt = rawDescI18n.pt || desc;
  let finalDescIt = rawDescI18n.it || desc;

  let providerInfoI18n = parsed.providerInfoI18n || {
    es: `Institución y prestador de servicios en ${primaryHq.city}.`,
    en: `Institution and service provider in ${primaryHq.city}.`,
    pt: `Instituição e provedor de serviços em ${primaryHq.city}.`,
    it: `Istituzione e fornitore di servizi a ${primaryHq.city}.`,
  };

  const groundedDescriptionI18n = buildGroundedDescriptions(
    extractedData,
    title,
    publisherName,
    primaryHq.city || city,
    primaryHq.country || country,
    String(parsed.price || ""),
    String(parsed.languages || "")
  );
  finalDescEs = groundedDescriptionI18n.es;
  finalDescEn = groundedDescriptionI18n.en;
  finalDescPt = groundedDescriptionI18n.pt;
  finalDescIt = groundedDescriptionI18n.it;

  // Guardrail 1: Health / OSEP entity contaminated with university / academic text
  if (isHealthTarget && /universitaria|carreras de grado|estudiantes internacionales|intercambio estudiantil|facultad|posgrados|titulaci[oó]n|rectorado/i.test(finalDescEs)) {
    const fallbackPure = createFallbackPublication(extractedData, taxonomies);
    finalDescEs = fallbackPure.description;
    finalDescEn = fallbackPure.descriptionI18n.en;
    finalDescPt = fallbackPure.descriptionI18n.pt;
    finalDescIt = fallbackPure.descriptionI18n.it;
    providerInfoI18n = fallbackPure.providerInfoI18n;
    matchedCatSelections = fallbackPure.categorySelections;
    matchedSubcatSelections = fallbackPure.subcategorySelections;
    matchedActivities = fallbackPure.providerActivities;
    matchedTypes = fallbackPure.providerTypes;
  }

  // Guardrail 2: Educational entity contaminated with healthcare/insurance text
  if (isEduTarget && /obra social|cobertura m[eé]dica|guardia m[eé]dica|cartilla de prestadores/i.test(finalDescEs)) {
    const fallbackPure = createFallbackPublication(extractedData, taxonomies);
    finalDescEs = fallbackPure.description;
    finalDescEn = fallbackPure.descriptionI18n.en;
    finalDescPt = fallbackPure.descriptionI18n.pt;
    finalDescIt = fallbackPure.descriptionI18n.it;
    providerInfoI18n = fallbackPure.providerInfoI18n;
    matchedCatSelections = fallbackPure.categorySelections;
    matchedSubcatSelections = fallbackPure.subcategorySelections;
    matchedActivities = fallbackPure.providerActivities;
    matchedTypes = fallbackPure.providerTypes;
  }

  finalDescEs = groundedDescriptionI18n.es;
  finalDescEn = groundedDescriptionI18n.en;
  finalDescPt = groundedDescriptionI18n.pt;
  finalDescIt = groundedDescriptionI18n.it;

  // Generate pristine Score Scout block with zero cross-sector contamination
  const scoreBlock = buildScoreScoutBlock(
    publisherName || title,
    matchedCatSelections[0] || parsed.category || "",
    startYear,
    parsed.providerRating || "4.8",
    allText
  );

  const formattedExtraDescriptions: ExtraDescriptionBlock[] = [scoreBlock];

  // If the AI generated additional valid extra blocks (not Score Scout), append them
  if (Array.isArray(parsed.extraDescriptions)) {
    parsed.extraDescriptions.forEach((extra: any) => {
      const blockTitle = String(extra?.title || "").trim();
      if (!blockTitle || /score scout/i.test(blockTitle)) return;
      const rawBody = String(extra?.body || "").trim();
      if (!rawBody) return;
      formattedExtraDescriptions.push({
        title: blockTitle,
        titleI18n: extra.titleI18n || { es: blockTitle, en: blockTitle, pt: blockTitle, it: blockTitle },
        body: rawBody,
        bodyI18n: extra.bodyI18n || { es: rawBody, en: rawBody, pt: rawBody, it: rawBody },
        visibleInCard: extra.visibleInCard !== false,
      });
    });
  }

  const titleI18n = parsed.titleI18n
    ? {
        es: cleanTitleString(parsed.titleI18n.es || title),
        en: cleanTitleString(parsed.titleI18n.en || title),
        pt: cleanTitleString(parsed.titleI18n.pt || title),
        it: cleanTitleString(parsed.titleI18n.it || title),
      }
    : { es: title, en: title, pt: title, it: title };

  const descriptionI18n = {
    es: finalDescEs,
    en: finalDescEn,
    pt: finalDescPt,
    it: finalDescIt,
  };
  const detectedRating = extractRatingFromText(`${extractedData.description || ""} ${extractedData.textContent || ""}`);
  const detectedReviewCount = extractReviewCountFromText(`${extractedData.description || ""} ${extractedData.textContent || ""}`);

  return {
    url: extractedData.url,
    title,
    titleI18n,
    description: finalDescEs,
    descriptionI18n,
    extraDescriptions: formattedExtraDescriptions,
    publisherName,
    providerInfoI18n,
    providerStartYear: startYear,
    providerRating: String(detectedRating || parsed.providerRating || ""),
    providerReviewCount: String(detectedReviewCount || parsed.providerReviewCount || ""),
    providerCommentsUrl: parsed.providerCommentsUrl || extractedData.url,
    providerLogo: (isValidLogoUrl(parsed.providerLogo) ? parsed.providerLogo : "") || (isValidLogoUrl(extractedData.detectedLogo) ? extractedData.detectedLogo : "") || resolveOfficialLogo(extractedData.htmlContent || "", extractedData.url, []),
    country: primaryHq.country || country,
    city: primaryHq.city || city,
    headquarterCountry: primaryHq.country || parsed.headquarterCountry || country,
    headquarterCity: primaryHq.city || parsed.headquarterCity || city,
    locationAddress: primaryHq.mapUrl || initialMapsUrl,
    headquarterLocations,
    currency: parsed.currency || "USD",
    price: String(parsed.price || "Precio a convenir"),
    pricePeriod: parsed.pricePeriod || "",
    languages: parsed.languages || "Español, Inglés",
    website: parsed.website || extractedData.url,
    socialLinksDetailed: socialLinks,
    images: extractedData.images || [],
    category: matchedCatSelections[0] || (parsed.category || (isHealthTarget ? "Salud y Centros Médicos" : isEduTarget ? "Educación y Centros de Estudios" : "")),
    subcategory: matchedSubcatSelections[0] || (parsed.subcategory || (isHealthTarget ? "Atención médica y especialistas" : isEduTarget ? "Estudios universitarios" : "")),
    categorySelections: matchedCatSelections.length ? matchedCatSelections : (parsed.category ? [parsed.category] : (isHealthTarget ? ["Salud y Centros Médicos"] : [])),
    subcategorySelections: matchedSubcatSelections.length ? matchedSubcatSelections : (parsed.subcategory ? [parsed.subcategory] : (isHealthTarget ? ["Atención médica y especialistas"] : [])),
    providerActivities: matchedActivities.length ? matchedActivities : (isHealthTarget ? ["Salud y asistencia social"] : isEduTarget ? ["Educación y formación"] : ["Servicios profesionales y técnicos"]),
    providerTypes: matchedTypes.length ? matchedTypes : (isOsepTarget || (isEduTarget && /uba|nacional|publica|pública|estatal/i.test(allText)) ? ["Organismo público"] : ["Institución privada"]),
    providerModalities: matchedModalities.length ? matchedModalities : ["Atención presencial", "Atención online"],
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const urls: string[] = Array.isArray(body.urls)
      ? body.urls.filter(Boolean)
      : body.url
      ? [body.url]
      : [];

    if (!urls.length) {
      return NextResponse.json({ error: "Debe proporcionar al menos una URL válida." }, { status: 400 });
    }

    const taxonomies = await getAvailableSystemTaxonomies();

    const providerEnv = (process.env.AI_PROVIDER || "").toLowerCase();
    const geminiKey =
      process.env.GEMINI_API_KEY ||
      process.env.GEMINI_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      "";

    const openaiKey =
      process.env.OPENAI_API_KEY ||
      process.env.OPENAI_KEY ||
      process.env.NEXT_PUBLIC_OPENAI_API_KEY ||
      "";

    const activeProvider = providerEnv === "openai" ? "openai" : "gemini";

    const targetUrls = urls.slice(0, 10);
    const results: ScrapedPublication[] = [];

    for (const url of targetUrls) {
      let extracted: any = { url, title: "", textContent: "", htmlContent: "", images: [], metaTags: {} };
      try {
        extracted = await fetchPageContent(url);
      } catch (err: any) {
        console.error(`Fetch page error for ${url}:`, err?.message);
      }

      let pub: ScrapedPublication;
      try {
        if (activeProvider === "openai" && openaiKey) {
          pub = await processWithOpenAI(extracted, taxonomies, openaiKey);
        } else if (geminiKey) {
          pub = await processWithGemini(extracted, taxonomies, geminiKey);
        } else if (openaiKey) {
          pub = await processWithOpenAI(extracted, taxonomies, openaiKey);
        } else {
          pub = createFallbackPublication(extracted, taxonomies);
        }
      } catch (err: any) {
        console.error(`AI processing error for ${url}:`, err?.message);
        pub = createFallbackPublication(extracted, taxonomies);
      }

      try {
        const enrichedPhotos = await enrichPlacePhotosIfNecessary(
          pub.title,
          pub.city,
          pub.images && pub.images.length > 0 ? pub.images : extracted.images,
          pub.category,
          pub.publisherName
        );

        pub.images = enrichedPhotos;

        if (!isValidLogoUrl(pub.providerLogo)) {
          const wikiLogo = await fetchWikimediaLogo(pub.title || pub.publisherName || pub.city);
          pub.providerLogo = (isValidLogoUrl(extracted.detectedLogo) ? extracted.detectedLogo : "") || wikiLogo || resolveOfficialLogo(extracted.htmlContent || "", url, []);
        }
      } catch (enrichErr: any) {
        console.error(`Enrichment error for ${url}:`, enrichErr?.message);
      }

      results.push(pub);
    }

    return NextResponse.json({
      success: true,
      providerUsed: activeProvider,
      count: results.length,
      publications: results,
    });
  } catch (error: any) {
    console.error("AI Scraper Route Error:", error);
    return NextResponse.json({ error: error?.message ? `Error al procesar con IA: ${error.message}` : "Error al procesar la solicitud con IA." }, { status: 500 });
  }
}
