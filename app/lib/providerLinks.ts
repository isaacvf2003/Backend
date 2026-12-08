// Validate public contact links without making any network request.
// This is a URL safety policy, not a malware/reputation verdict. Never fetch
// these URLs from the server without a separate DNS/redirect-aware SSRF guard.
export function normalizeProviderLink(value: unknown, kind="web"): string | null {
  if(typeof value!=="string")return null;
  const raw=value.trim();
  if(!raw||raw.length>700||/[\u0000-\u001f\u007f<>"'\\]/.test(raw))return null;
  if(kind!=="cellphone"&&kind!=="whatsapp"&&/\s/.test(raw))return null;
  if(kind==="email"){
    const email=raw.replace(/^mailto:/i,"");
    return /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email)&&email.length<=254&&!/[?&]/.test(email)?email:null;
  }
  if(kind==="cellphone"||kind==="whatsapp"){
    const phone=raw.replace(/^tel:/i,"").replace(/[ ()-]/g,"");
    if(/^\+?[0-9]{7,15}$/.test(phone))return phone;
    if(kind==="cellphone")return null;
  }
  if(/^[a-z][a-z0-9+.-]*:/i.test(raw)&&!/^https?:\/\//i.test(raw))return null;
  if(raw.startsWith("//"))return null;
  try{
    const url=new URL(/^https?:\/\//i.test(raw)?raw:"https://"+raw);
    const h=url.hostname.toLowerCase();
    if(!["http:","https:"].includes(url.protocol)||url.username||url.password||url.port||!h.includes(".")||!/^[a-z0-9.-]+$/.test(h)||h.endsWith(".")||!/\.[a-z][a-z0-9-]{1,62}$/.test(h)||/\.(?:local|localhost|internal|test|invalid|example|onion|lan|home|arpa)$/.test(h))return null;
    if(kind==="map" && !((h==="maps.google.com"||h==="maps.app.goo.gl")||((h==="google.com"||h==="www.google.com"||h==="goo.gl"||/^www\.google\.(?:com\.[a-z]{2}|[a-z]{2})$/.test(h))&&/^\/maps(?:\/|$)/.test(url.pathname))))return null;
    return url.href;
  }catch{return null;}
}
export function providerLinksAreSafe(body: Record<string,unknown>):boolean{
  const safe=(value:unknown,kind="web")=>value===undefined||value===null||value===""||(typeof value==="string"&&(!value.trim()||normalizeProviderLink(value,kind)!==null));
  if(!safe(body.website)||!safe(body.destinationMapUrl,"map")||!safe(body.headquarterMapUrl,"map")||!safe(body.professionalLink)||!safe(body.whatsappLink,"whatsapp")||!safe(body.travelerContactLink))return false;
  if(body.venues!==undefined&&(!Array.isArray(body.venues)||body.venues.length>8||body.venues.some(v=>!v||typeof v!=="object"||!safe(v.mapUrl,"map"))))return false;
  if(body.socialLinksDetailed!==undefined&&(!Array.isArray(body.socialLinksDetailed)||body.socialLinksDetailed.length>12||body.socialLinksDetailed.some(v=>!v||typeof v!=="object"||!["web","email","youtube","instagram","facebook","whatsapp","cellphone","linkedin","other"].includes(v.kind)||!safe(v.url,v.kind))))return false;
  if(body.socialLinks!==undefined&&(!Array.isArray(body.socialLinks)||body.socialLinks.length>12||body.socialLinks.some(v=>!safe(v)&&!safe(v,"email")&&!safe(v,"cellphone"))))return false;
  const safeImage=(v:unknown)=>v===undefined||v===null||v===""||(typeof v==="string"&&(/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(v)&&v.length<=1500000||normalizeProviderLink(v)!==null));
  if(!safeImage(body.providerLogo))return false;
  if(body.images!==undefined&&(!Array.isArray(body.images)||body.images.length>5||body.images.some(v=>!safeImage(v))))return false;
  const safeAsset=(v:unknown)=>v===null||v===undefined||(typeof v==="object"&&!Array.isArray(v)&&["url","secureUrl","secure_url","rawUrl"].every(k=>safeImage((v as Record<string,unknown>)[k])));
  if(!safeAsset(body.providerLogoAsset))return false;
  if(body.imageAssets!==undefined&&(!Array.isArray(body.imageAssets)||body.imageAssets.length>5||body.imageAssets.some(v=>!safeAsset(v))))return false;
  return true;
}
