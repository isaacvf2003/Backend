// Read-only diagnostic. Run against an isolated development database, never as a migration.
// Reports counts and classification labels only; does not print personal data or mutate records.
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('es');
const classificationFields = ['category', 'subcategory', 'categories', 'subcategories', 'categorySelections', 'subcategorySelections', 'prestaciones', 'providerActivities', 'providerActivity', 'providerTypes', 'providerType', 'providerModalities', 'providerModality'];
async function main() {
  const [categories, options, publications, services] = await prisma.$transaction([
    prisma.category.findMany({ select: { id: true, description: true } }),
    prisma.filterOption.findMany({ select: { id: true, label: true, value: true } }),
    prisma.publication.findMany({ select: { category: true, subcategory: true, fields: true } }),
    prisma.travelService.findMany({ select: { category: true } })
  ], { isolationLevel: 'RepeatableRead' });
  const known = new Set([...categories.map(x => normalize(x.description)), ...options.flatMap(x => [normalize(x.label), normalize(x.value)]), '', 'home-how-it-works']);
  const unknown = new Map();
  function inspect(value, source) {
    if (Array.isArray(value)) { for (const entry of value) inspect(entry, source); return; }
    if (typeof value !== 'string' || known.has(normalize(value))) return;
    // Legacy lists with commas are reported as one unresolved value rather than guessing.
    const label = value.trim().slice(0, 200);
    const key = JSON.stringify([source, label]);
    unknown.set(key, (unknown.get(key) || 0) + 1);
  }
  for (const row of publications) {
    inspect(row.category, 'publication.category');
    inspect(row.subcategory, 'publication.subcategory');
    if (row.fields && typeof row.fields === 'object' && !Array.isArray(row.fields)) {
      for (const field of classificationFields) inspect(row.fields[field], 'publication.fields.' + field);
    }
  }
  for (const row of services) inspect(row.category, 'travelService.category');
  const unresolved = [...unknown.entries()].map(([key, occurrences]) => { const [source, value] = JSON.parse(key); return { source, value, occurrences }; }).sort((a, b) => b.occurrences - a.occurrences);
  console.log(JSON.stringify({ readOnly: true, publications: publications.length, travelServices: services.length, unresolved }, null, 2));
}
main().catch(() => { console.error('Taxonomy audit failed; check the isolated development database connection.'); process.exitCode = 1; }).finally(() => prisma.$disconnect());
