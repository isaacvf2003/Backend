import type { Prisma } from "@prisma/client";

const keys = ["category","subcategory","categories","subcategories","categorySelections","subcategorySelections","prestaciones","providerActivities","providerActivity","providerTypes","providerType","providerModalities","providerModality","activity","modality","typeProfile","languages","serviceType","userType","subUserType"] as const;
const normalize = (v: string) => v.trim().normalize("NFC").toLocaleLowerCase("es");
function matches(value: unknown, labels: Set<string>): boolean {
  if (Array.isArray(value)) return value.some(v=>matches(v,labels));
  if (typeof value !== "string") return false;
  return labels.has(normalize(value)) || value.split(",").some(part=>labels.has(normalize(part)));
}
function fieldsMatch(value: unknown, labels:Set<string>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string,unknown>;
  return keys.some(key=>matches(record[key],labels));
}
export async function taxonomyUsage(tx: Prisma.TransactionClient, names: string[], optionIds:string[] = []) {
  const labels = new Set(names.filter(Boolean).map(normalize));
  const [publications, services, links] = await Promise.all([
    tx.publication.findMany({select:{id:true,category:true,subcategory:true,activity:true,languages:true,serviceType:true,userType:true,subUserType:true,fields:true}}),
    tx.travelService.findMany({select:{id:true,category:true,activity:true,modality:true,typeProfile:true,languages:true,whatSearching:true}}),
    optionIds.length ? tx.publicationFilterOption.findMany({where:{filterOptionId:{in:optionIds}},select:{publicationId:true}}) : Promise.resolve([]),
  ]);
  const used = new Set(links.map(row=>row.publicationId));
  for(const row of publications) if(fieldsMatch(row,labels)||fieldsMatch(row.fields,labels)) used.add(row.id);
  let applications=0;
  for(const row of services) {
    let extra: Record<string,unknown> = {};
    try { extra=JSON.parse(row.whatSearching ?? "{}") ?? {}; } catch {}
    if(fieldsMatch(row,labels)||fieldsMatch(extra,labels)||fieldsMatch(extra.draftData,labels)) applications++;
  }
  return {publications:used.size,applications};
}
export async function categoryUsage(tx: Prisma.TransactionClient, ids: string[]) {
  const categories=await tx.category.findMany({where:{id:{in:ids}},select:{description:true,blockId:true,descriptionI18n:true}});
  const options=await tx.filterOption.findMany({where:{groupId:{in:categories.flatMap(c=>c.blockId?[c.blockId]:[])}},select:{id:true,label:true,value:true}});
  const names=categories.flatMap(c=>[c.description,...(c.descriptionI18n && typeof c.descriptionI18n==="object" && !Array.isArray(c.descriptionI18n)?Object.entries(c.descriptionI18n).filter(([k,v])=>!k.startsWith("__")&&typeof v==="string").map(([,v])=>String(v)):[])]);
  const normalized=new Set(names.map(normalize));
  const related=options.filter(o=>normalized.has(normalize(o.label)));
  return taxonomyUsage(tx,[...names,...related.map(o=>o.value)],related.map(o=>o.id));
}
