-- Social section: five channels (Robotti & Robotte, Rosario Di Leva scrittore,
-- Ufficio Relazioni, Squadra Corta IT and EN), more platforms, more times.
-- Channels, platforms and times are listed in src/lib/content.ts and checked by
-- the app; the database only checks their format, so adding one needs no
-- migration. Existing rows already match.
ALTER TABLE "ContentRubric" DROP CONSTRAINT "ContentRubric_project_check";
ALTER TABLE "ContentRubric" ADD CONSTRAINT "ContentRubric_project_check" CHECK ("project" ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$');

ALTER TABLE "ContentPiece" DROP CONSTRAINT "ContentPiece_slot_check";
ALTER TABLE "ContentPiece" ADD CONSTRAINT "ContentPiece_slot_check" CHECK ("slot" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

ALTER TABLE "ContentLayer" DROP CONSTRAINT "ContentLayer_platform_check";
ALTER TABLE "ContentLayer" ADD CONSTRAINT "ContentLayer_platform_check" CHECK ("platform" ~ '^[a-z][a-z0-9]*$');

-- No new tables: RLS stays enabled on every Content* table (content_calendar).
