import type { Prisma } from "@prisma/client";

// Operate on explicit classification selections, never on free text.
export function renameSelection(value: unknown, oldName: string, newName: string, knownLabels: string[]): unknown {
  const key = (v: string) => v.trim().normalize("NFC").toLocaleLowerCase("es");
  const oldKey=key(oldName);
  if (typeof value === "string") {
    if (key(value) === oldKey) return newName;
    if (!value.includes(",") || knownLabels.some(label => key(label) === key(value))) return value;
    // Only split a legacy comma list if it has one unambiguous interpretation in the catalog.
    const parts=value.split(",").map(part=>part.trim());
    if(parts.length>40 || parts.some(part=>!part)) return value;
    const keys=new Set(knownLabels.map(key));
    const memo=new Map<number, string[][]>();
    const parse=(i: number): string[][]=>{
      if(i===parts.length) return [[]];
      if(memo.has(i)) return memo.get(i)!;
      const result: string[][]=[];
      for(let end=i+1;end<=parts.length;end++){
        const candidate=parts.slice(i,end).join(", ");
        if(!keys.has(key(candidate))) continue;
        for(const rest of parse(end)){
          result.push([candidate,...rest]);
          if(result.length>1){memo.set(i,result);return result;}
        }
      }
      memo.set(i,result);return result;
    };
    const parsed=parse(0);
    if(parsed.length!==1 || !parsed[0].some(label=>key(label)===oldKey)) return value;
    return parsed[0].map(label=>key(label)===oldKey?newName:label).join(", ");
  }
  if(Array.isArray(value)) {
    const updated=value.map(entry=>typeof entry==="string"?renameSelection(entry,oldName,newName,knownLabels):entry);
    return updated.some((entry,i)=>entry!==value[i])?updated:value;
  }
  return value;
}

const fieldKeys = ["category", "subcategory", "categories", "subcategories", "categorySelections", "subcategorySelections", "prestaciones", "providerActivities", "providerActivity", "providerTypes", "providerType", "providerModalities", "providerModality", "languages"] as const;
const locales = ["es", "en", "pt", "it"] as const;

export async function syncTaxonomyReferences(tx: Prisma.TransactionClient, oldName: string, newName: string, translations: Record<string, string>, knownLabels: string[], taxonomyType: string) {
  const replace = (value: unknown) => renameSelection(value, oldName, newName, knownLabels);
  const isSingleLabel = (value: unknown) => typeof value === "string" && value.trim().normalize("NFC").toLocaleLowerCase("es") === oldName.trim().normalize("NFC").toLocaleLowerCase("es");
  const translated = Object.fromEntries(locales.map(locale => [locale, translations[locale]?.trim() || newName]));
  let publications = 0;
  let travelServices = 0;
  const rows = await tx.publication.findMany({ select: { id: true, updatedAt: true, category: true, categoryI18n: true, subcategory: true, subcategoryI18n: true, fields: true, activity: true, languages: true, serviceType: true, userType: true, subUserType: true } });
  for (const row of rows) {
    const data: Prisma.PublicationUpdateManyMutationInput = {};
    for (const key of ["category", "subcategory"] as const) {
      const next = replace(row[key]);
      if (typeof next === "string" && next !== row[key]) data[key] = next;
      if (isSingleLabel(row[key])) {
        const translationKey = key === "category" ? "categoryI18n" : "subcategoryI18n";
        if (JSON.stringify(row[translationKey]) !== JSON.stringify(translated)) data[translationKey] = translated;
      }
    }
    const type = taxonomyType.trim().toLowerCase();
    const scalarKeys: Array<"activity" | "serviceType" | "userType" | "subUserType"> = type === "actividad" ? ["activity"] : ["tipo", "tipos"].includes(type) ? ["serviceType"] : [];
    for (const key of scalarKeys) {
      const next = replace(row[key]);
      if (typeof next === "string" && next !== row[key]) data[key] = next;
    }
    if (["idioma", "idiomas"].includes(type)) {
      const next = replace(row.languages);
      if (next !== row.languages && next != null) data.languages = next as Prisma.InputJsonValue;
    }
    if (row.fields && typeof row.fields === "object" && !Array.isArray(row.fields)) {
      const fields = { ...row.fields };
      let changed = false;
      for (const key of fieldKeys) {
        if (!(key in fields)) continue;
        const next = replace(fields[key]);
        if (next !== fields[key]) { fields[key] = next as Prisma.JsonValue; changed = true; }
      }
      if (changed) data.fields = fields as Prisma.InputJsonObject;
    }
    if (Object.keys(data).length) {
      const result = await tx.publication.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data });
      if (result.count !== 1) throw new Error("TAXONOMY_CONFLICT");
      publications++;
    }
  }
  const services = await tx.travelService.findMany({ select: { id: true, updatedAt: true, category: true, activity: true, modality: true, typeProfile: true, languages: true, whatSearching: true } });
  for (const row of services) {
    const data: Prisma.TravelServiceUpdateManyMutationInput = {};
    const type = taxonomyType.trim().toLowerCase();
    const keys: Array<"category" | "activity" | "modality" | "typeProfile" | "languages"> = ["category"];
    if (type === "actividad") keys.push("activity");
    if (type === "modalidad") keys.push("modality");
    if (["tipo", "tipos"].includes(type)) keys.push("typeProfile");
    if (["idioma", "idiomas"].includes(type)) keys.push("languages");
    for (const key of keys) {
      const next = replace(row[key]);
      if (next !== row[key] && next != null) data[key] = next as Prisma.InputJsonValue;
    }
    // Update only explicit classification fields inside the stored application draft.
    // Free text, payment metadata and history are not renamed.
    if (typeof row.whatSearching === "string" && row.whatSearching.trim()) {
      try {
        const extra = JSON.parse(row.whatSearching);
        if (extra && typeof extra === "object" && !Array.isArray(extra)) {
          let changed = false;
          for (const object of [extra, extra.draftData]) {
            if (!object || typeof object !== "object" || Array.isArray(object)) continue;
            for (const key of fieldKeys) {
              if (!(key in object)) continue;
              const next = replace(object[key]);
              if (next !== object[key]) { object[key] = next; changed = true; }
            }
          }
          if (changed) data.whatSearching = JSON.stringify(extra);
        }
      } catch { /* Preserve malformed legacy drafts for manual review. */ }
    }
    if (Object.keys(data).length) {
      const result = await tx.travelService.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data });
      if (result.count !== 1) throw new Error("TAXONOMY_CONFLICT");
      travelServices++;
    }
  }
  return { publications, travelServices };
}
