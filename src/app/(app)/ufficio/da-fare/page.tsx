import type { Metadata } from "next";

import { ContentTodoPage } from "@/components/content/content-pages";

export const metadata: Metadata = { title: "Da fare · Ufficio Relazioni · RDL Productivity" };

export default function OfficeTodoPage() {
  return <ContentTodoPage project="ufficio" />;
}
