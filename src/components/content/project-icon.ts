import { BotIcon, BriefcaseIcon, FeatherIcon, type LucideIcon } from "lucide-react";

import type { ContentProject } from "@/lib/content";

/** Icon of each calendar, in the page header and the navigation. */
export const PROJECT_ICONS: Record<ContentProject, LucideIcon> = {
  robotti: BotIcon,
  scrittore: FeatherIcon,
  ufficio: BriefcaseIcon,
};
