"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, FileText, Loader2, X } from "lucide-react";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KeyboardSafeDialogContent } from "@/components/ui/keyboard-safe-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resizeImageForUpload } from "@/lib/image-resize";
import { applyLicenceRead, type LicenceRead } from "@/lib/licence-read";
import {
  CLASS_MAX,
  ISSUER_MAX,
  LICENCE_TYPES,
  MAX_LICENCE_PHOTO_BYTES,
  NAME_MAX,
  NUMBER_MAX,
  PLUMBING_CLASSES,
  licenceTitle,
  expiryLabel,
  licenceTypeInfo,
  suggestedExpiry,
  USUAL_REFRESH_YEARS,
  type LicenceType,
  type StaffLicence,
} from "@/lib/staff-licences";

// Add / edit / renew one licence (0129, a draft until applied). Pick the type, take or choose a photo
// of the card — or a PDF, or a certificate (Statement of Attainment): 0137,
// a draft until applied — (photos shrunk in the browser, then read by Claude
// to PREFILL the number, expiry, classes or units, issue date and issuer —
// only boxes still empty; what was typed stays; a refresher date is only ever
// OFFERED, never filled in),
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
  const [issued, setIssued] = useState("");
  const [issuer, setIssuer] = useState("");
  const [suggestedType, setSuggestedType] = useState<LicenceType | null>(null);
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
    setIssued(renew ? "" : licence?.issued_on ?? "");
    setIssuer(licence?.issuer ?? "");
    setSuggestedType(null);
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
    const isPdf = picked.type === "application/pdf" || /\.pdf$/i.test(picked.name);
    if (isPdf && picked.size > MAX_LICENCE_PHOTO_BYTES) {
      toast.error("This PDF is too large (over 5 MB). Take a photo of it instead.");
      return;
    }
    const resized = isPdf ? picked : await resizeImageForUpload(picked);
    setFile(resized);
    setPreview(isPdf ? null : URL.createObjectURL(resized));
    setReadNote(null);
    setSuggestedType(null);
    const seq = ++readSeq.current;
    setReading(true);
    try {
      const form = new FormData();
      form.append("file", resized, resized.name || (isPdf ? "licence.pdf" : "licence.jpg"));
      const res = await fetch("/api/licences/read", { method: "POST", body: form }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (seq !== readSeq.current) return;
      if (!res?.ok) {
        setReadNote(data?.error ?? "The file couldn't be read. Fill the details in by hand.");
        return;
      }
      const read = data.read as LicenceRead;
      // Functional updates: whatever was typed while the reader ran is kept.
      const blank = { number: "", expiry: "", classes: [] as string[] };
      setNumber((n) => applyLicenceRead({ ...blank, number: n }, read).number);
      setExpiry((e) => applyLicenceRead({ ...blank, expiry: e }, read).expiry);
      setIssued((d) => applyLicenceRead({ ...blank, issued: d }, read).issued);
      setIssuer((i) => applyLicenceRead({ ...blank, issuer: i }, read).issuer);
      if (info?.classes === "plumbing" || info?.classes === "units") {
        const kind = info.classes === "units" ? "units" : "classes";
        setClasses((c) => applyLicenceRead({ ...blank, classes: c }, read, kind).classes);
      }
      const freeFrom = read.classes.length ? read.classes : read.units;
      if (info?.classes === "free" && freeFrom.length) setFreeClass((f) => (f.trim() ? f : freeFrom.join(", ")));
      if (read.suggested_type && read.suggested_type !== type) setSuggestedType(read.suggested_type);
      const what = isPdf ? "the PDF" : "the photo";
      const notes: string[] = [];
      if (!read.is_licence) notes.push(`This doesn't look like a licence, ticket or certificate — check ${what}.`);
      if (read.name_on_card) notes.push(`${read.is_certificate ? "Name on the certificate" : "Name on the card"}: ${read.name_on_card}.`);
      notes.push(`Filled in from ${what} — check it before saving.`);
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
    if (renew && photoAllowed && !file) return toast.error("Add a photo or PDF of the new card or certificate.");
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
      issued: photoAllowed ? issued || null : null,
      issuer: photoAllowed ? issuer : "",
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
        form.append("file", file, file.name || (file.type === "application/pdf" ? "licence.pdf" : "licence.jpg"));
        const up = await fetch(`/api/licences/${saved.id}/photo`, { method: "POST", body: form }).catch(() => null);
        const upData = await up?.json().catch(() => null);
        if (!up?.ok) {
          toast.error(`Saved, but the file didn't upload: ${upData?.error ?? "check your connection"}. Edit the licence to try again.`);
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
              {renew ? "Add a photo or PDF of the new card and check the new expiry." : "Nothing is saved until you press Save."}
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
            onChange={(e) => {
              setType(e.target.value as LicenceType);
              setSuggestedType(null);
            }}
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
            <Label>Photo or PDF of the card or certificate</Label>
            {/* No `capture`: on a phone that would open the camera only — without it the phone offers camera, photos or files. */}
            <input
              ref={fileInput}
              type="file"
              accept="image/*,application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {file && !preview ? (
              <div className="flex items-center gap-2 rounded-md border bg-slate-50 px-3 py-2 text-sm">
                <FileText className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1 truncate">{file.name || "PDF"}</span>
                <button
                  type="button"
                  aria-label="Remove the file"
                  className="rounded-full p-1 hover:bg-white"
                  onClick={() => {
                    readSeq.current++;
                    setFile(null);
                    setReading(false);
                    setReadNote(null);
                    setSuggestedType(null);
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : preview ? (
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
                    setSuggestedType(null);
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full gap-2" onClick={() => fileInput.current?.click()}>
                <Camera className="h-4 w-4" />
                {licence?.photo_path && !renew ? "Replace the photo or PDF" : "Take a photo or choose a file"}
              </Button>
            )}
            {reading && (
              <p className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Reading it…
              </p>
            )}
            {readNote && <p className="text-sm text-amber-700">{readNote}</p>}
            {suggestedType && !renew && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <span className="flex-1">The units on this look like a {licenceTypeInfo(suggestedType)?.label} ticket.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setType(suggestedType);
                    setSuggestedType(null);
                  }}
                >
                  Change to {licenceTypeInfo(suggestedType)?.label}
                </Button>
              </div>
            )}
          </div>
        )}
        {type && !photoAllowed && <p className="text-sm text-slate-500">No photo is kept for this licence — just the number, class and expiry.</p>}

        {type && (
          <>
            <div className="space-y-2">
              <Label htmlFor="licence-number">{info?.classes === "units" ? "Card or certificate number" : "Licence number"}</Label>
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
              {!expiry && type && suggestedExpiry(type, issued) && (
                <p className="text-sm text-slate-600">
                  No expiry printed? This ticket is usually refreshed every {USUAL_REFRESH_YEARS[type]}{" "}
                  {USUAL_REFRESH_YEARS[type] === 1 ? "year" : "years"}.{" "}
                  <button type="button" className="font-medium text-blue-700 underline" onClick={() => setExpiry(suggestedExpiry(type, issued) ?? "")}>
                    Use {expiryLabel(suggestedExpiry(type, issued)!)}
                  </button>
                </p>
              )}
            </div>
            {photoAllowed && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="licence-issued">Issued (optional)</Label>
                  <Input id="licence-issued" type="date" value={issued} onChange={(e) => setIssued(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="licence-issuer">Issued by (optional)</Label>
                  <Input
                    id="licence-issuer"
                    value={issuer}
                    maxLength={ISSUER_MAX}
                    placeholder="e.g. the training organisation"
                    onChange={(e) => setIssuer(e.target.value)}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {info?.classes === "units" && (
          <div className="space-y-2">
            <Label>Units of competency (optional)</Label>
            {classes.length > 0 && (
              <ul className="space-y-1">
                {classes.map((c) => (
                  <li key={c} className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm">
                    <span className="min-w-0 flex-1">{c}</span>
                    <button type="button" aria-label={`Remove ${c}`} className="rounded p-1 text-slate-400 hover:text-red-600" onClick={() => toggleClass(c)}>
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                value={extraClass}
                maxLength={CLASS_MAX}
                placeholder="e.g. RIIWHS202E Enter and control access to confined spaces"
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
