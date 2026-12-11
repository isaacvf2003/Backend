// Isolated regression checks: no database, network, email or payment writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const ts = require('typescript');
const jwt = require('jsonwebtoken');
let token = '', row = null, dbReads = 0;
process.env.ADMIN_ALLOWED_EMAILS = 'owner@example.test,admin@example.test';
process.env.ADMIN_JWT_SECRET = 'test-only-secret-not-used-in-production';
const cache = new Map();
function load(file) {
  const resolved = path.resolve(root, file.endsWith('.ts') ? file : file + '.ts');
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const mod = new Module(resolved, module); cache.set(resolved, mod);
  mod.filename = resolved; mod.paths = Module._nodeModulePaths(path.dirname(resolved));
  const standard = mod.require.bind(mod);
  mod.require = name => {
    if (name === 'server-only') return {};
    if (name === 'next/headers') return { cookies: async () => ({ get: () => token ? { value: token } : undefined, set: () => {} }), headers: async () => new Headers() };
    if (name === '@/app/lib/prisma') return { prisma: { publication: { findUnique: async () => { dbReads++; return row; } } } };
    if (name === '@/app/lib/baseUrl') return { getBaseUrl: async () => 'https://api.example.test' };
    if (name.startsWith('@/')) return load(name.slice(2));
    if (name.startsWith('.')) {
      const candidate = path.resolve(path.dirname(resolved), name);
      if (fs.existsSync(candidate + '.ts')) return load(path.relative(root,candidate));
    }
    return standard(name);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(resolved, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, resolved);
  return mod.exports;
}
(async () => {
  const {supportedPrice}=load('app/lib/providerScrapePrice');
  assert.deepEqual(supportedPrice({mode:'amount',amount:'120',currency:'USD',period:'week',evidence:'Precio 120 USD por semana.'},'Precio 120 USD por semana.'),{mode:'amount',amount:'120',currency:'USD',period:'week'});
  assert.equal(supportedPrice({mode:'amount',amount:'120',currency:'USD',period:'month',evidence:'Precio 120 USD por semana.'},'Precio 120 USD por semana.'),null);
  assert.equal(supportedPrice({mode:'amount',amount:'120',currency:'ARS',period:'week',evidence:'Precio 120 USD por semana.'},'Precio 120 USD por semana.'),null);
  assert.deepEqual(supportedPrice({mode:'negotiable',evidence:'Precio a consultar con el oferente.'},'Precio a consultar con el oferente.'),{mode:'negotiable'});
  const titleGuide=load('app/lib/providerTitleGuidance').providerTitleGuidance('es',new Date('2026-12-11T01:00:00Z'));
  assert.ok(titleGuide.includes('2026-12-10')&&titleGuide.includes('never exceed 100')&&titleGuide.includes('tuteo'));
  const {explicitlyAcceptsAllPassports,mayRestrictPassports}=load('app/lib/providerScrapeEligibility');
  assert.equal(explicitlyAcceptsAllPassports('Recibimos a personas de todas las nacionalidades para este programa.'),true);
  assert.equal(explicitlyAcceptsAllPassports('Aceptamos visitantes extranjeros en Argentina.'),false);
  assert.equal(explicitlyAcceptsAllPassports('No aceptamos todas las nacionalidades, solo residentes.'),false);
  assert.equal(explicitlyAcceptsAllPassports('All nationalities are welcome except residents of certain countries.'),false);
  assert.equal(explicitlyAcceptsAllPassports('All passports welcome.'),true);
  assert.equal(mayRestrictPassports('Curso de español en Buenos Aires.'),false);
  assert.equal(mayRestrictPassports('Solo aceptamos pasaportes de Argentina.'),true);
  assert.equal(mayRestrictPassports('Aceptamos todas las nacionalidades excepto ciudadanos de Chile.'),true);
  // Scraped provider names must actually occur in their cited source, even if
  // the model returns a different name with an otherwise valid quotation.
  const scrapeSource=fs.readFileSync(path.join(root,'app/api/oferente-scrape/route.ts'),'utf8');
  const emailSource=scrapeSource.slice(scrapeSource.indexOf('function singlePublicEmail('),scrapeSource.indexOf('\nfunction publicSource('));
  const emailJs=ts.transpileModule(emailSource,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const singlePublicEmail=new Function('decodeHtmlEntities',emailJs+'; return singlePublicEmail;')(x=>x);
  assert.equal(singlePublicEmail('<a href="mailto:hola@ejemplo.com">Contacto</a><script>"other@test.com"</script>'),'hola@ejemplo.com');
  assert.equal(singlePublicEmail('<p>uno@ejemplo.com dos@ejemplo.com</p>'),'');
  const protectedAddress='contacto@hotel.example';
  const key=42;
  const encoded=key.toString(16).padStart(2,'0')+[...protectedAddress].map(c=>(c.charCodeAt(0)^key).toString(16).padStart(2,'0')).join('');
  assert.equal(singlePublicEmail(`<a href="/cdn-cgi/l/email-protection#${encoded}" data-cfemail="${encoded}">Correo</a>`),protectedAddress);
  assert.equal(singlePublicEmail(`<a data-cfemail="${encoded}f">Correo</a>`),'');
  assert.equal(singlePublicEmail(`<span data-cfemail="${encoded}">Correo</span><a href="mailto:reservas@hotel.example">Reservas</a>`,'www.hotel.example'),protectedAddress);
  assert.equal(singlePublicEmail('<p>contacto@other.example info@hotel.example</p>','hotel.example'),'info@hotel.example');
  const suggestionSource=scrapeSource.slice(scrapeSource.indexOf('      const suggestions:'),scrapeSource.indexOf('      const answered='));
  const suggestionJs=ts.transpileModule(suggestionSource,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const hotelEvidence='El hotel dispone de habitaciones. El desayuno buffet está incluido en la tarifa estándar. El aeropuerto está a 15 minutos.';
  const hotelQuestions=[
    {key:'field-activity',options:[{id:'hotel',value:'Hostelería, alojamiento y turismo'}],maxSelections:2},
    {key:'field-included',options:[{id:'food',value:'Alimentación y supermercado'}],maxSelections:2},
    {key:'field-excluded',options:[{id:'transport',value:'Transporte y movilidad'}],maxSelections:2},
    {key:'field-type',options:[{id:'independent',value:'Profesional independiente'}],maxSelections:1},
  ];
  const selectSuggestions=new Function('source','questions','result','evidenceKey',suggestionJs+'; return suggestions;');
  const modelSuggestions={suggestions:[
    {question:'field-type',id:'independent',evidence:'El hotel dispone de habitaciones.'},
    {question:'field-excluded',id:'transport',evidence:'El aeropuerto está a 15 minutos.'},
  ]};
  const hotelSelections=(source)=>selectSuggestions(source,hotelQuestions,modelSuggestions,s=>s.toLowerCase());
  assert.deepEqual(hotelSelections(hotelEvidence).map(row=>row.id),['hotel','food']);
  assert.deepEqual(hotelSelections(hotelEvidence.replace('está incluido','no está incluido')).map(row=>row.id),['hotel']);
  const {destinationFromDirections,fillWebsiteDestination}=load('app/lib/providerWebsiteDestination');
  const mapLink='https://www.google.com/maps/dir/?api=1&amp;destination=Hotel+Mendoza%2C+Av.+Espa%C3%B1a+1210%2C+Mendoza%2C+Argentina';
  const mapAnchor=`<a href="${mapLink}"><span>Cómo llegar</span></a>`;
  const hotelDestination=destinationFromDirections(mapAnchor,'Av. España 1210, Ciudad de Mendoza');
  assert.deepEqual(fillWebsiteDestination([],hotelDestination).map(field=>field.value),['Argentina','Mendoza']);
  assert.equal(destinationFromDirections(mapAnchor,'Av. España 1211, Ciudad de Mendoza'),undefined);
  const explicitDestinationCountry=[{key:'destinationCountry',value:'Chile',evidence:'Santiago, Chile'}];
  assert.equal(fillWebsiteDestination(explicitDestinationCountry,hotelDestination),explicitDestinationCountry);
  const extras=load('app/lib/providerWebsiteExtras');
  const sharp=require('sharp');
  const site='https://hotel.example.com/';
  const home={url:site,html:`<img alt="Logo Hotel" src="/logo.png"><meta property="og:image" content="/cover.png"><a href="/galeria">Fotos</a><a href="https://instagram.com/hotel">Instagram</a><a href="https://instagram.com/p/not-profile">Post</a><a href="https://wa.me/5492615555555">WhatsApp</a>`};
  const publicUrl=url=>url.startsWith(site)?url:null;
  assert.deepEqual(extras.providerMediaPages(home.html,site,publicUrl),[site+'galeria']);
  assert.deepEqual(extras.providerWebsiteContacts([home],site,'hola@hotel.example.com').map(c=>c.kind),['web','email','instagram','whatsapp']);
  const gallery={url:site+'galeria',html:Array.from({length:6},(_,i)=>`<img alt="Habitación ${i}" src="/room${i}.png">`).join('')};
  const fetched=[];
  const scrapedMedia=await extras.providerWebsiteImages(home,[gallery],publicUrl,async url=>{
    fetched.push(url);
    const red=url.includes('room')?Number(url.match(/room(\d)/)[1])*30+35: url.includes('logo')?210:12;
    const photo=await sharp({create:{width:420,height:340,channels:3,background:{r:red,g:40,b:60}}}).png().toBuffer();
    return new Response(photo);
  });
  assert.equal(scrapedMedia.images.length,5);
  assert.match(scrapedMedia.logo,/^data:image\/webp;base64,/);
  assert.ok(!scrapedMedia.images.includes(scrapedMedia.logo));
  assert.equal(fetched.filter(url=>url.endsWith('logo.png')).length,1);
  const supportedSource=scrapeSource.slice(scrapeSource.indexOf('function supportedFields('),scrapeSource.indexOf('\nexport async function POST'));
  const supportedJs=ts.transpileModule(supportedSource,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const validateScrapedFields=new Function('LIMITS','evidenceKey','plain',supportedJs+'; return supportedFields;')({name:160,description:4000},s=>s.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase(),s=>s.replace(/\s+/g,' ').trim());
  const sourceFixture='Argengoal ofrece experiencias deportivas para jugadores.';
  assert.deepEqual(validateScrapedFields({fields:[{key:'name',value:'Empresa ajena',evidence:sourceFixture}]},['name'],sourceFixture),[]);
  assert.equal(validateScrapedFields({fields:[{key:'name',value:'Argengoal',evidence:sourceFixture}]},['name'],sourceFixture)[0].value,'Argengoal');
  const longDescription=('**Presentación**\n'+('Experiencias deportivas para jugadores. '.repeat(20))).trim();
  assert.equal(validateScrapedFields({fields:[{key:'description',value:longDescription,evidence:sourceFixture}]},['description'],sourceFixture)[0].value,longDescription);
  const providerLinks=load('app/lib/providerLinks');
  for(const url of ['javascript:alert(1)','data:text/html,hello','file:///etc/passwd','http://localhost','http://127.0.0.1','http://2130706433','http://0x7f000001','http://[::1]','https://foo.internal','https://user:pass@google.com','https://google.com:1234','//google.com','https://google.com\\@evil.com','https://foo.local'])assert.equal(providerLinks.normalizeProviderLink(url),null);
  assert.equal(providerLinks.normalizeProviderLink('www.travelgrin.com'),'https://www.travelgrin.com/');
  assert.equal(providerLinks.normalizeProviderLink('https://www.google.com/maps/place/Mendoza','map'),'https://www.google.com/maps/place/Mendoza');
  assert.equal(providerLinks.normalizeProviderLink('https://maps.app.goo.gl/abc','map'),'https://maps.app.goo.gl/abc');
  assert.equal(providerLinks.normalizeProviderLink('https://google.com.evil.com/maps','map'),null);
  assert.equal(providerLinks.normalizeProviderLink('https://www.google.com.ar/maps/place/Mendoza','map'),'https://www.google.com.ar/maps/place/Mendoza');
  assert.equal(providerLinks.normalizeProviderLink('person@example.com','email'),'person@example.com');
  assert.equal(providerLinks.normalizeProviderLink('mailto:person@example.com?bcc=other@example.com','email'),null);
  assert.equal(providerLinks.normalizeProviderLink('+54 (261) 123-4567','cellphone'),'+542611234567');
  assert.equal(providerLinks.providerLinksAreSafe({website:'www.travelgrin.com',venues:[{mapUrl:'https://maps.app.goo.gl/abc'}],socialLinksDetailed:[{kind:'email',url:'person@example.com'}],socialLinks:['person@example.com'],images:['data:image/webp;base64,AAAA']}),true);
  assert.equal(providerLinks.providerLinksAreSafe({venues:[{mapUrl:'https://evil.com'}]}),false);
  assert.equal(providerLinks.providerLinksAreSafe({imageAssets:[{url:'javascript:alert(1)'}]}),false);
  assert.equal(providerLinks.providerLinksAreSafe({providerLogo:'data:image/svg+xml;base64,AAAA'}),false);
  assert.equal(providerLinks.providerLinksAreSafe({socialLinksDetailed:[{kind:'web',url:'https://user@google.com'}]}),false);
  assert.equal(providerLinks.providerLinksAreSafe({images:Array(6).fill('https://travelgrin.com/image.jpg')}),false);
  console.log('PASS: 28 provider link and media policy checks');
  // The same model response validator used by the provider form route.
  const assistantSource = fs.readFileSync(path.join(root,'app/api/generate-description/route.ts'),'utf8');
  const assistantStart = assistantSource.indexOf('const ASSISTANT_FIELDS =');
  const assistantEnd = assistantSource.indexOf('export async function POST',assistantStart);
  assert.ok(assistantStart>=0 && assistantEnd>assistantStart);
  const validateReply = new Function(ts.transpileModule(assistantSource.slice(assistantStart,assistantEnd),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'\nreturn validateAssistantReply;')();
  const formOptions={automatic:true,guidanceOnly:false,activeField:'description',availableFields:['title','description'],draftFields:['title','description']};
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'Asesoría migratoria para viajeros'},formOptions),true);
  assert.equal(validateReply({kind:'draft',fieldTarget:'description',text:'Ayudo a viajeros con sus trámites.'},{...formOptions,activeField:'title'}),true);
  assert.equal(validateReply({kind:'draft',fieldTarget:'included',text:'Traslados incluidos'},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'price',text:'100'},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:null,text:'Texto'},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'x'.repeat(121)},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'Título\nOtra línea'},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'description',text:'x'.repeat(501)},formOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'description',text:'Texto válido'},{...formOptions,draftFields:['title']}),false);
  assert.equal(validateReply({kind:'answer',fieldTarget:null,text:'Selecciona una categoría.'},formOptions),true);
  assert.equal(validateReply({kind:'answer',fieldTarget:'title',text:'¿Qué servicio ofreces?'},formOptions),true);
  assert.equal(validateReply({kind:'draft',text:'Texto previo'},{...formOptions,automatic:false}),true);
  assert.equal(validateReply({kind:'draft',text:'Texto previo'},{...formOptions,automatic:false,guidanceOnly:true}),false);
  const languageOptions={...formOptions,multilingual:true};
  for(const [replyLanguage,draftLanguage,example] of [
    ['es','it','Assistenza per pratiche di immigrazione'],
    ['en','en','Immigration assistance for travelers'],
    ['pt','pt','Assessoria para viajantes'],
    ['it','it','Assistenza per viaggiatori'],
    ['fr','fr','Aide aux démarches de voyage'],
    ['zh-hans','zh-hans','旅行手续咨询'],
  ]) {
    assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:example,replyLanguage,draftLanguage},languageOptions),true);
  }
  assert.equal(validateReply({kind:'answer',fieldTarget:null,text:'Posso aiutarti.',replyLanguage:'it',draftLanguage:null},languageOptions),true);
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'A title',replyLanguage:'en'},languageOptions),false);
  assert.equal(validateReply({kind:'answer',fieldTarget:null,text:'Hello'},languageOptions),false);
  assert.equal(validateReply({kind:'answer',fieldTarget:null,text:'Hello',replyLanguage:'<script>'},languageOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'price',text:'100',replyLanguage:'en',draftLanguage:'en'},languageOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'x'.repeat(121),replyLanguage:'en',draftLanguage:'en'},languageOptions),false);
  assert.equal(validateReply({kind:'draft',fieldTarget:'title',text:'A title',replyLanguage:'und',draftLanguage:'en'},languageOptions),false);
  assert.equal(validateReply({kind:'draft',text:'A title',replyLanguage:'es',draftLanguage:'en'},{...languageOptions,automatic:false,activeField:'title'}),true);
  console.log('PASS: conversational assistant field allowlist, draft length, guidance, multilingual metadata and legacy contract');
  // Taxonomy edits must only replace explicit selection values.
  const taxonomy = load('app/lib/syncTaxonomyReferences');
  const labels = ['Estudios', 'Salud', 'Arte, diseño'];
  assert.equal(taxonomy.renameSelection('Estudios', 'Estudios', 'Educación', labels), 'Educación');
  assert.deepEqual(taxonomy.renameSelection(['Estudios', 'Estudios superiores', 'Salud'], 'Estudios', 'Educación', labels), ['Educación', 'Estudios superiores', 'Salud']);
  assert.equal(taxonomy.renameSelection('Estudios, Salud', 'Estudios', 'Educación', labels), 'Educación, Salud');
  assert.equal(taxonomy.renameSelection('Estudios, Salud', 'Estudios', 'Educación', [...labels, 'Estudios, Salud']), 'Estudios, Salud');
  assert.equal(taxonomy.renameSelection('Arte, diseño', 'Arte, diseño', 'Arte y diseño', labels), 'Arte y diseño');
  assert.equal(taxonomy.renameSelection('Estudios, dato desconocido', 'Estudios', 'Educación', labels), 'Estudios, dato desconocido');
  const revision = new Date('2026-01-01T00:00:00Z');
  const updates = [];
  const serviceUpdates = [];
  const fixture = { id: 'p1', updatedAt: revision, category: 'Estudios', categoryI18n: { es: 'Estudios', en: 'Studies' }, subcategory: 'Salud', fields: { categorySelections: ['Estudios', 'Salud'], description: 'Estudios en Argentina', extra: { notes: 'Estudios' } } };
  const tx = {
    publication: {
      findMany: async () => [fixture, { id: 'p2', updatedAt: revision, category: 'Salud', fields: { description: 'Estudios' } }],
      updateMany: async args => { updates.push(args); return { count: 1 }; }
    },
    travelService: {
      findMany: async () => [{ id: 's1', updatedAt: revision, category: ['Estudios', 'Salud'] }],
      updateMany: async args => { serviceUpdates.push(args); return { count: 1 }; }
    }
  };
  assert.deepEqual(await taxonomy.syncTaxonomyReferences(tx, 'Estudios', 'Educación', { en: 'Education' }, labels, 'categoria'), { publications: 1, travelServices: 1 });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].where.updatedAt, revision);
  assert.equal(updates[0].data.category, 'Educación');
  assert.equal(updates[0].data.categoryI18n.en, 'Education');
  assert.deepEqual(updates[0].data.fields.categorySelections, ['Educación', 'Salud']);
  assert.equal(updates[0].data.fields.description, 'Estudios en Argentina');
  assert.deepEqual(updates[0].data.fields.extra, { notes: 'Estudios' });
  assert.deepEqual(fixture.fields.categorySelections, ['Estudios', 'Salud']);
  assert.deepEqual(serviceUpdates[0].data.category, ['Educación', 'Salud']);
  await assert.rejects(() => taxonomy.syncTaxonomyReferences({ ...tx, publication: { ...tx.publication, updateMany: async () => ({ count: 0 }) } }, 'Estudios', 'Educación', {}, labels, 'categoria'), /TAXONOMY_CONFLICT/);
  console.log('PASS: taxonomy selection rename, preservation of unrelated text and concurrent edit guard');
  // Stored draft classification follows taxonomy, but free text and promo labels do not.
  const draftWrites = [];
  await taxonomy.syncTaxonomyReferences({ ...tx,
    publication: { findMany: async () => [] },
    travelService: {
      findMany: async () => [{ id: 'draft', updatedAt: revision, category: ['Salud'], whatSearching: JSON.stringify({ category: ['Estudios'], contanos: 'Estudios', promoMeta: { code: 'Estudios' }, draftData: { category: ['Estudios'], description: 'Estudios' } }) }],
      updateMany: async args => { draftWrites.push(args); return { count: 1 }; }
    }
  }, 'Estudios', 'Educación', {}, labels, 'categoria');
  const draft = JSON.parse(draftWrites[0].data.whatSearching);
  assert.deepEqual(draft.category, ['Educación']);
  assert.deepEqual(draft.draftData.category, ['Educación']);
  assert.equal(draft.draftData.description, 'Estudios');
  assert.equal(draft.contanos, 'Estudios');
  assert.equal(draft.promoMeta.code, 'Estudios');
  const serviceSource = fs.readFileSync(path.join(root, 'app/api/travel-services/route.ts'), 'utf8');
  const visibilitySource = serviceSource.slice(serviceSource.indexOf('function shouldExposeInAdmin('), serviceSource.indexOf('function addUtcDays('));
  const visible = new Function(ts.transpileModule(visibilitySource, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText + '\nreturn shouldExposeInAdmin;')();
  assert.equal(visible({ publicationPlan: 'featured', paymentStatus: 'pending', discountedPlanAmount: 0 }), false);
  assert.equal(visible({ publicationPlan: 'featured', paymentStatus: 'failed' }), false);
  assert.equal(visible({ publicationPlan: 'featured', paymentStatus: 'paid', discountedPlanAmount: 0 }), true);
  assert.equal(visible({ publicationPlan: 'basic_free' }), true);
  assert.equal(visible({ publicationPlan: 'featured', requestKind: 'edit_publication' }), true);
  assert.equal(visible({ publicationPlan: 'featured', paymentStatus: 'paid', adminArchived: true }), false);
  const portalSource = fs.readFileSync(path.join(root, 'app/api/_lib/providerPortal.ts'), 'utf8');
  const consumeSource = portalSource.slice(portalSource.indexOf('export async function consumeProviderPortalMagicLink('), portalSource.indexOf('export function signProviderPortalSession('));
  const portalExports = {};
  let consumed = false, linkQueries = 0;
  const fakePortalPrisma = { $queryRaw: async (parts) => {
    linkQueries++;
    const sql = parts.join('?');
    assert.ok(sql.includes('used_at IS NULL') && sql.includes('expires_at > NOW()') && sql.includes('RETURNING email'));
    if (consumed) return [];
    consumed = true;
    return [{email: 'OWNER@example.test'}];
  }};
  new Function('exports', 'prisma', 'ensureProviderPortalTables', 'hashMagicToken', 'normalizeEmail', ts.transpileModule(consumeSource, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText)(portalExports, fakePortalPrisma, async () => {}, x => x, x => x.toLowerCase());
  assert.equal(await portalExports.consumeProviderPortalMagicLink('invalid'), null);
  assert.equal(linkQueries, 0);
  const concurrent = await Promise.all([portalExports.consumeProviderPortalMagicLink('a'.repeat(43)), portalExports.consumeProviderPortalMagicLink('a'.repeat(43))]);
  assert.deepEqual(concurrent.sort(), ['owner@example.test', null].sort());
  console.log('PASS: draft taxonomy, payment review visibility and atomic magic-link consumption (mocked database)');
  const search = load('app/lib/aiSmartSearch');
  const only = (country, passport) => ({country, fields:{receivingCountriesMode:'only',receivingCountries:[passport]}});
  const except = (country, passport) => ({country,fields:{receivingCountriesMode:'except',receivingCountries:[passport]}});
  const contextual = (q,passport,destination) => search.resolveSearchConstraints(search.parseContextualIntent(q),passport,destination);
  const volunteering = contextual('Busco voluntariados en Brasil que incluyan alojamiento','','');
  assert.equal(volunteering.intent, 'volunteering');
  assert.ok(volunteering.intents.includes('housing'));
  assert.deepEqual(volunteering.targetCountries, ['brasil']);
  const typed = contextual('Quiero estudiar en Italia con pasaporte argentino','','');
  assert.equal(typed.targetPassport,'argentina');
  assert.deepEqual(typed.targetCountries,['italia']);
  assert.equal(search.matchesSearchConstraints(only('Italia','Argentina'),typed),true);
  assert.equal(search.matchesSearchConstraints(only('Italia','Chile'),typed),false);
  assert.equal(search.matchesSearchConstraints(except('Italia','Argentina'),typed),false);
  assert.equal(search.matchesSearchConstraints(only('Argentina','Argentina'),typed),false);
  assert.equal(search.queryWithSelectedDestination('Quiero estudiar medicina','Argentina'),'Quiero estudiar medicina en argentina');
  assert.equal(search.queryWithSelectedDestination('Quiero estudiar medicina en Italia','Argentina'),'Quiero estudiar medicina en Italia');
  assert.equal(search.queryWithSelectedDestination('Quiero estudiar medicina en i',''),'Quiero estudiar medicina en i');
  const selected = contextual('Quiero estudiar','Argentina','Italia');
  assert.equal(search.matchesSearchConstraints(only('Italia','Argentina'),selected,'Italia'),true);
  assert.equal(search.matchesSearchConstraints(only('Italia','Chile'),selected,'Italia'),false);
  const unknown = contextual('Quiero estudiar','','Italia');
  assert.equal(unknown.targetPassport,null);
  assert.equal(search.matchesSearchConstraints(only('Italia','Chile'),unknown,'Italia'),true);
  assert.equal(search.matchesSearchConstraints(only('Chile','Chile'),unknown,'Italia'),false);
  const conflict = contextual('Quiero estudiar en Italia con pasaporte chileno','Argentina','');
  assert.equal(conflict.targetPassport,'argentina');
  assert.equal(search.matchesSearchConstraints(only('Italia','Chile'),conflict),false);
  assert.equal(search.matchesSearchConstraints(only('Italia','Argentina'),conflict),true);
  const explicitCountry = contextual('Quiero estudiar en Italia con pasaporte de Argentina','','');
  assert.deepEqual(explicitCountry.targetCountries,['italia']);
  assert.equal(search.extractPassportEntities('I have an Argentine passport and want to study in Italy'),'argentina');
  assert.equal(search.extractPassportEntities('Quiero viajar a Italia'),null);
  console.log('PASS: passport/destination separation, selected passport precedence and hard catalog eligibility');
  // A campus directory is not proof of a particular degree at that campus.
  const officeQuery='estoy buscando alquileres oficinas en mendoza';
  const officeIntent=search.resolveSearchConstraints(search.parseContextualIntent(officeQuery),'Argentina','Argentina');
  const universityOffice={title:'Potencia tu futuro profesional con educación innovadora',publisherName:'Universidad de prueba',category:'Negocios y emprendimiento',description:'Carreras universitarias. Oficina de informes.',country:'Argentina',city:'Mendoza',fields:{}};
  const actualOffice={title:'Encuentra oficinas flexibles ideales para potenciar tu negocio',publisherName:'Proveedor de prueba',category:'Negocios y emprendimiento',description:'Alquiler de oficinas privadas en Mendoza.',country:'Argentina',city:'Mendoza',fields:{}};
  assert.equal(search.supportsConcreteSearchOffer(universityOffice,officeQuery),false);
  assert.equal(search.calculateSmartSearchScore(universityOffice,officeQuery,officeIntent,'Argentina'),0);
  assert.equal(search.supportsConcreteSearchOffer(actualOffice,officeQuery),true);
  assert.ok(search.calculateSmartSearchScore(actualOffice,officeQuery,officeIntent,'Argentina')>0);
  const uni = {title:'Universidad de prueba',category:'Estudios',country:'Argentina',city:'Mendoza',fields:{headquarterLocations:[{city:'Mendoza'},{city:'Córdoba'}]},description:'Ofrecemos Medicina. Tenemos sede en Mendoza.'};
  const careerCheck=(pub,city)=>search.verifyInstitutionCareerOffering(pub,'medicina',[city]).matches;
  assert.equal(careerCheck(uni,'mendoza'),false);
  const locationTools=load('app/lib/publicationLocations');
  const branchFixture={...uni,city:'Buenos Aires',fields:{locationAddress:'Calle Central 100, Buenos Aires',headquarterLocations:[{country:'Argentina',city:'Córdoba',mapUrl:'Calle Córdoba 200, Córdoba'},{country:'Argentina',city:'Mendoza',mapUrl:'Calle Mendoza 300, Mendoza'}],careerOfferings:[{name:'Medicina',city:'Córdoba'}]},description:'Carrera de Medicina'};
  const selectedBranch=locationTools.choosePublicationLocation(branchFixture,['cordoba'],['Argentina']);
  assert.equal(selectedBranch.city,'Córdoba');
  assert.equal(selectedBranch.mapUrl,'Calle Córdoba 200, Córdoba');
  assert.equal(locationTools.publicationLocations(branchFixture).find(loc=>loc.key===selectedBranch.key).mapUrl,selectedBranch.mapUrl);
  assert.equal(locationTools.choosePublicationLocation(branchFixture,['rosario'],['Argentina']),undefined);
  assert.equal(careerCheck(branchFixture,'cordoba'),true);
  assert.equal(careerCheck(branchFixture,'mendoza'),false);
  assert.equal(careerCheck({...uni,description:'Medicina se dicta en Córdoba y Mendoza.'},'cordoba'),true);
  assert.equal(careerCheck({...uni,description:'Medicina se dicta en Córdoba y Mendoza.'},'mendoza'),true);
  assert.equal(careerCheck({...uni,description:'',fields:{extraDescriptions:[{title:'Medicina',body:'<p>Sede de cursado: Córdoba</p>'}]}},'cordoba'),true);
  assert.equal(careerCheck({...uni,description:'',__officialEvidencePages:[{url:'https://example.test/medicina',text:'Medicina\nModalidad presencial en Córdoba'}]},'cordoba'),true);
  assert.equal(careerCheck({...uni,__officialEvidencePages:[{url:'https://example.test/medicina',text:'Medicina se dicta exclusivamente en Córdoba.'}]},'mendoza'),false);
  assert.equal(careerCheck({...uni,__officialEvidencePages:[{url:'https://example.test/medicina',text:'Medicina se dicta exclusivamente en Córdoba.'}]},'cordoba'),true);
  assert.equal(careerCheck({...uni,description:'Medicina en Córdoba y Derecho en Mendoza'},'mendoza'),false);
  assert.equal(careerCheck({...uni,description:'Medicina se dicta en Mendoza',__officialEvidencePages:[{url:'https://example.test/medicina',text:'Medicina se dicta exclusivamente en Córdoba.'}]},'mendoza'),false);
  assert.equal(careerCheck({...uni,description:'Medicina próximamente en Mendoza'},'mendoza'),false);
  assert.equal(careerCheck({...uni,description:'Medicina no se dicta en Mendoza'},'mendoza'),false);
  assert.equal(careerCheck({...uni,description:'Medicina se dicta en Mendoza'},'mendoza'),true);
  assert.equal(careerCheck({...uni,fields:{careerOfferings:[{name:'Medicina',city:'Mendoza'}]}},'mendoza'),true);
  assert.equal(careerCheck({...uni,__officialEvidencePages:[{url:'https://example.test/medicina',text:'Carrera de Medicina'},{url:'https://example.test/sedes',text:'Campus Mendoza'}]},'mendoza'),false);
  assert.equal(search.verifyInstitutionCareerOffering({...uni,description:'Noticias de medicina y salud'},'medicina',[]).matches,false);
  assert.equal(search.verifyInstitutionCareerOffering({...uni,description:'Carrera de Medicina en Córdoba'},'medicina',[]).matches,true);
  const sourceFor=load('app/lib/smartSearchScraping').resolvePublicationVerificationSource;
  assert.deepEqual(sourceFor({website:'https://university.example/carreras',description:'https://other.example/medicina'}),{url:'https://university.example/carreras',source:'website'});
  assert.deepEqual(sourceFor({website:'www.university.example',description:'https://other.example'}),{url:'https://www.university.example/',source:'website'});
  assert.deepEqual(sourceFor({description:'<a href="https://university.example/medicina">Carrera</a>'}),{url:'https://university.example/medicina',source:'description'});
  assert.deepEqual(sourceFor({description:'https://instagram.com/example https://university.example/medicina.'}),{url:'https://university.example/medicina',source:'description'});
  assert.equal(sourceFor({website:'javascript:alert(1)',description:'https://other.example'}),null);
  assert.equal(sourceFor({description:'https://user:secret@university.example/medicina'}),null);
  assert.equal(sourceFor({fields:{aiScraperMeta:{customDescPrompt:'https://other.example'}}}),null);
  assert.equal(search.correctSearchQuery('estidiar medisina en argntina'),'estudiar medicina en argentina');
  assert.equal(search.correctSearchQuery('estidiar medisina en i'),'estudiar medicina en i');
  assert.equal(search.parseContextualIntent('estidiar medisina en i').targetCountry,null);
  const suggestionPicker=load('app/lib/catalogSuggestions').selectCatalogSuggestionCandidates;
  const opts={locale:'es',query:'estidiar medisina en mendoza',destinationCountry:'',passportCountry:'',rotateSeed:0,limit:8};
  const candidates=suggestionPicker([
    {...uni,id:'correct',description:'Carrera de Medicina en Mendoza.'},
    {...uni,id:'wrong-city',description:'Medicina se dicta exclusivamente en Córdoba.'},
    {id:'football',title:'Entrena en clubes de fútbol',category:'Deportes',country:'Argentina',city:'Mendoza',description:'Formación deportiva y académica.'}
  ],opts);
  assert.ok(candidates.some(row=>row.pub.id==='correct'));
  assert.ok(candidates.every(row=>row.pub.id==='correct'));
  const nationalCatalog=[{...uni,id:'med',description:'Carrera de Medicina en Córdoba.'},{...uni,id:'other-country',country:'Chile',description:'Carrera de Medicina en Santiago.'}];
  const selectedNational=suggestionPicker(nationalCatalog,{...opts,query:'Quiero estudiar medicina',destinationCountry:'Argentina'});
  const writtenNational=suggestionPicker(nationalCatalog,{...opts,query:'Quiero estudiar medicina en Argentina',destinationCountry:''});
  assert.ok(selectedNational.some(row=>row.pub.id==='med'));
  const academicFixture={id:'medical-program',title:'Tu futuro profesional',publisherName:'Institución de prueba',category:'Estudios',country:'Argentina',city:'Córdoba',fields:{categorySelections:['Universidades'],extraDescriptions:[{title:'Carreras de grado',body:'<ul><li>Medicina</li><li>Derecho</li></ul>'}]}};
  const coursesFixture={...academicFixture,id:'courses-only',fields:{categorySelections:['Universidades']},description:'Cursos de idiomas y deporte'};
  const veterinaryFixture={...academicFixture,fields:{categorySelections:['Universidades']},description:'Carrera de Medicina Veterinaria'};
  for(const query of ['quiero estudiar medicina','estudiar medicina','quiero estudair medicina']){
    for(const destination of ['', 'Argentina']){
      const effective=search.queryWithSelectedDestination(query,destination);
      const intent=search.resolveSearchConstraints(search.parseContextualIntent(effective),'Argentina',destination);
      assert.equal(intent.requiredCareer,'medicina');
      assert.ok(search.calculateSmartSearchScore(academicFixture,effective,intent,destination)>0);
      assert.equal(search.calculateSmartSearchScore(coursesFixture,effective,intent,destination),0);
      assert.equal(search.verifyInstitutionCareerOffering(veterinaryFixture,'medicina',[]).matches,false);
      assert.equal(search.calculateSmartSearchScore({...academicFixture,fields:{...academicFixture.fields,receivingCountriesMode:'except',receivingCountries:['Argentina']}},effective,intent,destination),0);
    }
  }
  assert.equal(search.verifyInstitutionCareerOffering(academicFixture,'medicina',['mendoza']).matches,false);
  const natural=load('app/lib/catalogSuggestions').naturalCatalogPhrase;
  assert.equal(natural('Vivi tu primera experiencia académica internacional en la UNC','es'),'Quiero hacer un intercambio universitario');
  assert.equal(natural('Busco a la propuesta oficial','es'),'');
  assert.equal(natural('Mentores y emprendimiento','es'),'Quiero emprender y necesito orientación');
  assert.deepEqual(selectedNational.map(row=>row.pub.id),writtenNational.map(row=>row.pub.id));
  const excluded=search.parseContextualIntent('quiero estudiar medicina pero no en cordoba');
  assert.ok(excluded.excludedCities.includes('cordoba'));
  assert.ok(!excluded.targetCities.includes('cordoba'));
  assert.equal(search.matchesSearchConstraints({city:'Córdoba',country:'Argentina'},excluded),false);
  console.log('PASS: degree and campus evidence must be linked; official contradictions and future programs excluded; website source precedence; typo and suggestion regressions');
  // Provider failover with mocked fetch: no actual AI keys or network calls.
  const smartSource = fs.readFileSync(path.join(root, 'app/lib/aiSmartSearch.ts'), 'utf8');
  const adapterStart = smartSource.indexOf('function extractJsonObject(');
  const adapterEnd = smartSource.indexOf('/**', smartSource.indexOf('  return null;\n}', smartSource.indexOf('export async function callUniversalSearchLLM(')));
  assert.ok(adapterStart >= 0 && adapterEnd > adapterStart);
  const adapterCode = ts.transpileModule(smartSource.slice(adapterStart, adapterEnd), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const modelSource = fs.readFileSync(path.join(root, 'app/lib/geminiModels.ts'), 'utf8');
  const modelCode = ts.transpileModule(modelSource, { compilerOptions: {module: ts.ModuleKind.CommonJS,target: ts.ScriptTarget.ES2022} }).outputText;
  const loadModels = (env, fakeFetch) => { const out = {}; new Function('exports','process','fetch',modelCode)(out,{env},fakeFetch); return out; };
  const loadAdapter = (out, env, fakeFetch, reserve, logger = console) => new Function('exports','process','fetch','reserveAiBudget','console','geminiModelSequence','geminiResponseText','discoverGeminiFlashModels','preferredGeminiModels',adapterCode)(out,{env},fakeFetch,reserve,logger,loadModels(env,fakeFetch).geminiModelSequence,loadModels(env,fakeFetch).geminiResponseText,loadModels(env,fakeFetch).discoverGeminiFlashModels,loadModels(env,fakeFetch).preferredGeminiModels);
  const adapterExports = {};
  const attempts = [];
  const fakeFetch = async url => {
    attempts.push(String(url));
    if (String(url).includes('/models?')) return Response.json({models:[]});
    if (String(url).includes('generativelanguage')) return Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ kind: 'draft', text: 'Oferta real' }) } }] });
  };
  let quotaAllowed = true, reservations = 0;
  loadAdapter(adapterExports, { GEMINI_API_KEY: 'mock-gemini', OPENAI_API_KEY: 'mock-openai' }, fakeFetch, async () => { reservations++; return quotaAllowed; });
  const answer = await adapterExports.callUniversalSearchLLM('test', { provider: 'gemini', validate: v => v.kind === 'draft' && typeof v.text === 'string' });
  assert.equal(answer.text, 'Oferta real');
  assert.equal(attempts.length, 4);
  assert.ok(attempts[0].includes('gemini-3.5-flash-lite'));
  assert.ok(attempts[1].includes('gemini-3.8-flash'));
  assert.ok(attempts[3].includes('api.openai.com'));
  console.log('PASS: Gemini invalid JSON shape falls back to OpenAI');
  attempts.length = 0;
  const previousReservations = reservations;
  const providerAnswer = await adapterExports.callUniversalSearchLLM('test', { provider: 'gemini', diagnosticContext: 'provider-form', validate: v => v.kind === 'draft' });
  assert.equal(providerAnswer, null);
  assert.ok(attempts.some(url => url.includes('generativelanguage')));
  assert.ok(attempts.every(url => !url.includes('api.openai.com')));
  console.log('PASS: provider form never falls back to OpenAI when Gemini fails');
  reservations = previousReservations;
  const providerFallback = {}, providerRequests = [];
  loadAdapter(providerFallback, {GEMINI_API_KEY:'fixture',GEMINI_SEARCH_MODEL:'gemini-3.5-flash-lite'}, async url=>{
    const u=String(url);
    if(u.includes('/models?'))return Response.json({models:[
      {name:'models/gemini-3.8-flash',supportedGenerationMethods:['generateContent']},
      {name:'models/gemini-3.5-flash-lite',supportedGenerationMethods:['generateContent']}
    ]});
    providerRequests.push(u);
    if(u.includes('gemini-3.5-flash-lite:'))return new Response('',{status:503});
    return Response.json({candidates:[{content:{parts:[{text:'{"fields":[]}' }]}}]});
  },async()=>true);
  assert.deepEqual(await providerFallback.callUniversalSearchLLM('test',{diagnosticContext:'provider-form',validate:v=>Array.isArray(v.fields)}),{fields:[]});
  assert.equal(providerRequests.length,2);
  assert.ok(providerRequests[0].includes('gemini-3.5-flash-lite:'));
  assert.ok(providerRequests[1].includes('gemini-3.8-flash:'));
  console.log('PASS: provider form prefers the configured Gemini model and retries a 503 with another Gemini model');
  const liteFallback = {}, liteAttempts = [];
  loadAdapter(liteFallback, {GEMINI_API_KEY:'fixture',GEMINI_SEARCH_MODEL:'gemini-3.5-flash-lite'}, async url=>{
    const u=String(url);
    if(u.includes('/models?'))return Response.json({models:['gemini-3.8-flash','gemini-3.6-flash-lite','gemini-3.5-flash-lite'].map(name=>({name:'models/'+name,supportedGenerationMethods:['generateContent']}))});
    liteAttempts.push(u);
    if(u.includes('gemini-3.5-flash-lite:'))return new Response('',{status:503});
    return Response.json({candidates:[{content:{parts:[{text:'{"fields":[]}' }]}}]});
  },async()=>true);
  assert.deepEqual(await liteFallback.callUniversalSearchLLM('test',{diagnosticContext:'provider-form',validate:v=>Array.isArray(v.fields)}),{fields:[]});
  assert.ok(liteAttempts[0].includes('gemini-3.5-flash-lite:'));
  assert.ok(liteAttempts[1].includes('gemini-3.6-flash-lite:'));
  const splitExports = {};
  loadAdapter(splitExports, {GEMINI_API_KEY: 'fixture'},
    async () => Response.json({candidates: [{content: {parts: [{thought: true, text: 'internal'}, {text: '{"kind":"draft",'}, {text: '"text":"Oferta real"}'}]}}]}),
    async () => true);
  assert.equal((await splitExports.callUniversalSearchLLM('test', {provider:'auto', validate: v => v.kind === 'draft'})).text, 'Oferta real');

  assert.equal(reservations, 3);
  quotaAllowed = false;
  assert.equal(await adapterExports.callUniversalSearchLLM('budget denied', { provider: 'gemini' }), null);
  assert.equal(attempts.length, 4, 'An exhausted quota must never call a paid provider');
  // Current models, discovery and OpenAI are bounded fallback paths.
  const fallbackExports = {}, fallbackAttempts = [];
  let fallbackReservations = 0;
  loadAdapter(fallbackExports, {GEMINI_API_KEY:'mock-gemini', GEMINI_SEARCH_MODEL:'gemini-9.0-flash'},
    async url => {
      const u = String(url); fallbackAttempts.push(u);
      if (u.includes('/models?')) return Response.json({models:[
        {name:'models/gemini-3.6-flash',supportedGenerationMethods:['generateContent']},
        {name:'models/gemini-9.0-flash-image',supportedGenerationMethods:['generateContent']}
      ]});
      if (u.includes('gemini-3.6-flash:')) return Response.json({candidates:[{content:{parts:[{text:'{"kind":"answer","text":"Respuesta de prueba"}'}]}}]});
      return new Response('',{status:404});
    }, async () => { fallbackReservations++; return true; });
  const fallbackAnswer = await fallbackExports.callUniversalSearchLLM('test',{provider:'auto',validate:v=>v.kind==='answer'});
  assert.equal(fallbackAnswer.text,'Respuesta de prueba');
  assert.equal(fallbackAttempts.length,5);
  assert.equal(fallbackReservations,4);
  assert.ok(!fallbackAttempts.some(u=>u.includes('flash-image')));
  const limitedExports = {}, limitedAttempts = [];
  loadAdapter(limitedExports,{GEMINI_API_KEY:'mock-gemini',OPENAI_API_KEY:'mock-openai'},async (url,init)=>{
    const u=String(url); limitedAttempts.push(u);
    if(u.includes('/models?')) return Response.json({models:[]});
    if(u.includes('generativelanguage')) return new Response('',{status:429});
    if(JSON.parse(init.body).model==='gpt-4o-mini') return new Response('',{status:404});
    return Response.json({choices:[{message:{content:'{"kind":"draft","text":"Oferta real"}'}}]});
  },async()=>true);
  assert.equal((await limitedExports.callUniversalSearchLLM('test',{provider:'auto'})).text,'Oferta real');
  assert.equal(limitedAttempts.length,5);
  console.log('PASS: bounded current Gemini, discovery and OpenAI model fallback');
  // Diagnostics report only fixed metadata, never credentials, prompts or response bodies.
  const diagnosticExports = {}, diagnostics = [];
  const fakeConsole = { warn: (...args) => diagnostics.push(args) };
  loadAdapter(diagnosticExports, { GEMINI_API_KEY: 'secret-fixture' },
    async () => new Response('private-response-fixture', { status: 403 }),
    async () => true, fakeConsole);
  assert.equal(await diagnosticExports.callUniversalSearchLLM('private-prompt-fixture', { provider: 'auto', diagnosticContext: 'provider-assistant' }), null);
  const logged = JSON.stringify(diagnostics);
  assert.ok(logged.includes('http_error') && logged.includes('403'));
  for (const secret of ['secret-fixture', 'private-response-fixture', 'private-prompt-fixture']) assert.ok(!logged.includes(secret));
  // Budget diagnostics remain fail-closed and distinguish quota from storage failures.
  const budgetSource = fs.readFileSync(path.join(root, 'app/lib/aiBudget.ts'), 'utf8').replace('import { prisma } from \"@/app/lib/prisma\";', '');
  const budgetCode = ts.transpileModule(budgetSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const budgetFor = (env, fakePrisma, fakeFetch = fetch) => { const out = {}; new Function('exports', 'process', 'prisma', 'fetch', budgetCode)(out, {env}, fakePrisma, fakeFetch); return out; };
  const budgetReasons = [];
  const failingDb = { $executeRaw: async () => { throw new Error('private db details'); } };
  assert.equal(await budgetFor({ AI_PAID_DISABLED: 'true' }, failingDb).reserveAiBudget('test', 100, x => budgetReasons.push(x)), false);
  assert.equal(await budgetFor({ AI_DAILY_RESERVED_TOKEN_LIMIT: '0' }, failingDb).reserveAiBudget('test', 100, x => budgetReasons.push(x)), false);
  assert.equal(await budgetFor({AI_ENFORCE_SHARED_BUDGET:'true'}, failingDb).reserveAiBudget('test', 100, x => budgetReasons.push(x)), false);
  const exhaustedDb = { $executeRaw: async () => 1, $transaction: async fn => fn({ $executeRaw: async () => 0 }) };
  assert.equal(await budgetFor({AI_DAILY_RESERVED_TOKEN_LIMIT:'1000000'}, exhaustedDb).reserveAiBudget('test', 100, x => budgetReasons.push(x)), false);
  assert.deepEqual(budgetReasons, ['paid_disabled', 'request_exceeds_limit', 'storage_error', 'limit_exhausted']);
  console.log('PASS: explicitly enabled budget failure diagnostics remain fail-closed');
  // The existing Gemini-only deployment works without touching budget storage.
  let dbCalls = 0, providerCalls = 0;
  const unusedDb = { $executeRaw: async () => { dbCalls++; throw new Error('must not access budget storage'); } };
  const providerFetch = async () => { providerCalls++; return Response.json({ok:true}); };
  const providerQuota = budgetFor({GEMINI_API_KEY:'fixture'}, unusedDb, providerFetch);
  assert.equal(await providerQuota.reserveAiBudget('test', 100), true);
  assert.equal(await budgetFor({AI_QA_RESERVED_TOKEN_TOP_UP:'1000000'}, unusedDb).reserveAiBudget('test', 100), true);
  assert.equal((await providerQuota.budgetedAiFetch('https://generativelanguage.googleapis.com/v1beta/models/test:generateContent', {method:'POST',body:JSON.stringify({contents:[]})})).status, 200);
  assert.equal(providerCalls, 1);
  assert.equal(dbCalls, 0);
  await assert.rejects(() => providerQuota.budgetedAiFetch('https://example.test/', {method:'POST',body:'{}'}), /AI_PROVIDER_NOT_ALLOWED/);
  await assert.rejects(() => budgetFor({AI_PAID_DISABLED:'true'}, unusedDb, providerFetch).budgetedAiFetch('https://generativelanguage.googleapis.com/v1beta/models/test:generateContent', {method:'POST',body:'{}'}), /AI_BUDGET_EXHAUSTED/);
  assert.equal(providerCalls, 1);
  assert.equal(dbCalls, 0);
  assert.equal(await budgetFor({AI_MONTHLY_RESERVED_TOKEN_LIMIT:'invalid'}, unusedDb).reserveAiBudget('test',100),false);
  console.log('PASS: default provider quota needs no shared counter and preserves outbound guards');
  // Provider MFA must limit repeated invalid codes before any MFA storage access.
  for (const kind of ['register', 'verify']) {
    const src = fs.readFileSync(path.join(root, `app/api/provider-portal/mfa/${kind}/route.ts`), 'utf8');
    const code = ts.transpileModule(src, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
    const mfa = {}, attemptsByKey = new Map();
    const fakeSecurity = {
      rejectLargeRequest: req => Number(req.headers.get('content-length')) > 4096 ? Response.json({}, {status: 413}) : null,
      rateLimitShared: async (_req, key, max) => { const n = (attemptsByKey.get(key) || 0) + 1; attemptsByKey.set(key, n); return n > max ? Response.json({}, {status: 429}) : null; },
      rateLimitSharedGlobal: async (key, max) => { const n = (attemptsByKey.get(key) || 0) + 1; attemptsByKey.set(key, n); return n > max ? Response.json({}, {status: 429}) : null; },
    };
    const imports = name => {
      if (name === 'next/server') return { NextResponse: { json: (body, init) => Response.json(body, init) } };
      if (name === '@/app/api/_lib/security') return fakeSecurity;
      if (name === 'node:crypto') return require('node:crypto');
      if (name === '@/app/api/_lib/providerMfa') return { verifyMfaSetupToken: token => token === 'valid-test' ? {email:'qa@example.test', tempSecret:'fixture'} : null, verifyMfaVerifyToken: token => token === 'valid-test' ? {email:'qa@example.test'} : null, verifyTOTP: () => false, getProviderMfaSecret: async () => 'fixture' };
      if (name === '@/app/api/_lib/providerPortal') return {};
      throw new Error('Unexpected import: ' + name);
    };
    new Function('exports', 'require', code)(mfa, imports);
    const request = () => new Request('https://example.test/mfa', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({mfaToken:'valid-test', code:'123456'}) });
    for (let n=0; n<6; n++) assert.equal((await mfa.POST(request())).status, 400);
    assert.equal((await mfa.POST(request())).status, 429);
    assert.ok([...attemptsByKey.keys()].some(key => key.includes('_token:')));
    assert.ok([...attemptsByKey.keys()].every(key => !key.includes('valid-test')));
  }
  console.log('PASS: provider MFA throttles repeated invalid attempts');
  const { migrationUrl, runMigrations } = require('./migrate-deploy.cjs');
  const directNeon = new URL(migrationUrl('postgresql://user:password@ep-test-pooler.us-east-1.aws.neon.tech/db?sslmode=require&pgbouncer=true'));
  assert.equal(directNeon.hostname, 'ep-test.us-east-1.aws.neon.tech');
  assert.equal(directNeon.searchParams.get('sslmode'), 'require');
  assert.equal(directNeon.searchParams.has('pgbouncer'), false);
  assert.equal(new URL(migrationUrl('postgresql://user:password@other.example/db')).hostname, 'other.example');
  assert.throws(() => migrationUrl(''), /DATABASE_URL/);
  assert.equal(directNeon.searchParams.get('connect_timeout'), '15');
  assert.equal(new URL(migrationUrl('postgresql://u:p@ep-test.us-east-1.aws.neon.tech/db?connect_timeout=30')).searchParams.get('connect_timeout'),'30');
  let migrationAttempts = 0;
  const migrationDelays = [];
  assert.equal(await runMigrations({run:()=>++migrationAttempts===1?{status:1,stderr:'Error: P1001'}:{status:0},wait:async ms=>migrationDelays.push(ms),log:()=>{}}),0);
  assert.equal(migrationAttempts,2);
  assert.deepEqual(migrationDelays,[2000]);
  migrationAttempts=0;
  assert.equal(await runMigrations({run:()=>{migrationAttempts++;return {status:1,stderr:'Error: P3018'};},wait:async()=>{},log:()=>{}}),1);
  assert.equal(migrationAttempts,1);
  migrationAttempts=0;
  assert.equal(await runMigrations({run:()=>{migrationAttempts++;return {status:1,stderr:'Error: P1001'};},wait:async()=>{},log:()=>{}}),1);
  assert.equal(migrationAttempts,3);
  console.log('PASS: Neon migrations use a direct connection with bounded retries without disabling locks');
  const pricingApi = load('app/api/_lib/featuredPlanPricing');
  const pricingSource = fs.readFileSync(path.join(root,'app/api/_lib/featuredPlanPricing.ts'),'utf8');
  const resolverBody=pricingSource.slice(pricingSource.indexOf('export async function resolveFeaturedPlanPriceByCountry')).replace(/^export /,'');
  const resolverJs=ts.transpileModule(resolverBody,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const priceRules=[
    {id:'base',country:null,planType:'featured_120d',amount:19,durationDays:120,currency:'USD',isDefault:true,isActive:true},
    {id:'second',country:null,planType:'featured_alternate',amount:9,durationDays:30,currency:'USD',isDefault:true,isActive:true},
    {id:'ar-second',country:'Argentina',planType:'featured_alternate',amount:2500,durationDays:45,currency:'ARS',isDefault:false,isActive:true},
  ];
  const resolvePrice=new Function('listFeaturedPlanPrices','normalizePricePlanType','normalizeCountry','isGenericCountry',resolverJs+'; return resolveFeaturedPlanPriceByCountry;')(
    async()=>priceRules,pricingApi.normalizePricePlanType,pricingApi.normalizeCountry,value=>!value);
  assert.equal((await resolvePrice('Argentina')).id,'base');
  const arAlternate=await resolvePrice('Argentina','featured_alternate');
  assert.equal(arAlternate.id,'ar-second');
  assert.equal((await resolvePrice('Chile','featured_alternate')).id,'second');
  priceRules.splice(1);
  assert.equal((await resolvePrice('Argentina','featured_alternate')).id,'fallback');
  assert.equal(pricingApi.matchesFeaturedQuote({amount:2500,currency:'ARS',durationDays:45},arAlternate.amount,arAlternate.currency,arAlternate.durationDays),true);
  assert.equal(pricingApi.matchesFeaturedQuote({amount:2500,currency:'ARS',durationDays:30},arAlternate.amount,arAlternate.currency,arAlternate.durationDays),false);
  assert.equal(pricingApi.matchesFeaturedQuote({amount:19,currency:'USD',durationDays:120},arAlternate.amount,arAlternate.currency,arAlternate.durationDays),false);
  const promo = load('app/api/_lib/promoCodes');
  const valid = { id: 'test-promo', code: 'TEST', discountPercent: 100, customPrice: null, durationDays: 180, isActive: true, scope: 'all', expiresAt: null, maxUses: 1, usedCount: 0 };
  assert.equal(promo.promoCodeStatus(valid).valid, true);
  assert.equal(promo.promoCodeStatus({ ...valid, usedCount: 1 }).valid, false);
  assert.equal(promo.promoCodeStatus({ ...valid, isActive: false }).valid, false);
  assert.equal(promo.promoCodeStatus({ ...valid, expiresAt: '2000-01-01' }).valid, false);
  assert.equal(promo.promoCodeStatus({ ...valid, scope: 'partners' }, { isPartner: false }).valid, false);
  assert.equal(promo.promoCodeStatus({ ...valid, scope: 'partners' }, { isPartner: true }).valid, true);
  let sqlCalls = [];
  await promo.reservePromoRedemption({ $executeRaw: async (sql, ...values) => { sqlCalls.push({ sql: sql.join('?'), values }); return 1; } }, valid, 'test-service', 'OWNER@example.test', false);
  assert.equal(sqlCalls.length, 2);
  assert.ok(sqlCalls[0].values.includes('owner@example.test'));
  assert.ok(sqlCalls[1].sql.includes('used_count < max_uses'));
  assert.ok(sqlCalls[1].values.includes(180));
  await assert.rejects(() => promo.reservePromoRedemption({ $executeRaw: async () => 0 }, valid, 'test-service', 'owner@example.test', false), /PROMO_NOT_AVAILABLE/);
  const paymentSource = fs.readFileSync(path.join(root, 'app/api/_lib/travelServicePaymentFlow.ts'), 'utf8');
  const matchStart = paymentSource.indexOf('export function matchesVerifiedPayment(');
  const matchEnd = paymentSource.indexOf('export async function applyResolvedTravelServicePayment(', matchStart);
  assert.ok(matchStart >= 0 && matchEnd > matchStart);
  const matcher = {};
  new Function('exports', ts.transpileModule(paymentSource.slice(matchStart, matchEnd), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(matcher);
  const expectedPayment = { providerPaymentId: 'pay-1', externalReference: 'order-1', amount: 19, currency: 'USD' };
  const verified = { id: 'pay-1', orderId: 'order-1', amount: 19, currency: 'USD' };
  assert.equal(matcher.matchesVerifiedPayment(expectedPayment, verified), true);
  for (const mismatch of [{ id: 'pay-2' }, { orderId: 'order-2' }, { amount: 1 }, { currency: 'ARS' }, { amount: null }]) {
    assert.equal(matcher.matchesVerifiedPayment(expectedPayment, { ...verified, ...mismatch }), false);
  }
  console.log('PASS: coupon eligibility and guarded reservation, payment identity/amount/currency and exhausted AI budget');
  const terminalStart = paymentSource.indexOf('export function isTerminalUnpaidPayment(');
  const terminalEnd = paymentSource.indexOf('function normalizeProviderPaymentStatus', terminalStart);
  const terminal = {};
  new Function('exports', ts.transpileModule(paymentSource.slice(terminalStart, terminalEnd), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(terminal);
  for (const status of ['CANCELED','CANCELLED','REJECTED','EXPIRED']) assert.equal(terminal.isTerminalUnpaidPayment(status), true);
  for (const status of ['PAID','COMPLETED','PENDING','PROCESSING','FAILED','ERROR','unknown','']) assert.equal(terminal.isTerminalUnpaidPayment(status), false);
  let reserved = true, counter = 1, releaseRecords = 0;
  const releaseTx = {
    $queryRaw: async (sql, ...values) => {
      assert.ok(sql.join('?').includes('payment_reference'));
      if (!reserved || values[0] !== 's1' || values[1] !== 'p1') return [];
      reserved = false;
      return [{ promo_id: 'coupon1' }];
    },
    $executeRaw: async (sql) => {
      if (sql.join('?').includes('INSERT INTO promo_redemption_releases')) releaseRecords++;
      if (sql.join('?').includes('UPDATE promo_codes')) counter--;
      return 1;
    },
  };
  assert.equal(await promo.releasePromoReservation(releaseTx, 's1', 'wrong-payment'), false);
  assert.equal(counter, 1);
  assert.equal(await promo.releasePromoReservation(releaseTx, 's1', 'p1'), true);
  assert.equal(await promo.releasePromoReservation(releaseTx, 's1', 'p1'), false);
  assert.equal(counter, 0);
  assert.equal(releaseRecords, 1);
  console.log('PASS: final provider statuses and idempotent release of exact coupon reservation');


  const auth = load('app/api/_lib/auth');
  const payload = { adminId: 'test-admin', email: 'owner@example.test', role: 'admin' };
  token = jwt.sign({ ...payload, purpose: 'admin-login-otp' }, process.env.ADMIN_JWT_SECRET);
  assert.equal(await auth.getAdminFromCookie(), null, 'OTP must not authenticate a session');
  token = auth.createAdminLoginOtpToken(payload);
  assert.equal(await auth.getAdminFromCookie(), null, 'Dedicated-secret OTP must not authenticate a session');
  assert.equal(auth.verifyAdminLoginOtpToken(token).email, payload.email, 'OTP token must verify with OTP verifier');
  token = jwt.sign(payload, process.env.ADMIN_JWT_SECRET);
  assert.equal(await auth.getAdminFromCookie(), null, 'Token without purpose claim must be rejected');
  token = jwt.sign({ ...payload, purpose: 'admin-session' }, process.env.ADMIN_JWT_SECRET);
  assert.equal((await auth.getAdminFromCookie()).email, payload.email);
  token = jwt.sign({ ...payload, email: 'removed@example.test', purpose: 'admin-session' }, process.env.ADMIN_JWT_SECRET);
  assert.equal(await auth.getAdminFromCookie(), null, 'Removed admin must be rejected');
  token = jwt.sign(payload, 'wrong-secret'); assert.equal(await auth.getAdminFromCookie(), null);
  token = '';
  const pub = load('app/lib/publicPublication');
  const original = { status: 'active', payments: [{ id: 'pay_1' }], unknownSecretCol: 'leak', fields: { providerEmail: 'private', analytics: { views: 42 }, needsAdminReview: true, extra: { internalNotes: 'private' }, publicText: 'visible' } };
  const cleaned = pub.publicPublication(original);
  assert.equal(cleaned.fields.providerEmail, undefined);
  assert.equal(cleaned.fields.analytics, undefined);
  assert.equal(cleaned.fields.needsAdminReview, undefined);
  assert.equal(cleaned.fields.extra.internalNotes, undefined);
  assert.equal(cleaned.payments, undefined, 'Payments relation must never leak publicly');
  assert.equal(cleaned.unknownSecretCol, undefined, 'Non-allowlisted columns must never leak publicly');
  assert.equal(original.fields.providerEmail, 'private', 'Sanitizing must not mutate cached admin records');
  assert.equal(pub.isPublicPublication({ status: 'draft' }), false);
  assert.equal(pub.isPublicPublication({ status: 'active', expiration: '2000-01-01' }), false);
  const detail = load('app/api/publications/[id]/route');
  const ctx = { params: Promise.resolve({ id: 'test' }) };
  row = { id: 'test', status: 'draft' };
  assert.equal((await detail.GET(new Request('https://example.test/api/publications/test'), ctx)).status, 404);
  row = { id: 'test', ...original };
  const response = await detail.GET(new Request('https://example.test/api/publications/test'), ctx);
  assert.equal((await response.json()).item.fields.providerEmail, undefined);
  const media = load('app/api/publications/[id]/media/route');
  row = { id: 'test', status: 'active', images: ['data:image/png;base64,aGVsbG8='] };
  const imageRes = await media.GET(new Request('https://example.test/?path='+encodeURIComponent('["images",0]')), ctx);
  assert.equal(imageRes.status, 200); assert.equal(await imageRes.text(), 'hello');
  const reads = dbReads;
  assert.equal((await media.GET(new Request('https://example.test/?path='+encodeURIComponent('["__proto__"]')), ctx)).status, 400);
  assert.equal(dbReads, reads);
  row.status = 'draft'; assert.equal((await media.GET(new Request('https://example.test/?path='+encodeURIComponent('["images",0]')), ctx)).status, 404);
  if (fs.existsSync(path.join(root, 'app/lib/publicationMediaUrls.ts'))) {
    const transform = load('app/lib/publicationMediaUrls').publicationMediaUrls;
    const fixture = { id: 'test', images: ['data:image/png;base64,'+'A'.repeat(100000)] };
    const result = transform(fixture, 'https://example.test');
    assert.ok(JSON.stringify(result).length < 300); assert.ok(fixture.images[0].startsWith('data:'));
    const sitemap = load('app/sitemap').default;
    let pages = 0;
    global.fetch = async () => { pages++; return Response.json({ totalPages: 3, items: [{ id: String(pages), title: 'Estudiar', updatedAt: '2026-01-01' }] }); };
    const entries = await sitemap(); assert.equal(pages, 3);
    assert.equal(entries.filter(e => e.url.includes('/publicacion/')).length, 3);
    assert.ok(entries.every(e => new URL(e.url).origin === 'https://www.travelgrin.com'));
  }
  // SSRF protection checks (#23)
  const sec = load('app/api/_lib/security');
  for (const badUrl of [
    'http://localhost:3000/secret',
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://192.168.1.5/',
    'http://172.16.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'file:///etc/passwd',
  ]) {
    assert.equal(sec.isSafePublicUrl(badUrl), false, `SSRF must block ${badUrl}`);
  }
  assert.equal(sec.isSafePublicUrl('https://travelgrin.com/'), true, 'Public HTTPS URL must be allowed');

  // Limited automation token checks (#26)
  const autoAuth = load('app/api/_lib/automationAuth');
  process.env.TGN_AUTOMATION_TOKEN = 'a'.repeat(40);
  assert.equal(autoAuth.verifyAutomationTokenSecret('a'.repeat(40)), true);
  assert.equal(autoAuth.verifyAutomationTokenSecret('b'.repeat(40)), false);
  assert.equal(autoAuth.verifyAutomationTokenSecret('short'), false);
  assert.equal(autoAuth.isAutomationRouteAllowed('GET', '/api/admin/publications'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('POST', '/api/admin/publications'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('PUT', '/api/admin/publications'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('POST', '/api/admin/translate-i18n'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('POST', '/api/admin/ai-scrape-publications'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('GET', '/api/categories'), true);
  assert.equal(autoAuth.isAutomationRouteAllowed('DELETE', '/api/admin/publications'), false, 'DELETE must be hard blocked');
  assert.equal(autoAuth.isAutomationRouteAllowed('GET', '/api/admin/users'), false, 'Users endpoint must be blocked');
  assert.equal(autoAuth.isAutomationRouteAllowed('POST', '/api/admin/filters'), false, 'Filters endpoint must be blocked');
  assert.equal(autoAuth.isAutomationRouteAllowed('PUT', '/api/admin/scraper-settings'), false, 'Settings endpoint must be blocked');
  delete process.env.TGN_AUTOMATION_TOKEN;
  assert.equal(autoAuth.verifyAutomationTokenSecret('a'.repeat(40)), false, 'Must be inactive when env var is unset');

  // Emoji protection for translation (#10)
  const enc = load('app/lib/encodingUtils');
  const protectedEmoji = enc.protectEmojisForTranslation('👤 ¿Para quién? 💡 Info');
  assert.ok(!protectedEmoji.text.includes('👤'), 'Emoji must be replaced by token before translation');
  assert.equal(enc.restoreProtectedEmojis(protectedEmoji.text.replace('¿Para quién?', 'Who is it for?'), protectedEmoji.emojis), '👤 Who is it for? 💡 Info');

  // dLocal Go sandbox, partner status, refund mapping and renewal regression checks
  const dlocal = load('app/api/_lib/dlocalgo');
  const err400 = new dlocal.DlocalGoApiError('Bad request', 400);
  const err503 = new dlocal.DlocalGoApiError('Unavailable', 503);
  assert.equal(err400.isClientError, true);
  assert.equal(err503.isClientError, false);
  assert.equal(dlocal.normalizeSubscriptionCountryCode('Argentina'), 'AR');
  assert.equal(dlocal.normalizeSubscriptionCountryCode('Todos los países'), undefined);
  assert.equal(dlocal.normalizeHttpsUrl('travelgrin-frontend-virid.vercel.app/featured-payment-return'), 'https://travelgrin-frontend-virid.vercel.app/featured-payment-return');
  assert.equal(dlocal.normalizeHttpsUrl('"/api/dlocalgo/webhook"', 'backend-iota-five-37.vercel.app'), 'https://backend-iota-five-37.vercel.app/api/dlocalgo/webhook');
  assert.equal(dlocal.normalizeHttpsUrl('not a url'), null);
  assert.equal(dlocal.getDefaultNotificationUrl({ DLOCALGO_NOTIFICATION_URL: 'pendiente' }), undefined);
  assert.equal(dlocal.getDefaultNotificationUrl({ DLOCALGO_NOTIFICATION_URL: '/api/dlocalgo/webhook', VERCEL_PROJECT_PRODUCTION_URL: 'backend-iota-five-37.vercel.app' }), 'https://backend-iota-five-37.vercel.app/api/dlocalgo/webhook');

  const checkoutAccess = load('app/api/_lib/checkoutAccess');
  const allowedHosts = checkoutAccess.getAllowedTurnstileHostnames({
    FRONTEND_URL: 'https://travelgrin-frontend-virid.vercel.app',
    API_CORS_ORIGINS: 'https://travelgrin20.vercel.app, https://travelgrin-frontend-virid.vercel.app/',
  });
  assert.ok(allowedHosts.includes('travelgrin-frontend-virid.vercel.app'), 'Turnstile allowlist must include FRONTEND_URL hostname');
  assert.ok(allowedHosts.includes('travelgrin20.vercel.app'), 'Turnstile allowlist must include API_CORS_ORIGINS hostnames');
  assert.ok(allowedHosts.includes('www.travelgrin.com'), 'Turnstile allowlist must keep production hostnames');
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_REQUIRED;
  assert.equal((await checkoutAccess.verifySubmissionChallengeDetailed('')).ok, true, 'Missing TURNSTILE_SECRET_KEY must not block submissions unless TURNSTILE_REQUIRED=true');
  process.env.TURNSTILE_REQUIRED = 'true';
  assert.deepEqual(await checkoutAccess.verifySubmissionChallengeDetailed(''), { ok: false, reason: 'missing_secret' });
  delete process.env.TURNSTILE_REQUIRED;

  const checkoutAccessSource = fs.readFileSync(path.join(root, 'app/api/_lib/checkoutAccess.ts'), 'utf8');
  assert.ok(checkoutAccessSource.includes('NULLIF("whatStop", \'\')'), 'isVerifiedPartner must read whatStop status column');
  const promoSource = fs.readFileSync(path.join(root, 'app/api/_lib/promoCodes.ts'), 'utf8');
  assert.ok(promoSource.includes("'PENDIENTE_PAGO', 'PAGO_CANCELADO', 'PAGO_FALLIDO'"), 'isPromoCodeAlreadyUsedByEmail must exclude unpaid/cancelled whatStop states');
  assert.ok(serviceSource.includes('applyPublicationRenewalRequest(extra, id, ownerEmail)'), 'PUT /api/travel-services must apply renewal helper for renewal requests');
  assert.ok(serviceSource.includes('SELECT id, title, "titleI18n", featured, fields, "descriptionI18n", images, expiration'), 'findSourcePublicationForProvider must select titleI18n, images and expiration');
  const refundSource = fs.readFileSync(path.join(root, 'app/api/admin/travel-service-payments/refund/route.ts'), 'utf8');
  const refundMapStart = refundSource.indexOf('function mapProviderRefundStatus(');
  const refundMapEnd = refundSource.indexOf('export async function POST(', refundMapStart);
  assert.ok(refundMapStart >= 0 && refundMapEnd > refundMapStart);
  const mapRefund = new Function('normalizeRefundStatus', ts.transpileModule(refundSource.slice(refundMapStart, refundMapEnd), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '\nreturn mapProviderRefundStatus;')(v => String(v ?? '').trim().toLowerCase());
  for (const okStatus of ['SUCCESS', 'COMPLETED', 'APPROVED', 'PAID', 'REFUNDED']) assert.equal(mapRefund(okStatus), 'refunded');
  for (const pendingStatus of ['PENDING', 'PROCESSING', 'IN_PROCESS', 'AUTHORIZED']) assert.equal(mapRefund(pendingStatus), 'refund_processing');
  assert.equal(mapRefund('REJECTED'), 'refund_failed');

  console.log('PASS: admin sessions, OTP isolation, allowlist, private fields, visibility, SSRF, automation token, emoji protection, dLocalGo/refund/renewal and media regression checks');
})().catch(error => { console.error(error); process.exitCode = 1; });
