import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { isContentProject, PROJECTS, SOCIAL_CHANNEL_COOKIE } from "@/lib/content";
import { requireSession } from "@/server/session";

/** Opens the channel last shown (cookie), or the first one. */
export default async function SocialPage() {
  await requireSession();
  const last = (await cookies()).get(SOCIAL_CHANNEL_COOKIE)?.value;
  redirect(PROJECTS[isContentProject(last) ? last : "robotti"].path);
}
