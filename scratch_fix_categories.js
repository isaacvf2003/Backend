const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  console.log("Starting DB clean up for block 'Etapa de mi plan'...");
  const block = await prisma.filterGroup.findFirst({
    where: {
      label: {
        contains: "Etapa de mi plan"
      }
    }
  });

  if (!block) {
    console.error("Block 'Etapa de mi plan' not found!");
    process.exit(1);
  }

  console.log(`Found block: ${block.label} (ID: ${block.id})`);

  const categories = await prisma.category.findMany({
    where: {
      blockId: block.id
    }
  });

  console.log(`Found ${categories.length} categories in this block.`);

  for (const cat of categories) {
    const descriptionI18n = typeof cat.descriptionI18n === "object" && cat.descriptionI18n !== null
      ? { ...cat.descriptionI18n }
      : {};

    if (descriptionI18n.__visibleInCard) {
      console.log(`Cleaning __visibleInCard from category: ${cat.description}`);
      delete descriptionI18n.__visibleInCard;
      
      await prisma.category.update({
        where: { id: cat.id },
        data: {
          descriptionI18n
        }
      });
    }
  }

  console.log("Clean up finished successfully!");
  process.exit(0);
}

main()
  .catch((e) => {
    console.error("Error executing clean up script:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
