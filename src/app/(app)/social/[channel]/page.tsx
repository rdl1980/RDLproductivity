import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ContentCalendarPage } from "@/components/content/content-pages";
import { isContentProject, PROJECTS } from "@/lib/content";

export async function generateMetadata({
  params,
}: PageProps<"/social/[channel]">): Promise<Metadata> {
  const { channel } = await params;
  return {
    title: `${isContentProject(channel) ? PROJECTS[channel].label : "Social"} · RDL Productivity`,
  };
}

export default async function SocialChannelPage({
  params,
  searchParams,
}: PageProps<"/social/[channel]">) {
  const { channel } = await params;
  if (!isContentProject(channel)) notFound();
  return <ContentCalendarPage project={channel} params={await searchParams} />;
}
