const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env.local') });
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const cats = await prisma.category.findMany({
    select: { id: true, description: true, taxonomyType: true, parentId: true, blockId: true },
    orderBy: { description: 'asc' }
  });
  console.log("TOTAL CATEGORIES:", cats.length);
  const roots = cats.filter(c => !c.parentId);
  console.log("\n--- ROOT CATEGORIES (Parents) ---");
  roots.forEach(r => console.log(`[${r.id}] "${r.description}" (taxonomyType: ${r.taxonomyType}, blockId: ${r.blockId})`));

  console.log("\n--- SUBCATEGORIES ---");
  cats.filter(c => c.parentId).forEach(c => {
    const parent = cats.find(p => p.id === c.parentId);
    console.log(`[${c.id}] "${c.description}" -> Parent: "${parent?.description}" (taxonomyType: ${c.taxonomyType})`);
  });

  const filterGroups = await prisma.filterGroup.findMany({
    include: { options: true }
  });
  console.log("\n--- FILTER GROUPS ---");
  filterGroups.forEach(g => {
    console.log(`[${g.id}] "${g.label}" (taxonomyType: ${g.taxonomyType})`);
    g.options?.forEach(o => console.log(`    Option: "${o.label}" (${o.value})`));
  });
}

main().finally(() => prisma.$disconnect());
