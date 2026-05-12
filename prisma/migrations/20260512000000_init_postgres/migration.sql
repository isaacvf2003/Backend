-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "admins" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT,
    "role" TEXT NOT NULL DEFAULT 'admin',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emails" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "travel_services" (
    "id" TEXT NOT NULL,
    "typeForm" TEXT NOT NULL,
    "category" JSONB NOT NULL,
    "typeProfile" JSONB,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "isOfrezco" BOOLEAN DEFAULT false,
    "isIntermediario" BOOLEAN DEFAULT false,
    "country" TEXT,
    "destinationCountry" TEXT NOT NULL,
    "city" TEXT,
    "headquarterCountry" TEXT,
    "whatSearching" TEXT,
    "whatStop" TEXT,
    "contanos" TEXT,
    "website" TEXT,
    "activity" JSONB,
    "modality" JSONB,
    "languages" JSONB,
    "passports" JSONB,
    "venues" JSONB,
    "price" TEXT,
    "currency" TEXT,
    "images" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "travel_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "descriptionI18n" JSONB,
    "typeForm" TEXT NOT NULL,
    "blockId" TEXT,
    "parentId" TEXT,
    "isPublicVisible" BOOLEAN NOT NULL DEFAULT true,
    "isPrimaryCategory" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "filter_groups" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "labelI18n" JSONB,
    "imageUrl" TEXT,
    "typeForm" TEXT NOT NULL DEFAULT 'default',
    "isProfileBlock" BOOLEAN NOT NULL DEFAULT false,
    "type" TEXT NOT NULL DEFAULT 'multi',
    "order" INTEGER NOT NULL DEFAULT 0,
    "isPublicVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "filter_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "filter_options" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "labelI18n" JSONB,
    "value" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "parentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "filter_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_items" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "imageUrl" TEXT,
    "price" TEXT,
    "currency" TEXT,
    "pricePeriod" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plan_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publications" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "titleI18n" JSONB,
    "description" TEXT NOT NULL,
    "descriptionI18n" JSONB,
    "primaryGroupKey" TEXT,
    "contentLanguage" TEXT,
    "publisherName" TEXT,
    "category" TEXT,
    "categoryI18n" JSONB,
    "subcategory" TEXT,
    "subcategoryI18n" JSONB,
    "country" TEXT,
    "headquarterCountry" TEXT,
    "city" TEXT,
    "location" JSONB,
    "userType" TEXT,
    "subUserType" TEXT,
    "serviceType" TEXT,
    "userRol" TEXT,
    "activity" TEXT,
    "currency" TEXT,
    "price" TEXT,
    "languages" JSONB,
    "fields" JSONB,
    "images" JSONB,
    "website" TEXT,
    "socialLinks" JSONB,
    "expiration" TIMESTAMP(3),

    CONSTRAINT "publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_filter_options" (
    "publicationId" TEXT NOT NULL,
    "filterOptionId" TEXT NOT NULL,

    CONSTRAINT "publication_filter_options_pkey" PRIMARY KEY ("publicationId","filterOptionId")
);

-- CreateTable
CREATE TABLE "publication_payments" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "amount" TEXT,
    "currency" TEXT,
    "externalId" TEXT,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publicationId" TEXT NOT NULL,

    CONSTRAINT "publication_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "publicationTitle" TEXT,
    "reason" TEXT NOT NULL,
    "details" TEXT,
    "fullName" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admins_email_key" ON "admins"("email");

-- CreateIndex
CREATE UNIQUE INDEX "emails_email_key" ON "emails"("email");

-- CreateIndex
CREATE INDEX "categories_typeForm_parentId_idx" ON "categories"("typeForm", "parentId");

-- CreateIndex
CREATE INDEX "categories_blockId_parentId_idx" ON "categories"("blockId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "filter_groups_key_key" ON "filter_groups"("key");

-- CreateIndex
CREATE INDEX "filter_options_groupId_parentId_idx" ON "filter_options"("groupId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "filter_options_groupId_value_parentId_key" ON "filter_options"("groupId", "value", "parentId");

-- CreateIndex
CREATE INDEX "plan_items_sessionId_idx" ON "plan_items"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "plan_items_sessionId_publicationId_key" ON "plan_items"("sessionId", "publicationId");

-- CreateIndex
CREATE INDEX "publication_filter_options_filterOptionId_idx" ON "publication_filter_options"("filterOptionId");

-- CreateIndex
CREATE INDEX "publication_payments_provider_status_idx" ON "publication_payments"("provider", "status");

-- CreateIndex
CREATE INDEX "reports_publicationId_idx" ON "reports"("publicationId");

-- CreateIndex
CREATE INDEX "reports_createdAt_idx" ON "reports"("createdAt");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "filter_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_options" ADD CONSTRAINT "filter_options_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "filter_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_options" ADD CONSTRAINT "filter_options_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "filter_options"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_filter_options" ADD CONSTRAINT "publication_filter_options_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_filter_options" ADD CONSTRAINT "publication_filter_options_filterOptionId_fkey" FOREIGN KEY ("filterOptionId") REFERENCES "filter_options"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_payments" ADD CONSTRAINT "publication_payments_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

