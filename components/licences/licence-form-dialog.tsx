"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Loader2, X } from "lucide-react";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KeyboardSafeDialogContent } from "@/components/ui/keyboard-safe-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resizeImageForUpload } from "@/lib/image-resize";
import { applyLicenceRead, type LicenceRead } from "@/lib/licence-read";
import {
  CLASS_MAX,
  LICENCE_TYPES,
  NAME_MAX,
  NUMBER_MAX,
  PLUMBING_CLASSES,
  licenceTitle,
  licenceTypeInfo,
  type LicenceType,
  type StaffLicence,
} from "@/lib/staff-licences";

// Add / edit / renew one licence (0129, a draft until applied). Pick the type, take or choose a photo
// of the card (shrunk in the browser, then read by Claude to PREFILL the
// number, expiry and classes — only boxes still empty; what was typed stays),
// check, Save. Nothing is saved until Save. Driver's and heavy vehicle
// licences have no photo step at all. Renew = edit with a new photo and expiry;
// the server removes the old photo once the new one is saved.

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = add a new licence. */
  licence: StaffLicence | null;
  /** Admin adding for someone else; omitted = the caller's own. */
  staffId?: string;
  staffName?: string;
  /** Opened from "Renew": the photo and expiry are asked for again. */
  renew?: boolean;
  onSaved: (licence: StaffLicence) => void;
}

export function LicenceFormDialog({ open, onOpenChange, licence, staffId, staffName, renew, onSaved }: Props) {
  const [type, setType] = useState<LicenceType | "">("");
  const [customName, setCustomName] = useState("");
  const [classes, setClasses] = useState<string[]>([]);
  const [extraClass, setExtraClass] = useState("");
  const [freeClass, setFreeClass] = useState("");
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const readSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setType(licence?.licence_type ?? "");
    setCustomName(licence?.custom_name ?? "");
    setClasses(licence?.classes ?? []);
    setExtraClass("");
    setFreeClass((licence?.classes ?? []).join(", "));
    setNumber(renew ? "" : licence?.licence_number ?? "");
    setExpiry(renew ? "" : licence?.expiry_date ?? "");
    setFile(null);
    setPreview(null);
    setReadNote(null);
    setReading(false);
  }, [open, licence, renew]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const info = type ? licenceTypeInfo(type) : undefined;
  const photoAllowed = info?.photo ?? true;

  async function pickPhoto(picked: File | undefined) {
    if (!picked) return;
    const resized = await resizeImageForUpload(picked);
    setFile(resized);
    setPreview(URL.createObjectURL(resized));
    setReadNote(null);
    const seq = ++readSeq.current;
    setReading(true);
    try {
      const form = new FormData();
      form.append("file", resized, resized.name || "licence.jpg");
      const res = await fetch("/api/licences/read", { method: "POST", body: form }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (seq !== readSeq.current) return;
      if (!res?.ok) {
        setReadNote(data?.error ?? "The photo couldn't be read. Fill the details in by hand.");
        return;
      }
      const read = data.read as LicenceRead;
      // Functional updates: whatever was typed while the reader ran is kept.
      setNumber((n) => applyLicenceRead({ number: n, expiry: "", classes: [] }, read).number);
      setExpiry((e) => applyLicenceRead({ number: "", expiry: e, classes: [] }, read).expiry);
      if (info?.classes === "plumbing") setClasses((c) => applyLicenceRead({ number: "", expiry: "", classes: c }, read).classes);
      if (info?.classes === "free" && read.classes.length) setFreeClass((f) => (f.trim() ? f : read.classes.join(", ")));
      const notes: string[] = [];
      if (!read.is_licence) notes.push("This doesn't look like a licence or ticket — check the photo.");
      if (read.name_on_card) notes.push(`Name on the card: ${read.name_on_card}.`);
      notes.push("Filled in from the photo — check it before saving.");
      setReadNote(notes.join(" "));
    } finally {
      if (seq === readSeq.current) setReading(false);
    }
  }

  function toggleClass(c: string) {
    setClasses((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  }

  function addExtraClass() {
    const t = extraClass.trim();
    if (!t) return;
    if (!classes.some((c) => c.toLowerCase() === t.toLowerCase())) setClasses([...classes, t]);
    setExtraClass("");
  }

  async function save() {
    if (!type) return toast.error("Pick the type of licence.");
    if (type === "other" && !customName.trim()) return toast.error("Give the licence a name.");
    if (renew && photoAllowed && !file) return toast.error("Take a photo of the new card.");
    setSaving(true);
    const pending = extraClass.trim();
    const pickedClasses =
      info?.classes === "free"
        ? freeClass.split(",").map((c) => c.trim()).filter(Boolean)
        : pending && !classes.some((c) => c.toLowerCase() === pending.toLowerCase())
          ? [...classes, pending]
          : classes;
    const body = {
      type,
      customName,
      classes: pickedClasses,
      number,
      expiry: expiry || null,
      ...(licence ? {} : { id: crypto.randomUUID(), ...(staffId ? { staffId } : {}) }),
    };
    try {
      const res = await fetch(licence ? `/api/licences/${licence.id}` : "/api/licences", {
        method: licence ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok) {
        toast.error(data?.error ?? "Couldn't reach the server. Check your connection and try again.");
        return;
      }
      let saved = data.licence as StaffLicence;
      if (file && photoAllowed) {
        const form = new FormData();
        form.append("file", file, file.name || "licence.jpg");
        const up = await fetch(`/api/licences/${saved.id}/photo`, { method: "POST", body: form }).catch(() => null);
        const upData = await up?.json().catch(() => null);
        if (!up?.ok) {
          toast.error(`Saved, but the photo didn't upload: ${upData?.error ?? "check your connection"}. Edit the licence to try again.`);
        } else {
          saved = upData.licence as StaffLicence;
        }
      }
      toast.success(`${licenceTitle(saved)} saved`);
      onSaved(saved);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  const heading = renew ? `Renew ${licence ? licenceTitle(licence) : "licence"}` : licence ? "Edit licence" : "Add licence";

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <KeyboardSafeDialogContent
        className="sm:max-w-lg"
        header={
          <DialogHeader>
            <DialogTitle>{heading}</DialogTitle>
            <DialogDescription>
              {staffName ? `For ${staffName}. ` : ""}
              {renew ? "Take a photo of the new card and check the new expiry." : "Nothing is saved until you press Save."}
            </DialogDescription>
          </DialogHeader>
        }
        footer={
          <div className="flex justify-end gap-2 border-t px-4 py-3">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || reading || !type}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <Label htmlFor="licence-type">Type</Label>
          <select
            id="licence-type"
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
            value={type}
            disabled={!!renew}
            onChange={(e) => setType(e.target.value as LicenceType)}
          >
            <option value="" disabled>
              Pick a type…
            </option>
            {LICENCE_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        {type === "other" && (
          <div className="space-y-2">
            <Label htmlFor="licence-name">Name of the licence or ticket *</Label>
            <Input id="licence-name" value={customName} maxLength={NAME_MAX} onChange={(e) => setCustomName(e.target.value)} />
          </div>
        )}

        {type && photoAllowed && (
          <div className="space-y-2">
            <Label>Photo of the card</Label>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {preview ? (
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview} alt="The licence photo" className="max-h-56 w-full rounded-md border object-contain bg-slate-50" />
                <button
                  type="button"
                  aria-label="Remove the photo"
                  className="absolute right-1 top-1 rounded-full bg-white/90 p-1 shadow"
                  onClick={() => {
                    readSeq.current++;
                    setFile(null);
                    setPreview(null);
                    setReading(false);
                    setReadNote(null);
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full gap-2" onClick={() => fileInput.current?.click()}>
                <Camera className="h-4 w-4" />
                {licence?.photo_path && !renew ? "Replace the photo" : "Take or choose a photo"}
              </Button>
            )}
            {reading && (
              <p className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Reading the card…
              </p>
            )}
            {readNote && <p className="text-sm text-amber-700">{readNote}</p>}
          </div>
        )}
        {type && !photoAllowed && <p className="text-sm text-slate-500">No photo is kept for this licence — just the number, class and expiry.</p>}

        {type && (
          <>
            <div className="space-y-2">
              <Label htmlFor="licence-number">Licence number</Label>
              <Input id="licence-number" value={number} maxLength={NUMBER_MAX} onChange={(e) => setNumber(e.target.value)} autoComplete="off" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="licence-expiry">Expiry date{info?.usuallyNoExpiry ? " (leave blank if it doesn't expire)" : " (optional)"}</Label>
              <div className="flex items-center gap-2">
                <Input id="licence-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="flex-1" />
                {expiry && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setExpiry("")}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
          </>
        )}

        {info?.classes === "plumbing" && (
          <div className="space-y-2">
            <Label>Classes</Label>
            <div className="flex flex-wrap gap-2">
              {[...PLUMBING_CLASSES, ...classes.filter((c) => !(PLUMBING_CLASSES as readonly string[]).includes(c))].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleClass(c)}
                  className={`rounded-full border px-3 py-1 text-sm ${classes.includes(c) ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200 text-slate-600"}`}
                >
                  {classes.includes(c) ? "✓ " : ""}
                  {c}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                value={extraClass}
                maxLength={CLASS_MAX}
                placeholder="Another class"
                onChange={(e) => setExtraClass(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addExtraClass();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addExtraClass}>
                Add
              </Button>
            </div>
          </div>
        )}
        {info?.classes === "free" && (
          <div className="space-y-2">
            <Label htmlFor="licence-class">Class</Label>
            <Input
              id="licence-class"
              value={freeClass}
              placeholder={info.classHint}
              maxLength={300}
              onChange={(e) => setFreeClass(e.target.value)}
            />
          </div>
        )}
      </KeyboardSafeDialogContent>
    </Dialog>
  );
}
