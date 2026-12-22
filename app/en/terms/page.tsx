import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { getTerms } from "@/lib/legal/terms";
import { siteUrl } from "@/lib/site";

const doc = getTerms("en");

export const metadata: Metadata = {
  title: `${doc.title} — Каде си?`,
  description: doc.description,
  alternates: { canonical: siteUrl("/en/terms") },
};

export default function Page() {
  return <LegalPage doc={doc} alternateHref="/terms" />;
}
