// Test only against the local disposable database supplied by GitHub Actions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { PrismaClient } = require('@prisma/client');
const url = new URL(process.env.DATABASE_URL || 'invalid:');
if (process.env.GITHUB_ACTIONS !== 'true' || url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/travelgrin_test' || url.username !== 'test') throw new Error('Refusing non-isolated database');
const prisma = new PrismaClient();
const cache = new Map();
const root = path.resolve(__dirname, '..');
function load(file) {
  const resolved = path.resolve(root, file + '.ts');
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const m = new Module(resolved, module);
  cache.set(resolved, m);
  m.filename = resolved;
  m.paths = Module._nodeModulePaths(path.dirname(resolved));
  const normal = m.require.bind(m);
  m.require = name => name === '@/app/lib/prisma' ? {prisma, default:prisma} : name.startsWith('@/') ? load(name.slice(2)) : normal(name);
  m._compile(ts.transpileModule(fs.readFileSync(resolved,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,resolved);
  return m.exports;
}
(async()=>{
 const metrics=load('app/api/_lib/publicationMetrics');
 const mail=load('app/api/_lib/mailDelivery');
 const taxonomy=load('app/api/_lib/taxonomyIntegrity');
 const fixture=await prisma.publication.create({data:{title:'CI fixture',description:'untouched',status:'active',category:'Estudios',fields:{analytics:{views:10,visits:9,uniqueByMetricVisitor:{legacy:'private'}},marker:'keep'}}});
 const id=fixture.id, key='integration:'+id;
 try {
  await metrics.ensurePublicationMetrics();
  const results=await Promise.all(Array.from({length:8},()=>metrics.recordPublicationMetric(id,'view','same-test-visitor')));
  assert.equal(results.filter(r=>r?.counted).length,1);
  await Promise.all(Array.from({length:5},(_,i)=>metrics.recordPublicationMetric(id,'view','visitor-number-'+i)));
  const raw=await prisma.publication.findUniqueOrThrow({where:{id}});
  assert.equal(raw.updatedAt.getTime(),fixture.updatedAt.getTime());
  assert.deepEqual(raw.fields,fixture.fields);
  const [merged]=await metrics.attachPublicationMetrics([raw]);
  assert.equal(merged.fields.analytics.views,16);
  assert.equal(merged.fields.analytics.uniqueByMetricVisitor,undefined);
  assert.equal(merged.fields.marker,'keep');
  assert.equal(metrics.mergePublicationMetrics({analytics:{visits:8}},[{metric:'views',total:2n,last_event_at:new Date()}]).analytics.views,10);
  const usage=await prisma.$transaction(tx=>taxonomy.taxonomyUsage(tx,['Estudios']));
  assert.ok(usage.publications>=1);
  await prisma.publication.update({where:{id},data:{status:'draft'}});
  assert.equal(await metrics.recordPublicationMetric(id,'view','new-visitor'),null);
  await mail.ensureMailDelivery();
  let sends=0;
  await Promise.all(Array.from({length:6},()=>mail.deliverMailEvent(key,'test',async()=>{sends++;})));
  assert.equal(sends,1);
  assert.equal(await mail.deliverMailEvent(key,'test',async()=>{sends++;}),'sent');
  assert.equal(sends,1);
  const retry=key+':retry';
  const rejected=Object.assign(new Error('provider refused'),{name:'MailRejected'});
  assert.equal(await mail.deliverMailEvent(retry,'test',async()=>{throw rejected;}),'deferred');
  await prisma.$executeRaw`UPDATE travelgrin_mail_delivery SET next_attempt=NOW()-INTERVAL '1 minute' WHERE event_key=${retry}`;
  assert.equal(await mail.deliverMailEvent(retry,'test',async()=>{sends++;}),'sent');
  const uncertain=key+':uncertain';
  assert.equal(await mail.deliverMailEvent(uncertain,'test',async()=>{throw new Error('timeout');}),'deferred');
  assert.equal(await mail.deliverMailEvent(uncertain,'test',async()=>{throw new Error('must not retry');}),'deferred');
  const rows=await prisma.$queryRaw`SELECT attempts,status FROM travelgrin_mail_delivery WHERE event_key=${uncertain}`;
  assert.equal(rows[0].attempts,1);
  assert.equal(rows[0].status,'uncertain');
  console.log('PASS: PostgreSQL concurrent metrics, legacy aggregation, hidden draft protection, taxonomy usage, mail claim and retry policy (fake sender)');
 } finally {
   await prisma.$executeRaw`DELETE FROM travelgrin_mail_delivery WHERE event_key LIKE ${key+'%'}`.catch(()=>{});
   await prisma.publication.delete({where:{id}}).catch(()=>{});
 }
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect());
