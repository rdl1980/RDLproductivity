import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CompareView } from "@/components/compare/compare-view";
import { getCompareCard } from "@/server/queries/compare";
import { requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Confronta versioni · RDL Productivity" };

export default async function ComparePage({ searchParams }: PageProps<"/confronta">) {
  await requireSession();
  const { card: cardId } = await searchParams;
  const card = typeof cardId === "string" && cardId ? await getCompareCard(cardId) : null;
  if (typeof cardId === "string" && cardId && !card) notFound();
  return <CompareView card={card} />;
}
