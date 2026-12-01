import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ContentTodoPage } from "@/components/content/content-pages";
import { isContentProject, PROJECTS } from "@/lib/content";

export async function generateMetadata({
  params,
}: PageProps<"/social/[channel]/da-fare">): Promise<Metadata> {
  const { channel } = await params;
  return {
    title: `Da fare · ${isContentProject(channel) ? PROJECTS[channel].label : "Social"} · RDL Productivity`,
  };
}

export default async function SocialChannelTodoPage({
  params,
}: PageProps<"/social/[channel]/da-fare">) {
  const { channel } = await params;
  if (!isContentProject(channel)) notFound();
  return <ContentTodoPage project={channel} />;
}
