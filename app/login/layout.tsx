import type { Metadata } from "next";
import { siteUrl } from "@/lib/site";

// The page itself is a client component, which cannot export metadata.
export const metadata: Metadata = { alternates: { canonical: siteUrl("/login") } };

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
