import { taxonomyUsage } from "@/app/api/_lib/taxonomyIntegrity";
import { syncTaxonomyReferences } from "@/app/lib/syncTaxonomyReferences";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    label?: string;
    labelI18n?: Record<string, string> | null;
    value?: string;
    order?: number;
    parentId?: string | null;
  };

  try {
  const updated=await prisma.$transaction(async tx=>{
    const current=await tx.filterOption.findUnique({where:{id},include:{group:true}});
    if(!current) throw new Error("NOT_FOUND");
    const label=body.label===undefined?current.label:body.label.trim();
    if(!label) throw new Error("INVALID");
    const parentId=body.parentId===undefined?current.parentId:body.parentId;
    const options=await tx.filterOption.findMany({where:{groupId:current.groupId}});
    const byId=new Map(options.map(o=>[o.id,o]));
    const seen=new Set([id]);
    for(let cursor=parentId;cursor;){ if(seen.has(cursor)||!byId.has(cursor)) throw new Error("INVALID_PARENT");seen.add(cursor);cursor=byId.get(cursor)!.parentId; }
    const renamed=label!==current.label||body.labelI18n!==undefined;
    const changedValue=body.value!==undefined&&body.value!==current.value;
    const moved=parentId!==current.parentId;
    const categories=await tx.category.findMany({where:{blockId:current.groupId}});
    const linked=categories.some(cat=>cat.description.trim().toLowerCase()===current.label.trim().toLowerCase());
    if(linked&&(renamed||changedValue||moved)) throw new Error("EDIT_CATEGORY");
    const usage=await taxonomyUsage(tx,[current.label,current.value],[id]);
    if((changedValue||moved)&&(usage.publications||usage.applications||options.some(o=>o.parentId===id))) throw new Error("IN_USE");
    if(renamed){
      const allOptions=await tx.filterOption.findMany({select:{id:true,label:true}});
      const allCategories=await tx.category.findMany({select:{description:true}});
      const norm=(v:string)=>v.trim().normalize("NFC").toLowerCase();
      if(allOptions.some(o=>o.id!==id&&[norm(label),norm(current.label)].includes(norm(o.label)))||allCategories.some(o=>[norm(label),norm(current.label)].includes(norm(o.description)))) throw new Error("AMBIGUOUS");
      const translations={...(current.labelI18n&&typeof current.labelI18n==="object"&&!Array.isArray(current.labelI18n)?current.labelI18n:{}),...(body.labelI18n??{}),es:label} as Record<string,string>;
      await syncTaxonomyReferences(tx,current.label,label,translations,[...allOptions.map(o=>o.label),...allCategories.map(o=>o.description)],current.group.taxonomyType);
    }
    return tx.filterOption.update({where:{id},data:{label,labelI18n:body.labelI18n??undefined,value:body.value,order:body.order,parentId}});
  },{isolationLevel:"Serializable",timeout:30000});

  return NextResponse.json(updated);
  } catch(error) { const message=error instanceof Error?error.message:""; return NextResponse.json({ok:false,error:message==="EDIT_CATEGORY"?"Edita esta opción desde la categoría vinculada para mantener las referencias.":"La opción tiene referencias o la modificación es ambigua. Revisa la taxonomía antes de guardar."},{status:409}); }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  const deleted=await prisma.$transaction(async tx=>{
    const current=await tx.filterOption.findUnique({where:{id}});
    if(!current)return false;
    const usage=await taxonomyUsage(tx,[current.label,current.value],[id]);
    if(usage.publications||usage.applications||await tx.filterOption.count({where:{parentId:id}})||await tx.category.count({where:{blockId:current.groupId,description:{equals:current.label,mode:"insensitive"}}}))return false;
    await tx.filterOption.delete({where:{id}});return true;
  },{isolationLevel:"Serializable",timeout:30000});
  if(!deleted)return NextResponse.json({ok:false,error:"La opción tiene referencias. Reasigna u oculta la clasificación antes de eliminarla."},{status:409});
  return NextResponse.json({ ok: true });
}
