-- The first tables predate the RLS convention. The API roles have no grants on
-- them, so nothing was exposed: this is a second barrier, as on every other
-- table. The app's role owns the tables, so its access does not change.
ALTER TABLE "Board" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "List" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Card" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Label" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CardLabel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Checklist" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChecklistItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Template" ENABLE ROW LEVEL SECURITY;
