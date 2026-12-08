"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, MessageSquare, RotateCcw, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { OFFICE_COMMENT_MAX, checkCommentBody, commentWhen, type OfficeComment } from "@/lib/office-comments";
import { userMessage } from "@/lib/user-message";

/** The amber "Waiting on: …" pill on a job's summary row. */
export function WaitingOnPill({ comment }: { comment: OfficeComment | null }) {
  if (!comment) return null;
  return (
    <span
      className="text-xs font-medium text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full flex items-center gap-1 max-w-[28rem]"
      title={comment.body}
    >
      <MessageSquare className="w-3 h-3 shrink-0" />
      <span className="truncate">Waiting on: {comment.body}</span>
    </span>
  );
}

/** "PO needed" — a repair on the job is waiting on the builder's PO (0140, a draft). */
export function PoNeededPill({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="text-xs font-medium text-red-700 bg-red-50 px-2 py-0.5 rounded-full">
      PO needed{count > 1 ? ` (${count})` : ""} — repair
    </span>
  );
}

// The office's comment thread under a job (0140). Office/admin only — RLS
// decides; the browser writes as the signed-in user. Ticking one off ("Sorted")
// keeps it in the history; Delete removes it.
export function OfficeComments({ jobId, comments }: { jobId: string; comments: OfficeComment[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    try {
      const { error } = await work();
      if (error) throw error;
      toast.success(done);
      router.refresh();
    } catch (e) {
      console.error("office comment write failed:", e);
      toast.error(userMessage(e, "Couldn't save that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const v = checkCommentBody(draft);
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    void run(async () => {
      const { error } = await createClient().from("job_office_comments").insert({ job_id: jobId, body: v.body });
      if (!error) setDraft("");
      return { error };
    }, "Comment added");
  }

  const setResolved = (c: OfficeComment, resolved: boolean) =>
    run(
      async () => {
        const { error } = await createClient()
          .from("job_office_comments")
          .update({ resolved_at: resolved ? new Date().toISOString() : null })
          .eq("id", c.id);
        return { error };
      },
      resolved ? "Marked sorted" : "Reopened",
    );

  async function remove(c: OfficeComment) {
    const ok = await confirmDialog({ title: "Delete this comment?", message: c.body, confirmLabel: "Delete" });
    if (!ok) return;
    void run(async () => {
      const { error } = await createClient().from("job_office_comments").delete().eq("id", c.id);
      return { error };
    }, "Comment deleted");
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
        <MessageSquare className="w-3.5 h-3.5" />
        Office comments — what are we waiting on?
      </p>
      {comments.length > 0 && (
        <ul className="space-y-1.5">
          {comments.map((c) => (
            <li
              key={c.id}
              className={`rounded-md border px-3 py-2 text-sm ${c.resolvedAt ? "border-slate-200 bg-white text-slate-400" : "border-amber-200 bg-amber-50 text-slate-800"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className={`whitespace-pre-wrap ${c.resolvedAt ? "line-through" : ""}`}>{c.body}</p>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={busy}
                    onClick={() => setResolved(c, !c.resolvedAt)}
                    aria-label={c.resolvedAt ? "Reopen comment" : "Mark comment sorted"}
                  >
                    {c.resolvedAt ? <RotateCcw className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                    {c.resolvedAt ? "Reopen" : "Sorted"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-red-600"
                    disabled={busy}
                    onClick={() => remove(c)}
                    aria-label="Delete comment"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {c.authorName ?? "Office"} · {commentWhen(c.createdAt)}
                {c.resolvedAt ? ` · sorted${c.resolvedByName ? ` by ${c.resolvedByName}` : ""} ${commentWhen(c.resolvedAt)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. Waiting on PO from the builder for the repair"
          rows={2}
          maxLength={OFFICE_COMMENT_MAX}
          className="text-sm"
        />
        <Button size="sm" onClick={add} disabled={busy || !draft.trim()} className="shrink-0">
          Add comment
        </Button>
      </div>
    </div>
  );
}
