import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ImageBackground,
  FlatList,
  Alert,
  ActionSheetIOS,
  Platform,
  Modal,
  ActivityIndicator,
  ScrollView,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import ViewShot from "react-native-view-shot";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ModalCloseButton } from "../ModalClose";
import { colors, photoTagColors, MAIN_ACTION_HEIGHT, MIN_TOUCH } from "../../lib/theme";
import { describeReadFailure } from "../../design/components/ScreenError";
import { usePhotoLibrary } from "../../lib/data/hooks/usePhotoLibrary";
import { netInfoConnectivity } from "../../lib/data/net/connectivity";
import { useDataLayer } from "../../lib/data/DataProvider";
import { useSyncSettled } from "../../lib/data/hooks/useSyncSettled";
import { reconcileRows } from "../../lib/data/reconcile";
import { listJobPhotos, signJobPhotoUrls } from "../../lib/data/reads/jobPhotos";
import { thumbPathFor } from "../../lib/photoThumbs";
import { prepareImageForUpload } from "../../lib/imageUpload";
import {
  DOCUMENT_FOLDER_GROUPS,
  DEFAULT_FOLDER_GROUP,
  documentFolderGroup,
  documentFolderLabel,
  folderValue,
  groupDocumentsByFolder,
  type DocumentFolderGroup,
} from "../../lib/documentFolders";
import { lastPhotoFolder, rememberPhotoFolder } from "../../lib/photoFolderMemory";
import { userMessage } from "../../lib/userMessage";
import {
  clearCameraIntent,
  clearDraft,
  draftUri,
  loadDraft,
  rememberCameraIntent,
  saveDraft,
  setDraftCoords,
} from "../../lib/photoDraft";
import { toast } from "../Toast";
import { failedPhotoCount, subscribeUploadProgress, uploadLabel, uploadState, waitingBadge, waitingPhotos } from "../../lib/data/uploadProgress";

interface Photo {
  id: string;
  storage_path: string;
  photo_type: string;
  created_at: string;
  /** job_photos.folder (0116, drafted); null/absent = Other. */
  folder?: string | null;
}

interface PendingPhoto {
  uri: string;
  capturedAt: Date;
  coords: { lat: number; lng: number } | null;
  /** The kept copy (lib/photoDraft.ts) — cleared once saved or discarded on purpose. */
  draftFile: string | null;
}

const PHOTO_TYPES = ["before", "after", "general"] as const;
const COMPANY_NAME = "Mellerick Pty Ltd";

async function getLocationBestEffort(): Promise<{ lat: number; lng: number } | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    if (!pos) return null;
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
}

export function JobPhotosTab({
  jobId,
  currentUserId,
  jobNumber,
  siteLabel,
  readOnly = false,
}: {
  jobId: string;
  currentUserId: string;
  jobNumber?: number;
  siteLabel?: string | null;
  /** View-only: not assigned to this job (see JobNotesTab). */
  readOnly?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  // Grid thumbnails (lib/photoThumbs.ts), keyed by the PHOTO's storage path.
  // Kept apart from `urls` (originals) and cached under the thumbnail's own
  // path, so the full-size viewer can never be handed a thumbnail.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [photoType, setPhotoType] = useState<(typeof PHOTO_TYPES)[number]>("general");
  const [pending, setPending] = useState<PendingPhoto | null>(null);
  const [pendingType, setPendingType] = useState<(typeof PHOTO_TYPES)[number]>("general");
  const [saving, setSaving] = useState(false);
  const [viewingPhoto, setViewingPhoto] = useState<Photo | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [urlFailed, setUrlFailed] = useState<Record<string, true>>({});
  // Folders (0116, the Documents tab's list — lib/documentFolders.ts). The
  // folder new photos go into, remembered per job on this phone; the grid is
  // grouped by folder; a photo can be moved (outbox update).
  const [folder, setFolder] = useState<DocumentFolderGroup>(DEFAULT_FOLDER_GROUP);
  const [collapsed, setCollapsed] = useState<Set<DocumentFolderGroup>>(new Set());
  const [moveTarget, setMoveTarget] = useState<Photo | null>(null);
  // Moves still in the outbox: the mirror shows the old folder until the
  // update syncs, so a reload keeps the moved-to folder on screen meanwhile.
  const pendingMoves = useRef<Map<string, string | null>>(new Map());
  const shotRef = useRef<ViewShot>(null);
  const photoLibrary = usePhotoLibrary();
  const layer = useDataLayer();
  // Photos still in this phone's outbox, and their upload progress (UX audit,
  // Dec 2026): each shows "Waiting to upload" / "Uploading 45%" until it lands.
  const [waiting, setWaiting] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(0);
  const [retrying, setRetrying] = useState(false);
  async function retryFailed() {
    if (!layer) return;
    setRetrying(true);
    try {
      await layer.outbox.retryDead();
      await layer.engine.flush().catch(() => {});
    } finally {
      setRetrying(false);
    }
  }
  const [, setProgressTick] = useState(0);
  useEffect(() => {
    if (!layer) return;
    let live = true;
    const read = () => {
      layer.outbox
        .snapshot()
        .then((ops) => {
          if (!live) return;
          setWaiting(waitingPhotos(ops, jobId));
          setFailed(failedPhotoCount(ops, jobId));
        })
        .catch(() => {});
    };
    read();
    const offOutbox = layer.outbox.onChange(read);
    const offProgress = subscribeUploadProgress(() => live && setProgressTick((n) => n + 1));
    return () => {
      live = false;
      offOutbox();
      offProgress();
    };
  }, [layer, jobId]);

  // A photo whose signed URL never arrives renders as an anonymous grey square
  // for ever, and spins for ever in the viewer — indistinguishable from one still
  // loading. Mark it so the cell can say the image didn't load.
  const markUrlFailed = useCallback((path: string) => {
    setUrlFailed((prev) => ({ ...prev, [path]: true }));
  }, []);

  // An image that failed to load (expired URL after a long-open tab, evicted
  // cache file) is forgotten, so the next reload signs it afresh.
  const onImageError = useCallback(
    (path: string) => {
      resolvedRef.current.delete(path);
      setUrls((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      setThumbs((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      markUrlFailed(path);
    },
    [markUrlFailed]
  );

  // Storage paths whose `urls` entry is a real image source (a signed URL or a
  // cached file), as opposed to an optimistic local file or nothing. Only paths
  // NOT in here are resolved on a reload, so the reload after every sync drain
  // (useSyncSettled) no longer re-signs the whole grid.
  const resolvedRef = useRef<Set<string>>(new Set());

  // Give each listed photo a GRID image, cheapest first:
  //   1. expo-image's disk cache — the thumbnail's, else the original's — so a
  //      photo seen before renders with no network at all, offline included;
  //   2. otherwise ONE batched createSignedUrls for the thumbnails, and one more
  //      for the originals of photos that have no thumbnail yet (online only).
  // The ~9.7k imported Simpro photos are 3–8 MB originals; a technician looking
  // up an old job on mobile data now pulls ~40 KB thumbnails instead.
  // A signed URL is NOT a cache identity (every call mints a new token); the
  // <Image> cacheKey is the storage path, so a fresh token never re-downloads.
  const resolveSources = useCallback(
    async (paths: string[]) => {
      const todo = paths.filter((p) => !resolvedRef.current.has(p));
      if (todo.length === 0) return;
      const foundThumb: Record<string, string> = {};
      const found: Record<string, string> = {};
      const asFile = (cached: string) => (cached.startsWith("file:") ? cached : `file://${cached}`);
      await Promise.all(
        todo.map(async (path) => {
          try {
            const t = await Image.getCachePathAsync(thumbPathFor(path));
            if (t) {
              foundThumb[path] = asFile(t);
              return;
            }
            const cached = await Image.getCachePathAsync(path);
            if (cached) found[path] = asFile(cached);
          } catch {
            // Not cached / lookup unsupported: fall through to signing.
          }
        })
      );
      const toSign = todo.filter((p) => !foundThumb[p] && !found[p]);
      if (toSign.length > 0 && (await netInfoConnectivity.isOnline())) {
        try {
          const signedThumbs = await signJobPhotoUrls(toSign.map(thumbPathFor));
          for (const p of toSign) {
            const u = signedThumbs[thumbPathFor(p)];
            if (u) foundThumb[p] = u;
          }
          const noThumb = toSign.filter((p) => !foundThumb[p]);
          if (noThumb.length > 0) Object.assign(found, await signJobPhotoUrls(noThumb));
        } catch {
          // Leave them unresolved; markUrlFailed below says so per cell.
        }
        for (const p of toSign) if (!found[p] && !foundThumb[p]) markUrlFailed(p);
      }
      for (const p of [...Object.keys(found), ...Object.keys(foundThumb)]) resolvedRef.current.add(p);
      if (Object.keys(foundThumb).length > 0) setThumbs((prev) => ({ ...prev, ...foundThumb }));
      if (Object.keys(found).length > 0) setUrls((prev) => ({ ...prev, ...found }));
    },
    [markUrlFailed]
  );

  // The viewer shows the ORIGINAL. A photo the grid drew from its thumbnail has
  // no original URL yet, so fetch it on open (disk cache first, then one
  // signing); the thumbnail stands in until it arrives.
  const viewingPath = viewingPhoto?.storage_path ?? null;
  const viewingHasOriginal = viewingPath ? !!urls[viewingPath] : true;
  useEffect(() => {
    if (!viewingPath || viewingHasOriginal) return;
    let cancelled = false;
    void (async () => {
      try {
        const cached = await Image.getCachePathAsync(viewingPath);
        if (cached) {
          if (!cancelled) setUrls((prev) => ({ ...prev, [viewingPath]: cached.startsWith("file:") ? cached : `file://${cached}` }));
          return;
        }
      } catch {
        // Fall through to signing.
      }
      if (!(await netInfoConnectivity.isOnline())) return;
      try {
        const signed = await signJobPhotoUrls([viewingPath]);
        if (!cancelled && signed[viewingPath]) setUrls((prev) => ({ ...prev, [viewingPath]: signed[viewingPath] }));
      } catch {
        // The thumbnail stays on screen; nothing else to do offline.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [viewingPath, viewingHasOriginal]);

  // The list comes from the device mirror (job_photos is synced for every role),
  // with Supabase as the fallback — see lib/data/reads/jobPhotos.ts. We still
  // MERGE, so a queued photo still uploading isn't wiped by a racing reload
  // (which would also blank its cell once the local file is cleaned up).
  const loadPhotos = useCallback(async () => {
    let rows: Photo[];
    try {
      rows = await listJobPhotos(jobId);
    } catch (e) {
      // Offline with no usable mirror (first sync not done, or a job outside
      // it): keep what's on screen, as before — not a server failure to report.
      if (!(await netInfoConnectivity.isOnline())) return;
      // A failed query must not reconcile the grid down to "No photos yet" — a
      // job's photo evidence apparently deleted itself. Say the read broke.
      setLoadError(e);
      return;
    }
    const pendingIds = layer ? await layer.outbox.pendingRowIds() : new Set<string>();
    for (const id of [...pendingMoves.current.keys()]) if (!pendingIds.has(id)) pendingMoves.current.delete(id);
    setPhotos((prev) =>
      reconcileRows(prev, rows, pendingIds).map((p) =>
        pendingMoves.current.has(p.id) ? { ...p, folder: pendingMoves.current.get(p.id) ?? null } : p
      )
    );
    setLoadError(null);
    await resolveSources(rows.map((p) => p.storage_path));
  }, [jobId, layer, resolveSources]);

  // Queue a photo through the offline outbox and show it immediately: the local
  // file renders under its Storage key until the real signed URL replaces it on
  // reconcile (same client id => no duplicate).
  const addPhotoFromUri = useCallback(
    async (uri: string, type: (typeof PHOTO_TYPES)[number], group: DocumentFolderGroup): Promise<void> => {
      // ≤1600px JPEG before it is staged for the outbox (lib/imageUpload.ts).
      const sourceUri = await prepareImageForUpload(uri);
      const filed = folderValue(group);
      const { id, storagePath, localUri } = await photoLibrary.addPhoto({
        jobId,
        uploadedBy: currentUserId,
        photoType: type,
        sourceUri,
        folder: filed,
      });
      setPhotos((prev) => [
        { id, storage_path: storagePath, photo_type: type, created_at: new Date().toISOString(), folder: filed },
        ...prev,
      ]);
      setUrls((prev) => ({ ...prev, [storagePath]: localUri }));
    },
    [jobId, currentUserId, photoLibrary]
  );

  useEffect(() => {
    void loadPhotos();
  }, [loadPhotos]);

  useEffect(() => {
    let cancelled = false;
    void lastPhotoFolder(jobId).then((f) => {
      if (!cancelled) setFolder(f);
    });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  function chooseFolder(next: DocumentFolderGroup) {
    setFolder(next);
    void rememberPhotoFolder(jobId, next);
  }

  function toggleSection(group: DocumentFolderGroup) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  async function moveTo(photo: Photo, group: DocumentFolderGroup) {
    setMoveTarget(null);
    if (documentFolderGroup(photo) === group) return;
    const next = folderValue(group);
    pendingMoves.current.set(photo.id, next);
    setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, folder: next } : p)));
    setViewingPhoto((v) => (v?.id === photo.id ? { ...v, folder: next } : v));
    try {
      await photoLibrary.movePhoto({ id: photo.id, folder: next });
    } catch (e) {
      pendingMoves.current.delete(photo.id);
      toast.error(`Couldn't move the photo: ${userMessage(e, "Please try again.")}`);
      void loadPhotos();
    }
  }

  // Reconcile after each sync drain: offline photos get their real signed URL
  // (and the row is confirmed) right when the queued upload lands.
  useSyncSettled(loadPhotos);

  function chooseType() {
    return new Promise<(typeof PHOTO_TYPES)[number] | null>((resolve) => {
      if (Platform.OS === "ios") {
        ActionSheetIOS.showActionSheetWithOptions(
          { options: ["Cancel", "Before", "After", "General"], cancelButtonIndex: 0 },
          (index) => {
            if (index === 0) resolve(null);
            else resolve(PHOTO_TYPES[index - 1]);
          }
        );
      } else {
        resolve(photoType);
      }
    });
  }

  // Camera captures go through a timestamp preview: date/time, the job's
  // street address, and (best-effort) GPS are burned into the image before
  // it's uploaded, so the evidence travels with the photo itself, not just
  // as DB metadata.
  async function handleCameraCapture() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission needed", "Camera access is required");
      return;
    }
    // Android can restart the app while the camera is open; this lets the
    // restarted app find the photo (lib/photoDraft.ts, PendingPhotoRecovery).
    await rememberCameraIntent(jobId, photoType);
    // Full quality here: this frame only feeds the stamp preview, and the
    // stamped capture is downscaled + compressed ONCE in addPhotoFromUri.
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchCameraAsync({ quality: 1 });
    } finally {
      await clearCameraIntent();
    }
    if (result.canceled || !result.assets?.length) return;

    const capturedAt = new Date();
    // Keep the photo FIRST, before anything else can go wrong: until Use
    // Photo it existed only on this screen, and was lost to a phone call, the
    // OS closing the app, or a tap on Close.
    let uri = result.assets[0].uri;
    let draftFile: string | null = null;
    try {
      const draft = await saveDraft(jobId, uri, { capturedAt, coords: null, photoType });
      draftFile = draft.file;
      uri = draftUri(draft);
    } catch {
      // Couldn't copy it: carry on with the camera's own file, as before.
    }
    setPendingType(photoType);
    setPending({ uri, capturedAt, coords: null, draftFile });

    setLocating(true);
    const coords = await getLocationBestEffort();
    setLocating(false);
    if (coords) {
      setPending((p) => (p && p.capturedAt === capturedAt ? { ...p, coords } : p));
      if (draftFile) void setDraftCoords(jobId, draftFile, coords);
    }
  }

  // Close / Retake / Android back on the stamp preview: the photo isn't saved
  // yet, so ask before throwing it away.
  function discardPending(then?: () => void) {
    if (!pending || saving) return;
    const p = pending;
    Alert.alert("Discard this photo?", "It hasn't been saved to the job yet.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          setPending(null);
          if (p.draftFile) void clearDraft(jobId, p.draftFile);
          then?.();
        },
      },
    ]);
  }

  // A photo taken here but never saved (the app closed, a call came in, the
  // screen was left) comes back for its Use Photo.
  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    void loadDraft(jobId).then((d) => {
      if (cancelled || !d) return;
      setPendingType(d.photoType);
      setPending((p) => p ?? { uri: draftUri(d), capturedAt: new Date(d.capturedAt), coords: d.coords, draftFile: d.file });
      toast.info("A photo you took wasn't saved yet — check it and press Use Photo.");
    });
    return () => {
      cancelled = true;
    };
  }, [jobId, readOnly]);

  async function handleGalleryPick() {
    const type = (await chooseType()) ?? photoType;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission needed", "Photo library access is required");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 1, allowsMultipleSelection: true });
    if (result.canceled || !result.assets?.length) return;

    setUploading(true);
    try {
      for (const asset of result.assets) {
        await addPhotoFromUri(asset.uri, type, folder);
      }
    } catch (e) {
      toast.error(`Couldn't add photo: ${userMessage(e, "Please try again.")}`);
    } finally {
      setUploading(false); // always clears, even if staging/queueing throws
    }
  }

  async function confirmPending() {
    if (!pending) return;
    setSaving(true);
    try {
      const capturedUri = await shotRef.current?.capture?.();
      if (!capturedUri) throw new Error("Could not stamp photo");
      await addPhotoFromUri(capturedUri, pendingType, folder);
      // Queued in the outbox now (its own copy), so the kept one can go.
      if (pending.draftFile) void clearDraft(jobId, pending.draftFile);
      setPending(null);
    } catch (e) {
      toast.error(`Upload failed: ${userMessage(e, "Please try again.")}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(photo: Photo) {
    // Queue the delete (row now; Storage object best-effort — see the outbox).
    await photoLibrary.deletePhoto({ id: photo.id, storagePath: photo.storage_path });
    setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
    setViewingPhoto((v) => (v?.id === photo.id ? null : v));
  }

  function confirmDelete(photo: Photo) {
    Alert.alert("Delete photo", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => handleDelete(photo) },
    ]);
  }

  function formatTimestamp(d: Date) {
    return d.toLocaleString("en-AU", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function renderPhoto(item: Photo) {
    const tag = photoTagColors[item.photo_type] ?? photoTagColors.general;
    return (
      <TouchableOpacity
        style={styles.photoCell}
        onPress={() => setViewingPhoto(item)}
        onLongPress={readOnly ? undefined : () => confirmDelete(item)}
      >
        {thumbs[item.storage_path] || urls[item.storage_path] ? (
          // cacheKey = storage path (the thumbnail's own path for a
          // thumbnail): the signed URL's token changes on every sign, so
          // keying on the URL re-downloaded the image on every visit.
          // expo-image also decodes down to the cell size.
          <Image
            source={
              thumbs[item.storage_path]
                ? { uri: thumbs[item.storage_path], cacheKey: thumbPathFor(item.storage_path) }
                : { uri: urls[item.storage_path], cacheKey: item.storage_path }
            }
            cachePolicy="memory-disk"
            recyclingKey={item.storage_path}
            contentFit="cover"
            style={styles.photoImage}
            onError={() => onImageError(item.storage_path)}
          />
        ) : urlFailed[item.storage_path] ? (
          <View style={[styles.photoImage, styles.photoFailed]}>
            <Ionicons name="cloud-offline-outline" size={16} color={colors.slate400} />
            <Text style={styles.photoFailedText}>Didn&apos;t load</Text>
          </View>
        ) : (
          <View style={[styles.photoImage, styles.photoLoading]} />
        )}
        <View style={[styles.photoTag, { backgroundColor: tag.bg }]}>
          <Text style={[styles.photoTagText, { color: tag.text }]}>{item.photo_type}</Text>
        </View>
        {waiting.has(item.id) && (
          <View style={styles.uploadBadge} accessibilityLabel={uploadLabel(uploadState(item.storage_path))}>
            <Text style={styles.uploadBadgeText} maxFontSizeMultiplier={1.2} numberOfLines={1}>
              {uploadLabel(uploadState(item.storage_path))}
            </Text>
          </View>
        )}
      </TouchableOpacity>
    );
  }

  const jobRefLine = [jobNumber ? `Job #${jobNumber}` : null, siteLabel].filter(Boolean).join(" — ");
  const loadFailure = loadError ? describeReadFailure(loadError) : null;

  return (
    <View style={styles.container}>
      {!readOnly && Platform.OS !== "ios" && (
        <View style={styles.typeRow}>
          {PHOTO_TYPES.map((t) => (
            <TouchableOpacity accessibilityRole="button"
              key={t}
              style={[styles.typeChip, photoType === t && styles.typeChipActive]}
              onPress={() => setPhotoType(t)}
            >
              <Text style={[styles.typeChipText, photoType === t && styles.typeChipTextActive]}>{t}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {!readOnly && (
        <View style={styles.folderBlock}>
          <Text style={styles.folderLabel}>New photos go in</Text>
          <FolderChips value={folder} onChange={chooseFolder} />
        </View>
      )}

      {!readOnly && <View style={styles.actionRow}>
        <TouchableOpacity style={styles.actionButton} accessibilityRole="button" accessibilityLabel="Take a photo" onPress={handleCameraCapture} disabled={uploading || locating}>
          <Text style={styles.actionButtonText}>{locating ? "Locating..." : "📷 Timestamp Camera"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionButton} accessibilityRole="button" accessibilityLabel="Add a photo from the gallery" onPress={handleGalleryPick} disabled={uploading || locating}>
          <Text style={styles.actionButtonText}>{uploading ? "Uploading..." : "🖼️ Gallery"}</Text>
        </TouchableOpacity>
      </View>}

      {waitingBadge(waiting.size) && (
        <View style={styles.waitingBanner} accessibilityRole="text">
          <Text style={styles.waitingBannerText} maxFontSizeMultiplier={1.4}>
            {waitingBadge(waiting.size)} — they send when you have signal.
          </Text>
        </View>
      )}

      {failed > 0 && (
        <View style={[styles.waitingBanner, { backgroundColor: "#fef2f2", borderColor: "#fecaca" }]}>
          <Text style={[styles.waitingBannerText, { color: "#991b1b" }]} maxFontSizeMultiplier={1.4}>
            {failed === 1 ? "1 photo" : `${failed} photos`} {"couldn't upload. It's still on this phone."}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => void retryFailed()}
            disabled={retrying}
            style={{ minHeight: MIN_TOUCH, justifyContent: "center" }}
          >
            <Text style={{ color: "#991b1b", fontWeight: "700", fontSize: 14 }}>{retrying ? "Sending…" : "Try again"}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* An inline banner rather than ScreenError: this tab renders inside the job
          screen's ScrollView (so ScreenError's own ScrollView can't nest), and
          replacing the grid would hide photos already held on the device, which
          offline-first treats as authoritative. The grid stays, the banner says
          the server list is the part we couldn't get. */}
      {loadFailure && (
        <View style={styles.loadError}>
          <Ionicons name="warning-outline" size={15} color={colors.orange700} />
          <View style={{ flex: 1 }}>
            <Text style={styles.loadErrorTitle}>{loadFailure.title}</Text>
            <Text style={styles.loadErrorText}>
              Couldn&apos;t refresh photos from the server — anything below is what&apos;s on this device, and the list may be incomplete.
            </Text>
            <Text style={styles.loadErrorDetail} selectable>{loadFailure.detail}</Text>
          </View>
          <TouchableOpacity onPress={() => void loadPhotos()} accessibilityRole="button">
            <Text style={styles.loadErrorRetry}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {photos.length === 0 ? (
        // Suppressed while the read is broken: "No photos yet" about a job whose
        // photos simply didn't load is the exact lie the banner exists to stop.
        loadFailure ? null : <Text style={styles.emptyText}>No photos yet</Text>
      ) : (
        groupDocumentsByFolder(photos).map((section) => {
          const open = !collapsed.has(section.folder);
          return (
            <View key={section.folder} style={styles.section}>
              <TouchableOpacity
                style={styles.sectionHeader}
                onPress={() => toggleSection(section.folder)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
              >
                <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={colors.slate400} />
                <Ionicons name="folder-outline" size={16} color={colors.slate500} />
                <Text style={styles.sectionTitle}>{section.label}</Text>
                <Text style={styles.sectionCount}>{section.documents.length}</Text>
              </TouchableOpacity>
              {open && (
                <FlatList
                  data={section.documents}
                  keyExtractor={(p) => p.id}
                  numColumns={3}
                  scrollEnabled={false}
                  columnWrapperStyle={{ gap: 8 }}
                  contentContainerStyle={{ gap: 8 }}
                  renderItem={({ item }) => renderPhoto(item)}
                />
              )}
            </View>
          );
        })
      )}

      <Modal visible={!!pending} animationType="slide" onRequestClose={() => discardPending()}>
        <View style={styles.previewScreen}>
          {pending && (
            <ViewShot ref={shotRef} options={{ format: "jpg", quality: 0.85 }} style={styles.shotWrap}>
              {/* Overlays are children of ImageBackground (not siblings layered
                  over a native <Image>) so react-native-view-shot flattens them
                  into the same node it snapshots. On the New Architecture
                  (default in Expo SDK 54) absolutely-positioned siblings over an
                  <Image> get dropped from the capture; collapsable={false} keeps
                  Fabric from folding the overlay views out of the tree. */}
              <ImageBackground
                source={{ uri: pending.uri }}
                style={styles.previewImage}
                resizeMode="cover"
                // collapsable is forwarded to the underlying View (needed for the
                // capture workaround above) but is missing from ImageBackground's
                // prop types — an RN types gap, not a runtime issue.
                // @ts-expect-error see above
                collapsable={false}
              >
                <View style={styles.watermarkTag} collapsable={false}>
                  <Text style={styles.watermarkTagText}>{COMPANY_NAME}</Text>
                </View>
                <View style={styles.stampBar} collapsable={false}>
                  <Text style={styles.stampTime}>{formatTimestamp(pending.capturedAt)}</Text>
                  {!!jobRefLine && <Text style={styles.stampMeta}>{jobRefLine}</Text>}
                  {pending.coords && (
                    <Text style={styles.stampMeta}>
                      {pending.coords.lat.toFixed(5)}, {pending.coords.lng.toFixed(5)}
                    </Text>
                  )}
                </View>
              </ImageBackground>
            </ViewShot>
          )}

          {/* A visible way out, top-left, outside the ViewShot so it is never
              stamped into the photo. Asks first: the photo isn't saved yet. */}
          <View style={[styles.previewClose, { top: insets.top + 8 }]}>
            <ModalCloseButton onPress={() => discardPending()} label="Close" tone="dark" disabled={saving} />
          </View>

          <View style={styles.previewControls}>
            <FolderChips value={folder} onChange={chooseFolder} dark />
            <View style={styles.typeRow}>
              {PHOTO_TYPES.map((t) => (
                <TouchableOpacity accessibilityRole="button"
                  key={t}
                  style={[styles.typeChip, pendingType === t && styles.typeChipActive]}
                  onPress={() => setPendingType(t)}
                >
                  <Text style={[styles.typeChipText, pendingType === t && styles.typeChipTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.previewButtonRow}>
              <TouchableOpacity accessibilityRole="button"
                style={[styles.previewButton, styles.retakeButton]}
                onPress={() => discardPending(() => void handleCameraCapture())}
                disabled={saving}
              >
                <Text style={styles.retakeButtonText}>Retake</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button"
                style={[styles.previewButton, styles.useButton]}
                onPress={confirmPending}
                disabled={saving}
              >
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.useButtonText}>Use Photo</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!viewingPhoto}
        animationType="fade"
        transparent
        onRequestClose={() => setViewingPhoto(null)}
      >
        <View style={styles.viewerScreen}>
          {viewingPhoto && (
            <>
              <TouchableOpacity style={styles.viewerBackdrop} activeOpacity={1} onPress={() => setViewingPhoto(null)} />
              {urls[viewingPhoto.storage_path] ? (
                <Image
                  source={{ uri: urls[viewingPhoto.storage_path], cacheKey: viewingPhoto.storage_path }}
                  cachePolicy="memory-disk"
                  style={styles.viewerImage}
                  contentFit="contain"
                  onError={() => onImageError(viewingPhoto.storage_path)}
                />
              ) : thumbs[viewingPhoto.storage_path] ? (
                // The original is still on its way (or unreachable offline): show
                // the thumbnail rather than a spinner.
                <Image
                  source={{ uri: thumbs[viewingPhoto.storage_path], cacheKey: thumbPathFor(viewingPhoto.storage_path) }}
                  cachePolicy="memory-disk"
                  style={styles.viewerImage}
                  contentFit="contain"
                />
              ) : urlFailed[viewingPhoto.storage_path] ? (
                <View style={[styles.viewerImage, styles.viewerFailed]}>
                  <Text style={styles.viewerFailedText}>
                    This photo couldn&apos;t be loaded. It&apos;s still stored — try again on a better connection.
                  </Text>
                </View>
              ) : (
                <ActivityIndicator color="#fff" style={styles.viewerImage} />
              )}
              <View style={[styles.viewerTopBar, { top: insets.top + 8 }]}>
                <ModalCloseButton onPress={() => setViewingPhoto(null)} label="Close" tone="dark" />
                <View style={[styles.photoTag, { backgroundColor: (photoTagColors[viewingPhoto.photo_type] ?? photoTagColors.general).bg }]}>
                  <Text style={[styles.photoTagText, { color: (photoTagColors[viewingPhoto.photo_type] ?? photoTagColors.general).text }]}>
                    {viewingPhoto.photo_type}
                  </Text>
                </View>
              </View>
              <View style={styles.viewerBottomBar}>
                <Text style={styles.viewerDate}>{new Date(viewingPhoto.created_at).toLocaleString("en-AU")}</Text>
                {!readOnly && (
                  <TouchableOpacity accessibilityRole="button"
                    style={styles.viewerMoveButton}
                    onPress={() => setMoveTarget(viewingPhoto)}
                    accessibilityLabel="Move to another folder"
                  >
                    <Ionicons name="folder-open-outline" size={18} color="#fff" />
                    <Text style={styles.viewerDeleteText}>{documentFolderLabel(documentFolderGroup(viewingPhoto))}</Text>
                  </TouchableOpacity>
                )}
                {!readOnly && (
                  <TouchableOpacity accessibilityRole="button" style={styles.viewerDeleteButton} onPress={() => confirmDelete(viewingPhoto)}>
                    <Ionicons name="trash-outline" size={18} color="#fff" />
                    <Text style={styles.viewerDeleteText}>Delete</Text>
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}
        </View>
      </Modal>

      <Modal visible={!!moveTarget} animationType="fade" transparent onRequestClose={() => setMoveTarget(null)}>
        <View style={styles.moveScreen}>
          <TouchableOpacity style={styles.viewerBackdrop} activeOpacity={1} onPress={() => setMoveTarget(null)} />
          {moveTarget && (
            <View style={styles.moveSheet}>
              <Text style={styles.moveTitle}>Move photo to</Text>
              {DOCUMENT_FOLDER_GROUPS.map((g) => {
                const current = documentFolderGroup(moveTarget) === g;
                return (
                  <TouchableOpacity
                    key={g}
                    style={styles.moveRow}
                    onPress={() => void moveTo(moveTarget, g)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: current }}
                  >
                    <Ionicons name={current ? "folder-open" : "folder-outline"} size={18} color={current ? colors.blue600 : colors.slate500} />
                    <Text style={[styles.moveText, current && styles.moveTextOn]}>{documentFolderLabel(g)}</Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity style={styles.moveCancel} onPress={() => setMoveTarget(null)}>
                <Text style={styles.moveCancelText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

/** One row of folder chips (the 0116 list + Other), scrolling sideways. */
function FolderChips({
  value,
  onChange,
  dark = false,
}: {
  value: DocumentFolderGroup;
  onChange: (next: DocumentFolderGroup) => void;
  dark?: boolean;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.folderChips}>
      {DOCUMENT_FOLDER_GROUPS.map((g) => {
        const on = value === g;
        return (
          <TouchableOpacity
            key={g}
            style={[styles.typeChip, dark && !on && styles.folderChipDark, on && styles.typeChipActive]}
            onPress={() => onChange(g)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.folderChipText, dark && !on && styles.folderChipTextDark, on && styles.typeChipTextActive]}>
              {documentFolderLabel(g)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  typeRow: { flexDirection: "row", gap: 8, marginBottom: 12 },
  typeChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, minHeight: MIN_TOUCH, justifyContent: "center" },
  typeChipActive: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  typeChipText: { fontSize: 14, fontWeight: "600", color: colors.slate700, textTransform: "capitalize" },
  typeChipTextActive: { color: "#fff" },
  actionRow: { flexDirection: "row", gap: 8 },
  actionButton: { flex: 1, backgroundColor: colors.blue100, borderRadius: 12, minHeight: MAIN_ACTION_HEIGHT, alignItems: "center", justifyContent: "center" },
  actionButtonText: { color: colors.blue600, fontWeight: "700", fontSize: 16 },
  photoCell: { flex: 1 / 3, aspectRatio: 1, borderRadius: 8, overflow: "hidden", backgroundColor: colors.slate100, position: "relative" },
  photoImage: { width: "100%", height: "100%" },
  photoLoading: { backgroundColor: colors.slate100 },
  photoFailed: { backgroundColor: colors.slate100, alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 4 },
  photoFailedText: { fontSize: 9, color: colors.slate400, textAlign: "center" },
  photoTag: { position: "absolute", top: 4, left: 4, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  photoTagText: { fontSize: 9, fontWeight: "700", textTransform: "capitalize" },
  uploadBadge: { position: "absolute", left: 0, right: 0, bottom: 0, paddingVertical: 3, paddingHorizontal: 4, backgroundColor: "rgba(15,23,42,0.72)" },
  uploadBadgeText: { color: "#fff", fontSize: 11, fontWeight: "700", textAlign: "center" },
  waitingBanner: { marginHorizontal: 16, marginTop: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.yellow100 },
  waitingBannerText: { color: colors.yellow700, fontSize: 14, fontWeight: "700" },
  folderBlock: { marginBottom: 12 },
  folderLabel: { fontSize: 12, fontWeight: "600", color: colors.slate500, marginBottom: 6 },
  folderChips: { gap: 8, paddingRight: 8 },
  folderChipText: { fontSize: 14, fontWeight: "600", color: colors.slate700 },
  folderChipDark: { backgroundColor: "rgba(255,255,255,0.1)", borderColor: "rgba(255,255,255,0.25)" },
  folderChipTextDark: { color: "#fff" },
  section: { marginTop: 12, gap: 8 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.slate700 },
  sectionCount: { fontSize: 12, fontWeight: "600", color: colors.slate500, backgroundColor: colors.slate100, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, overflow: "hidden" },
  moveScreen: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  moveSheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 32 },
  moveTitle: { fontSize: 16, fontWeight: "700", color: colors.slate900, marginBottom: 8 },
  moveRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  moveText: { fontSize: 15, color: colors.slate700 },
  moveTextOn: { color: colors.blue600, fontWeight: "700" },
  moveCancel: { alignItems: "center", paddingVertical: 12, marginTop: 4 },
  moveCancelText: { fontSize: 15, fontWeight: "600", color: colors.slate500 },
  viewerMoveButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.15)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minHeight: MIN_TOUCH,
  },
  emptyText: { textAlign: "center", color: colors.slate400, marginTop: 20, fontSize: 13 },
  loadError: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: colors.orange100, borderRadius: 10, padding: 10, marginTop: 12 },
  loadErrorTitle: { fontSize: 13, fontWeight: "700", color: colors.orange700 },
  loadErrorText: { fontSize: 12, color: colors.orange700, lineHeight: 16, marginTop: 2 },
  // Selectable and monospace, like ScreenError: this string is what gets read
  // down a phone line or pasted into a message.
  loadErrorDetail: { fontSize: 11, color: colors.slate500, fontFamily: "monospace", marginTop: 6 },
  loadErrorRetry: { fontSize: 13, fontWeight: "700", color: colors.blue600, paddingHorizontal: 4, paddingVertical: 2 },

  previewScreen: { flex: 1, backgroundColor: colors.black },
  previewClose: { position: "absolute", left: 16 },
  shotWrap: { flex: 1, position: "relative" },
  previewImage: { width: "100%", height: "100%" },
  watermarkTag: {
    position: "absolute",
    top: 12,
    right: 12,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  watermarkTagText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  stampBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.6)",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  stampTime: { color: "#fff", fontSize: 16, fontWeight: "700" },
  stampMeta: { color: "#e2e8f0", fontSize: 12, marginTop: 2 },
  previewControls: { backgroundColor: colors.slate900, padding: 16, paddingBottom: 28, gap: 12 },
  previewButtonRow: { flexDirection: "row", gap: 12 },
  previewButton: { flex: 1, borderRadius: 10, paddingVertical: 14, alignItems: "center" },
  retakeButton: { backgroundColor: "rgba(255,255,255,0.1)" },
  retakeButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },
  useButton: { backgroundColor: colors.blue600 },
  useButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },

  viewerScreen: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center" },
  viewerBackdrop: { ...StyleSheet.absoluteFillObject },
  viewerImage: { width: "100%", height: "80%" },
  viewerFailed: { alignItems: "center", justifyContent: "center", paddingHorizontal: 32 },
  viewerFailedText: { color: "#e2e8f0", fontSize: 14, textAlign: "center", lineHeight: 20 },
  viewerTopBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  viewerBottomBar: {
    position: "absolute",
    bottom: 40,
    left: 16,
    right: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  viewerDate: { color: "#e2e8f0", fontSize: 13 },
  viewerDeleteButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(220,38,38,0.85)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minHeight: MIN_TOUCH,
  },
  viewerDeleteText: { color: "#fff", fontWeight: "600", fontSize: 14 },
});
