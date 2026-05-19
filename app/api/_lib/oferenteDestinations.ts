import { prisma } from "@/app/lib/prisma";

const GROUP_KEY = "oferente_destination_availability";
const MODE_VALUE = "__mode__";

export type OferenteDestinationMode = "all" | "some";

export type OferenteDestinationConfig = {
  mode: OferenteDestinationMode;
  countries: string[];
};

function cleanCountry(value: unknown) {
  return String(value ?? "").trim();
}

export async function readOferenteDestinationConfig(): Promise<OferenteDestinationConfig> {
  const group = await prisma.filterGroup.findUnique({
    where: { key: GROUP_KEY },
    include: { options: true },
  });

  if (!group) return { mode: "all", countries: [] };

  const modeOption = group.options.find((entry) => entry.value === MODE_VALUE);
  const mode = modeOption?.label === "some" ? "some" : "all";
  const countries = group.options
    .filter((entry) => entry.value !== MODE_VALUE)
    .map((entry) => cleanCountry(entry.value))
    .filter(Boolean);

  return { mode, countries };
}

export async function writeOferenteDestinationConfig(input: OferenteDestinationConfig): Promise<OferenteDestinationConfig> {
  const mode: OferenteDestinationMode = input.mode === "some" ? "some" : "all";
  const countries = Array.from(new Set((Array.isArray(input.countries) ? input.countries : []).map(cleanCountry).filter(Boolean)));

  const group = await prisma.filterGroup.upsert({
    where: { key: GROUP_KEY },
    update: {
      label: "Destinos habilitados registro oferente",
      labelI18n: { es: "Destinos habilitados registro oferente" },
      taxonomyType: "default",
      isPublicVisible: false,
      isProfileBlock: false,
      type: "multi",
      order: 9999,
    },
    create: {
      key: GROUP_KEY,
      label: "Destinos habilitados registro oferente",
      labelI18n: { es: "Destinos habilitados registro oferente" },
      taxonomyType: "default",
      isPublicVisible: false,
      isProfileBlock: false,
      type: "multi",
      order: 9999,
    },
    select: { id: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.filterOption.deleteMany({ where: { groupId: group.id } });
    await tx.filterOption.create({
      data: {
        groupId: group.id,
        value: MODE_VALUE,
        label: mode,
        order: 0,
      },
    });
    if (countries.length) {
      await tx.filterOption.createMany({
        data: countries.map((country, index) => ({
          groupId: group.id,
          value: country,
          label: country,
          order: index + 1,
        })),
      });
    }
  });

  return { mode, countries };
}

