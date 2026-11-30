import type { Metadata } from "next";

import { ContentCalendarPage } from "@/components/content/content-pages";

export const metadata: Metadata = { title: "Ufficio Relazioni · RDL Productivity" };

export default async function OfficePage({ searchParams }: PageProps<"/ufficio">) {
  return <ContentCalendarPage project="ufficio" params={await searchParams} />;
}
