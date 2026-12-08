import { useCallback, useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, TextInput, Switch } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../lib/supabase";
import { colors, MIN_TOUCH } from "../../lib/theme";
import { ScreenError } from "../../design/components/ScreenError";
import { openExternalUrl } from "../../lib/open-external-url";
import { useIsOfficeOrAdmin } from "../../design/guards/useRole";
import { KeyboardSheet, KEYBOARD_SHEET_INPUT_FONT_SIZE } from "../KeyboardSheet";
import { deleteJobDocument, documentPhotoName, setJobDocumentFolder, setJobDocumentOfficeOnly } from "../../lib/jobPurchaseOrders";
import {
  DEFAULT_FOLDER_GROUP,
  DOCUMENT_FOLDER_GROUPS,
  documentFolderGroup,
  documentFolderLabel,
  folderValue,
  groupDocumentsByFolder,
  type DocumentFolderGroup,
} from "../../lib/documentFolders";
import { pickPhoto } from "../../lib/pickPhoto";
import { documentPickerAvailable, isPickedImage, isPickedPdf, pickedBaseName } from "../../lib/documentPicker";
import { rememberCameraReport } from "../../lib/cameraReport";
import { loadSitePlans, pickJobDocument, prepareDocument, uploadJobDocumentFile, type SitePlan } from "../../lib/jobDocumentUpload";
import { userMessage } from "../../lib/userMessage";
import { toast } from "../Toast";

interface Document {
  id: string;
  storage_path: string;
  file_name: string;
  file_size: number | null;
  file_type: string | null;
  created_at: string;
  profiles: { full_name: string } | null;
  // Hidden from technicians by RLS (migration 0065) — only office/admin ever
  // receive these rows, so the label is only ever seen by them.
  office_only?: boolean;
  // Folder (job_documents.folder, 0114; keys from 0116, drafted): null/absent = "Other".
  folder?: string | null;
}

function formatBytes(bytes: number | null) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extLabel(fileName: string) {
  const ext = fileName.split(".").pop()?.toUpperCase() ?? "";
  return ext.length <= 4 ? ext : "FILE";
}

// Adding a document from the phone: office/admin (Nov 2026) and, since Dec
// 2026, the job's crew — camera inspection reports, plans, before/after
// shots (Justin: technicians upload camera reports from their phones for the
// office to download and send on). A photo from the camera or library, or (builds
// with expo-document-picker) a PDF or photo from the phone's files (videos go
// by Drive/Dropbox link), up to 50 MB, streamed straight to storage through a signed upload URL
// (lib/jobDocumentUpload.ts — online only). Technicians' uploads default to
// Camera Inspections and can never be office-only (the server refuses it, and
// RLS 0065 too). Only office/admin mark "Office only", move or delete here,
// through /api/jobs/[id]/documents/** as the caller.
interface UploadDraft {
  /** A camera / library photo (image: true, shrunk on Upload) or a picked file. */
  source: { uri: string; name: string; mimeType: string | null; image: boolean };
  /** The size the OS reported for a picked file (shown on the sheet). */
  size: number | null;
  name: string;
  officeOnly: boolean;
  folder: DocumentFolderGroup;
}

export function JobDocumentsTab({ jobId, canUpload = false }: { jobId: string; canUpload?: boolean }) {
  const isOffice = useIsOfficeOrAdmin();
  const mayUpload = isOffice || canUpload;
  // The crew's uploads are mostly camera inspection reports.
  const defaultFolder: DocumentFolderGroup = isOffice ? DEFAULT_FOLDER_GROUP : "camera_inspections";
  const [progress, setProgress] = useState<number | null>(null);
  const [sitePlans, setSitePlans] = useState<SitePlan[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [upload, setUpload] = useState<UploadDraft | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [collapsed, setCollapsed] = useState<Set<DocumentFolderGroup>>(new Set());
  const [moveDoc, setMoveDoc] = useState<Document | null>(null);
  // Before 0114 the rows have no folder key: no folder controls then.
  const foldersReady = documents.length === 0 || documents.some((d) => "folder" in d);

  // The query error was being destructured away, so a failed read fell through
  // to "No documents uploaded for this job yet." A technician who reads that on
  // site concludes there are no plans or permits and works without them, which
  // is worse than being told the read broke. Raised here, caught below, shown.
  const loadDocuments = useCallback(async () => {
    try {
      setError(null);
      const { data, error: queryError } = await supabase
        .from("job_documents")
        .select("*, profiles(full_name)")
        .eq("job_id", jobId)
        .order("created_at", { ascending: false });
      if (queryError) throw queryError;
      setDocuments((data as unknown as Document[]) ?? []);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  // Plans filed on the OTHER jobs at this site, read-only (online,
  // best-effort — offline or on a failure there's simply no such section).
  useEffect(() => {
    let live = true;
    void loadSitePlans(jobId).then((plans) => {
      if (live) setSitePlans(plans);
    });
    return () => {
      live = false;
    };
  }, [jobId]);

  // Clearing the spinner in `finally` rather than on the line after the await:
  // a throw on the way to the signed URL used to leave this row turning forever
  // with nothing said. The storage error keeps its own name now that the
  // component has an `error` of its own.
  async function handleOpen(doc: Pick<Document, "id" | "storage_path">) {
    setOpeningId(doc.id);
    try {
      const { data, error: urlError } = await supabase.storage.from("job-documents").createSignedUrl(doc.storage_path, 300);
      if (urlError || !data?.signedUrl) {
        Alert.alert("Couldn't open document", urlError?.message ?? "Please try again.");
        return;
      }
      void openExternalUrl(data.signedUrl, "this document");
    } catch (e) {
      toast.error(`Couldn't open document: ${userMessage(e, "Please try again.")}`);
    } finally {
      setOpeningId(null);
    }
  }

  async function startUpload(source: "camera" | "library") {
    const uri = await pickPhoto(source);
    if (uri) {
      setUpload({
        source: { uri, name: documentPhotoName(""), mimeType: "image/jpeg", image: true },
        size: null,
        name: "",
        officeOnly: false,
        folder: defaultFolder,
      });
    }
  }

  async function startFileUpload() {
    const res = await pickJobDocument();
    if (!res) return;
    if (!res.ok) {
      Alert.alert("Can't upload that file", res.error);
      return;
    }
    const f = res.file;
    setUpload({
      source: { uri: f.uri, name: f.name, mimeType: f.mimeType, image: isPickedImage(f) && !isPickedPdf(f) },
      size: f.size,
      name: pickedBaseName(f.name),
      officeOnly: false,
      folder: defaultFolder,
    });
  }

  async function saveUpload() {
    if (!upload || uploading) return;
    setUploading(true);
    setProgress(0);
    try {
      const doc = await prepareDocument(upload.source, upload.name);
      const folder = folderValue(upload.folder);
      const res = await uploadJobDocumentFile(jobId, doc, {
        folder,
        officeOnly: isOffice && upload.officeOnly,
        onProgress: setProgress,
      });
      setUpload(null);
      // A camera report in today (Justin, 8 Dec 2026): Finish / Stage complete on a camera stage now go ahead.
      if (folder === "camera_inspections") void rememberCameraReport(jobId);
      await loadDocuments();
      if (folder && res.folder === null) {
        toast.info(`Uploaded under Other — the ${documentFolderLabel(upload.folder)} folder isn't switched on yet.`);
      }
    } catch (e) {
      toast.error(`Not uploaded: ${userMessage(e, "Try again.")}`);
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }

  async function toggleOfficeOnly(doc: Document) {
    setBusyId(doc.id);
    try {
      const { officeOnly } = await setJobDocumentOfficeOnly(jobId, doc.id, !doc.office_only);
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? { ...d, office_only: officeOnly } : d)));
    } catch (e) {
      toast.error(`Not changed: ${userMessage(e, "Try again.")}`);
    } finally {
      setBusyId(null);
    }
  }

  async function moveTo(doc: Document, group: DocumentFolderGroup) {
    setMoveDoc(null);
    if (documentFolderGroup(doc) === group) return;
    setBusyId(doc.id);
    try {
      const { folder } = await setJobDocumentFolder(jobId, doc.id, group === "other" ? null : group);
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? { ...d, folder } : d)));
    } catch (e) {
      toast.error(`Not moved: ${userMessage(e, "Try again.")}`);
    } finally {
      setBusyId(null);
    }
  }

  function toggleSection(group: DocumentFolderGroup) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  function confirmDelete(doc: Document) {
    Alert.alert(`Delete ${doc.file_name}?`, "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setBusyId(doc.id);
          try {
            const res = await deleteJobDocument(jobId, doc.id);
            setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
            if (res.warning) toast.info(`Deleted. ${res.warning}`);
          } catch (e) {
            toast.error(`Not deleted: ${userMessage(e, "Try again.")}`);
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.blue600} />
      </View>
    );
  }

  // Checked BEFORE the list, so a broken read can never render as an empty
  // document set.
  if (error) {
    return (
      <View style={styles.container}>
        <ScreenError error={error} onRetry={() => { setLoading(true); void loadDocuments(); }} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.hint}>Plans, camera inspection reports, specs, permits &amp; certificates for this job.</Text>
      {mayUpload && (
        <View style={styles.uploadRow}>
          <TouchableOpacity accessibilityRole="button" style={styles.uploadBtn} onPress={() => void startUpload("camera")}>
            <Ionicons name="camera-outline" size={16} color={colors.blue600} />
            <Text style={styles.uploadText}>Take photo</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={styles.uploadBtn} onPress={() => void startUpload("library")}>
            <Ionicons name="image-outline" size={16} color={colors.blue600} />
            <Text style={styles.uploadText}>Add photo</Text>
          </TouchableOpacity>
          {documentPickerAvailable() && (
            <TouchableOpacity accessibilityRole="button" style={styles.uploadBtn} onPress={() => void startFileUpload()}>
              <Ionicons name="document-attach-outline" size={16} color={colors.blue600} />
              <Text style={styles.uploadText}>Choose file (PDF, photo)</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {documents.length === 0 ? (
        <Text style={styles.emptyText}>No documents uploaded for this job yet.</Text>
      ) : (
        groupDocumentsByFolder(documents).map((section) => {
          const open = !collapsed.has(section.folder);
          return (
            <View key={section.folder} style={styles.section}>
              <TouchableOpacity
                style={styles.sectionHeader}
                onPress={() => toggleSection(section.folder)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
              >
                <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={colors.slate500} />
                <Ionicons name="folder-outline" size={16} color={colors.slate500} />
                <Text style={styles.sectionTitle}>{section.label}</Text>
                <Text style={styles.sectionCount}>{section.documents.length}</Text>
              </TouchableOpacity>
              {open &&
                section.documents.map((item) => (
                <TouchableOpacity key={item.id} style={styles.row} onPress={() => handleOpen(item)} disabled={openingId === item.id}>
                  <View style={styles.iconBox}>
                    {openingId === item.id ? (
                      <ActivityIndicator size="small" color={colors.blue600} />
                    ) : (
                      <Text style={styles.iconText}>{extLabel(item.file_name)}</Text>
                    )}
                  </View>
                  <View style={styles.rowContent}>
                    <Text style={styles.fileName} numberOfLines={1}>
                      {item.office_only ? "🔒 " : ""}{item.file_name}
                    </Text>
                    <Text style={styles.fileMeta}>
                      {[formatBytes(item.file_size), item.profiles?.full_name, new Date(item.created_at).toLocaleDateString("en-AU")]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                  {isOffice && (
                    <>
                      {foldersReady && (
                        <TouchableOpacity onPress={() => setMoveDoc(item)} disabled={busyId === item.id} hitSlop={8} accessibilityLabel={`Move ${item.file_name} to another folder`}>
                          <Ionicons name="folder-open-outline" size={20} color={colors.slate400} />
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        onPress={() => void toggleOfficeOnly(item)}
                        disabled={busyId === item.id}
                        hitSlop={8}
                        accessibilityLabel={item.office_only ? "Office only — tap to show technicians" : "Visible to technicians — tap to make office only"}
                      >
                        {busyId === item.id ? (
                          <ActivityIndicator size="small" color={colors.blue600} />
                        ) : (
                          <Ionicons name={item.office_only ? "lock-closed" : "lock-open-outline"} size={20} color={item.office_only ? colors.orange700 : colors.slate400} />
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => confirmDelete(item)} disabled={busyId === item.id} hitSlop={8} accessibilityLabel={`Delete ${item.file_name}`}>
                        <Ionicons name="trash-outline" size={20} color={colors.slate400} />
                      </TouchableOpacity>
                    </>
                  )}
                  <Ionicons name="open-outline" size={20} color={colors.blue600} />
                </TouchableOpacity>
                ))}
            </View>
          );
        })
      )}
      {sitePlans.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="folder-outline" size={16} color={colors.slate500} />
            <Text style={styles.sectionTitle}>Plans from other jobs at this site</Text>
            <Text style={styles.sectionCount}>{sitePlans.length}</Text>
          </View>
          {sitePlans.map((plan) => (
            <TouchableOpacity key={plan.id} style={styles.row} onPress={() => handleOpen(plan)} disabled={openingId === plan.id}>
              <View style={styles.iconBox}>
                {openingId === plan.id ? (
                  <ActivityIndicator size="small" color={colors.blue600} />
                ) : (
                  <Text style={styles.iconText}>{extLabel(plan.file_name)}</Text>
                )}
              </View>
              <View style={styles.rowContent}>
                <Text style={styles.fileName} numberOfLines={1}>{plan.file_name}</Text>
                <Text style={styles.fileMeta} numberOfLines={1}>
                  {[`#${plan.job_number ?? "—"}${plan.job_title ? ` ${plan.job_title}` : ""}`, formatBytes(plan.file_size), new Date(plan.created_at).toLocaleDateString("en-AU")]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <Ionicons name="open-outline" size={20} color={colors.blue600} />
            </TouchableOpacity>
          ))}
        </View>
      )}
      {upload && (
        <KeyboardSheet
          visible
          onRequestClose={() => !uploading && setUpload(null)}
          title="Add document"
          footer={
            <View style={styles.sheetButtons}>
              <TouchableOpacity accessibilityRole="button" style={[styles.sheetBtn, styles.sheetCancel]} onPress={() => setUpload(null)} disabled={uploading}>
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" style={[styles.sheetBtn, styles.sheetSave]} onPress={() => void saveUpload()} disabled={uploading}>
                {uploading ? (
                  progress != null && progress > 0 ? (
                    <Text style={styles.sheetSaveText}>{Math.round(progress * 100)}%</Text>
                  ) : (
                    <ActivityIndicator color={colors.white} />
                  )
                ) : (
                  <Text style={styles.sheetSaveText}>Upload</Text>
                )}
              </TouchableOpacity>
            </View>
          }
        >
          <Text style={styles.label}>Name</Text>
          <TextInput
            style={styles.input}
            value={upload.name}
            onChangeText={(name) => setUpload({ ...upload, name })}
            placeholder={isOffice ? "e.g. Plumbing plan sheet 2" : "e.g. Camera report Lot 12"}
          />
          {!upload.source.image && (
            <Text style={styles.pickedNote} numberOfLines={2}>
              {[upload.source.name, formatBytes(upload.size)].filter(Boolean).join(" · ")}
            </Text>
          )}
          {foldersReady && (
            <>
              <Text style={[styles.label, { marginTop: 14 }]}>Folder</Text>
              <View style={styles.chips}>
                {DOCUMENT_FOLDER_GROUPS.map((f) => (
                  <TouchableOpacity accessibilityRole="button"
                    key={f}
                    style={[styles.chip, upload.folder === f && styles.chipOn]}
                    onPress={() => setUpload({ ...upload, folder: f })}
                    accessibilityState={{ selected: upload.folder === f }}
                  >
                    <Text style={[styles.chipText, upload.folder === f && styles.chipTextOn]}>{documentFolderLabel(f)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
          {isOffice && (
            <View style={styles.switchRow}>
              <View style={styles.rowContent}>
                <Text style={styles.label}>Office only</Text>
                <Text style={styles.fileMeta}>Hidden from technicians — for anything with prices.</Text>
              </View>
              <Switch value={upload.officeOnly} onValueChange={(officeOnly) => setUpload({ ...upload, officeOnly })} />
            </View>
          )}
        </KeyboardSheet>
      )}
      {moveDoc && (
        <KeyboardSheet
          visible
          onRequestClose={() => setMoveDoc(null)}
          title={`Move ${moveDoc.file_name}`}
          footer={
            <TouchableOpacity accessibilityRole="button" style={[styles.sheetBtn, styles.sheetCancel]} onPress={() => setMoveDoc(null)}>
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </TouchableOpacity>
          }
        >
          {DOCUMENT_FOLDER_GROUPS.map((g) => {
            const current = documentFolderGroup(moveDoc) === g;
            return (
              <TouchableOpacity key={g} style={styles.moveRow} onPress={() => void moveTo(moveDoc, g)} accessibilityState={{ selected: current }}>
                <Ionicons name={current ? "folder-open" : "folder-outline"} size={18} color={current ? colors.blue600 : colors.slate500} />
                <Text style={[styles.moveText, current && styles.chipTextOn]}>{documentFolderLabel(g)}</Text>
                {current ? <Ionicons name="checkmark" size={18} color={colors.blue600} /> : null}
              </TouchableOpacity>
            );
          })}
        </KeyboardSheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  center: { paddingVertical: 30, alignItems: "center" },
  hint: { fontSize: 12, color: colors.slate500 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: colors.blue100,
    alignItems: "center",
    justifyContent: "center",
  },
  iconText: { fontSize: 10, fontWeight: "700", color: colors.blue600 },
  rowContent: { flex: 1 },
  fileName: { fontSize: 14, fontWeight: "600", color: colors.slate900 },
  fileMeta: { fontSize: 11, color: colors.slate500, marginTop: 2 },
  uploadRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  uploadBtn: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.blue100, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.card, minHeight: MIN_TOUCH, justifyContent: "center" },
  pickedNote: { fontSize: 12, color: colors.slate500, marginTop: 6 },
  uploadText: { fontSize: 13, fontWeight: "600", color: colors.blue600 },
  label: { fontSize: 13, fontWeight: "600", color: colors.slate700, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: KEYBOARD_SHEET_INPUT_FONT_SIZE, color: colors.slate900, backgroundColor: colors.card },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 14 },
  sheetButtons: { flexDirection: "row", gap: 10 },
  sheetBtn: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 8, paddingVertical: 12, minHeight: MIN_TOUCH },
  sheetCancel: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  sheetCancelText: { color: colors.slate700, fontWeight: "600", fontSize: 14 },
  sheetSave: { backgroundColor: colors.blue600 },
  sheetSaveText: { color: colors.white, fontWeight: "700", fontSize: 14 },
  section: { marginTop: 12, gap: 8 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: colors.slate700 },
  sectionCount: { fontSize: 11, fontWeight: "600", color: colors.slate500, backgroundColor: colors.bg, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1, overflow: "hidden" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.card, minHeight: MIN_TOUCH, justifyContent: "center" },
  chipOn: { borderColor: colors.blue600, backgroundColor: colors.blue100 },
  chipText: { fontSize: 14, color: colors.slate700 },
  chipTextOn: { color: colors.blue600, fontWeight: "700" },
  moveRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  moveText: { flex: 1, fontSize: 15, color: colors.slate900 },
  emptyText: { textAlign: "center", color: colors.slate400, marginTop: 20, fontSize: 13 },
});
