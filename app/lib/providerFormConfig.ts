export type FormQuestionConfig = {
  blockId: string;
  titles: Partial<Record<"es"|"en"|"pt"|"it", string>>;
  extraBlockIds: string[];
  extraCategoryIds: string[];
  excludedCategoryIds: string[];
  maxSelections: number;
};
export type ProviderFormConfig = { questions: FormQuestionConfig[] };
export const emptyFormConfig: ProviderFormConfig = { questions: [] };
const languages = ["es","en","pt","it"] as const;
const validId = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(v);
const ids = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter(validId))].slice(0,150) : [];
export function sanitizeFormConfig(input: unknown): ProviderFormConfig {
  const raw = input as {questions?:unknown} | null;
  if (!raw || !Array.isArray(raw.questions)) return emptyFormConfig;
  const seen = new Set<string>();
  const questions:FormQuestionConfig[] = [];
  for (const candidate of raw.questions.slice(0,50)) {
    if (!candidate || typeof candidate !== "object" || !validId(candidate.blockId) || seen.has(candidate.blockId)) continue;
    seen.add(candidate.blockId);
    const titles:FormQuestionConfig["titles"] = {};
    for (const lang of languages) {
      const v = candidate.titles?.[lang];
      if (typeof v === "string" && v.trim()) titles[lang] = v.trim().slice(0,160);
    }
    const max = Number(candidate.maxSelections);
    questions.push({blockId:candidate.blockId,titles,extraBlockIds:ids(candidate.extraBlockIds).filter(id=>id!==candidate.blockId),extraCategoryIds:ids(candidate.extraCategoryIds),excludedCategoryIds:ids(candidate.excludedCategoryIds),maxSelections:Number.isInteger(max)&&max>=1&&max<=10?max:10});
  }
  return {questions};
}
export type CatalogCategory = {id:string;description:string;descriptionI18n?:unknown;taxonomyType?:string|null;parentId?:string|null;blockId?:string|null;isPrimaryCategory?:boolean;isPublicVisible?:boolean;order?:number};
export type CatalogBlock = {id?:string;label?:string;key?:string;labelI18n?:unknown;taxonomyType?:string|null;type?:string;isPublicVisible?:boolean;isProfileBlock?:boolean};
const norm = (v:unknown)=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
const genericTypes=["categoria","categorias","category","categories","filtro","filter"];
const inherited=["","inherit","default","predeterminado"];
const reserved=["price","precio","tipo de publicacion","vinculo","prestacion","prestaciones","idioma","idiomas","actividad","actividades","modalidad","modalidades","tipo","tipos","profile_type","language","languages","activity","activities","modality","modalities","type","types"];
export function genericCatalog(categories:CatalogCategory[],blocks:CatalogBlock[]) {
  const byId=new Map(categories.map(c=>[c.id,c]));
  const allBlocks=new Map(blocks.filter(b=>b.id).map(b=>[b.id!,b]));
  const eligibleBlocks=blocks.filter(b=>b.id&&b.isPublicVisible!==false&&!b.isProfileBlock&&b.type!=="range"&&!reserved.includes(norm(b.key))&&!reserved.includes(norm(b.label))&&(inherited.includes(norm(b.taxonomyType))||genericTypes.includes(norm(b.taxonomyType))));
  const allowedBlocks=new Set(eligibleBlocks.map(b=>b.id));
  function resolve(c:CatalogCategory) {
    let current:CatalogCategory|undefined=c;
    let type="",blockId="",primary=false,visible=true;
    const seen=new Set<string>();
    while(current) {
      if(seen.has(current.id)) return null;
      seen.add(current.id);
      if(!type&&!inherited.includes(norm(current.taxonomyType))) type=norm(current.taxonomyType);
      if(!blockId&&current.blockId) blockId=current.blockId;
      if(current.isPrimaryCategory) primary=true;
      if(current.isPublicVisible===false) visible=false;
      if(current.parentId&&!byId.has(current.parentId)) return null;
      current=current.parentId?byId.get(current.parentId):undefined;
    }
    if(!type) type=norm(allBlocks.get(blockId)?.taxonomyType)||"categoria";
    return {type,blockId,primary,visible};
  }
  // Current publication payloads still store labels. Ambiguous labels cannot be
  // mapped safely across blocks; omit them until the persistence migrates to IDs.
  const counts=new Map<string,number>();
  for(const c of categories) counts.set(norm(c.description),(counts.get(norm(c.description))??0)+1);
  const options=categories.flatMap(c=>{
    const r=resolve(c);
    return r&&allowedBlocks.has(r.blockId)&&r.visible&&!r.primary&&genericTypes.includes(r.type)&&c.description.trim()&&counts.get(norm(c.description))===1?[{...c,sourceBlockId:r.blockId}]:[];
  });
  return {blocks:eligibleBlocks,options};
}
export function configuredQuestions(categories:CatalogCategory[],blocks:CatalogBlock[],config:ProviderFormConfig,locale:"es"|"en"|"pt"|"it") {
  const catalog=genericCatalog(categories,blocks);
  return catalog.blocks.flatMap(b=>{
    const setting=config.questions.find(q=>q.blockId===b.id);
    const sources=new Set([b.id!,...(setting?.extraBlockIds??[])]);
    const selected=new Set(setting?.extraCategoryIds??[]);
    const excluded=new Set(setting?.excludedCategoryIds??[]);
    const options=catalog.options.filter(c=>(sources.has(c.sourceBlockId)||selected.has(c.id))&&!excluded.has(c.id)).map(c=>({id:c.id,value:c.description,label:localized(c.descriptionI18n,locale,c.description)}));
    return options.length?[{key:b.id!,label:setting?.titles[locale]||localized(b.labelI18n,locale,b.label||b.key||""),options,maxSelections:setting?.maxSelections??10}]:[];
  });
}
function localized(value:unknown,locale:string,fallback:string) {
  const label=value&&typeof value==="object"?(value as Record<string,unknown>)[locale]:undefined;
  return typeof label==="string"&&label.trim()?label:fallback;
}
