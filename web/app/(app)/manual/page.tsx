import type { Metadata } from "next";

import { ManualEntryForm } from "@/components/manual-entry";
import { PageHeader } from "@/components/ui";
import { todayIso } from "@/lib/dates";

export const metadata: Metadata = { title: "Ohne Kassenbon eintragen" };

export default async function ManualPage() {
  // Rendered per request so "heute" is really today (the server refuses days after it).
  const today = todayIso();
  return (
    <>
      <PageHeader title="Ohne Kassenbon eintragen" subtitle="Betrag eintippen und speichern. Ganz ohne Foto, auch für frühere Einkäufe." />
      <ManualEntryForm today={today} />
    </>
  );
}

export const dynamic = "force-dynamic";
