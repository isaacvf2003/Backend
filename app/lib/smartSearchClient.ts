export interface SanitizedSuggestionItem {
  id: string;
  title: string;
  originalTitle?: string;
  city: string | null;
  country: string | null;
  category: string | null;
  primaryGroupKey: string | null;
}

export interface LivePreviewResultItem {
  id: string;
  title: string;
  publisherName: string;
  category: string;
  country: string;
  city: string;
  price: string;
  verifiedOfficialSite: boolean;
  officialSiteUrl?: string | null;
  fitReason?: string;
  confidenceScore: number;
  highlightPoints: string[];
  locationDetails: {
    hasExplicitAddress: boolean;
    hasHeadquartersList: boolean;
    hasMapUrl: boolean;
    addressesSummary: string[];
  };
}

export function sanitizeSuggestionText(text: unknown, maxLength = 80): string {
  if (typeof text !== "string") return "";
  let clean = text
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length > maxLength) {
    clean = clean.slice(0, maxLength).trim();
  }
  return clean;
}

export function normalizePlainText(text: unknown): string {
  if (typeof text !== "string") return "";
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function capitalizeFirst(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function extractKnownCity(text: string, fallbackCity?: string | null): string {
  const norm = normalizePlainText(text);
  if (/\bbuenos\s*aires\b|\bcaba\b/.test(norm)) return "Buenos Aires";
  if (/\bcordoba\b/.test(norm)) return "Córdoba";
  if (/\bmendoza\b/.test(norm)) return "Mendoza";
  if (/\brosario\b/.test(norm)) return "Rosario";
  if (/\bsanta\s*fe\b/.test(norm)) return "Santa Fe";
  if (/\bsalta\b/.test(norm)) return "Salta";
  if (/\bbariloche\b/.test(norm)) return "Bariloche";
  if (/\bla\s*plata\b/.test(norm)) return "La Plata";
  if (/\bmar\s*del\s*plata\b/.test(norm)) return "Mar del Plata";
  return fallbackCity ? capitalizeFirst(fallbackCity) : "";
}

function cleanDanglingEnds(text: string): string {
  let res = text.replace(/[-–—|:,;]+$/, "").trim();
  res = res.replace(/\s+(con|de|en|para|y|el|la|los|las|un|una|del|al|o|sin|por)$/i, "").trim();
  return res;
}

/**
 * Transforms rigid or formal corporate/marketing publication titles into natural,
 * human casual search intents ("Quiero...", "Busco...", "Estoy buscando...", "Cómo tramitar...")
 * based on the user's requested locale and destination context.
 */
export function toCasualConversationalSuggestion(
  rawTitle: string,
  locale = "es",
  context?: {
    city?: string | null;
    country?: string | null;
    category?: string | null;
    primaryGroupKey?: string | null;
  }
): string {
  const loc = ["es", "en", "pt", "it"].includes(locale) ? locale : "es";
  const clean = sanitizeSuggestionText(rawTitle, 120);
  if (!clean || clean.length < 3) return clean;

  const norm = normalizePlainText(clean);

  // If already phrased as a first-person user query, keep it clean
  if (
    /^(quiero|busco|estoy buscando|necesito|quisiera|como tramitar|como sacar|como hacer)\b/i.test(clean) ||
    /^(i want|looking for|i need|how to)\b/i.test(clean) ||
    /^(quero|estou procurando|preciso|como tirar)\b/i.test(clean) ||
    /^(vorrei|cerco|ho bisogno|come fare)\b/i.test(clean)
  ) {
    return capitalizeFirst(clean);
  }

  const city = extractKnownCity(clean, context?.city);
  const country = context?.country ? capitalizeFirst(context.country) : "Argentina";
  const place = city || country;
  const placeSuffix = place ? ` en ${place}` : "";

  // 1. Asylum / Refugee / Legal Protection
  if (/(asilo|refugio|refugiad|solicitantes\s+de\s+asilo)/i.test(norm)) {
    if (loc === "en") return `Looking for legal assistance for asylum or refugee${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Estou procurando assistência para asilo ou refúgio${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Sto cercando assistenza per asilo o rifugio${place ? ` a ${place}` : ""}`;
    return `Estoy buscando ayuda legal para asilo o refugio${placeSuffix}`;
  }

  // 2. Family reunification / residency by family
  if (/(reunificacion\s+familiar|familiar\s+argentino|reunion\s+familiar)/i.test(norm)) {
    if (loc === "en") return `How to get residency by family reunification${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Como tirar residência por reunião familiar${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Come fare la residenza per ricongiungimento familiare${place ? ` in ${place}` : ""}`;
    return `Cómo tramitar la residencia por reunificación familiar${placeSuffix}`;
  }

  // 3. Hiring staff / Employer of record / Local law without branch
  if (/(contrata\s+empleados|contrata\s+personal|sin\s+necesidad\s+de\s+filial|cumpliendo\s+la\s+ley\s+local)/i.test(norm)) {
    if (loc === "en") return "How to hire staff in Argentina without a local branch";
    if (loc === "pt") return "Como contratar funcionários na Argentina sem filial";
    if (loc === "it") return "Come assumere personale in Argentina senza filiale";
    return "Cómo contratar empleados en Argentina sin filial";
  }

  // 4. Apostille / Legalization / Official Documents
  if (/(apostill|legaliz|documentos\s+argentinos|validez\s+internacional)/i.test(norm)) {
    if (loc === "en") return "How to apostille and legalize documents";
    if (loc === "pt") return "Como apostilar e legalizar documentos";
    if (loc === "it") return "Come apostillare e legalizzare documentos";
    return "Cómo apostillar y legalizar mis documentos";
  }

  // 5. Telephony / eSIM / Mobile Data / Connectivity
  if (/(esim|chip|datos\s+moviles|telefonia|sim\s*card|roaming|conectividad|gigas)/i.test(norm)) {
    if (loc === "en") return `I need an eSIM or chip with mobile data${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Preciso de um chip ou eSIM com internet móvel${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Ho bisogno di una SIM o eSIM con internet${place ? ` a ${place}` : ""}`;
    return `Necesito un chip o eSIM con internet para viajar${placeSuffix}`;
  }

  // 6. Italian or foreign citizenship
  if (/(ciudadania\s+italiana)/i.test(norm)) {
    if (loc === "en") return "How to apply for Italian citizenship";
    if (loc === "pt") return "Como tirar a cidadania italiana";
    if (loc === "it") return "Come richiedere la cittadinanza italiana";
    return "Cómo tramitar la ciudadanía italiana";
  }

  // 7. Visas / General residency
  if (/(visa|visado|residencia|radicacion|permiso\s+de\s+trabajo|estar\s+legal)/i.test(norm)) {
    if (loc === "en") return `How to get a visa or residency${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Como tirar visto e residência${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Come fare il visto o la residenza${place ? ` a ${place}` : ""}`;
    return `Cómo tramitar la visa y residencia${placeSuffix}`;
  }

  // 8. Specific university / University Kennedy / UBA / etc.
  if (/\buniversidad\s+(kennedy|uba|palermo|belgrano|austral|itba|siglo\s*21|unc|uncuyo)\b/i.test(norm)) {
    const uniMatch = clean.match(/\b(universidad\s+(?:kennedy|uba|palermo|belgrano|austral|itba|siglo\s*21|unc|uncuyo))\b/i);
    const uniName = uniMatch ? uniMatch[1].trim() : "la universidad";
    if (loc === "en") return `Looking to study at ${uniName}`;
    if (loc === "pt") return `Quero estudar na ${uniName}`;
    if (loc === "it") return `Vorrei studiare alla ${uniName}`;
    return `Quiero estudiar en la ${uniName}`;
  }

  // 9. Summer courses / Language & Cultural immersion / Spanish
  if (/(verano\s+cultural|linguistico|inmersion|espanol|spanish|idiomas?|cursos?\s+flexibles|aprender\s+espanol|clases\s+de\s+espanol)/i.test(norm)) {
    if (loc === "en") return `Looking for Spanish and language courses${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero curso de espanhol e imersão cultural${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei fare un corso di spagnolo e cultura${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero hacer un curso de español y conocer la cultura${city ? ` en ${city}` : placeSuffix}`;
  }

  // 10. Internships / Professional Practice / Work Experience
  if (/(pasantia|practica\s+profesional|practicas\s+profesionales|experiencia\s+internacional)/i.test(norm)) {
    if (loc === "en") return `Looking for professional internships${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro estágio profissional${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco stage o tirocinio professionale${city ? ` a ${city}` : placeSuffix}`;
    return `Busco pasantías profesionales${city ? ` en ${city}` : placeSuffix}`;
  }

  // 11. Pymes / Entrepreneurship / Startups / Mentors / Funding
  if (/(pymes|red\s+de\s+pymes|entidades\s+empresarias)/i.test(norm)) {
    if (loc === "en") return "Looking to connect with businesses and entrepreneurs in Argentina";
    if (loc === "pt") return "Quero conectar com empresas e empreendedores na Argentina";
    if (loc === "it") return "Vorrei connettermi con imprese e imprenditori in Argentina";
    return "Busco conectar con pymes y emprendedores en Argentina";
  }
  if (/(emprendimiento|visibiliza|premia\s+tu|mentores|red\s+de\s+apoyo|emprender|incubadora|aceleradora)/i.test(norm)) {
    if (loc === "en") return `Looking for mentorship and support for startups${placeSuffix}`;
    if (loc === "pt") return `Procuro apoio e mentoria para empreender${placeSuffix}`;
    if (loc === "it") return `Cerco supporto e tutoraggio per imprenditori${placeSuffix}`;
    return `Busco apoyo y mentorías para emprender${placeSuffix}`;
  }

  // 12. Teaching / Volunteering / ONG / Ecology / Conservation
  if (/(ensena|docente|profesor|escuelas|ninos\s+vulnerables)/i.test(norm)) {
    if (loc === "en") return `I want to volunteer or teach${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Quero fazer voluntariado ou ensinar${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Vorrei fare volontariato o insegnare${place ? ` a ${place}` : ""}`;
    return `Quiero hacer voluntariado o dar clases${placeSuffix}`;
  }
  if (/(voluntariado|voluntario|voluntaria|ong|conservacion|ecologia|planeta|fauna|aves|medio\s+ambiente|compromiso)/i.test(norm)) {
    if (loc === "en") return `Looking for social or environmental volunteering${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Procuro voluntariado social ou ambiental${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Cerco volontariato sociale o ambiental${place ? ` a ${place}` : ""}`;
    return `Busco voluntariado social o ambiental${placeSuffix}`;
  }

  // 13. Sports / Football / Tennis / Gym / Alto rendimiento
  if (/(alto\s*rendimiento|rendimiento\s*deportivo|formacion\s*academica)/i.test(norm)) {
    if (loc === "en") return `Looking for sports and academic development${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro formação esportiva e acadêmica${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco formazione sportiva e accademica${city ? ` a ${city}` : placeSuffix}`;
    return `Busco formación deportiva y académica${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(futbol|futbolistica|tenis|clubes|entrena)/i.test(norm)) {
    if (loc === "en") return `I want to play or train football${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero treinar ou jogar futebol${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei giocare o allenarmi a calcio${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero entrenar o jugar fútbol${city ? ` en ${city}` : placeSuffix}`;
  }

  // 14. Health / Medical / Obra Social / Prepaga
  if (/(salud|obra\s*social|prepaga|cobertura\s*medica|asistencia\s*medica|hospital|clinica)/i.test(norm)) {
    if (loc === "en") return `Looking for health coverage or medical assistance${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro assistência médica e plano de saúde${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco copertura medica o assistenza sanitaria${city ? ` a ${city}` : placeSuffix}`;
    return `Busco cobertura médica o seguro de salud${city ? ` en ${city}` : placeSuffix}`;
  }

  // 15. Housing / Alquiler / Residencia estudiantil
  if (/(residencia\s+estudiantil)/i.test(norm)) {
    if (loc === "en") return `Looking for student housing${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro residência estudantil${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco residenza per studenti${city ? ` a ${city}` : placeSuffix}`;
    return `Busco residencia estudiantil${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(alojamiento|hospedaje|alquiler|departamento|hotel|hostel)/i.test(norm)) {
    if (loc === "en") return `Looking for apartment rental or lodging${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro aluguel de apartamento ou hospedagem${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco affitto o alloggio${city ? ` a ${city}` : placeSuffix}`;
    return `Busco alquiler de departamento o alojamiento${city ? ` en ${city}` : placeSuffix}`;
  }

  // 16. Education / Careers / Study
  if (/(medicina)/i.test(norm)) {
    if (loc === "en") return `I want to study medicine${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar medicina${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare medicina${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar medicina${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(administracion|marketing|negocios)/i.test(norm)) {
    if (loc === "en") return `I want to study business and marketing${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar administração e marketing${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare amministrazione e marketing${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar administración y marketing${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(futuro\s+profesional|educacion\s+innovadora|estudi|carrera|universidad|facultad|instituto|posgrado|master)/i.test(norm)) {
    if (loc === "en") return `Looking to study at university${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar na universidade${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare all'università${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar una carrera en la universidad${city ? ` en ${city}` : placeSuffix}`;
  }

  // 17. Generic cleaner: remove marketing clichés and convert to first-person
  let stripped = clean
    .replace(/^(encuentra|encontra|descubre|descubrí|vive|viví|sumate|sumá|sumate a|sumate a la|sumá tu|suma tu|conoce|conocé|aprende|aprendé|haz|hacé|realiza|realizá|accede|accedé|disfruta|disfrutá|potencia|potenciá|inicia|iniciá|explora|explorá|premia|premiá|visibiliza|visibilizá|impulsa|impulsá|conecta|conectá|participa|participá|construye|construí|gana|gana experiencia con)\s+(tu|tus|la|el|una|un|al|a\s+la|de)?\s*/i, "")
    .replace(/^experiencias?\s+de\s+/i, "")
    .replace(/^servicio\s+integral\s+de\s+/i, "")
    .replace(/^todo\s+lo\s+que\s+necesitas\s+saber\s+sobre\s+/i, "")
    .replace(/^(y|e|o|con|de|en|para)\s+/i, "")
    .trim();

  // Convert leading imperative verbs to infinitive
  stripped = stripped
    .replace(/^contrata\b/i, "contratar")
    .replace(/^aprende\b/i, "aprender")
    .replace(/^estudia\b/i, "estudiar")
    .replace(/^entrena\b/i, "entrenar")
    .replace(/^visibiliza\b/i, "visibilizar")
    .replace(/^premia\b/i, "premiar")
    .replace(/^accede\b/i, "acceder")
    .replace(/^conecta\b/i, "conectar")
    .replace(/^participa\b/i, "participar");

  stripped = cleanDanglingEnds(stripped);
  if (stripped.length > 55) {
    const cut = stripped.slice(0, 52);
    const lastSp = cut.lastIndexOf(" ");
    stripped = cleanDanglingEnds(lastSp > 20 ? cut.slice(0, lastSp) : cut);
  }

  // Handle specific starting words to ensure natural, cohesive phrasing
  if (/^(espanol|spanish|idioma|idiomas)\b/i.test(stripped)) {
    return `Quiero aprender español y conocer la cultura local${placeSuffix}`;
  }
  if (/^(encuentra|encontra|vive|viví|sumate|sumá|descubre)\b/i.test(stripped)) {
    stripped = stripped.replace(/^(encuentra|encontra|vive|viví|sumate|sumá|descubre)\s+/i, "");
  }

  if (loc === "en") return `Looking for ${stripped.toLowerCase()}`;
  if (loc === "pt") return `Procuro ${stripped.toLowerCase()}`;
  if (loc === "it") return `Cerco ${stripped.toLowerCase()}`;
  return capitalizeFirst(`Busco ${stripped.toLowerCase()}`);
}

export interface DetectedCategoryResult {
  matchedCategories: string[];
  matchedSubcategories: string[];
}

interface CategoryItemLike {
  id: string;
  description: string;
  parentId?: string | null;
  blockId?: string | null;
}

/**
 * Intelligently detects target categories and subcategories from a search query or intent phrase.
 * Matches against semantic domain intent rules and directly against available taxonomy categories.
 */
export function detectCategoryAndSubcategoriesFromQuery(
  rawQuery: string,
  categories: CategoryItemLike[] = []
): DetectedCategoryResult {
  const clean = sanitizeSuggestionText(rawQuery, 150);
  if (!clean || clean.length < 2) {
    return { matchedCategories: [], matchedSubcategories: [] };
  }

  const normQ = normalizePlainText(clean);
  const matchedCategories = new Set<string>();
  const matchedSubcategories = new Set<string>();

  // Domain intent configurations with guaranteed default category fallbacks
  const intentClusters: Array<{
    id: string;
    regex: RegExp;
    categoryKeywords: string[];
    subcategoryKeywords: string[];
    defaultCategory: string;
  }> = [
    {
      id: "telephony",
      regex: /\b(esim|chip|sim|datos\s+moviles|celular|telefonia|linea\s+movil|conectividad|gigas|roaming|4g|5g|cobertura\s+movil|cobertura\s+de\s+celular)\b/i,
      categoryKeywords: ["telefonia e internet", "telefonia", "internet", "comunicacion"],
      subcategoryKeywords: ["esim", "chip", "datos", "telefonia movil", "conectividad", "linea movil"],
      defaultCategory: "Telefonía e internet",
    },
    {
      id: "education",
      regex: /\b(estudiar|estudio|estudios|universidad|facultad|carrera|carreras|posgrado|licenciatura|medicina|abogacia|derecho|odontologia|enfermeria|psicologia|ingenieria|contador|instituto|colegio|aprender|clases|academico|master|maestria)\b/i,
      categoryKeywords: ["educacion y centros de estudio", "educacion y centros de estudios", "educacion", "universidad y posgrado", "formacion"],
      subcategoryKeywords: ["universidad", "carrera", "grado", "posgrado", "medicina", "abogacia", "estudio", "centros de estudio"],
      defaultCategory: "Educación y Centros de Estudios",
    },
    {
      id: "health",
      regex: /\b(salud|medico|medica|hospital|clinica|sanatorio|obra\s+social|prepaga|doctor|atencion\s+medica|asistencia\s+medica|cobertura\s+medica|seguro\s+medico|seguro\s+de\s+salud)\b/i,
      categoryKeywords: ["centros medicos, salud y bienestar", "salud y centros medicos", "salud y bienestar", "salud", "centros medicos"],
      subcategoryKeywords: ["obra social", "prepaga", "asistencia medica", "cobertura medica", "seguro de salud", "clinicas"],
      defaultCategory: "Salud y Centros Médicos",
    },
    {
      id: "migration",
      regex: /\b(visa|visas|visado|radicacion|residencia|ciudadania|pasaporte|migratorio|migraciones|asilo|refugio|tramite\s+migratorio|consulado|embajada|apostilla|legalizar|abogado\s+migratorio)\b/i,
      categoryKeywords: ["gestiones migratorias y visas", "migraciones", "visas", "legal", "tramites"],
      subcategoryKeywords: ["visas", "radicacion", "residencia", "ciudadania", "tramites migratorios", "asilo", "refugio", "asesoria legal"],
      defaultCategory: "Gestiones migratorias y Visas",
    },
    {
      id: "housing",
      regex: /\b(alojamiento|hospedaje|residencia\s+estudiantil|departamento|depto|habitacion|hotel|hoteles|hostel|alquiler|piso|vivienda|estadia)\b/i,
      categoryKeywords: ["alojamiento y vivienda", "alojamiento", "vivienda", "hospedaje"],
      subcategoryKeywords: ["departamento", "departamentos", "residencia estudiantil", "habitacion", "hotel", "hostel", "alquiler"],
      defaultCategory: "Alojamiento y vivienda",
    },
    {
      id: "work",
      regex: /\b(trabajo|empleo|pasantia|pasantias|laboral|remunerado|sueldo|contratar|contrato\s+laboral|vacante|puesto\s+laboral)\b/i,
      categoryKeywords: ["empleos temporales", "trabajo y pasantias", "empleo", "trabajo", "laboral"],
      subcategoryKeywords: ["pasantias", "temporal", "trabajo", "vacante", "practicas profesionales"],
      defaultCategory: "Empleos Temporales",
    },
    {
      id: "business",
      regex: /\b(negocio|negocios|emprend|empresa|empresas|inversion|sociedad|startup|coworking|pyme|pymes|emprendimiento)\b/i,
      categoryKeywords: ["emprende y negocios", "emprendimientos y negocios", "negocios y emprendimientos", "negocios", "emprendimiento"],
      subcategoryKeywords: ["emprendimiento", "negocios", "empresa", "inversion", "pyme"],
      defaultCategory: "Emprendimientos y Negocios",
    },
    {
      id: "sports",
      regex: /\b(deporte|deportes|deportivo|futbol|futbolistica|tenis|entrena|entrenamiento|clubes|gimnasio|alto\s+rendimiento)\b/i,
      categoryKeywords: ["deportes y entrenamientos", "deporte y entrenamiento", "deporte", "entrenamiento"],
      subcategoryKeywords: ["futbol", "entrenamiento", "deporte", "clubes"],
      defaultCategory: "Deportes y Entrenamientos",
    },
    {
      id: "volunteering",
      regex: /\b(voluntariado|voluntario|voluntaria|ong|centros\s+de\s+ayuda|ayuda\s+social|ambiental|medio\s+ambiente|comunidad|escuelas|ensenar|conservacion|aves|planeta|compromiso)\b/i,
      categoryKeywords: ["voluntariados y centros de ayuda", "voluntariados", "voluntariado", "centros de ayuda"],
      subcategoryKeywords: ["voluntariado", "ong", "centros de ayuda", "ambiental", "social"],
      defaultCategory: "Voluntariados y Centros de Ayuda",
    },
    {
      id: "automotive",
      regex: /\b(auto|autos|coche|alquiler\s+de\s+auto|rent\s+a\s+car|vehiculo|transporte|flete|mudanza)\b/i,
      categoryKeywords: ["automotor", "transporte y movilidad", "transporte"],
      subcategoryKeywords: ["alquiler de autos", "rent a car", "vehiculos", "transporte"],
      defaultCategory: "Automotor",
    },
    {
      id: "languages",
      regex: /\b(idioma|idiomas|ingles|italiano|portugues|aleman|frances|clases\s+de\s+ingles|curso\s+de\s+idiomas|aprender\s+espanol|aprender\s+ingles)\b/i,
      categoryKeywords: ["educacion y centros de estudio", "educacion y centros de estudios", "idiomas", "educacion"],
      subcategoryKeywords: ["idiomas", "cursos de idiomas", "ingles", "clases de ingles"],
      defaultCategory: "Educación y Centros de Estudios",
    },
  ];

  // Fast index categories
  const categoriesList = Array.isArray(categories) ? categories : [];
  const rootCategories = categoriesList.filter((c) => !c.parentId);
  const childCategories = categoriesList.filter((c) => Boolean(c.parentId));
  const categoryById = new Map(categoriesList.map((c) => [c.id, c]));

  // 1. Check against semantic intent clusters
  for (const cluster of intentClusters) {
    if (cluster.regex.test(normQ)) {
      let matchedRoot = false;
      // Find matching root category in provided taxonomy
      for (const kw of cluster.categoryKeywords) {
        const rootMatch = rootCategories.find((cat) => normalizePlainText(cat.description).includes(normalizePlainText(kw)));
        if (rootMatch) {
          matchedCategories.add(rootMatch.description);
          matchedRoot = true;
          break;
        }
      }

      // If no root category matched in provided list, use defaultCategory
      if (!matchedRoot && cluster.defaultCategory) {
        matchedCategories.add(cluster.defaultCategory);
      }

      // Find matching subcategory in provided taxonomy
      for (const subKw of cluster.subcategoryKeywords) {
        const childMatch = childCategories.find((cat) => normalizePlainText(cat.description).includes(normalizePlainText(subKw)));
        if (childMatch) {
          matchedSubcategories.add(childMatch.description);
          const parent = childMatch.parentId ? categoryById.get(childMatch.parentId) : null;
          if (parent) {
            matchedCategories.add(parent.description);
          }
          break;
        }
      }
    }
  }

  // 2. Direct lexical & token matching against categories database
  for (const cat of categoriesList) {
    const normDesc = normalizePlainText(cat.description);
    if (!normDesc || normDesc.length < 3) continue;

    // Direct whole description inclusion
    if (normQ.includes(normDesc)) {
      if (cat.parentId) {
        matchedSubcategories.add(cat.description);
        const parent = categoryById.get(cat.parentId);
        if (parent) matchedCategories.add(parent.description);
      } else {
        matchedCategories.add(cat.description);
      }
      continue;
    }

    // Significant token matching (words of 5+ chars)
    const significantTokens = normDesc.split(/\s+/).filter((word) => word.length >= 5);
    const matchedTokenCount = significantTokens.filter((token) => normQ.includes(token)).length;
    if (significantTokens.length > 0 && matchedTokenCount >= Math.min(2, significantTokens.length)) {
      if (cat.parentId) {
        matchedSubcategories.add(cat.description);
        const parent = categoryById.get(cat.parentId);
        if (parent) matchedCategories.add(parent.description);
      } else {
        matchedCategories.add(cat.description);
      }
    }
  }

  return {
    matchedCategories: Array.from(matchedCategories),
    matchedSubcategories: Array.from(matchedSubcategories),
  };
}

