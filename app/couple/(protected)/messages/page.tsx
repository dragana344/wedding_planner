import { redirect } from "next/navigation";

// D3: messages are not built yet and are hidden from the navigation; an old
// bookmark lands on Поддршка, where the couple can write to someone.
export default function MessagesPage() {
  redirect("/couple/support");
}
