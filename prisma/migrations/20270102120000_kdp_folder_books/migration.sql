-- CreateTable
CREATE TABLE "KdpFolderBook" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "market" TEXT,
    "account" TEXT,
    "penName" TEXT,
    "stage" TEXT NOT NULL,
    "phase" TEXT,
    "plannedDate" DATE,
    "notes" TEXT,
    "asins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "online" BOOLEAN NOT NULL DEFAULT false,
    "override" TEXT,
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KdpFolderBook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KdpFolderBook_source_key_key" ON "KdpFolderBook"("source", "key");

-- Stored values stay stable; labels live in the app.
ALTER TABLE "KdpFolderBook" ADD CONSTRAINT "KdpFolderBook_account_check" CHECK ("account" IS NULL OR "account" IN ('main', 'secondary', 'third', 'fourth'));
ALTER TABLE "KdpFolderBook" ADD CONSTRAINT "KdpFolderBook_stage_check" CHECK ("stage" IN ('idea', 'working', 'ready', 'stopped'));
ALTER TABLE "KdpFolderBook" ADD CONSTRAINT "KdpFolderBook_override_check" CHECK ("override" IS NULL OR "override" IN ('published', 'unpublished', 'hidden'));

-- Supabase exposes public tables through PostgREST: only the app (owner role) reads them.
ALTER TABLE "KdpFolderBook" ENABLE ROW LEVEL SECURITY;
