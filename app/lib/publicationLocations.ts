// Public, stored publication locations. Never accept a map URL from search params.
export type PublicationLocation = {key:string;country:string;city:string;mapUrl:string;source:"destination"|"primary"|"legacy"|"headquarter"};
const clean=(value:unknown)=>typeof value==="string"?value.trim():"";
export const locationKeyText=(value:unknown)=>clean(value).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
export function locationCityMatches(value:unknown, target:unknown):boolean {
  const a=locationKeyText(value),b=locationKeyText(target);
  return Boolean(a&&b&&(a===b||(" "+a+" ").includes(" "+b+" ")));
}
export function publicationLocations(pub:any):PublicationLocation[]{
  const f=pub?.fields||{};
  const list:PublicationLocation[]=[];
  const add=(source:PublicationLocation["source"],row:any)=>{
    const country=clean(row?.country),city=clean(row?.city||row?.region||row?.province);
    const mapUrl=clean(row?.mapUrl||row?.address||row?.locationAddress);
    if(!country&&!city)return;
    const key=source+":"+locationKeyText(country)+":"+locationKeyText(city);
    const existing=list.find(loc=>loc.key===key);
    if(existing){if(!existing.mapUrl&&mapUrl)existing.mapUrl=mapUrl;return;}
    list.push({key,country,city,mapUrl,source});
  };
  for(const row of Array.isArray(f.travelDestinations)?f.travelDestinations:[])add("destination",{...row,country:row?.country||pub.country});
  add("primary",{country:pub?.country,city:pub?.city,mapUrl:f.locationAddress||f.locationMapUrl||f.mapUrl});
  for(const row of Array.isArray(f.offerLocations)?f.offerLocations:[])add("legacy",{...row,country:row?.country||pub.country});
  for(const row of Array.isArray(f.headquarterLocations)?f.headquarterLocations:[])add("headquarter",{...row,country:row?.country||pub.headquarterCountry||pub.country});
  return list;
}
export function choosePublicationLocation(pub:any,cities:string[],countries:string[],normalizeCountry:(value:unknown)=>string=locationKeyText):PublicationLocation|undefined{
  const locations=publicationLocations(pub);
  const filtered=locations.filter(loc=>(!countries.length||countries.some(c=>normalizeCountry(c)===normalizeCountry(loc.country)))&&(!cities.length||cities.some(city=>locationCityMatches(loc.city,city))));
  if(!cities.length&&!countries.length)return undefined;
  if(!cities.length){
    const primary=filtered.find(loc=>loc.source==="primary");
    if(primary)return primary;
  }
  return filtered.sort((a,b)=>Number(Boolean(b.mapUrl))-Number(Boolean(a.mapUrl)))[0];
}
