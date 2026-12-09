export type ConditionalInput = { kind:"text"|"date"|"number"; placeholders:Partial<Record<"es"|"en"|"pt"|"it",string>> };
export type FormQuestionConfig = {
  conditionalInputs?: Record<string,ConditionalInput>;
  blockId: string;
  titles: Partial<Record<"es"|"en"|"pt"|"it", string>>;
  extraBlockIds: string[];
  extraCategoryIds: string[];
  excludedCategoryIds: string[];
  maxSelections: number;
  useDefaultSources?: boolean;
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
    const conditionalInputs: Record<string,ConditionalInput> = Object.create(null);
    if(candidate.conditionalInputs&&typeof candidate.conditionalInputs==="object"&&!Array.isArray(candidate.conditionalInputs)){
      for(const [id,raw] of Object.entries(candidate.conditionalInputs).slice(0,100)){
        if(!validId(id)||["__proto__","constructor","prototype"].includes(id)||!raw||typeof raw!=="object")continue;
        const input=raw as ConditionalInput;
        if(!["text","date","number"].includes(input.kind))continue;
        const placeholders:ConditionalInput["placeholders"]={};
        for(const lang of languages){const value=input.placeholders?.[lang];if(typeof value==="string"&&value.trim())placeholders[lang]=value.trim().slice(0,160);}
        conditionalInputs[id]={kind:input.kind,placeholders};
      }
    }
    const max = Number(candidate.maxSelections);
    questions.push({blockId:candidate.blockId,titles,conditionalInputs,extraBlockIds:ids(candidate.extraBlockIds).filter(id=>id!==candidate.blockId),extraCategoryIds:ids(candidate.extraCategoryIds),excludedCategoryIds:ids(candidate.excludedCategoryIds),maxSelections:Number.isInteger(max)&&max>=1&&max<=12?max:10,useDefaultSources:candidate.useDefaultSources!==false});
  }
  return {questions};
}
export type CatalogCategory = {id:string;description:string;descriptionI18n?:unknown;taxonomyType?:string|null;parentId?:string|null;blockId?:string|null;isPrimaryCategory?:boolean;isPublicVisible?:boolean;order?:number};
export type CatalogBlock = {id?:string;label?:string;key?:string;labelI18n?:unknown;taxonomyType?:string|null;type?:string;isPublicVisible?:boolean;isProfileBlock?:boolean};
const norm = (v:unknown)=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
const semantic = (v:unknown)=>norm(v).replace(/[^a-z0-9]+/g," ").trim();
const inherited=["","inherit","default","predeterminado"];
export type Taxonomy = "categoria"|"modalidad"|"tipos"|"actividad"|"idiomas"|"prestacion";
export function canonicalTaxonomy(v:unknown):Taxonomy|null {
  const n=semantic(v);
  const aliases:Record<Taxonomy,string[]>={categoria:["categoria","categorias","category","categories","filtro","filter","voluntariado","destino"],modalidad:["modalidad","modalidades","modality","modalities"],tipos:["tipo","tipos","type","types","tipo perfil","tipoperfil","profile type","provider type"],actividad:["actividad","actividades","activity","activities"],idiomas:["idioma","idiomas","language","languages"],prestacion:["prestacion","prestaciones","benefit","benefits"]};
  return (Object.keys(aliases) as Taxonomy[]).find(t=>aliases[t].includes(n))??null;
}
type Locale="es"|"en"|"pt"|"it";
type FieldDefinition={id:string;taxonomy:Taxonomy;phase:"basic"|"review";titles:Record<Locale,string>;aliases:string[];max:number};
export const providerQuestions:FieldDefinition[]=[
  {id:"field-foreigners",taxonomy:"categoria",phase:"basic",titles:{es:"¿Recibes a personas que vienen de otro país?",en:"Do you welcome people from other countries?",pt:"Você recebe pessoas de outros países?",it:"Accogli persone da altri paesi?"},aliases:["me reciben","reciben extranjeros","aceptacion extranjeros","foreigners","receiving"],max:1},
  {id:"field-cost",taxonomy:"categoria",phase:"basic",titles:{es:"¿Cuánto le cuesta a quien viaja?",en:"How much does it cost the traveler?",pt:"Quanto custa para quem viaja?",it:"Quanto costa a chi viaggia?"},aliases:["cuanto cuesta","costo","cost","coste"],max:3},
  {id:"field-start",taxonomy:"categoria",phase:"basic",titles:{es:"¿Cuándo puede empezar?",en:"When can they start?",pt:"Quando pode começar?",it:"Quando può iniziare?"},aliases:["cuando empieza","cuando comienza","inicio","start"],max:1},
  {id:"field-duration",taxonomy:"categoria",phase:"basic",titles:{es:"¿Cuánto tiempo se queda en el destino?",en:"How long do they stay?",pt:"Quanto tempo fica no destino?",it:"Quanto tempo rimane a destinazione?"},aliases:["cuanto dura","duracion","duration"],max:1},
  {id:"field-stage",taxonomy:"categoria",phase:"review",titles:{es:"¿En qué momento del viaje sirve?",en:"At what travel stage is it useful?",pt:"Em que etapa da viagem é útil?",it:"In quale fase del viaggio è utile?"},aliases:["en que etapa estoy","etapa","travel stage"],max:2},
  {id:"field-audience",taxonomy:"categoria",phase:"review",titles:{es:"¿Para qué perfil está pensada?",en:"Who is it designed for?",pt:"Para qual perfil é destinada?",it:"A chi è rivolta?"},aliases:["quien soy","perfil del viajero","audience"],max:10},
  {id:"field-requirements",taxonomy:"categoria",phase:"review",titles:{es:"¿Qué necesita la persona para acceder?",en:"What does the traveler need?",pt:"O que a pessoa precisa?",it:"Di cosa ha bisogno la persona?"},aliases:["que necesito","requisitos","requirements"],max:10},
  {id:"field-kind",taxonomy:"categoria",phase:"review",titles:{es:"¿Qué tipo de oferta es?",en:"What type of offer is it?",pt:"Que tipo de oferta é?",it:"Che tipo di offerta è?"},aliases:["que es","tipo de oferta","offer type"],max:1},
  {id:"field-modality",taxonomy:"modalidad",phase:"review",titles:{es:"¿Cómo la acompañas?",en:"How do you support the traveler?",pt:"Como você acompanha a pessoa?",it:"Come accompagni la persona?"},aliases:[],max:12},
  {id:"field-language",taxonomy:"idiomas",phase:"review",titles:{es:"¿En qué idiomas atiendes?",en:"Which languages do you offer?",pt:"Em quais idiomas atende?",it:"In quali lingue offri assistenza?"},aliases:[],max:12},
  {id:"field-included",taxonomy:"prestacion",phase:"review",titles:{es:"¿Qué incluye además de la oferta principal?",en:"What else is included?",pt:"O que mais está incluído?",it:"Cos'altro è incluso?"},aliases:[],max:12},
  {id:"field-excluded",taxonomy:"prestacion",phase:"review",titles:{es:"¿Qué no incluye tu oferta?",en:"What is not included?",pt:"O que não está incluído?",it:"Cosa non è incluso?"},aliases:[],max:12},
  {id:"field-type",taxonomy:"tipos",phase:"review",titles:{es:"¿Qué tipo de organización eres?",en:"What type of organization are you?",pt:"Que tipo de organização é?",it:"Che tipo di organizzazione sei?"},aliases:[],max:1},
  {id:"field-activity",taxonomy:"actividad",phase:"review",titles:{es:"¿A qué sector pertenece?",en:"Which sector do you belong to?",pt:"A qual setor pertence?",it:"A quale settore appartieni?"},aliases:[],max:12},
];
const reserved=["price","precio","tipo de publicacion","publication type","publication plan","publicationplan","vinculo","relationship"];
export function genericCatalog(categories:CatalogCategory[],blocks:CatalogBlock[]) {
  const byId=new Map(categories.map(c=>[c.id,c]));
  const allBlocks=new Map(blocks.filter(b=>b.id).map(b=>[b.id!,b]));
  const eligibleBlocks=blocks.filter(b=>b.id&&b.isPublicVisible!==false&&!b.isProfileBlock&&b.type!=="range"&&![b.key,b.label].some(v=>reserved.includes(semantic(v))));
  const allowedBlocks=new Set(eligibleBlocks.map(b=>b.id));
  function resolve(c:CatalogCategory) {
    let current:CatalogCategory|undefined=c;
    let type:Taxonomy|null=null,blockId="",primary=false,visible=true;
    const seen=new Set<string>();
    while(current) {
      if(seen.has(current.id)) return null;
      seen.add(current.id);
      if(!type&&!inherited.includes(norm(current.taxonomyType))) {
        type=canonicalTaxonomy(current.taxonomyType);
        if(!type)return null;
      }
      if(!blockId&&current.blockId) blockId=current.blockId;
      if(current.isPrimaryCategory) primary=true;
      if(current.isPublicVisible===false) visible=false;
      if(current.parentId&&!byId.has(current.parentId)) return null;
      current=current.parentId?byId.get(current.parentId):undefined;
    }
    if(!type){const raw=allBlocks.get(blockId)?.taxonomyType;type=inherited.includes(norm(raw))?"categoria":canonicalTaxonomy(raw);}
    return {type,blockId,primary,visible};
  }
  const counts=new Map<string,number>();
  for(const c of categories) counts.set(norm(c.description),(counts.get(norm(c.description))??0)+1);
  // Do not reinterpret existing ambiguous text references or include administrative blocks.
  const options=categories.flatMap(c=>{
    const r=resolve(c);
    return r&&r.type&&allowedBlocks.has(r.blockId)&&!(r.primary&&r.type==="categoria")&&c.description.trim()&&counts.get(norm(c.description))===1?[{...c,sourceBlockId:r.blockId,effectiveTaxonomy:r.type,formPublicVisible:r.visible}]:[];
  });
  return {blocks:eligibleBlocks,options};
}
export function questionTaxonomy(id:string):Taxonomy {return providerQuestions.find(f=>f.id===id)?.taxonomy??"categoria";}
export function defaultSourceIds(id:string,blocks:CatalogBlock[]) {
  const def=providerQuestions.find(f=>f.id===id);
  if(!def)return [id];
  if(def.taxonomy!=="categoria")return blocks.filter(b=>b.id).map(b=>b.id!);
  const aliases=new Set([...def.aliases,...Object.values(def.titles),def.id].map(semantic));
  return blocks.filter(b=>[b.label,b.key,...(b.labelI18n&&typeof b.labelI18n==="object"?Object.values(b.labelI18n as Record<string,unknown>):[])].some(v=>aliases.has(semantic(v)))).flatMap(b=>b.id?[b.id]:[]);
}
export function configuredQuestions(categories:CatalogCategory[],blocks:CatalogBlock[],config:ProviderFormConfig,locale:Locale) {
  const catalog=genericCatalog(categories,blocks);
  const fixed=providerQuestions.map(f=>({id:f.id,label:f.titles[locale],max:f.max}));
  const legacy=catalog.blocks.filter(b=>!providerQuestions.some(f=>f.taxonomy==="categoria"&&defaultSourceIds(f.id,blocks).includes(b.id!))).map(b=>({id:b.id!,label:localized(b.labelI18n,locale,b.label||b.key||""),max:10}));
  return [...fixed,...legacy].flatMap(b=>{
    const setting=config.questions.find(q=>q.blockId===b.id);
    const defaults=setting?.useDefaultSources!==false?defaultSourceIds(b.id,catalog.blocks):[];
    const sources=new Set([...defaults,...(setting?.extraBlockIds??[])]);
    const selected=new Set(setting?.extraCategoryIds??[]);
    const excluded=new Set(setting?.excludedCategoryIds??[]);
    const taxonomy=questionTaxonomy(b.id);
    const options=catalog.options.filter(c=>c.effectiveTaxonomy===taxonomy&&((c.formPublicVisible&&sources.has(c.sourceBlockId))||selected.has(c.id))&&!excluded.has(c.id)).map(c=>({id:c.id,value:c.description,label:localized(c.descriptionI18n,locale,c.description)}));
    return [{key:b.id,label:setting?.titles[locale]||b.label,options,maxSelections:taxonomy==="tipos"?1:setting?.maxSelections??b.max}];
  });
}
function localized(value:unknown,locale:string,fallback:string) {
  const label=value&&typeof value==="object"?(value as Record<string,unknown>)[locale]:undefined;
  return typeof label==="string"&&label.trim()?label:fallback;
}
