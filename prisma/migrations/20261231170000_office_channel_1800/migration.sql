-- Ufficio Relazioni publishes once a day at 18:00 on TikTok, YouTube and Instagram.
-- Nothing is deleted: rubrics, pieces, layers and plan rows already there are kept.

-- 1. The channel's rubrics. Those already created by hand keep their name, color and order.
INSERT INTO "ContentRubric" ("value", "project", "name", "color", "position") VALUES
  ('ur-riavvolgi', 'ufficio-relazioni', 'Riavvolgi', '#EE7B5F', 201),
  ('ur-frase-pronta', 'ufficio-relazioni', 'Frase pronta', '#FFB547', 202),
  ('ur-bandierina', 'ufficio-relazioni', 'Bandierina', '#E4513B', 203),
  ('ur-chat', 'ufficio-relazioni', 'La chat dell''ufficio', '#7FB2FF', 204),
  ('ur-pausa-caffe', 'ufficio-relazioni', 'Pausa caffè', '#8A5A3C', 205),
  ('ur-posta', 'ufficio-relazioni', 'Posta della Macchinetta', '#F2994A', 206)
ON CONFLICT ("value") DO NOTHING;

-- 2. The channel only shows the 18:00 row: its pieces at other times move there, with a line in
--    their history. As when a piece is moved in the app, the layers follow unless their time was
--    set by hand; layers already out keep their time too.
WITH moved AS (
  UPDATE "ContentPiece" p
  SET "slot" = '18:00'
  FROM "ContentRubric" r
  WHERE r."value" = p."rubric" AND r."project" = 'ufficio-relazioni' AND p."slot" <> '18:00'
  RETURNING p."id", p."releaseDate"
), logged AS (
  INSERT INTO "ContentHistory" ("id", "pieceId", "actor", "summary")
  SELECT gen_random_uuid()::text, m."id", 'claude', 'Fascia spostata alle 18:00 (nuovo orario del canale)'
  FROM moved m
)
UPDATE "ContentLayer" l
SET "plannedAt" = ((m."releaseDate" + time '18:00') AT TIME ZONE 'Europe/Rome') AT TIME ZONE 'UTC'
FROM moved m
WHERE l."pieceId" = m."id" AND NOT l."plannedAtManual" AND l."publishStatus" <> 'pubblicato';

-- 3. The saved weekly plan keeps its rows, rubrics and dates: only the time changes.
UPDATE "AppSetting"
SET "value" = regexp_replace("value", '"slot"\s*:\s*"\d\d:\d\d"', '"slot":"18:00"', 'g'),
    "updatedAt" = now()
WHERE "key" = 'content.plan.ufficio-relazioni';
