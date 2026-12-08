"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MessageSquare, Send, Sparkles, Mic, Square, Loader2, Pencil, Trash2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatTime } from "@/lib/date";
import { JOB_STAGES, getJobStageLabel, getCurrentStageNote } from "@/lib/job-stages";
import { useBrowserDictation } from "@/lib/use-browser-dictation";
import { userMessage } from "@/lib/user-message";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";

interface Props {
  jobId: string;
  notes: any[];
  onUpdate: (notes: any[]) => void;
  currentUserId: string;
  stageNotes: any[];
  onUpdateStageNotes: (notes: any[]) => void;
  /** A technician viewing a job they are not assigned to: read, don't write. */
  readOnly?: boolean;
  /** Office/admin may edit or delete anyone's stage note (0074); others only their own. */
  canEditAll?: boolean;
}

export function JobNotes({ jobId, notes, onUpdate, currentUserId, stageNotes, onUpdateStageNotes, readOnly = false, canEditAll = false }: Props) {
  const supabase = createClient();
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [polishing, setPolishing] = useState(false);

  async function handleAdd() {
    if (!content.trim()) return;
    setSaving(true);
    const { error } = await supabase.from("job_notes").insert({
      job_id: jobId,
      author_id: currentUserId,
      content: content.trim(),
    });
    if (error) { toast.error(userMessage(error)); setSaving(false); return; }
    const { data } = await supabase.from("job_notes").select("*, profiles(full_name)").eq("job_id", jobId).order("created_at", { ascending: false });
    onUpdate(data ?? []);
    setContent("");
    setSaving(false);
  }

  // Sends the current draft (typically dictated via the phone's voice-to-text
  // keyboard) to the server for AI cleanup, then drops the result back into
  // the textarea for the tech to review/edit — it's never auto-saved, so a
  // bad rewrite can just be edited or discarded before hitting Add.
  async function handlePolish() {
    if (!content.trim() || polishing) return;
    setPolishing(true);
    try {
      const res = await fetch("/api/ai/polish-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: content }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.polished) { toast.error(data.error ?? `AI polish failed (${res.status})`); return; }
      setContent(data.polished);
    } catch {
      toast.error("AI polish failed");
    } finally {
      setPolishing(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleAdd();
  }

  const [stageFilter, setStageFilter] = useState<string>("all");
  const [stageForNewNote, setStageForNewNote] = useState<string>("");
  const [stageContent, setStageContent] = useState("");
  const [stageSaving, setStageSaving] = useState(false);
  const [stageTranscribing, setStageTranscribing] = useState(false);

  // Voice-to-text for stage notes, in the browser itself (Web Speech API — no
  // OpenAI): words appear as you speak; on Stop the dictated part gets the same
  // AI polish as "Polish with AI" (raw dictation if polish fails — it is still
  // a usable note) and lands in stageContent, ready to review and add. Never
  // auto-saved.
  const stageDictation = useBrowserDictation(
    async (spoken) => {
      if (!spoken) { toast.error("No speech was recognised — try again, or type the note."); return; }
      let finalText = spoken;
      setStageTranscribing(true);
      try {
        const res = await fetch("/api/ai/polish-note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: spoken }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.polished) finalText = data.polished;
      } catch {
        // keep the raw dictation
      } finally {
        setStageTranscribing(false);
      }
      setStageContent((prev) => [prev.trim(), finalText].filter(Boolean).join(" "));
    },
    (message) => toast.error(message)
  );

  async function handleAddStageNote() {
    if (!stageContent.trim() || !stageForNewNote) return;
    setStageSaving(true);
    const { error } = await supabase.from("job_stage_notes").insert({
      job_id: jobId,
      stage: stageForNewNote,
      author_id: currentUserId,
      content: stageContent.trim(),
    });
    if (error) { toast.error(userMessage(error)); setStageSaving(false); return; }
    const { data } = await supabase.from("job_stage_notes").select("*, profiles(full_name)").eq("job_id", jobId).order("created_at", { ascending: false });
    onUpdateStageNotes(data ?? []);
    setStageContent("");
    setStageSaving(false);
  }

  // Edit / delete a stage note: the author's own, or anyone's for office/admin
  // (same rule as RLS, 0074 — the database refuses anything else).
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editStageText, setEditStageText] = useState("");
  const [stageBusy, setStageBusy] = useState(false);
  const canChangeStageNote = (note: any) => !readOnly && (canEditAll || note.author_id === currentUserId);

  async function reloadStageNotes() {
    const { data } = await supabase.from("job_stage_notes").select("*, profiles(full_name)").eq("job_id", jobId).order("created_at", { ascending: false });
    onUpdateStageNotes(data ?? []);
  }

  async function saveStageEdit(id: string) {
    const text = editStageText.trim();
    if (!text) { toast.error("A note can't be empty — delete it instead"); return; }
    setStageBusy(true);
    const { data, error } = await supabase.from("job_stage_notes").update({ content: text }).eq("id", id).select("id");
    setStageBusy(false);
    if (error || !data?.length) { toast.error(userMessage(error, "You can only edit your own notes")); return; }
    setEditingStageId(null);
    await reloadStageNotes();
    toast.success("Note updated");
  }

  async function deleteStageNote(note: any) {
    if (!(await confirmDialog(confirmFromText(`Delete this stage note?\n\n"${String(note.content).slice(0, 120)}"`, { destructive: true })))) return;
    setStageBusy(true);
    const { data, error } = await supabase.from("job_stage_notes").delete().eq("id", note.id).select("id");
    setStageBusy(false);
    if (error || !data?.length) { toast.error(userMessage(error, "You can only delete your own notes")); return; }
    if (editingStageId === note.id) setEditingStageId(null);
    await reloadStageNotes();
    toast.success("Note deleted");
  }

  function startStageEdit(note: any) {
    setEditingStageId(note.id);
    setEditStageText(note.content ?? "");
    setStageFilter("all");
  }

  function stageNoteActions(note: any) {
    if (!canChangeStageNote(note)) return null;
    return (
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <button type="button" aria-label="Edit note" title="Edit" disabled={stageBusy} onClick={() => startStageEdit(note)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600">
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button type="button" aria-label="Delete note" title="Delete" disabled={stageBusy} onClick={() => deleteStageNote(note)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  }

  // Grouped by stage in the fixed workflow order (rather than by timestamp)
  // so "history builds up stage by stage" — a technician opening the drain
  // stage's history sees every drain note together, not interleaved with
  // fit-off notes from a different visit.
  // "Where the last person left off" — the single most recent stage note
  // across all stages, surfaced up top so a tech opening this job (or an
  // office user scanning it) doesn't have to read the full stage-by-stage
  // history just to see current status.
  const currentStageNote = useMemo(() => getCurrentStageNote(stageNotes), [stageNotes]);

  const stagesToShow = stageFilter === "all" ? JOB_STAGES : JOB_STAGES.filter((s) => s.value === stageFilter);
  const stageNotesByStage = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const stage of JOB_STAGES) map.set(stage.value, []);
    for (const note of stageNotes) {
      if (!map.has(note.stage)) map.set(note.stage, []);
      map.get(note.stage)!.push(note);
    }
    return map;
  }, [stageNotes]);

  return (
    <div className="p-6 flex flex-col gap-6 h-full overflow-y-auto">
      {/* Stage notes */}
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Stage Notes</h2>
          <p className="text-sm text-slate-500">History by workflow stage — visible to everyone on this job</p>
        </div>

        {currentStageNote && (
          <div className="flex items-start gap-2 bg-cyan-50 border border-cyan-200 rounded-lg px-3 py-2">
            <Badge className="bg-cyan-100 text-cyan-800 hover:bg-cyan-100 w-fit shrink-0">
              Currently at: {getJobStageLabel(currentStageNote.stage)}
            </Badge>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-slate-600 truncate">{currentStageNote.content}</p>
              <p className="text-[11px] text-slate-400">
                {currentStageNote.profiles?.full_name ?? "Unknown"} ·{" "}
                {formatDate(currentStageNote.created_at, { day: "numeric", month: "short" })} at {formatTime(currentStageNote.created_at)}
              </p>
            </div>
            {stageNoteActions(currentStageNote)}
          </div>
        )}

        {!readOnly && (
          <>
        <div className="flex flex-col sm:flex-row gap-2">
          <Select value={stageForNewNote} onValueChange={(v) => setStageForNewNote(v ?? "")}>
            <SelectTrigger className="sm:w-44"><SelectValue placeholder="Select stage..." /></SelectTrigger>
            <SelectContent>
              {JOB_STAGES.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Textarea
            value={stageDictation.listening ? [stageContent.trim(), stageDictation.text].filter(Boolean).join(" ") : stageContent}
            onChange={(e) => setStageContent(e.target.value)}
            readOnly={stageDictation.listening}
            placeholder={stageForNewNote ? `Add a note for the ${getJobStageLabel(stageForNewNote)} stage${stageDictation.available ? ", or click Record note to dictate" : ""}...` : "Pick a stage first..."}
            rows={2}
            className="resize-none text-sm flex-1"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          {stageDictation.available ? (
            <Button
              type="button"
              variant={stageDictation.listening ? "destructive" : "outline"}
              size="sm"
              onClick={stageDictation.listening ? stageDictation.stop : stageDictation.start}
              disabled={stageTranscribing}
              className="gap-1.5 text-slate-600"
              title="Dictate this note instead of typing it"
            >
              {stageTranscribing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : stageDictation.listening ? (
                <Square className="w-3.5 h-3.5" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
              {stageTranscribing ? "Polishing..." : stageDictation.listening ? "Stop" : "Record note"}
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={handleAddStageNote} disabled={stageSaving || !stageContent.trim() || !stageForNewNote} className="gap-2 h-9">
            <Send className="w-3.5 h-3.5" />
            {stageSaving ? "..." : "Add stage note"}
          </Button>
        </div>
          </>
        )}

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setStageFilter("all")}
            className={`text-xs px-2.5 py-1 rounded-full border ${stageFilter === "all" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200"}`}
          >
            All stages
          </button>
          {JOB_STAGES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => setStageFilter(s.value)}
              className={`text-xs px-2.5 py-1 rounded-full border ${stageFilter === s.value ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200"}`}
            >
              {s.label} ({stageNotesByStage.get(s.value)?.length ?? 0})
            </button>
          ))}
        </div>

        {stageNotes.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">No stage notes yet — pick a stage above to log the first one.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {stagesToShow.map((stage) => {
              const stageItems = stageNotesByStage.get(stage.value) ?? [];
              if (stageItems.length === 0) return null;
              return (
                <div key={stage.value} className="flex flex-col gap-2">
                  <Badge variant="outline" className="w-fit text-xs">{stage.label}</Badge>
                  <div className="space-y-2">
                    {stageItems.map((note) => (
                      <div key={note.id} className="bg-white border border-slate-200 rounded-lg px-4 py-3">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-semibold text-slate-700">{note.profiles?.full_name ?? "Unknown"}</span>
                          <span className="text-xs text-slate-400">
                            {formatDate(note.created_at, { day: "numeric", month: "short", year: "numeric" })} at {formatTime(note.created_at)}
                          </span>
                          {editingStageId !== note.id && stageNoteActions(note)}
                        </div>
                        {editingStageId === note.id ? (
                          <div className="space-y-2">
                            <Textarea
                              autoFocus
                              value={editStageText}
                              onChange={(e) => setEditStageText(e.target.value)}
                              rows={3}
                              className="resize-none text-sm"
                            />
                            <div className="flex justify-end gap-2">
                              <Button type="button" variant="outline" size="sm" onClick={() => setEditingStageId(null)} disabled={stageBusy}>Cancel</Button>
                              <Button type="button" size="sm" onClick={() => saveStageEdit(note.id)} disabled={stageBusy || !editStageText.trim()}>
                                {stageBusy ? "Saving..." : "Save"}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-sm text-slate-700 whitespace-pre-wrap">{note.content}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200" />

      <div>
        <h2 className="text-base font-semibold text-slate-900">Notes & Activity</h2>
        <p className="text-sm text-slate-500">General job log visible to all staff</p>
      </div>

      {/* Add note */}
      {!readOnly && (
      <div className="flex flex-col gap-2">
        <Textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add a note, or dictate one with your keyboard's mic then tap Polish... (Cmd+Enter to save)"
          rows={3}
          className="resize-none text-sm"
        />
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePolish}
            disabled={polishing || !content.trim()}
            className="gap-1.5 text-slate-600"
            title="Clean up grammar and voice-to-text artifacts with AI"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {polishing ? "Polishing..." : "Polish with AI"}
          </Button>
          <Button onClick={handleAdd} disabled={saving || !content.trim()} className="gap-2 h-9">
            <Send className="w-3.5 h-3.5" />
            {saving ? "..." : "Add"}
          </Button>
        </div>
      </div>
      )}

      {/* Notes list */}
      {notes.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-slate-400 border-2 border-dashed border-slate-200 rounded-xl flex-1">
          <MessageSquare className="w-10 h-10 mb-3 opacity-40" />
          <p className="text-sm font-medium">No notes yet</p>
          <p className="text-xs mt-1">Add the first note above</p>
        </div>
      ) : (
        <div className="space-y-3 flex-1 overflow-y-auto">
          {notes.map((note) => (
            <div key={note.id} className="flex gap-3">
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-blue-100 text-blue-700 text-xs font-bold flex-shrink-0 mt-0.5">
                {note.profiles?.full_name?.slice(0, 2).toUpperCase() ?? "?"}
              </div>
              <div className="flex-1 bg-white border border-slate-200 rounded-lg px-4 py-3">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold text-slate-700">{note.profiles?.full_name ?? "Unknown"}</span>
                  <span className="text-xs text-slate-400">
                    {formatDate(note.created_at, { day: "numeric", month: "short", year: "numeric" })} at {formatTime(note.created_at)}
                  </span>
                  {note.source === "day_finish" && (
                    <span className="text-xs text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">End of day</span>
                  )}
                  {note.source === "repair_report" && (
                    <span className="text-xs text-orange-700 bg-orange-50 px-1.5 py-0.5 rounded">Repair report</span>
                  )}
                  {note.source === "stage_complete" && (
                    <span className="text-xs text-green-700 bg-green-50 px-1.5 py-0.5 rounded">Stage sign-off</span>
                  )}
                </div>
                <p className="text-sm text-slate-700 whitespace-pre-wrap">{note.content}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
