const PASSPORT_COUNTRY_ALIASES: Record<string, string> = {
  ar: "argentina",
  argentine: "argentina",
  argentinien: "argentina",
  cl: "chile",
  uy: "uruguay",
  py: "paraguay",
  br: "brasil",
  brazil: "brasil",
  brasilien: "brasil",
  bresil: "brasil",
  pe: "peru",
  bo: "bolivia",
  co: "colombia",
  ec: "ecuador",
  ve: "venezuela",
  mx: "mexico",
  cr: "costa rica",
  pa: "panama",
  do: "republica dominicana",
  dominicana: "republica dominicana",
  es: "espana",
  spain: "espana",
  espanha: "espana",
  spagna: "espana",
  spanien: "espana",
  espagne: "espana",
  it: "italia",
  italy: "italia",
  italie: "italia",
  italien: "italia",
  pt: "portugal",
  fr: "francia",
  france: "francia",
  frankreich: "francia",
  de: "alemania",
  germany: "alemania",
  deutschland: "alemania",
  allemagne: "alemania",
  alemanha: "alemania",
  gb: "reino unido",
  uk: "reino unido",
  "united kingdom": "reino unido",
  england: "reino unido",
  inglaterra: "reino unido",
  us: "estados unidos",
  usa: "estados unidos",
  "united states": "estados unidos",
  "united states of america": "estados unidos",
  eeuu: "estados unidos",
  ca: "canada",
  au: "australia",
  nz: "nueva zelanda",
  "new zealand": "nueva zelanda",
  jp: "japon",
  japan: "japon",
  ru: "rusia",
  russia: "rusia",
};

export function normalizePassportCountryKey(raw: unknown): string {
  const base = String(raw ?? "")
    .trim()
    .replace(/^[A-Za-z]{2}\s+(?=\p{L})/u, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[,\-/_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!base) return "";
  return PASSPORT_COUNTRY_ALIASES[base] ?? base;
}

export function resolvePublicationPassportRule(pub: any): {
  mode: "all" | "only" | "except";
  countries: string[];
} {
  const fields = (pub?.fields && typeof pub.fields === "object" ? pub.fields : {}) as Record<string, any>;
  const rawMode = String(fields.receivingCountriesMode ?? "").trim().toLowerCase();
  const legacyAll = fields.receivingCountriesAll;

  let mode: "all" | "only" | "except" = "all";
  if (rawMode === "all" || rawMode === "only" || rawMode === "except") {
    mode = rawMode;
  } else if (legacyAll === false) {
    mode = "only";
  }

  const countries = Array.isArray(fields.receivingCountries)
    ? Array.from(
        new Set(
          fields.receivingCountries
            .map((entry: unknown) => normalizePassportCountryKey(entry))
            .filter(Boolean)
        )
      )
    : [];

  return { mode, countries };
}

/**
 * Evaluates whether a publication should be visible for a given traveler passport.
 * - "all": visible for every traveler (with or without selected passport).
 * - "only": visible ONLY when the traveler selected a passport AND it is included in receivingCountries.
 * - "except": visible for travelers EXCEPT those whose selected passport is in receivingCountries.
 */
export function publicationMatchesPassport(pub: any, passportCountry?: string | null): boolean {
  const { mode, countries } = resolvePublicationPassportRule(pub);
  if (mode === "all") return true;

  const target = normalizePassportCountryKey(passportCountry);

  if (mode === "only") {
    if (!target || countries.length === 0) return false;
    return countries.includes(target);
  }

  // mode === "except"
  if (!target || countries.length === 0) return true;
  return !countries.includes(target);
}

