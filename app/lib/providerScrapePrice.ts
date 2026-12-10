type SupportedPrice = {mode:'amount';amount:string;currency:string;period:'day'|'week'|'month'|'year'|'once'} | {mode:'negotiable'};
const periods:Record<string,RegExp>={day:/\b(?:por dia|per day|per night|por noche|por dia|al dia|diari[oa])\b/,week:/\b(?:por semana|per week|weekly|semanal)\b/,month:/\b(?:por mes|per month|monthly|mensual)\b/,year:/\b(?:por ano|per year|yearly|anual)\b/,once:/\b(?:pago unico|precio total|one.time|one time|total price|preco total)\b/};
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
export function supportedPrice(candidate:unknown,source:string):SupportedPrice|null{
 if(!candidate||typeof candidate!=='object')return null;
 const row=candidate as Record<string,unknown>;const evidence=typeof row.evidence==='string'?row.evidence.trim():'';
 if(evidence.length<8||evidence.length>240||!normalize(source).includes(normalize(evidence)))return null;
 const text=normalize(evidence);
 if(/\b(?:no incluye|does not include|not included|excluido|excludes|impuesto|tax|deposito|deposit|descuento|discount)\b/.test(text))return null;
 if(row.mode==='negotiable')return /\b(?:precio|costo|coste|tarifa|price|cost|preco)\b/.test(text)&&/\b(?:a convenir|a consultar|consultar|on request|upon request|sob consulta)\b/.test(text)?{mode:'negotiable'}:null;
 const amount=typeof row.amount==='string'?row.amount.trim():'';const currency=typeof row.currency==='string'?row.currency.toUpperCase():'';const period=typeof row.period==='string'?row.period:'';
 if(row.mode!=='amount'||!/^\d{1,9}(?:[.,]\d{1,2})?$/.test(amount)||!['ARS','USD','EUR','BRL','CLP','COP','MXN','PEN','UYU','JPY'].includes(currency)||!periods[period]||!periods[period].test(text))return null;
 if(!new RegExp('(?:^|[^0-9.,])'+amount.replace('.', '\\.')+'(?:$|[^0-9.,])').test(text)||!new RegExp('\\b'+currency.toLowerCase()+'\\b').test(text))return null;
 return {mode:'amount',amount:amount.replace(',','.'),currency,period:period as 'day'|'week'|'month'|'year'|'once'};
}
