import type { Metadata } from "next";

import { KdpUnpublishedView } from "@/components/kdp/kdp-unpublished-view";
import { getKdpFreshness } from "@/server/queries/kdp-freshness";
import { getFolderBooks } from "@/server/queries/kdp-unpublished";
import { requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Libri da pubblicare · RDL Productivity" };

export default async function KdpUnpublishedPage() {
  await requireSession();
  const [books, freshness] = await Promise.all([getFolderBooks(), getKdpFreshness()]);
  return <KdpUnpublishedView books={books} freshness={freshness} />;
}
