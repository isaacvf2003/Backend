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
    return standard(name);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(resolved, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, resolved);
  return mod.exports;
}
(async () => {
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
  assert.equal(autoAuth.isAutomationRouteAllowed('GET', '/api/admin/scraper-settings'), true, 'Scraper settings GET allowed');
  assert.equal(autoAuth.isAutomationRouteAllowed('PUT', '/api/admin/scraper-settings'), true, 'Scraper settings PUT allowed');
  assert.equal(autoAuth.isAutomationRouteAllowed('POST', '/api/admin/promo-codes'), false, 'Promo codes endpoint must be blocked');
  delete process.env.TGN_AUTOMATION_TOKEN;
  assert.equal(autoAuth.verifyAutomationTokenSecret('a'.repeat(40)), false, 'Must be inactive when env var is unset');

  // Emoji protection for translation (#10)
  const enc = load('app/lib/encodingUtils');
  const protectedEmoji = enc.protectEmojisForTranslation('👤 ¿Para quién? 💡 Info');
  assert.ok(!protectedEmoji.text.includes('👤'), 'Emoji must be replaced by token before translation');
  assert.equal(enc.restoreProtectedEmojis(protectedEmoji.text.replace('¿Para quién?', 'Who is it for?'), protectedEmoji.emojis), '👤 Who is it for? 💡 Info');

  console.log('PASS: admin sessions, OTP isolation, allowlist, private fields, visibility, SSRF, automation token, emoji protection, media path safety and sitemap/media regression checks');
})().catch(error => { console.error(error); process.exitCode = 1; });
