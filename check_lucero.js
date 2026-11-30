const path = require('path');
const { PrismaClient } = require(path.resolve(__dirname, 'node_modules/@prisma/client'));
const prisma = new PrismaClient();

async function check() {
  const pubs = await prisma.publication.findMany({
    where: {
      OR: [
        { title: { contains: 'Lucero', mode: 'insensitive' } },
        { publisherName: { contains: 'Lucero', mode: 'insensitive' } }
      ]
    }
  });
  console.log('Found pubs count:', pubs.length);
  for (const p of pubs) {
    console.log('ID:', p.id);
    console.log('Title:', p.title);
    console.log('Images:', JSON.stringify(p.images));
    console.log('Fields:', JSON.stringify(p.fields));
  }
}

check().catch(console.error).finally(() => prisma.$disconnect());
