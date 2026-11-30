-- A third calendar: Ufficio Relazioni (TikTok, Instagram Reel, YouTube Short at 18:00).
-- Additive only: the check now also accepts 'ufficio'; existing rows are untouched.
ALTER TABLE "ContentRubric" DROP CONSTRAINT "ContentRubric_project_check";
ALTER TABLE "ContentRubric" ADD CONSTRAINT "ContentRubric_project_check" CHECK ("project" IN ('robotti', 'scrittore', 'ufficio'));

INSERT INTO "ContentRubric" ("value", "project", "name", "color", "position") VALUES
  ('riav', 'ufficio', 'Riavvolgi', '#2F80ED', 201),
  ('frase', 'ufficio', 'Frase pronta', '#27AE60', 202),
  ('band', 'ufficio', 'Bandierina', '#EB5757', 203),
  ('chat', 'ufficio', 'La chat', '#9B51E0', 204),
  ('caffe', 'ufficio', 'Pausa caffè', '#8D6E63', 205),
  ('posta', 'ufficio', 'Posta della Macchinetta', '#F2994A', 206)
ON CONFLICT ("value") DO NOTHING;
