"use client";

import { PanelError, type PageErrorProps } from "@/components/shared/PanelError";

// Any error in a page of the admin panel (REL-003); one in the layout itself goes to app/error.tsx.
export default function AdminError({ error, retry }: PageErrorProps) {
  return <PanelError error={error} retry={retry} home="/admin" />;
}
