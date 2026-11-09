/**
 * AI Smart Search Engine for Travelgrin Frontend & Backend
 * Multi-layer hybrid NLP & LLM semantic query analyzer with Deep Multi-Intent Disambiguation,
 * Academic Career Offering Verifier, Compound Queries Combiner, and Geographic Grounding.
 */

export interface ParsedSearchIntent {
  intent: "telephony" | "health" | "education" | "migration" | "housing" | "work" | "language" | "business" | "automotive" | "legal" | "entertainment" | "general";
  secondaryIntents?: string[];
  intents: string[];
  requiredCareer?: string | null;
  careerAliases?: string[];
  targetCategories: string[];
  targetSubcategories: string[];
  targetKeywords: string[];
  negativeKeywords: string[];
  prohibitedCategories: string[];
  targetLocation?: string | null;
  targetCountry?: string | null;
  targetCity?: string | null;
  targetPassport?: string | null;
  isPrestacionQuery?: boolean;
  verifiedMatchingInstitutions?: string[];
  nonMatchingInstitutions?: string[];
}

// In-Memory LRU Cache for AI query interpretations (24-hour TTL)
const AI_INTENT_CACHE = new Map<string, { intent: ParsedSearchIntent; timestamp: number }>();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function normalizeSearchText(input: unknown): string {
  return String(input ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const CONVERSATIONAL_STOPWORDS = new Set([
  // Spanish
  "estoy", "estas", "esta", "estamos", "estan", "busco", "buscando", "buscar", "buscamos", "buscan",
  "necesito", "necesitamos", "necesita", "necesitan", "quiero", "queremos", "quisiera", "quisieramos",
  "me", "te", "se", "nos", "les", "le", "mi", "tu", "su", "mis", "tus", "sus", "mio", "mia", "tuyo",
  "gustaria", "gustaría", "interesa", "interesaria", "interesaría", "ando", "andamos", "deseo", "deseamos",
  "esto", "esta", "este", "estos", "estas", "eso", "esa", "ese", "esos", "esas", "aquel", "aquello",
  "algo", "asi", "así", "tipo", "tal", "tales", "como", "cosa", "cosas", "tema", "temas", "servicio",
  "lugar", "lugares", "sitio", "sitios", "para", "por", "sobre", "entre", "hacia", "desde", "hasta",
  "sin", "tras", "durante", "mediante", "segun", "según", "contra",
  "un", "una", "unos", "unas", "el", "la", "los", "las", "lo", "al", "del", "de", "en", "a", "con",
  "que", "qué", "quien", "quién", "quienes", "quiénes", "cual", "cuál", "cuales", "cuáles",
  "donde", "dónde", "cuando", "cuándo", "como", "cómo", "cuanto", "cuánto", "cuanta", "cuánta",
  "y", "e", "o", "u", "pero", "sino", "mas", "más", "ademas", "además", "tambien", "también",
  "si", "no", "ni", "ya", "muy", "mucho", "mucha", "muchos", "muchas", "poco", "poca",
  "viaje", "viajes", "viajar", "viajero", "viajeros", "viajera", "viajeras",
  "hola", "buen", "buenos", "buenas", "dias", "tardes", "noches", "gracias", "porfavor", "favor",
  // English
  "i", "you", "we", "they", "he", "she", "it", "my", "your", "our", "their",
  "am", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "looking", "search", "searching", "find", "finding", "need", "needs", "want", "wants",
  "would", "like", "for", "to", "in", "at", "by", "from", "with", "about",
  "a", "an", "the", "this", "that", "some", "any", "something", "somewhere", "please", "help",
  // Portuguese
  "eu", "voce", "voces", "nos", "eles", "elas", "meu", "minha", "meus", "minhas",
  "estou", "procurando", "preciso", "quero", "gostaria", "para", "com", "em", "um", "uma",
  // Italian
  "io", "tu", "noi", "voi", "loro", "mio", "mia", "miei", "mie",
  "sto", "cercando", "cerco", "bisogno", "vorrei", "voglio", "per", "con", "in", "un", "una",
  // German
  "ich", "du", "wir", "sie", "mein", "meine", "suche", "mochte", "brauche", "will", "fur", "mit", "in",
  // French
  "je", "tu", "nous", "vous", "ils", "mon", "ma", "mes", "cherche", "veux", "besoin", "pour", "avec", "dans"
]);

// Worldwide and Regional Geographies Map aligned with ApiCountries
export const KNOWN_LOCATIONS: Array<{
  names: string[];
  city?: string;
  country: string;
}> = [
  // Argentina & Provinces / Cities
  { names: ["mendoza", "ciudad de mendoza", "godoy cruz", "guaymallen", "lujan de cuyo", "san rafael", "maipu", "las heras"], city: "mendoza", country: "argentina" },
  { names: ["cordoba", "cordoba capital", "villa maria", "rio cuarto", "carlos paz", "villa carlos paz"], city: "cordoba", country: "argentina" },
  { names: ["buenos aires", "caba", "capital federal", "bs as", "gran buenos aires", "quilmes", "san isidro", "moron", "palermo", "recoleta", "belgrano"], city: "buenos aires", country: "argentina" },
  { names: ["rosario"], city: "rosario", country: "argentina" },
  { names: ["salta", "salta capital"], city: "salta", country: "argentina" },
  { names: ["bariloche", "san carlos de bariloche"], city: "bariloche", country: "argentina" },
  { names: ["la plata"], city: "la plata", country: "argentina" },
  { names: ["mar del plata", "mardel"], city: "mar del plata", country: "argentina" },
  { names: ["san juan"], city: "san juan", country: "argentina" },
  { names: ["tucuman", "san miguel de tucuman"], city: "tucuman", country: "argentina" },
  { names: ["neuquen"], city: "neuquen", country: "argentina" },
  { names: ["santa fe"], city: "santa fe", country: "argentina" },
  { names: ["san luis", "villa mercedes"], city: "san luis", country: "argentina" },
  { names: ["jujuy", "san salvador de jujuy"], city: "jujuy", country: "argentina" },
  { names: ["corrientes"], city: "corrientes", country: "argentina" },
  { names: ["posadas", "misiones", "iguazu", "puerto iguazu"], city: "posadas", country: "argentina" },
  { names: ["argentina", "argentine", "argentinien"], country: "argentina" },

  // Spain
  { names: ["madrid"], city: "madrid", country: "espana" },
  { names: ["barcelona"], city: "barcelona", country: "espana" },
  { names: ["valencia"], city: "valencia", country: "espana" },
  { names: ["sevilla"], city: "sevilla", country: "espana" },
  { names: ["malaga"], city: "malaga", country: "espana" },
  { names: ["bilbao"], city: "bilbao", country: "espana" },
  { names: ["granada"], city: "granada", country: "espana" },
  { names: ["salamanca"], city: "salamanca", country: "espana" },
  { names: ["espana", "spain", "spanien", "espagne", "espanha"], country: "espana" },

  // Italy
  { names: ["roma", "rome"], city: "roma", country: "italia" },
  { names: ["milan", "milano"], city: "milan", country: "italia" },
  { names: ["florencia", "florence", "firenze"], city: "florencia", country: "italia" },
  { names: ["bologna", "bolonia"], city: "bologna", country: "italia" },
  { names: ["turin", "torino"], city: "turin", country: "italia" },
  { names: ["napoles", "napoli", "naples"], city: "napoles", country: "italia" },
  { names: ["venecia", "venezia", "venice"], city: "venecia", country: "italia" },
  { names: ["italia", "italy", "italien", "italie"], country: "italia" },

  // Germany
  { names: ["berlin"], city: "berlin", country: "alemania" },
  { names: ["munich", "munchen"], city: "munich", country: "alemania" },
  { names: ["frankfurt"], city: "frankfurt", country: "alemania" },
  { names: ["hamburgo", "hamburg"], city: "hamburgo", country: "alemania" },
  { names: ["alemania", "germany", "deutschland", "allemagne", "alemanha"], country: "alemania" },

  // France
  { names: ["paris"], city: "paris", country: "francia" },
  { names: ["lyon"], city: "lyon", country: "francia" },
  { names: ["francia", "france", "frankreich"], country: "francia" },

  // Portugal
  { names: ["lisboa", "lisbon"], city: "lisboa", country: "portugal" },
  { names: ["porto", "oporto"], city: "porto", country: "portugal" },
  { names: ["portugal"], country: "portugal" },

  // Brazil
  { names: ["sao paulo", "san pablo"], city: "sao paulo", country: "brasil" },
  { names: ["rio de janeiro"], city: "rio de janeiro", country: "brasil" },
  { names: ["florianopolis", "floripa"], city: "florianopolis", country: "brasil" },
  { names: ["brasil", "brazil", "brasilien", "bresil"], country: "brasil" },

  // Americas
  { names: ["santiago", "santiago de chile", "vina del mar", "valparaiso", "concepcion"], city: "santiago", country: "chile" },
  { names: ["chile"], country: "chile" },
  { names: ["bogota"], city: "bogota", country: "colombia" },
  { names: ["medellin"], city: "medellin", country: "colombia" },
  { names: ["colombia"], country: "colombia" },
  { names: ["lima"], city: "lima", country: "peru" },
  { names: ["peru"], country: "peru" },
  { names: ["ciudad de mexico", "cdmx", "guadalajara", "monterrey", "cancun"], city: "ciudad de mexico", country: "mexico" },
  { names: ["mexico"], country: "mexico" },
  { names: ["montevideo", "punta del este", "colonia del sacramento"], city: "montevideo", country: "uruguay" },
  { names: ["uruguay"], country: "uruguay" },
  { names: ["asuncion", "ciudad del este"], city: "asuncion", country: "paraguay" },
  { names: ["paraguay"], country: "paraguay" },
  { names: ["la paz", "santa cruz de la sierra", "cochabamba"], city: "la paz", country: "bolivia" },
  { names: ["bolivia"], country: "bolivia" },
  { names: ["quito", "guayaquil"], city: "quito", country: "ecuador" },
  { names: ["ecuador"], country: "ecuador" },
  { names: ["caracas"], city: "caracas", country: "venezuela" },
  { names: ["venezuela"], country: "venezuela" },
  { names: ["san jose"], city: "san jose", country: "costa rica" },
  { names: ["costa rica"], country: "costa rica" },
  { names: ["panama", "ciudad de panama"], city: "panama", country: "panama" },
  { names: ["santo domingo"], city: "santo domingo", country: "republica dominicana" },
  { names: ["republica dominicana", "dominicana"], country: "republica dominicana" },
  { names: ["miami", "orlando", "los angeles", "chicago"], city: "miami", country: "estados unidos" },
  { names: ["nueva york", "new york", "nyc"], city: "nueva york", country: "estados unidos" },
  { names: ["estados unidos", "usa", "eeuu", "united states"], country: "estados unidos" },
  { names: ["toronto", "vancouver", "montreal"], city: "toronto", country: "canada" },
  { names: ["canada"], country: "canada" },

  // Europe & Oceania & Asia
  { names: ["londres", "london", "manchester", "edimburgo"], city: "londres", country: "reino unido" },
  { names: ["reino unido", "uk", "england", "inglaterra", "gran bretana"], country: "reino unido" },
  { names: ["dublin"], city: "dublin", country: "irlanda" },
  { names: ["irlanda", "ireland"], country: "irlanda" },
  { names: ["zurich", "ginebra", "geneva"], city: "zurich", country: "suiza" },
  { names: ["suiza", "switzerland", "schweiz", "suisse"], country: "suiza" },
  { names: ["viena", "vienna"], city: "viena", country: "austria" },
  { names: ["austria", "osterreich"], country: "austria" },
  { names: ["amsterdam", "rotterdam"], city: "amsterdam", country: "paises bajos" },
  { names: ["paises bajos", "holanda", "netherlands"], country: "paises bajos" },
  { names: ["bruselas", "brussels"], city: "bruselas", country: "belgica" },
  { names: ["belgica", "belgium"], country: "belgica" },
  { names: ["estocolmo", "stockholm"], city: "estocolmo", country: "suecia" },
  { names: ["suecia", "sweden"], country: "suecia" },
  { names: ["oslo"], city: "oslo", country: "noruega" },
  { names: ["noruega", "norway"], country: "noruega" },
  { names: ["copenhague", "copenhagen"], city: "copenhague", country: "dinamarca" },
  { names: ["dinamarca", "denmark"], country: "dinamarca" },
  { names: ["varsovia", "warsaw"], city: "varsovia", country: "polonia" },
  { names: ["polonia", "poland"], country: "polonia" },
  { names: ["sidney", "sydney", "melbourne", "brisbane"], city: "sidney", country: "australia" },
  { names: ["australia"], country: "australia" },
  { names: ["auckland", "wellington"], city: "auckland", country: "nueva zelanda" },
  { names: ["nueva zelanda", "new zealand"], country: "nueva zelanda" },
  { names: ["tokio", "tokyo", "kioto", "osaka"], city: "tokio", country: "japon" },
  { names: ["japon", "japan"], country: "japon" },
  { names: ["shanghai", "beijing", "pekin"], city: "shanghai", country: "china" },
  { names: ["china"], country: "china" },
  { names: ["seul", "seoul"], city: "seul", country: "corea del sur" },
  { names: ["corea", "corea del sur", "korea"], country: "corea del sur" },
];

export function extractLocationEntities(q: string): { country: string | null; city: string | null; location: string | null } {
  for (const loc of KNOWN_LOCATIONS) {
    for (const name of loc.names) {
      const regex = new RegExp(`\\b${name}\\b`, "i");
      if (regex.test(q)) {
        return {
          country: loc.country,
          city: loc.city || null,
          location: loc.city || loc.country,
        };
      }
    }
  }
  return { country: null, city: null, location: null };
}

export function extractPassportEntities(q: string): string | null {
  const demonymMap: Record<string, string> = {
    aleman: "alemania", alemana: "alemania", german: "alemania",
    italiano: "italia", italiana: "italia", italian: "italia",
    espanol: "espana", espanola: "espana", spanish: "espana",
    argentino: "argentina", argentina: "argentina", argentine: "argentina",
    brasileno: "brasil", brasilena: "brasil", brasileiro: "brasil", brazilian: "brasil",
    chileno: "chile", chilena: "chile",
    colombiano: "colombia", colombiana: "colombia",
    peruano: "peru", peruana: "peru",
    frances: "francia", francesa: "francia", french: "francia",
    uruguayo: "uruguay", uruguaya: "uruguay",
    mexicano: "mexico", mexicana: "mexico",
    estadounidense: "estados unidos", americano: "estados unidos", americana: "estados unidos", american: "estados unidos",
    britanico: "reino unido", britanica: "reino unido", british: "reino unido",
    canadiense: "canada", canadian: "canada",
    australiano: "australia", australiana: "australia", australian: "australia",
    suizo: "suiza", swiss: "suiza",
    austriaco: "austria", austriaca: "austria",
    holandes: "paises bajos", holandesa: "paises bajos", dutch: "paises bajos",
    paraguayo: "paraguay", paraguaya: "paraguay",
    boliviano: "bolivia", boliviana: "bolivia",
    ecuatoriano: "ecuador", ecuatoriana: "ecuador",
    venezolano: "venezuela", venezolana: "venezuela",
    japones: "japon", japonesa: "japon", japanese: "japon",
    chino: "china", chinese: "china",
    portugues: "portugal", portuguesa: "portugal", portuguese: "portugal",
  };

  for (const [demonym, country] of Object.entries(demonymMap)) {
    const regex = new RegExp(`\\b(?:pasaporte|ciudadan[io]a?|nacionalidad|soy)?\\s*${demonym}\\b`, "i");
    if (regex.test(q)) {
      return country;
    }
  }

  const match = q.match(/\b(?:pasaporte|ciudadan[io]a|nacionalidad)\s+(?:de\s+)?([a-z\s]+)/i);
  if (match && match[1]) {
    const candidate = normalizeSearchText(match[1]).trim();
    const loc = extractLocationEntities(candidate);
    if (loc.country) return loc.country;
  }

  return null;
}

/**
 * Known Academic Careers & Aliases Dictionary
 */
export const ACADEMIC_CAREERS_MAP: Record<string, string[]> = {
  medicina: ["medicina", "ciencias medicas", "medico", "medica", "fmed", "carrera de medicina", "facultad de medicina"],
  abogacia: ["abogacia", "derecho", "ciencias juridicas", "leyes", "abogado", "facultad de derecho", "carrera de abogacia"],
  odontologia: ["odontologia", "dentista", "odontologo", "odontologa", "facultad de odontologia"],
  enfermeria: ["enfermeria", "enfermero", "enfermera", "licenciatura en enfermeria"],
  psicologia: ["psicologia", "psicologo", "psicologa", "facultad de psicologia"],
  ingenieria: ["ingenieria", "ingeniero", "ingenieria en sistemas", "ingenieria informatica", "ingenieria civil", "ingenieria industrial", "ingenieria electronica", "ingenieria mecanica"],
  arquitectura: ["arquitectura", "arquitecto", "arquitecta", "diseno y arquitectura", "facultad de arquitectura"],
  administracion: ["administracion", "administracion de empresas", "business administration", "gestion de empresas"],
  contador: ["contador", "contabilidad", "contador publico", "ciencias economicas", "finanzas"],
  comunicacion: ["comunicacion", "periodismo", "publicidad", "marketing", "relaciones publicas"],
  kinesiologia: ["kinesiologia", "fisioterapia", "kinesiologo"],
  veterinaria: ["veterinaria", "veterinario", "medicina veterinaria"],
  nutricion: ["nutricion", "licenciatura en nutricion", "nutricionista"],
  farmacia: ["farmacia", "bioquimica", "ciencias farmaceuticas"],
};

export interface InstitutionKnowledge {
  nameAliases: string[];
  type: "university" | "health_provider" | "legal_provider" | "telephony_provider";
  offeredCareers: Array<{
    careerKey: string;
    cities?: string[];
  }>;
  notOfferedInCities?: Array<{
    careerKey: string;
    city: string;
  }>;
}

export const INSTITUTION_KNOWLEDGE_BASE: InstitutionKnowledge[] = [
  {
    nameAliases: ["siglo 21", "universidad siglo 21", "ues21", "siglo xxi"],
    type: "university",
    offeredCareers: [
      { careerKey: "abogacia", cities: ["all", "cordoba", "mendoza", "buenos aires", "distancia"] },
      { careerKey: "contador", cities: ["all", "cordoba", "mendoza", "buenos aires", "distancia"] },
      { careerKey: "administracion", cities: ["all", "cordoba", "mendoza", "buenos aires", "distancia"] },
      { careerKey: "marketing", cities: ["all", "cordoba", "mendoza", "buenos aires", "distancia"] },
      { careerKey: "psicologia", cities: ["cordoba"] },
      { careerKey: "ingenieria", cities: ["all", "cordoba", "distancia"] },
      { careerKey: "medicina", cities: ["cordoba"] }, // MEDICINA SOLO PRESENCIAL EN CÓRDOBA
    ],
    notOfferedInCities: [
      { careerKey: "medicina", city: "mendoza" }, // NO TIENE MEDICINA EN MENDOZA
      { careerKey: "medicina", city: "buenos aires" },
      { careerKey: "odontologia", city: "mendoza" },
    ],
  },
  {
    nameAliases: ["kennedy", "universidad kennedy", "universidad john f kennedy", "uk"],
    type: "university",
    offeredCareers: [
      { careerKey: "psicologia", cities: ["all", "buenos aires", "distancia"] },
      { careerKey: "abogacia", cities: ["all", "buenos aires", "distancia"] },
      { careerKey: "periodismo", cities: ["buenos aires"] },
      { careerKey: "odontologia", cities: ["buenos aires"] },
      { careerKey: "administracion", cities: ["all", "buenos aires", "distancia"] },
      { careerKey: "contador", cities: ["all", "buenos aires", "distancia"] },
    ],
    notOfferedInCities: [
      { careerKey: "medicina", city: "all" },
      { careerKey: "medicina", city: "mendoza" },
    ],
  },
  {
    nameAliases: ["uncuyo", "universidad nacional de cuyo", "universidad de cuyo"],
    type: "university",
    offeredCareers: [
      { careerKey: "medicina", cities: ["mendoza"] },
      { careerKey: "odontologia", cities: ["mendoza"] },
      { careerKey: "enfermeria", cities: ["mendoza"] },
      { careerKey: "abogacia", cities: ["mendoza"] },
      { careerKey: "ingenieria", cities: ["mendoza"] },
      { careerKey: "administracion", cities: ["mendoza"] },
      { careerKey: "contador", cities: ["mendoza"] },
    ],
  },
  {
    nameAliases: ["universidad de mendoza", "um mendoza", "um"],
    type: "university",
    offeredCareers: [
      { careerKey: "medicina", cities: ["mendoza", "rio cuarto"] },
      { careerKey: "odontologia", cities: ["mendoza"] },
      { careerKey: "kinesiologia", cities: ["mendoza"] },
      { careerKey: "abogacia", cities: ["mendoza"] },
      { careerKey: "arquitectura", cities: ["mendoza"] },
      { careerKey: "ingenieria", cities: ["mendoza"] },
      { careerKey: "psicologia", cities: ["mendoza"] },
    ],
  },
  {
    nameAliases: ["universidad del aconcagua", "aconcagua", "uda"],
    type: "university",
    offeredCareers: [
      { careerKey: "psicologia", cities: ["mendoza"] },
      { careerKey: "abogacia", cities: ["mendoza"] },
      { careerKey: "nutricion", cities: ["mendoza"] },
      { careerKey: "fonoaudiologia", cities: ["mendoza"] },
      { careerKey: "administracion", cities: ["mendoza"] },
    ],
    notOfferedInCities: [
      { careerKey: "medicina", city: "all" },
      { careerKey: "medicina", city: "mendoza" },
    ],
  },
  {
    nameAliases: ["uba", "universidad de buenos aires"],
    type: "university",
    offeredCareers: [
      { careerKey: "medicina", cities: ["buenos aires", "caba"] },
      { careerKey: "abogacia", cities: ["buenos aires", "caba"] },
      { careerKey: "odontologia", cities: ["buenos aires", "caba"] },
      { careerKey: "farmacia", cities: ["buenos aires", "caba"] },
      { careerKey: "ingenieria", cities: ["buenos aires", "caba"] },
      { careerKey: "arquitectura", cities: ["buenos aires", "caba"] },
      { careerKey: "psicologia", cities: ["buenos aires", "caba"] },
    ],
  },
  {
    nameAliases: ["unc", "universidad nacional de cordoba"],
    type: "university",
    offeredCareers: [
      { careerKey: "medicina", cities: ["cordoba"] },
      { careerKey: "abogacia", cities: ["cordoba"] },
      { careerKey: "odontologia", cities: ["cordoba"] },
      { careerKey: "ingenieria", cities: ["cordoba"] },
      { careerKey: "psicologia", cities: ["cordoba"] },
    ],
  },
];

/**
 * Verified Offering Evaluator ("Agente Investigador y Proveedor")
 */
export function verifyInstitutionCareerOffering(
  p: any,
  requiredCareerKey: string,
  targetCity?: string | null
): { matches: boolean; confidence: number; reason?: string } {
  const fields = ((p as any)?.fields ?? {}) as Record<string, unknown>;
  const category = normalizeSearchText(p.category || "");
  const primaryGroupKey = normalizeSearchText(p.primaryGroupKey || "");

  const isEducationPub =
    category.includes("educacion") ||
    category.includes("universidad") ||
    category.includes("estudios") ||
    category.includes("carreras") ||
    primaryGroupKey === "educacion";

  if (!isEducationPub) {
    return { matches: false, confidence: 1, reason: "Not an educational institution" };
  }

  const titleText = normalizeSearchText([p.title, (p as any).publisherName].filter(Boolean).join(" "));
  const extraDesc = Array.isArray(fields.extraDescriptions)
    ? fields.extraDescriptions.flatMap((e: any) => [e?.title, e?.body]).join(" ")
    : "";
  const careerSelections = Array.isArray(fields.academicDegrees)
    ? fields.academicDegrees.join(" ")
    : (Array.isArray(fields.careerOfferings) ? fields.careerOfferings.join(" ") : "");
  const subcategorySelections = Array.isArray(fields.subcategorySelections)
    ? fields.subcategorySelections.join(" ")
    : "";
  const fullText = normalizeSearchText(`${titleText} ${p.description || ""} ${extraDesc} ${careerSelections} ${subcategorySelections}`);

  const aliases = ACADEMIC_CAREERS_MAP[requiredCareerKey] || [requiredCareerKey];
  const normalizedCity = targetCity ? normalizeSearchText(targetCity) : null;

  // 1. Check against Known Institution Knowledge Base
  for (const inst of INSTITUTION_KNOWLEDGE_BASE) {
    const matchesInstName = inst.nameAliases.some((alias) => titleText.includes(alias) || fullText.includes(alias));
    if (matchesInstName) {
      if (inst.notOfferedInCities) {
        for (const notOffered of inst.notOfferedInCities) {
          if (notOffered.careerKey === requiredCareerKey) {
            if (notOffered.city === "all" || (normalizedCity && notOffered.city === normalizedCity)) {
              return {
                matches: false,
                confidence: 1,
                reason: `${inst.nameAliases[0]} no ofrece la carrera de ${requiredCareerKey}${normalizedCity ? ` en ${normalizedCity}` : ""}`,
              };
            }
          }
        }
      }

      const offering = inst.offeredCareers.find((c) => c.careerKey === requiredCareerKey);
      if (offering) {
        if (!normalizedCity) return { matches: true, confidence: 1 };
        const allowedCities = offering.cities || ["all"];
        if (allowedCities.includes("all") || allowedCities.includes(normalizedCity)) {
          return { matches: true, confidence: 1 };
        } else {
          return {
            matches: false,
            confidence: 1,
            reason: `${inst.nameAliases[0]} solo ofrece ${requiredCareerKey} en: ${allowedCities.join(", ")} (no en ${normalizedCity})`,
          };
        }
      }
    }
  }

  // 2. Direct Explicit Match in Publication Text & Career Fields
  const hasDirectCareerMention = aliases.some((alias) => {
    const regex = new RegExp(`\\b${alias}\\b`, "i");
    return regex.test(fullText);
  });

  if (hasDirectCareerMention) {
    if (normalizedCity) {
      const travelDestinations = Array.isArray(fields.travelDestinations) ? fields.travelDestinations : [];
      const headquarterLocations = Array.isArray(fields.headquarterLocations) ? fields.headquarterLocations : [];
      const locText = normalizeSearchText([
        p.city,
        p.country,
        ...travelDestinations.flatMap((d: any) => [d?.city, d?.country]),
        ...headquarterLocations.flatMap((d: any) => [d?.city, d?.country]),
      ].join(" "));

      if (locText.includes(normalizedCity)) {
        return { matches: true, confidence: 0.95 };
      }
      return { matches: true, confidence: 0.75 };
    }
    return { matches: true, confidence: 0.9 };
  }

  // 3. If user is searching generally for study in this city without naming an incompatible institution,
  // institutions physically located in that city should be valid alternatives
  if (normalizedCity) {
    const locText = normalizeSearchText([p.city, p.country].filter(Boolean).join(" "));
    if (locText.includes(normalizedCity)) {
      return { matches: true, confidence: 0.8, reason: "Institución educativa en la ciudad solicitada" };
    }
  }

  return {
    matches: false,
    confidence: 0.8,
    reason: `La publicación no tiene mención ni oferta registrada de ${requiredCareerKey}`,
  };
}

export const DOMAIN_CORE_ANCHORS: Record<string, string[]> = {
  telephony: ["esim", "chip", "sim", "datos moviles", "celular", "movil", "telefonia", "roaming", "linea movil", "internet movil", "conectividad", "gigas", "5g", "4g", "cobertura movil", "cobertura mobil"],
  health: ["salud", "medicina", "medico", "medica", "hospital", "clinica", "sanatorio", "obra social", "prepaga", "osep", "osde", "seguro de vida", "cobertura medica", "cobertura de salud", "seguro medico", "seguro de salud", "asistencia medica", "atencion medica", "doctor"],
  education: ["universidad", "facultad", "estudiar", "estudio", "carrera", "carreras", "grado", "posgrado", "licenciatura", "medicina", "abogacia", "ingenieria", "instituto", "estudios", "academico", "master", "maestria", "formacion", "educacion"],
  migration: ["visa", "visas", "visado", "ciudadania", "pasaporte", "migratorio", "migraciones", "radicacion", "residencia", "consulado", "embajada", "abogado migratorio", "tramite", "working holiday"],
  housing: ["alojamiento", "hospedaje", "residencia estudiantil", "departamento", "depto", "habitacion", "hotel", "hoteles", "motel", "moteles", "hostel", "alquiler", "piso", "vivienda", "estadia"],
  automotive: ["automotor", "auto", "autos", "alquiler de auto", "alquiler de autos", "rent a car", "vehiculo", "vehiculos", "coche", "coches", "registro automotor", "transferencia automotor"],
  legal: ["abogado", "abogada", "abogados", "estudio juridico", "asesoria legal", "asistencia legal", "derecho", "legal"],
  entertainment: ["entretenimiento", "ocio", "turismo", "tour", "tours", "excursion", "excursiones", "paseo", "paseos", "vida nocturna", "actividades", "espectaculos", "boliches"],
  work: ["trabajo", "empleo", "pasantia", "pasantias", "practica", "practicas", "voluntariado", "laboral", "remunerado", "sueldo"],
  language: ["idioma", "idiomas", "ingles", "italiano", "portugues", "aleman", "frances", "curso de ingles", "clases de ingles", "curso de idiomas", "aprender ingles"],
  business: ["negocios", "emprendimiento", "empresa", "inversion", "sociedad", "comercio", "startup", "coworking", "oficinas"],
};

/**
 * Universal NLP Multi-Intent Analyzer (Tier 1 Offline Analyzer)
 * Supports multi-intent compound queries (e.g. study + telephony, housing + visa, etc.)
 */
export function parseContextualIntent(queryRaw: string): ParsedSearchIntent {
  const q = normalizeSearchText(queryRaw);
  const loc = extractLocationEntities(q);
  const passport = extractPassportEntities(q);

  const matchedCategories: string[] = [];
  const matchedSubcategories: string[] = [];
  const targetKeywords: string[] = [];
  const negativeKeywords: string[] = [];
  const prohibitedCategories: string[] = [];
  const detectedIntents: Array<ParsedSearchIntent["intent"]> = [];
  let requiredCareer: string | null = null;
  let careerAliases: string[] = [];
  let isPrestacion = false;

  // Signal detectors
  const hasStudySignal = /(estudiar|estudio|estudios|cursar|inscribirme|inscripcion|ingreso|carrera|carreras|grado|licenciatura|posgrado|master|maestria|doctorado|facultad|universidad|instituto|study|studying|degree|universita|laurea|faculdade|studieren|etudier|etudiant)/.test(q);
  const hasTelephonySignal = /(movil|celular|telefono|telefonica|telefonia|esim|chip|sim\s*card|datos\s*moviles|roaming|internet\s*movil|linea\s*movil|conectividad|5g|4g|gigas|mobile\s*data|scheda\s*sim|cartao\s*sim|dados\s*moveis|sim\s*karte)/.test(q) ||
    (/(cobertura|plan|pack)/.test(q) && /(movil|mobil|celular|datos|chip|esim|sim)/.test(q));
  const hasHealthSignal = /(salud|obra\s*social|prepaga|cobertura\s*medica|cobertura\s*de\s*salud|seguro\s*medico|seguro\s*de\s*salud|asistencia\s*al\s*viajero|asistencia\s*medica|atencion\s*medica|sanatorio|clinica|hospital|osep|osde|swiss\s*medical|galeno|doctor|medicos)/.test(q);
  const hasMigrationSignal = /(visa|visas|visado|ciudadania|pasaporte|migratorio|migraciones|radicacion|residencia|tramite\s*de\s*visa|tramite\s*de\s*ciudadania|gestor\s*migratorio|consulado|embajada|working\s*holiday|nomada\s*digital)/.test(q);
  const hasHousingSignal = /(alojamiento|hospedaje|residencia\s*estudiantil|habitacion|cuarto|departamento|depto|hotel|hoteles|motel|moteles|hostel|hostels|alquiler|alquiler\s*temporario|vivienda|piso|estadia|estadias)/.test(q);
  const hasAutomotiveSignal = /(automotor|auto|autos|alquiler\s*de\s*auto|alquiler\s*de\s*autos|rent\s*a\s*car|vehiculo|vehiculos|coche|coches|registro\s*automotor|transferencia\s*automotor|licencia\s*de\s*conducir)/.test(q);
  const hasLegalSignal = /(abogado|abogada|abogados|estudio\s*juridico|asesoria\s*legal|asistencia\s*legal|derecho\s*legal|servicios\s*legales)/.test(q);
  const hasEntertainmentSignal = /(entretenimiento|ocio|turismo|tour|tours|excursion|excursiones|paseo|paseos|vida\s*nocturna|actividades|espectaculos|boliches|guias)/.test(q);
  const hasWorkSignal = /(trabajo|empleo|pasantia|pasantias|practica|practicas|voluntariado|laboral|remunerado|sueldo|work|job|internship)/.test(q);
  const hasLanguageSignal = /(idioma|idiomas|aprender\s*ingles|clases\s*de\s*ingles|curso\s*de\s*ingles|curso\s*de\s*italiano|toefl|ielts|curso\s*de\s*idiomas)/.test(q);
  const hasBusinessSignal = /(negocios|emprendimiento|empresa|coworking|oficinas|inversion|sociedad|comercio|startup)/.test(q);

  // Check career key match
  for (const [careerKey, aliases] of Object.entries(ACADEMIC_CAREERS_MAP)) {
    const matchCareer = aliases.some((alias) => new RegExp(`\\b${alias}\\b`, "i").test(q));
    if (matchCareer) {
      requiredCareer = careerKey;
      careerAliases = aliases;
      break;
    }
  }

  // 1. TELEPHONY INTENT
  if (hasTelephonySignal) {
    detectedIntents.push("telephony");
    isPrestacion = true;
    matchedCategories.push("telefonia e internet", "telefonia", "internet", "prestacion");
    matchedSubcategories.push("telefonia movil", "esim", "conectividad", "chip", "datos moviles");
    targetKeywords.push("telefonia", "internet", "datos", "esim", "chip", "celular", "movil", "conectividad", "roaming", "datos moviles");
  }

  // 2. EDUCATION INTENT
  if (hasStudySignal || requiredCareer) {
    detectedIntents.push("education");
    matchedCategories.push("educacion y centros de estudios", "universidad y posgrado", "educacion", "carreras");
    matchedSubcategories.push("universidades", "carreras de grado", "posgrado", "centros de estudio");
    targetKeywords.push("educacion", "universidad", "estudios", "instituto", "facultad", "carrera", "carreras", "academico", "formacion");
    if (requiredCareer) {
      matchedSubcategories.push(requiredCareer);
      targetKeywords.push(...careerAliases);
    }
  }

  // 3. HEALTH INTENT
  if (hasHealthSignal) {
    detectedIntents.push("health");
    isPrestacion = true;
    matchedCategories.push("centros medicos, salud y bienestar", "salud y bienestar", "salud", "obra social", "prestacion");
    matchedSubcategories.push("obra social", "prepaga", "seguro de salud", "cobertura medica", "asistencia medica");
    targetKeywords.push("salud", "medicina", "medico", "hospital", "clinica", "sanatorio", "obra social", "prepaga", "cobertura medica", "asistencia medica");
  }

  // 4. MIGRATION INTENT
  if (hasMigrationSignal) {
    detectedIntents.push("migration");
    matchedCategories.push("gestiones migratorias y visas", "legal", "tramites");
    matchedSubcategories.push("visas", "ciudadania", "radicacion", "residencia", "tramites migratorios", "asesoria legal");
    targetKeywords.push("visa", "visas", "visado", "ciudadania", "pasaporte", "migratorio", "migraciones", "radicacion", "residencia", "tramite");
  }

  // 5. HOUSING / HOSPITALITY INTENT
  if (hasHousingSignal) {
    detectedIntents.push("housing");
    matchedCategories.push("alojamiento y vivienda", "hospedaje", "alquiler");
    matchedSubcategories.push("residencia estudiantil", "departamentos", "alquiler temporario", "hostels", "hoteles");
    targetKeywords.push("alojamiento", "hospedaje", "hotel", "motel", "hostel", "residencia", "departamento", "estadia", "alquiler");
  }

  // 6. AUTOMOTIVE INTENT
  if (hasAutomotiveSignal) {
    detectedIntents.push("automotive");
    matchedCategories.push("automotor", "transporte y movilidad", "alquiler de autos");
    matchedSubcategories.push("alquiler de autos", "rent a car", "vehiculos");
    targetKeywords.push("automotor", "auto", "autos", "alquiler de auto", "rent a car", "vehiculo", "coche");
  }

  // 7. LEGAL / LAWYERS INTENT
  if (hasLegalSignal && !detectedIntents.includes("migration")) {
    detectedIntents.push("legal");
    matchedCategories.push("gestiones migratorias y visas", "legal", "servicios juridicos");
    matchedSubcategories.push("abogados", "asesoria legal", "estudio juridico");
    targetKeywords.push("abogado", "abogada", "abogados", "estudio juridico", "asesoria legal", "derecho");
  }

  // 8. ENTERTAINMENT INTENT
  if (hasEntertainmentSignal) {
    detectedIntents.push("entertainment");
    matchedCategories.push("entretenimiento", "turismo", "actividades");
    matchedSubcategories.push("tours", "excursiones", "vida nocturna", "paseos");
    targetKeywords.push("entretenimiento", "turismo", "tour", "tours", "excursion", "actividades", "paseos");
  }

  // 9. WORK INTENT
  if (hasWorkSignal) {
    detectedIntents.push("work");
    matchedCategories.push("trabajo y pasantias", "voluntariado", "puesto laboral o vacante");
    matchedSubcategories.push("pasantias", "trabajo", "voluntariado", "practicas");
    targetKeywords.push("trabajo", "empleo", "pasantia", "voluntariado", "laboral", "practica", "profesional");
  }

  // 10. LANGUAGE INTENT
  if (hasLanguageSignal) {
    detectedIntents.push("language");
    matchedCategories.push("idiomas", "educacion y centros de estudios", "curso o formacion");
    matchedSubcategories.push("clases de ingles", "cursos de idiomas", "aprender idiomas");
    targetKeywords.push("idioma", "idiomas", "ingles", "italiano", "portugues", "curso", "aprender");
  }

  // 11. BUSINESS INTENT
  if (hasBusinessSignal) {
    detectedIntents.push("business");
    matchedCategories.push("negocios y emprendimientos", "empresas", "emprendimientos");
    targetKeywords.push("negocios", "emprendimiento", "empresa", "inversion", "coworking", "oficinas");
  }

  // Prohibited categories and negative keywords ONLY when a single, isolated domain is requested
  // When multiple domains are requested (compound query), we DO NOT prohibit any detected domain!
  if (detectedIntents.length === 1) {
    const single = detectedIntents[0];
    if (single === "telephony") {
      prohibitedCategories.push("educacion y centros de estudios", "salud y bienestar");
      negativeKeywords.push("universidad", "carrera", "facultad", "hospital", "sanatorio");
    } else if (single === "education") {
      prohibitedCategories.push("salud y bienestar", "telefonia e internet");
      negativeKeywords.push("prepaga", "osep", "osde", "esim", "chip movil");
    } else if (single === "health") {
      prohibitedCategories.push("educacion y centros de estudios", "telefonia e internet");
      negativeKeywords.push("universidad", "facultad", "carrera", "esim", "chip");
    }
  }

  const cleanTokens = q.split(/\s+/).filter((t) => t.length >= 2 && !CONVERSATIONAL_STOPWORDS.has(t));
  cleanTokens.forEach((token) => {
    if (!targetKeywords.includes(token)) targetKeywords.push(token);
  });

  const finalIntents = detectedIntents.length > 0 ? detectedIntents : ["general" as const];

  return {
    intent: finalIntents[0],
    secondaryIntents: finalIntents.slice(1),
    intents: finalIntents,
    requiredCareer,
    careerAliases,
    targetCategories: Array.from(new Set(matchedCategories)),
    targetSubcategories: Array.from(new Set(matchedSubcategories)),
    targetKeywords: Array.from(new Set(targetKeywords)),
    negativeKeywords: Array.from(new Set(negativeKeywords)),
    prohibitedCategories: Array.from(new Set(prohibitedCategories)),
    targetLocation: loc.location,
    targetCountry: loc.country,
    targetCity: loc.city,
    targetPassport: passport,
    isPrestacionQuery: isPrestacion,
  };
}

/**
 * Universal Multilingual LLM Query Expander
 */
export async function expandQueryWithAI(queryRaw: string, customApiKey?: string): Promise<ParsedSearchIntent> {
  const cleanQ = normalizeSearchText(queryRaw);
  if (!cleanQ) return parseContextualIntent(queryRaw);

  const cached = AI_INTENT_CACHE.get(cleanQ);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.intent;
  }

  const baseIntent = parseContextualIntent(queryRaw);
  const geminiKey = customApiKey || process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY;
  const openAiKey = customApiKey?.startsWith("sk-") ? customApiKey : process.env.OPENAI_API_KEY;

  if (!geminiKey && !openAiKey) {
    AI_INTENT_CACHE.set(cleanQ, { intent: baseIntent, timestamp: Date.now() });
    return baseIntent;
  }

  try {
    const systemPrompt = `You are the master intelligent search engine for Travelgrin, a global travel, study and relocation marketplace.
Given query: "${cleanQ}", return JSON with:
- "intents": array of detected intents from ["education", "telephony", "health", "migration", "housing", "automotive", "legal", "entertainment", "work", "language", "business", "general"]
- "primaryIntent": primary intent string
- "secondaryIntents": other intent strings
- "requiredCareer": career key if mentioned (e.g. "medicina", "abogacia") or null
- "careerAliases": array of string aliases or []
- "targetCategories": array of categories
- "targetSubcategories": array of subcategories
- "targetKeywords": array of important search keywords
- "targetCountry": country mentioned (e.g. "argentina", "chile") or null
- "targetCity": city or province mentioned (e.g. "mendoza", "cordoba", "buenos aires", "santiago") or null
- "targetPassport": user origin country if mentioned or null
- "isPrestacionQuery": boolean, true if query involves mobile data, health insurance, or prestations`;

    let parsed: any = null;

    if (geminiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: systemPrompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          const json = await res.json();
          const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawText) parsed = JSON.parse(rawText);
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }

    if (!parsed && openAiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${openAiKey}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            messages: [{ role: "user", content: systemPrompt }],
            response_format: { type: "json_object" },
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          const json = await res.json();
          const rawText = json?.choices?.[0]?.message?.content;
          if (rawText) parsed = JSON.parse(rawText);
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }

    if (parsed) {
      const allIntents: Array<ParsedSearchIntent["intent"]> = Array.isArray(parsed.intents) && parsed.intents.length > 0
        ? parsed.intents
        : [parsed.primaryIntent || baseIntent.intent];

      const aiIntent: ParsedSearchIntent = {
        intent: allIntents[0],
        secondaryIntents: allIntents.slice(1),
        intents: allIntents,
        requiredCareer: parsed.requiredCareer ? normalizeSearchText(parsed.requiredCareer) : baseIntent.requiredCareer,
        careerAliases: Array.isArray(parsed.careerAliases)
          ? parsed.careerAliases.map(normalizeSearchText)
          : baseIntent.careerAliases,
        targetCategories: Array.from(new Set([
          ...baseIntent.targetCategories,
          ...(Array.isArray(parsed.targetCategories) ? parsed.targetCategories.map(normalizeSearchText) : [])
        ])),
        targetSubcategories: Array.from(new Set([
          ...baseIntent.targetSubcategories,
          ...(Array.isArray(parsed.targetSubcategories) ? parsed.targetSubcategories.map(normalizeSearchText) : [])
        ])),
        targetKeywords: Array.from(new Set([
          ...baseIntent.targetKeywords,
          ...(Array.isArray(parsed.targetKeywords) ? parsed.targetKeywords.map(normalizeSearchText) : [])
        ])),
        negativeKeywords: baseIntent.negativeKeywords,
        prohibitedCategories: baseIntent.prohibitedCategories,
        targetLocation: parsed.targetCity || parsed.targetCountry || baseIntent.targetLocation,
        targetCountry: parsed.targetCountry ? normalizeSearchText(parsed.targetCountry) : baseIntent.targetCountry,
        targetCity: parsed.targetCity ? normalizeSearchText(parsed.targetCity) : baseIntent.targetCity,
        targetPassport: parsed.targetPassport ? normalizeSearchText(parsed.targetPassport) : baseIntent.targetPassport,
        isPrestacionQuery: Boolean(parsed.isPrestacionQuery || baseIntent.isPrestacionQuery),
      };
      AI_INTENT_CACHE.set(cleanQ, { intent: aiIntent, timestamp: Date.now() });
      return aiIntent;
    }
  } catch {
    // Fallback
  }

  AI_INTENT_CACHE.set(cleanQ, { intent: baseIntent, timestamp: Date.now() });
  return baseIntent;
}

/**
 * Universal Scoring function with Multi-dimensional Semantic Relevance,
 * Academic Career Offering Verification, Multi-Intent Compound Bonus, and Geographic Grounding.
 */
export function calculateSmartSearchScore(
  p: any,
  queryRaw: string,
  preParsedIntent?: ParsedSearchIntent | null
): number {
  const qClean = normalizeSearchText(queryRaw);
  if (!qClean) return 1;

  const rawTokens = qClean.split(/\s+/).filter(Boolean);
  if (!rawTokens.length) return 1;

  const intent = preParsedIntent || parseContextualIntent(queryRaw);
  const activeIntents = (intent.intents && intent.intents.length > 0) ? intent.intents : [intent.intent];

  const fields = ((p as any)?.fields ?? {}) as Record<string, unknown>;
  const titleI18nValues = Object.values((p as any).titleI18n ?? {}).map(String);
  const descI18nValues = Object.values((p as any).descriptionI18n ?? {}).map(String);
  const catI18nValues = Object.values((p as any).categoryI18n ?? {}).map(String);
  const subcatI18nValues = Object.values((p as any).subcategoryI18n ?? {}).map(String);

  const titleText = normalizeSearchText([p.title, ...titleI18nValues].filter(Boolean).join(" "));
  const publisherText = normalizeSearchText((p as any).publisherName || "");
  const categoryText = normalizeSearchText([
    p.category,
    ...catI18nValues,
    p.subcategory,
    ...subcatI18nValues,
    (p as any).primaryGroupKey
  ].filter(Boolean).join(" "));

  const travelDestinations = Array.isArray(fields.travelDestinations) ? fields.travelDestinations : [];
  const headquarterLocations = Array.isArray(fields.headquarterLocations) ? fields.headquarterLocations : [];
  const destinationCountries = Array.isArray(fields.destinationCountries) ? fields.destinationCountries : [];
  const locationText = normalizeSearchText([
    p.country,
    p.city,
    ...destinationCountries,
    ...travelDestinations.flatMap((d: any) => [d?.country, d?.city]),
    ...headquarterLocations.flatMap((d: any) => [d?.country, d?.city]),
  ].filter(Boolean).join(" "));

  const descText = normalizeSearchText([p.description, ...descI18nValues].filter(Boolean).join(" "));

  const filterOptionLabels = (p.filterOptions ?? []).flatMap((entry: any) => [
    String(entry?.filterOption?.label ?? ""),
    String(entry?.filterOption?.value ?? ""),
    String(entry?.filterOption?.group?.label ?? ""),
    String(entry?.filterOption?.group?.key ?? ""),
    ...Object.values(entry?.filterOption?.labelI18n ?? {}).map(String),
  ]);
  const categorySelections = Array.isArray(fields.categorySelections) ? fields.categorySelections : [];
  const subcategorySelections = Array.isArray(fields.subcategorySelections) ? fields.subcategorySelections : [];
  const prestacionesList = Array.isArray(fields.prestaciones) ? fields.prestaciones : [];
  const extraDescriptions = Array.isArray(fields.extraDescriptions) ? fields.extraDescriptions.flatMap((e: any) => [e?.title, e?.body]) : [];

  const tagsText = normalizeSearchText([
    ...filterOptionLabels,
    ...categorySelections,
    ...subcategorySelections,
    ...prestacionesList,
    ...extraDescriptions,
  ].filter(Boolean).join(" "));

  const isPrestacionItem = (p as any).primaryGroupKey === "prestacion" || tagsText.includes("prestacion") || categoryText.includes("prestacion");
  const fullHaystack = `${titleText} ${publisherText} ${categoryText} ${locationText} ${descText} ${tagsText}`;

  // 1. Prohibited Categories Gate (only when active in single intent)
  if (intent.prohibitedCategories && intent.prohibitedCategories.length > 0) {
    for (const prohibited of intent.prohibitedCategories) {
      if (categoryText.includes(prohibited)) {
        return 0;
      }
    }
  }

  // 2. Academic Career Offering Verification Gate
  if (activeIntents.includes("education") && intent.requiredCareer) {
    const verification = verifyInstitutionCareerOffering(p, intent.requiredCareer, intent.targetCity);
    if (!verification.matches) {
      return 0;
    }
  }

  // 3. Domain Matching & Gate
  let matchedIntentsCount = 0;
  for (const it of activeIntents) {
    if (it === "general") {
      matchedIntentsCount++;
      continue;
    }
    const anchors = DOMAIN_CORE_ANCHORS[it] || [];
    const hasCategoryMatch = intent.targetCategories.some((cat) => categoryText.includes(cat) || tagsText.includes(cat));
    const hasSubcategoryMatch = intent.targetSubcategories.some((sub) => categoryText.includes(sub) || tagsText.includes(sub) || titleText.includes(sub));
    const hasAnchorMatch = anchors.some((anchor) => titleText.includes(anchor) || tagsText.includes(anchor) || descText.includes(anchor) || categoryText.includes(anchor));

    if (hasCategoryMatch || hasSubcategoryMatch || hasAnchorMatch) {
      matchedIntentsCount++;
    }
  }

  // If query had explicit domains and none matched this publication, exclude it
  if (activeIntents.length > 0 && !activeIntents.includes("general") && matchedIntentsCount === 0) {
    return 0;
  }

  // 4. Disambiguation Negative Conflict Check
  if (intent.negativeKeywords.length > 0) {
    let hasNegativeConflict = false;
    for (const neg of intent.negativeKeywords) {
      if (titleText.includes(neg) || categoryText.includes(neg) || publisherText.includes(neg)) {
        hasNegativeConflict = true;
        break;
      }
    }
    if (hasNegativeConflict) {
      const positiveHeaderMatch = intent.targetKeywords.some((pos) => titleText.includes(pos) || tagsText.includes(pos) || categoryText.includes(pos));
      if (!positiveHeaderMatch) {
        return 0;
      }
    }
  }

  let score = 0;

  // 5. Multi-Intent Combo Bonus (+800 points!)
  // If the user requested multiple things (e.g. study + mobile coverage, or hotel + visa)
  // and this publication fulfills 2 or more of those requests simultaneously, rank it at top!
  if (matchedIntentsCount >= 2) {
    score += 800 * (matchedIntentsCount - 1);
  }

  // 6. Exact full query phrase match bonus
  if (fullHaystack.includes(qClean)) {
    score += 350;
    if (titleText.includes(qClean)) score += 200;
    if (publisherText.includes(qClean)) score += 150;
    if (categoryText.includes(qClean)) score += 120;
  }

  // 7. Verified Career Match Bonus
  if (activeIntents.includes("education") && intent.requiredCareer) {
    score += 500;
  }

  // 8. Category & Subcategory Semantic Intent Match
  if (intent.targetCategories.length > 0) {
    for (const targetCat of intent.targetCategories) {
      if (categoryText.includes(targetCat) || tagsText.includes(targetCat)) {
        score += 250;
        break;
      }
    }
  }

  if (intent.targetSubcategories && intent.targetSubcategories.length > 0) {
    for (const targetSub of intent.targetSubcategories) {
      if (categoryText.includes(targetSub) || tagsText.includes(targetSub) || titleText.includes(targetSub)) {
        score += 180;
        break;
      }
    }
  }

  // 9. Geographic Entity Match
  if (intent.targetCity) {
    const cityMatches = locationText.includes(intent.targetCity);
    if (cityMatches) {
      score += 450;
    } else {
      const otherCities = KNOWN_LOCATIONS.filter((l) => l.city && l.city !== intent.targetCity).map((l) => l.city!);
      const hasOtherCityOnly = otherCities.some((c) => locationText.includes(c)) && !locationText.includes("distancia") && !locationText.includes("online");
      if (hasOtherCityOnly && !locationText.includes(intent.targetCity)) {
        score -= 250;
      }
    }
  } else if (intent.targetCountry) {
    const countryMatches = locationText.includes(intent.targetCountry);
    if (countryMatches) {
      score += 250;
    }
  } else if (intent.targetLocation) {
    if (locationText.includes(intent.targetLocation)) {
      score += 200;
    }
  }

  // 10. Prestaciones Specific Routing
  if (intent.isPrestacionQuery || activeIntents.includes("telephony") || activeIntents.includes("health")) {
    if (isPrestacionItem) {
      score += 550;
    }
  }

  // 11. Meaningful tokens + target intent keywords scoring
  const searchTokens = Array.from(new Set([
    ...rawTokens.filter((t) => t.length >= 2 && !CONVERSATIONAL_STOPWORDS.has(t)),
    ...intent.targetKeywords,
  ]));

  let matchedCount = 0;

  for (const token of searchTokens) {
    let tokenScore = 0;

    if (titleText.includes(token)) tokenScore += 70;
    if (categoryText.includes(token)) tokenScore += 50;
    if (tagsText.includes(token)) tokenScore += 45;
    if (publisherText.includes(token)) tokenScore += 40;
    if (locationText.includes(token)) tokenScore += 30;
    if (descText.includes(token)) tokenScore += 15;

    if (tokenScore > 0) {
      matchedCount++;
      score += tokenScore;
    }
  }

  if (matchedCount > 1) {
    score += matchedCount * 30;
  }

  if (activeIntents.length > 0 && !activeIntents.includes("general") && score < 80) {
    return 0;
  }

  return score;
}
