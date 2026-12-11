import countryList from "@/components/countryList";
import { decodeHtmlEntities } from "./encodingUtils";
import { normalizeProviderLink } from "./providerLinks";

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

type Destination = { country: string; countryCode: string; city: string; evidence: string; mapUrl: string };

export function destinationFromDirections(html: string, visibleText: string): Destination | undefined {
  const text = " " + normalize(visibleText) + " ";
  const cleanHtml = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const candidates = new Map<string, Destination>();
  for (const anchor of cleanHtml.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])([^"']+)\1[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const label = normalize(decodeHtmlEntities(anchor[3].replace(/<[^>]*>/g, " ")));
    if (!/^(?:como llegar|get directions|directions|how to get there|como chegar|come arrivare)$/.test(label)) continue;
    const mapUrl = normalizeProviderLink(decodeHtmlEntities(anchor[2]), "map");
    if (!mapUrl) continue;
    const url = new URL(mapUrl);
    if (!/^\/maps\/dir\/?$/.test(url.pathname) || url.searchParams.get("api") !== "1") continue;
    const evidence = url.searchParams.get("destination")?.trim() ?? "";
    if (!evidence || evidence.length > 240 || /[<>\r\n]/.test(evidence)) continue;
    const parts = evidence.split(",").map(part => part.trim());
    if (parts.length < 3) continue;
    const country = countryList.find(entry => normalize(entry.name) === normalize(parts.at(-1) ?? ""));
    const city = parts.at(-2) ?? "";
    const street = normalize(parts.at(-3) ?? "");
    // The linked destination must agree with the address shown on the provider's page.
    if (!country || !city || city.length > 120 || !/^[\p{L}\p{M} .'’-]+$/u.test(city) ||
      !/\b\d+\b/.test(street) || street.length < 6 ||
      !text.includes(" " + street + " ") || !text.includes(" " + normalize(city) + " ")) continue;
    candidates.set([country.code, normalize(city), street].join(":"), {
      country: country.name, countryCode: country.code, city, evidence, mapUrl,
    });
  }
  return candidates.size === 1 ? candidates.values().next().value : undefined;
}

export function fillWebsiteDestination<T extends {key:string; value:string; evidence:string}>(
  fields: T[], destination: Destination | undefined,
): Array<T | {key:"destinationCountry" | "destinationCity"; value:string; evidence:string}> {
  if (!destination) return fields;
  const country = fields.find(field => field.key === "destinationCountry")?.value;
  const city = fields.find(field => field.key === "destinationCity")?.value;
  if (country && ![destination.country, destination.countryCode].some(value => normalize(value) === normalize(country))) return fields;
  if (city && normalize(city).replace(/^ciudad de /, "") !== normalize(destination.city)) return fields;
  return [
    ...fields,
    ...(!country ? [{key:"destinationCountry" as const, value:destination.country, evidence:destination.evidence}] : []),
    ...(!city ? [{key:"destinationCity" as const, value:destination.city, evidence:destination.evidence}] : []),
  ];
}
