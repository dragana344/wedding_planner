/**
 * The notices above every venue page (restriction, scheduled deletion, newer
 * Terms, password reset): one look, lined up with the content, and the button
 * drops under the text when there is no room next to it (panel.css .pnotice).
 */
export function PanelNotice({
  role = "status",
  tone = "info",
  action,
  children,
}: {
  role?: "status" | "alert";
  tone?: "info" | "bad";
  action: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div role={role} className={`panel pnotice${tone === "bad" ? " is-bad" : ""}`}>
      <span>{children}</span>
      {action}
    </div>
  );
}
