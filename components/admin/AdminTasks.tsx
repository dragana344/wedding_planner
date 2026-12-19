"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import { attachmentsError } from "@/lib/admin/attachment-limits";
import type { AdminAccount, AdminTaskComment, AdminTaskRow } from "@/lib/admin/queries";
import { todayIn } from "@/lib/date";
import { SUPPORT_STATUS_LABEL, SUPPORT_STATUS_PILL } from "@/lib/support/status";
import { commentOnAdminTask, createAdminTask, deleteAdminTask, setAdminTaskStatus } from "@/app/admin/(panel)/support/actions";
import { Attachments, ThreadMessages, ThreadReplyForm } from "@/components/support/ThreadMessages";
import { StatusButtons } from "./StatusButtons";
import { AddPanel } from "@/components/shared/AddPanel";
import { Icon } from "@/components/venue/shell/Icon";
import { FilePicker } from "@/components/shared/FilePicker";

const EVERYONE = "";

export const assigneeLabel = (task: AdminTaskRow): string => (task.assignedTo === null ? "Сите админи" : (task.assignedToEmail ?? "—"));

/** "New task" form: title, description, who gets it (one admin, or every
 * admin), and up to 5 photo/PDF attachments (0153). */
export function CreateAdminTaskForm({ admins }: { admins: AdminAccount[] }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assignedTo, setAssignedTo] = useState(EVERYONE);
  const [files, setFiles] = useState<File[]>([]);
  // A file field can't be emptied through React: a new key gives an empty one.
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const refused = attachmentsError(files);
    if (refused) return setError(refused);
    setBusy(true);
    setError(null);
    const r = await attempt(() => createAdminTask({ title, description, assignedTo: assignedTo === EVERYONE ? null : assignedTo, files }));
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setTitle("");
    setDescription("");
    setAssignedTo(EVERYONE);
    setFiles([]);
    setFormKey((k) => k + 1);
    router.push(`/admin/support?view=sent`);
  }

  return (
    <AddPanel title="Нова задача">
      <form onSubmit={submit} className="ev-form">
        <div className="ev-field">
          <label className="lab-s" htmlFor="task-title">
            Наслов <span className="req">*</span>
          </label>
          <input id="task-title" className="fld" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required disabled={busy} />
        </div>
        <div className="ev-field">
          <label className="lab-s" htmlFor="task-assignee">
            Испрати до
          </label>
          <select id="task-assignee" className="fld" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} disabled={busy}>
            <option value={EVERYONE}>Сите админи (кој прв ќе ја земе)</option>
            {admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        </div>
        <div className="ev-field ev-field-wide">
          <label className="lab-s" htmlFor="task-description">
            Опис
          </label>
          <textarea
            id="task-description"
            className="fld"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={5000}
            disabled={busy}
          />
        </div>
        <div className="ev-field ev-field-wide">
          <label className="lab-s" htmlFor="task-files">
            Прилози (фотографии или PDF, најмногу 5, заедно до 4 MB)
          </label>
          <FilePicker
            key={formKey}
            id="task-files"
            buttonLabel="Избери датотеки"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              setFiles(picked);
              setError(attachmentsError(picked));
            }}
            disabled={busy}
          />
        </div>
        {error ? (
          <p role="alert" style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-gold" disabled={busy || !title.trim()}>
          {busy ? "Се испраќа..." : "Испрати задача"}
        </button>
      </form>
    </AddPanel>
  );
}

/** Something for me in this task I have not seen yet: the same tasks the menu's number counts (getAdminBadgeCounts). */
function isUnread(t: AdminTaskRow, me: string): boolean {
  if (t.status === "new" && (t.assignedTo === me || (t.assignedTo === null && t.createdBy !== me))) return true;
  return (t.createdBy === me && t.createdByUnread) || (t.assignedTo === me && t.assignedToUnread);
}

export function AdminTasksTable({ tasks, currentAdminId }: { tasks: AdminTaskRow[]; currentAdminId: string }) {
  return (
    <table className="s1-tbl s1-cards">
      <thead>
        <tr>
          <th>Ажурирано</th>
          <th>Задача</th>
          <th>Од</th>
          <th>До</th>
          <th>Статус</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {tasks.map((t) => (
          <tr key={t.id}>
            <td data-label="Ажурирано">{todayIn(undefined, new Date(t.updatedAt))}</td>
            <td data-label="Задача" className="tc-main">
              {t.title}
              {isUnread(t, currentAdminId) ? <span className="pill p-warn" style={{ marginLeft: 8 }}>Непрочитано</span> : null}
            </td>
            <td data-label="Од">{t.createdByEmail ?? "—"}</td>
            <td data-label="До">{assigneeLabel(t)}</td>
            <td data-label="Статус">
              <span className={`pill ${SUPPORT_STATUS_PILL[t.status]}`}>{SUPPORT_STATUS_LABEL[t.status]}</span>
            </td>
            <td>
              <Link className="btn btn-ghost" href={`/admin/support/${t.id}`}>
                Отвори
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One task: the receiver's status buttons (the sender just watches the
 * status), the comment thread, and a small delete button for any admin. */
export function AdminTaskDetail({
  task,
  comments,
  currentAdminId,
  canChangeStatus,
}: {
  task: AdminTaskRow;
  comments: AdminTaskComment[];
  currentAdminId: string;
  canChangeStatus: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const entries = comments.map((c) => ({
    id: c.id,
    mine: c.authorId === currentAdminId,
    author: c.authorEmail ?? "—",
    body: c.body,
    createdAt: c.createdAt,
    attachments: c.attachments,
  }));

  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">{task.title}</h2>
          <div className="s1-task-tools">
            <span className={`pill ${SUPPORT_STATUS_PILL[task.status]}`}>{SUPPORT_STATUS_LABEL[task.status]}</span>
            <button
              type="button"
              className="sq sq-danger"
              aria-label="Избриши задача"
              title="Избриши задача"
              disabled={deleting}
              onClick={async () => {
                if (!window.confirm("Да се избрише задачата? Ова не може да се врати.")) return;
                setDeleting(true);
                setError(null);
                const r = await attempt(() => deleteAdminTask({ id: task.id }));
                if (r.ok) return router.push("/admin/support");
                setDeleting(false);
                setError(r.error);
              }}
            >
              <Icon name="trash" size="sm" />
            </button>
          </div>
        </div>
        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <p className="muted" style={{ margin: 0 }}>
            Од {task.createdByEmail ?? "—"} · до {assigneeLabel(task)} · испратено {todayIn(undefined, new Date(task.createdAt))}
            {task.completedAt ? ` · решено ${todayIn(undefined, new Date(task.completedAt))}` : ""}
          </p>
          {task.description ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{task.description}</p> : null}
          <Attachments items={task.attachments} />
          {canChangeStatus ? (
            <StatusButtons status={task.status} onChange={(status) => setAdminTaskStatus({ id: task.id, status })} />
          ) : null}
        </div>
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Коментари</h2>
        </div>
        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
          <ThreadMessages entries={entries} empty="" />
          {error ? (
            <p role="alert" style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>
              {error}
            </p>
          ) : null}
          <ThreadReplyForm
            id="task-comment"
            label="Коментар"
            hideLabel
            placeholder="Напишете коментар..."
            submitLabel="Испрати"
            allowFiles
            onSend={async (body, files) => {
              const refused = attachmentsError(files);
              if (refused) {
                setError(refused);
                return false;
              }
              const r = await attempt(() => commentOnAdminTask({ id: task.id, body, files }));
              setError(r.ok ? null : r.error);
              return r.ok;
            }}
          />
        </div>
      </section>
    </>
  );
}
