"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Image as ImageIcon, Upload, Trash2, X, ZoomIn, ChevronDown, ChevronRight, Folder, Download, Loader2 } from "lucide-react";
import { buildZip } from "@/lib/zip-store";
import { photoFileNames, photoZipName } from "@/lib/photo-download";
import { formatDate } from "@/lib/date";
import { photoTagColors } from "@/lib/badge-colors";
import { HEIC_NOT_CONVERTED, heicNotConverted, resizeImageForUpload } from "@/lib/image-resize";
import { getCachedSignedUrl, putCachedSignedUrl } from "@/lib/signed-url-cache";
import { thumbPathFor } from "@/lib/photo-thumbs";
import { FileDropZone } from "@/components/ui/file-drop-zone";
import {
  DEFAULT_FOLDER_GROUP,
  DOCUMENT_FOLDER_GROUPS,
  documentFolderGroup,
  documentFolderLabel,
  folderValue,
  groupDocumentsByFolder,
  isFolderNotSwitchedOn,
  type DocumentFolderGroup,
} from "@/lib/document-folders";
import { userMessage } from "@/lib/user-message";

const SIGNED_URL_TTL_S = 3600;
// Uploads run a few at a time rather than strictly one after another.
const UPLOAD_CONCURRENCY = 3;
// The upload button's accept list — also checked for drops and pastes.
const PHOTO_ACCEPT = "image/*";

interface Props {
  jobId: string;
  photos: any[];
  onUpdate: (photos: any[]) => void;
  currentUserId: string;
  /** A technician viewing a job they are not assigned to: view only. */
  readOnly?: boolean;
  /** For download file names (job-123-…). */
  jobNumber?: number | null;
}

// Photos downloaded at once when zipping a folder.
const DOWNLOAD_CONCURRENCY = 4;

export function JobPhotos({ jobId, photos, onUpdate, currentUserId, readOnly = false, jobNumber = null }: Props) {
  const supabase = createClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [photoType, setPhotoType] = useState<string>("general");
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<any | null>(null);
  // Which folder is being zipped ("all" for every photo), and how far along.
  const [zipping, setZipping] = useState<{ key: string; done: number; total: number } | null>(null);
  // Folders (job_photos.folder, 0116, drafted — the same list as Documents,
  // lib/document-folders.ts). Before 0116 the rows have no folder key: no
  // move controls, and an upload is saved without one (under Other).
  const [uploadFolder, setUploadFolder] = useState<DocumentFolderGroup>(DEFAULT_FOLDER_GROUP);
  const [collapsed, setCollapsed] = useState<Set<DocumentFolderGroup>>(new Set());
  const [moving, setMoving] = useState<string | null>(null);
  const foldersReady = photos.length === 0 || photos.some((p) => p && "folder" in p);
  // Signed URLs keyed by storage key — a photo's original path, or its
  // thumbnail's (lib/photo-thumbs.ts). Seeded from the shared cache, so
  // revisiting the tab reuses the same URLs (and the browser's cached images).
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>(() => {
    const seeded: Record<string, string> = {};
    for (const p of photos) {
      if (!p.storage_path) continue;
      for (const key of [thumbPathFor(p.storage_path), p.storage_path]) {
        const url = getCachedSignedUrl("job-photos", key);
        if (url) seeded[key] = url;
      }
    }
    return seeded;
  });
  // Photos already sent for signing, so a re-render (or a new photos array
  // after an upload) never re-signs one that is in flight or done.
  const requestedPaths = useRef<Set<string>>(new Set());

  // The grid shows THUMBNAILS: one createSignedUrls for every unsigned photo's
  // thumbnail, then one more for the originals of any photo that has no
  // thumbnail yet (Storage reports a missing object per item, not as a
  // request error). The ~9.7k imported Simpro photos are 3–8 MB originals;
  // their ~40 KB thumbnails are what make this tab fast. The lightbox always
  // opens the original (getUrl below).
  useEffect(() => {
    const todo = photos
      .map((p) => p.storage_path as string)
      .filter(
        (path) =>
          path &&
          !requestedPaths.current.has(path) &&
          !getCachedSignedUrl("job-photos", thumbPathFor(path)) &&
          !getCachedSignedUrl("job-photos", path)
      );
    if (todo.length === 0) return;
    todo.forEach((path) => requestedPaths.current.add(path));
    const client = createClient();
    const sign = async (keys: string[]) => {
      const { data } = await client.storage.from("job-photos").createSignedUrls(keys, SIGNED_URL_TTL_S);
      const out: Record<string, string> = {};
      for (const item of data ?? []) {
        if (item.path && item.signedUrl && !item.error) {
          out[item.path] = item.signedUrl;
          putCachedSignedUrl("job-photos", item.path, item.signedUrl, SIGNED_URL_TTL_S);
        }
      }
      return out;
    };
    void (async () => {
      const next = await sign(todo.map(thumbPathFor));
      const noThumb = todo.filter((path) => !next[thumbPathFor(path)]);
      if (noThumb.length > 0) Object.assign(next, await sign(noThumb));
      // A photo that came back with neither is released so the lightbox's
      // single-path fallback (getUrl) or a later load can retry it.
      todo.forEach((path) => {
        if (!next[thumbPathFor(path)] && !next[path]) requestedPaths.current.delete(path);
      });
      if (Object.keys(next).length > 0) setSignedUrls((prev) => ({ ...prev, ...next }));
    })();
  }, [photos]);

  async function getUrl(path: string) {
    if (signedUrls[path]) return signedUrls[path];
    const { data } = await supabase.storage.from("job-photos").createSignedUrl(path, SIGNED_URL_TTL_S);
    if (data?.signedUrl) {
      putCachedSignedUrl("job-photos", path, data.signedUrl, SIGNED_URL_TTL_S);
      setSignedUrls((prev) => ({ ...prev, [path]: data.signedUrl }));
      return data.signedUrl;
    }
    return "";
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await uploadFiles(Array.from(files));
  }

  // The Upload button, a drop anywhere on the tab and a paste all come here
  // (components/ui/file-drop-zone.tsx), so every path resizes and records alike.
  async function uploadFiles(files: File[]) {
    if (files.length === 0) return;
    setUploading(true);

    // The upload was checked and the ROW INSERT was not — the same asymmetry as
    // the delete below. A refused insert leaves the file in the bucket with
    // nothing referencing it: the photo never appears, and "Photos uploaded"
    // says otherwise. On a job where photos are the evidence of what was done,
    // the technician has no reason to look again.
    const failed: string[] = [];
    const reasons = new Set<string>();
    // An iPhone HEIC this browser couldn't convert to JPEG (told once per batch).
    let heicKept = false;
    const uploadOne = async (original: File) => {
      // Resized first (lib/image-resize.ts): the original is what made every
      // later view of this photo slow.
      const file = await resizeImageForUpload(original);
      if (heicNotConverted(original, file)) heicKept = true;
      const path = `${jobId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error: uploadError } = await supabase.storage.from("job-photos").upload(path, file);
      if (uploadError) {
        console.error("job-photos: upload refused", path, uploadError);
        failed.push(original.name);
        reasons.add(userMessage(uploadError, "The file couldn't be sent."));
        return;
      }

      const row = { job_id: jobId, uploaded_by: currentUserId, storage_path: path, photo_type: photoType };
      const folder = folderValue(uploadFolder);
      const filed: typeof row & { folder?: string } = folder ? { ...row, folder } : row;
      let { error: rowError } = await supabase.from("job_photos").insert(filed);
      if (folder && isFolderNotSwitchedOn(rowError)) ({ error: rowError } = await supabase.from("job_photos").insert(row));
      if (rowError) {
        console.error("job-photos: file uploaded but row not recorded", path, rowError);
        failed.push(original.name);
      }
    };
    const queue = [...files];
    await Promise.all(
      Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) await uploadOne(next);
      })
    );

    const { data } = await supabase.from("job_photos").select("*, profiles(full_name)").eq("job_id", jobId).order("created_at", { ascending: false });
    onUpdate(data ?? []);
    if (failed.length) {
      const why = reasons.size ? ` ${[...reasons].join(" ")}` : " Please try again.";
      toast.error(`${failed.length} photo(s) did not save: ${failed.join(", ")}.${why}`);
    } else {
      toast.success(files.length === 1 ? "Photo uploaded" : `${files.length} photos uploaded`);
    }
    if (heicKept) toast.info(HEIC_NOT_CONVERTED);
    setUploading(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function handleDelete(photo: { id: string; storage_path: string }) {
    // The ROW goes first, and its result is checked before the object is
    // touched. Both were previously fired and ignored, with an unconditional
    // success toast — which was harmless only while everyone could delete
    // everything. Migration 0049 (applied 2026-08-22) scopes both to
    // office/admin or the job's assigned technician.
    //
    // The checking below does not depend on which policy is in force: neither
    // call throws on a refusal — storage.remove() returns { data, error }, and
    // a PostgREST delete that RLS filters out succeeds against zero rows. A
    // zero-row result now means either the row was already gone, or the
    // delete was refused by RLS. Both are handled.
    //
    // Row first because it is the authoritative record and it fails closed: if
    // it is refused, nothing has been destroyed and nothing is orphaned. The
    // old order removed the file first, so a refused row delete left a photo
    // the app still listed but could no longer display.
    const { error: rowError, count } = await supabase
      .from("job_photos")
      .delete({ count: "exact" })
      .eq("id", photo.id);

    if (rowError) {
      toast.error(`Could not delete photo: ${userMessage(rowError, "the server didn't say why")}`);
      return;
    }
    if (count === 0) {
      // Deliberately does NOT name the reason. Migration 0049 (applied
      // 2026-08-22) scopes this delete to office/admin or the job's assigned
      // technician, so a zero-row result can now mean either the row was
      // already gone or the delete was refused by RLS — the vague wording
      // stays correct under both.
      toast.error("That photo could not be removed — it may already have been deleted. Refresh and try again.");
      return;
    }

    // Checking `error` alone is not enough. A bulk remove that RLS filters out
    // comes back HTTP 200 with an EMPTY ARRAY — no error at all — so the only
    // reliable signal that the file actually went is that it is named in `data`.
    const { data: removed, error: objectError } = await supabase.storage
      .from("job-photos")
      .remove([photo.storage_path]);

    if (objectError || !removed?.length) {
      // The record is gone, so the photo has left every screen and report —
      // which is what the user asked for. The file is now an orphan. Say so
      // rather than reporting a clean delete.
      console.error("job-photos: row deleted but object remains", photo.storage_path, objectError);
      toast.warning("Photo removed, but the file could not be cleaned up.");
    } else {
      toast.success("Photo deleted");
    }

    onUpdate(photos.filter((p) => p.id !== photo.id));
  }

  // Move a photo to another folder. Who may is job_photos' RLS (0074): the
  // job's crew and office/admin — the same people who see this tab editable.
  async function handleMove(photo: { id: string; folder?: string | null }, group: DocumentFolderGroup) {
    if (documentFolderGroup(photo) === group) return;
    const folder = folderValue(group);
    setMoving(photo.id);
    const { error, count } = await supabase.from("job_photos").update({ folder }, { count: "exact" }).eq("id", photo.id);
    setMoving(null);
    if (isFolderNotSwitchedOn(error)) {
      toast.error("Folders aren't switched on yet.");
      return;
    }
    if (error || count === 0) {
      if (error) console.error("job-photos: move failed", error);
      toast.error("Couldn't move the photo");
      return;
    }
    onUpdate(photos.map((p) => (p.id === photo.id ? { ...p, folder } : p)));
    toast.success(`Moved to ${documentFolderLabel(group)}`);
  }

  function toggleSection(group: DocumentFolderGroup) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  async function openLightbox(photo: any) {
    const url = await getUrl(photo.storage_path);
    setLightboxPhoto(photo);
    setLightbox(url);
  }

  // One photo, full size, saved under a readable name (the browser's
  // "save image" gives the storage key, and the grid shows thumbnails).
  async function downloadOne(photo: any) {
    const name = photoFileNames(jobNumber, photos.filter((p) => p.storage_path)).get(photo.id) ?? "photo.jpg";
    const { data, error } = await supabase.storage.from("job-photos").createSignedUrl(photo.storage_path, 300, { download: name });
    if (error || !data?.signedUrl) {
      toast.error("Couldn't download the photo — try again.");
      return;
    }
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // A folder's photos (or every photo) as one zip, full size. Built in the
  // browser from downloads made as the user (Storage RLS applies).
  async function downloadZip(key: string, list: any[], folderLabel: string | null) {
    const items = list.filter((p) => p.storage_path);
    if (items.length === 0 || zipping) return;
    const names = photoFileNames(jobNumber, items);
    setZipping({ key, done: 0, total: items.length });
    const files: { name: string; data: Uint8Array; date: Date }[] = [];
    let failed = 0;
    let next = 0;
    let done = 0;
    async function worker() {
      while (next < items.length) {
        const p = items[next++];
        const { data, error } = await supabase.storage.from("job-photos").download(p.storage_path);
        if (error || !data) failed++;
        else files.push({ name: names.get(p.id)!, data: new Uint8Array(await data.arrayBuffer()), date: new Date(p.created_at) });
        done++;
        setZipping({ key, done, total: items.length });
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, items.length) }, worker));
      if (files.length === 0) {
        toast.error("Couldn't download the photos — try again.");
        return;
      }
      files.sort((a, b) => a.name.localeCompare(b.name));
      const blob = new Blob([buildZip(files)], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = photoZipName(jobNumber, folderLabel);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (failed > 0) toast.warning(`${failed} photo${failed === 1 ? "" : "s"} couldn't be downloaded and ${failed === 1 ? "is" : "are"} not in the zip.`);
    } catch {
      toast.error("Couldn't make the zip — try a smaller folder.");
    } finally {
      setZipping(null);
    }
  }

  return (
    <FileDropZone
      onFiles={uploadFiles}
      accept={PHOTO_ACCEPT}
      hint="Photos only (JPEG, PNG, HEIC…)"
      label="Drop photos to upload"
      disabled={readOnly}
      busy={uploading}
      className="min-h-full"
    >
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Photos</h2>
          <p className="text-sm text-slate-500">{photos.length} photo{photos.length !== 1 ? "s" : ""}</p>
        </div>
        {photos.length > 0 && (
          <Button
            variant="outline"
            className="gap-2 h-9"
            disabled={!!zipping}
            onClick={() => downloadZip("all", photos, null)}
          >
            {zipping?.key === "all" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {zipping?.key === "all" ? `Downloading ${zipping.done}/${zipping.total}…` : "Download all"}
          </Button>
        )}
        {!readOnly && (
        <div className="flex items-center gap-2">
          {foldersReady && (
            <select
              aria-label="Upload to folder"
              value={uploadFolder}
              onChange={(e) => setUploadFolder(e.target.value as DocumentFolderGroup)}
              className="h-9 rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700"
            >
              {DOCUMENT_FOLDER_GROUPS.map((g) => (
                <option key={g} value={g}>{documentFolderLabel(g)}</option>
              ))}
            </select>
          )}
          <Select value={photoType} onValueChange={(v) => setPhotoType(v ?? "general")}>
            <SelectTrigger className="w-32 h-9 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="before">Before</SelectItem>
              <SelectItem value="after">After</SelectItem>
              <SelectItem value="general">General</SelectItem>
            </SelectContent>
          </Select>
          <input ref={inputRef} type="file" multiple accept={PHOTO_ACCEPT} className="hidden" onChange={handleUpload} />
          <Button onClick={() => inputRef.current?.click()} disabled={uploading} className="gap-2 h-9">
            <Upload className="w-4 h-4" />
            {uploading ? "Uploading..." : "Upload Photos"}
          </Button>
        </div>
        )}
      </div>

      {photos.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center py-16 text-slate-400 border-2 border-dashed border-slate-200 rounded-xl cursor-pointer hover:bg-slate-50 transition-colors"
          onClick={readOnly ? undefined : () => inputRef.current?.click()}
        >
          <ImageIcon className="w-12 h-12 mb-3 opacity-40" />
          <p className="text-sm font-medium">No photos yet</p>
          {!readOnly && <p className="text-xs mt-1">Click, drag photos here, or paste (Ctrl+V) to upload</p>}
        </div>
      ) : (
        <div className="space-y-4">
          {groupDocumentsByFolder(photos).map((section) => {
            const open = !collapsed.has(section.folder);
            return (
              <div key={section.folder} className="space-y-2">
                <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleSection(section.folder)}
                  className="flex flex-1 items-center gap-2 rounded-md px-1 py-1 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  aria-expanded={open}
                >
                  {open ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                  <Folder className="w-4 h-4 text-slate-400" />
                  {section.label}
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">{section.documents.length}</span>
                </button>
                <button
                  type="button"
                  disabled={!!zipping}
                  onClick={() => downloadZip(section.folder, section.documents, section.label)}
                  className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                  title={`Download the ${section.label} photos as a zip`}
                >
                  {zipping?.key === section.folder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  {zipping?.key === section.folder ? `${zipping.done}/${zipping.total}` : "Download"}
                </button>
                </div>
                {open && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                    {section.documents.map((photo) => (
                      <PhotoCard
                        key={photo.id}
                        photo={photo}
                        onOpen={() => openLightbox(photo)}
                        onDownload={() => downloadOne(photo)}
                        onDelete={readOnly ? undefined : () => handleDelete(photo)}
                        onMove={readOnly || !foldersReady ? undefined : (g: DocumentFolderGroup) => handleMove(photo, g)}
                        moving={moving === photo.id}
                        url={signedUrls[thumbPathFor(photo.storage_path)] ?? signedUrls[photo.storage_path] ?? ""}
                        tagColors={photoTagColors}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!lightbox} onOpenChange={() => { setLightbox(null); setLightboxPhoto(null); }}>
        <DialogContent className="max-w-4xl p-2 bg-black border-0">
          {lightbox && <img src={lightbox} alt="Job photo" className="w-full h-auto max-h-[85vh] object-contain rounded" />}
          {lightboxPhoto && (
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => downloadOne(lightboxPhoto)}>
                <Download className="w-3.5 h-3.5" /> Download
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
    </FileDropZone>
  );
}

function PhotoCard({ photo, onOpen, onDownload, onDelete, onMove, moving, url, tagColors }: any) {
  // The URL is the photo's thumbnail when it has one (else the original),
  // signed in one batch by JobPhotos. Lazy + async decode so a long grid only
  // downloads and decodes what is on screen.
  return (
    <div className="group relative aspect-square rounded-lg overflow-hidden bg-slate-100 cursor-pointer" onClick={onOpen}>
      {url && <img src={url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />}
      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
        <ZoomIn className="w-6 h-6 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
      </div>
      <div className="absolute top-1.5 left-1.5">
        <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${tagColors[photo.photo_type]}`}>
          {photo.photo_type}
        </span>
      </div>
      {onDelete && (
        <button aria-label="Delete photo"
          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-600"
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
        >
          <X className="w-3 h-3" />
        </button>
      )}
      <div className="absolute bottom-0 left-0 right-0 flex items-center gap-1 bg-black/50 text-white text-xs p-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        <span className="flex-1 truncate">{formatDate(photo.created_at)}</span>
        {onDownload && (
          <button
            type="button"
            aria-label="Download photo"
            title="Download"
            onClick={(e) => { e.stopPropagation(); onDownload(); }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-white/90 text-slate-700 hover:bg-white"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        )}
        {onMove && (
          <select
            aria-label="Move photo to folder"
            title="Move to folder"
            value={documentFolderGroup(photo)}
            disabled={moving}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onMove(e.target.value as DocumentFolderGroup)}
            className="h-8 max-w-[60%] rounded bg-white/90 px-1 text-sm text-slate-700"
          >
            {DOCUMENT_FOLDER_GROUPS.map((g) => (
              <option key={g} value={g}>{documentFolderLabel(g)}</option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
