import { DocumentLanguage } from "@/components/legal/DocumentLanguage";

// The English legal pages. <html lang="mk"> comes from the root layout, which
// every page shares, so the language is set from inside the page.
export default function EnglishLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <DocumentLanguage lang="en" />
      {children}
    </>
  );
}
