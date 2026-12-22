import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { getDpa } from "@/lib/legal/dpa";
import { siteUrl } from "@/lib/site";

const doc = getDpa("mk");

export const metadata: Metadata = {
  title: `${doc.title} — Каде си?`,
  description: doc.description,
  alternates: { canonical: siteUrl("/dpa") },
};

export default function Page() {
  return <LegalPage doc={doc} alternateHref="/en/dpa" />;
}
