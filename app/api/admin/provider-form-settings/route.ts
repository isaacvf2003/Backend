import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "@/app/api/_lib/guard";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { genericCatalog, sanitizeFormConfig, providerQuestions, questionTaxonomy } from "@/app/lib/providerFormConfig";
import { readProviderFormSettings, saveProviderFormSettings } from "@/app/lib/providerFormSettings";
export const dynamic="force-dynamic";
const fail=(error:string,status=400)=>NextResponse.json({ok:false,error},{status});
export async function GET(req:Request) {
  const guard=await requireAdmin(req);if(guard.error)return guard.error;
  try{return NextResponse.json({ok:true,...await readProviderFormSettings()},{headers:{"Cache-Control":"no-store"}})}catch{return fail("No se pudo leer la configuración.",503)}
}
export async function PUT(req:Request) {
  const guard=await requireAdmin(req);if(guard.error)return guard.error;
  try {
    if(!guard.isAutomation) await ensureSameOriginRequest();
    if(!req.body)return fail("Falta configuración.");
    const reader=req.body.getReader();const decoder=new TextDecoder();let raw="",bytes=0;
    while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>64000){await reader.cancel();return fail("Configuración demasiado grande.",413)}raw+=decoder.decode(chunk.value,{stream:true});}raw+=decoder.decode();
    const body=JSON.parse(raw);
    if(!body?.settings||!Array.isArray(body.settings.questions)||body.settings.questions.length>50||!(body.revision===null||(typeof body.revision==="string"&&Number.isFinite(Date.parse(body.revision)))))return fail("Configuración o revisión inválida.");
    const settings=sanitizeFormConfig(body.settings);
    if(settings.questions.length!==body.settings.questions.length)return fail("Hay preguntas duplicadas o inválidas.");
    const [categories,blocks]=await Promise.all([prisma.category.findMany(),prisma.filterGroup.findMany()]);
    const catalog=genericCatalog(categories,blocks);
    const blockIds=new Set(catalog.blocks.map(b=>b.id));
    const categoryById=new Map(catalog.options.map(c=>[c.id,c]));
    const fixedIds=new Set(providerQuestions.map(q=>q.id));
    for(const q of settings.questions){
      if((!fixedIds.has(q.blockId)&&!blockIds.has(q.blockId))||q.extraBlockIds.some(id=>!blockIds.has(id))||[...q.extraCategoryIds,...q.excludedCategoryIds].some(id=>categoryById.get(id)?.effectiveTaxonomy!==questionTaxonomy(q.blockId)))return fail("Hay bloques o categorías que ya no están disponibles. Actualiza el catálogo.");
    }
    const revision=await saveProviderFormSettings(settings,body.revision);
    if(!revision)return fail("La configuración cambió en otra sesión. Recarga antes de guardar.",409);
    return NextResponse.json({ok:true,settings,revision});
  }catch{return fail("No se pudo guardar la configuración.")}
}
