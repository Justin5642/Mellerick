#!/usr/bin/env node
/**
 * Simpro attachments — check every job, copy what's missing, file it in the
 * right folder.
 *
 * WHY: the first copy (scripts/sync-simpro-attachments.mjs, run once early on)
 * missed files — jobs migrated after it ran, files that failed mid-run, and its
 * "already copied" check only read the first 1,000 rows. Everything it did copy
 * sits under "Other". This script compares each job's attachments in Simpro
 * with what the app holds (matched by Simpro's file id), reports it job by job,
 * and with --commit copies the missing files and files them in folders.
 *
 * RULES (scripts/lib/simpro-attachments.mjs, tested):
 *   - Folder: from the Simpro folder's name, else the file name (plans,
 *     drawings → Plans; CCTV / camera → Camera Inspections; soil / rock →
 *     Soil & Rock; sewer / stormwater → Drains; permits, certificates,
 *     SWMS → Site Docs; …). No match → Other.
 *   - Photos → Photos tab. Documents → Documents tab, HIDDEN from technicians
 *     unless plainly safe (a CAD drawing or a plan, never a money name).
 *     An image named like an invoice / PO / quote goes to Documents, hidden.
 *   - Videos and files over 50 MB are not copied (listed in the report).
 *   - A file already in the app is never copied again, and a folder someone
 *     already chose is never changed — only "Other" rows are re-filed.
 *
 * REQUIRES (in .env.local): SIMPRO_BUILD_URL, SIMPRO_ACCESS_TOKEN,
 * NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 *
 * USAGE:
 *   node --env-file=.env.local scripts/simpro-attachments-audit.mjs            # check only
 *   node --env-file=.env.local scripts/simpro-attachments-audit.mjs --commit   # copy + re-file
 *
 * OPTIONS:
 *   --commit         Copy missing files and re-file "Other" rows. Without it
 *                    nothing is downloaded or written.
 *   --no-refile      With --commit: copy only, leave existing rows' folders.
 *   --refile-only    With --commit: re-file only, copy nothing.
 *   --job=<n>        Only the app job with this job number (e.g. --job=2542).
 *   --limit=<n>      Only the first n linked jobs (a test batch).
 *
 * OUTPUT (scripts/data/, gitignored — customer file names):
 *   simpro-attachments-jobs-<ts>.csv   one row per job: in Simpro, in the app,
 *                                      missing, status
 *   simpro-attachments-files-<ts>.csv  one row per Simpro file: where it goes,
 *                                      what happened
 *
 * AFTERWARDS: run scripts/audit-job-documents.mjs --simpro-only --commit, which
 * reads the PDFs and hides any that show prices (it only ever hides).
 */

import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  csv,
  folderFor,
  jobStatus,
  placementFor,
  simproFolderName,
  storagePathFor,
} from "./lib/simpro-attachments.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const COMMIT = args.includes("--commit");
const REFILE = !args.includes("--no-refile");
const COPY = !args.includes("--refile-only");
const argValue = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const LIMIT = argValue("limit") ? parseInt(argValue("limit"), 10) : Infinity;
const ONLY_JOB_NUMBER = argValue("job") ? parseInt(argValue("job"), 10) : null;

const SIMPRO_BUILD_URL = process.env.SIMPRO_BUILD_URL;
const SIMPRO_ACCESS_TOKEN = process.env.SIMPRO_ACCESS_TOKEN;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SIMPRO_COMPANY_ID = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Simpro drops connections under sustained load rather than answering 429;
// retry those (and 429 / 5xx) with backoff.
async function simproFetch(urlPath, attempt = 1) {
  try {
    const res = await fetch(`${SIMPRO_BUILD_URL}${urlPath}`, {
      headers: { Authorization: `Bearer ${SIMPRO_ACCESS_TOKEN}` },
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await sleep(1000 * 2 ** (attempt - 1));
      return simproFetch(urlPath, attempt + 1);
    }
    return res;
  } catch (err) {
    if (attempt >= 5) throw err;
    await sleep(1000 * 2 ** (attempt - 1));
    return simproFetch(urlPath, attempt + 1);
  }
}

const COLUMNS = "ID,Filename,Folder,MimeType,FileSizeBytes,DateAdded";
let useColumns = true;

async function listFiles(simproJobId) {
  const files = [];
  for (let page = 1; ; page++) {
    const cols = useColumns ? `&columns=${COLUMNS}` : "";
    const res = await simproFetch(
      `/api/v1.0/companies/${SIMPRO_COMPANY_ID}/jobs/${simproJobId}/attachments/files/?page=${page}&pageSize=250${cols}`
    );
    if (res.status === 404) return files;
    if ((res.status === 400 || res.status === 422) && useColumns) {
      useColumns = false; // this Simpro build doesn't take ?columns — list the defaults
      return listFiles(simproJobId);
    }
    if (!res.ok) throw new Error(`list HTTP ${res.status}`);
    const batch = await res.json();
    files.push(...batch);
    const pages = parseInt(res.headers.get("result-pages") || "1", 10);
    if (page >= pages || batch.length === 0) break;
  }
  return files;
}

async function download(simproJobId, fileId) {
  const res = await simproFetch(
    `/api/v1.0/companies/${SIMPRO_COMPANY_ID}/jobs/${simproJobId}/attachments/files/${encodeURIComponent(fileId)}/view/`
  );
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  return {
    buffer: Buffer.from(await res.arrayBuffer()),
    contentType: res.headers.get("content-type") || "application/octet-stream",
  };
}

/** Every row of a query, past PostgREST's 1,000-row cap. */
async function fetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function main() {
  if (!SIMPRO_BUILD_URL || !SIMPRO_ACCESS_TOKEN || !SUPABASE_URL || !SERVICE_KEY) {
    console.error(
      "Missing SIMPRO_BUILD_URL, SIMPRO_ACCESS_TOKEN, NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local"
    );
    process.exit(1);
  }
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  console.log(`\nSimpro attachments — ${COMMIT ? "COMMIT" : "CHECK ONLY (nothing is written)"}\n`);

  const allJobs = await fetchAll(() => {
    let q = supabase.from("jobs").select("id, job_number, title, simpro_job_id").not("simpro_job_id", "is", null);
    if (ONLY_JOB_NUMBER) q = q.eq("job_number", ONLY_JOB_NUMBER);
    return q.order("job_number", { ascending: true });
  });
  const jobs = allJobs.slice(0, LIMIT);
  console.log(`Jobs linked to Simpro: ${allJobs.length}. Checking: ${jobs.length}.`);

  // What the app already holds, by Simpro file id (both tables — a file may
  // have gone to either on an earlier run).
  const existing = new Map();
  for (const table of ["job_photos", "job_documents"]) {
    const rows = await fetchAll(() =>
      supabase.from(table).select("id, job_id, simpro_file_id, folder").not("simpro_file_id", "is", null).order("id")
    );
    for (const r of rows) existing.set(String(r.simpro_file_id), { ...r, table });
  }
  console.log(`Files already copied from Simpro: ${existing.size}.\n`);

  const jobRows = [];
  const fileRows = [];
  const totals = { copied: 0, refiled: 0, failed: 0, skipped: 0, missing: 0 };

  for (const [i, job] of jobs.entries()) {
    if (i > 0) await sleep(150);
    if (i % 50 === 0) console.log(`  ${i}/${jobs.length} jobs…`);
    const row = {
      job_number: job.job_number,
      title: job.title,
      simpro_job_id: job.simpro_job_id,
      in_simpro: 0,
      already_in_app: 0,
      missing: 0,
      copied_now: 0,
      refiled_now: 0,
      not_copied: 0,
      failed: 0,
      status: "",
      note: "",
    };
    let files;
    try {
      files = await listFiles(job.simpro_job_id);
    } catch (err) {
      row.status = "couldn't read Simpro";
      row.note = err.message;
      jobRows.push(row);
      continue;
    }
    row.in_simpro = files.length;

    for (const file of files) {
      const fileId = String(file.ID);
      const name = file.Filename ?? file.Name ?? `file-${fileId}`;
      const simproFolder = simproFolderName(file);
      const folder = folderFor(simproFolder, name);
      const bytes = typeof file.FileSizeBytes === "number" ? file.FileSizeBytes : undefined;
      const placement = placementFor({ fileName: name, mimeType: file.MimeType, bytes, folder });
      const fr = {
        job_number: job.job_number,
        simpro_file_id: fileId,
        file_name: name,
        simpro_folder: simproFolder,
        app_folder: folder ?? "other",
        goes_to: placement.kind === "skip" ? "" : placement.kind === "photo" ? "Photos" : "Documents",
        hidden_from_technicians: placement.kind === "document" ? (placement.officeOnly ? "yes" : "no") : "",
        result: "",
      };

      const have = existing.get(fileId);
      if (have) {
        row.already_in_app++;
        fr.result = `already in app (${have.table === "job_photos" ? "Photos" : "Documents"})`;
        if (have.folder == null && folder) {
          if (COMMIT && REFILE) {
            const { error } = await supabase.from(have.table).update({ folder }).eq("id", have.id).is("folder", null);
            if (error) fr.result += ` — re-file failed: ${error.message}`;
            else {
              row.refiled_now++;
              totals.refiled++;
              fr.result += ` — re-filed to ${folder}`;
            }
          } else fr.result += ` — would re-file to ${folder}`;
        }
        fileRows.push(fr);
        continue;
      }

      if (placement.kind === "skip") {
        row.not_copied++;
        totals.skipped++;
        fr.result = `not copied: ${placement.reason}`;
        fileRows.push(fr);
        continue;
      }

      row.missing++;
      totals.missing++;
      if (!COMMIT || !COPY) {
        fr.result = "missing — would copy";
        fileRows.push(fr);
        continue;
      }

      try {
        const { buffer, contentType } = await download(job.simpro_job_id, fileId);
        // The listing may not have said the size or type; check again now.
        const real = placementFor({ fileName: name, mimeType: contentType, bytes: buffer.length, folder });
        if (real.kind === "skip") {
          row.not_copied++;
          fr.result = `not copied: ${real.reason}`;
          fileRows.push(fr);
          continue;
        }
        const isPhoto = real.kind === "photo";
        const bucket = isPhoto ? "job-photos" : "job-documents";
        const storagePath = storagePathFor(job.id, fileId, name);
        const up = await supabase.storage.from(bucket).upload(storagePath, buffer, { contentType, upsert: false });
        // A file left by an earlier run that failed before its row is fine to reuse.
        if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(`upload: ${up.error.message}`);
        const payload = isPhoto
          ? { job_id: job.id, storage_path: storagePath, photo_type: "general", caption: name, simpro_file_id: fileId, folder }
          : {
              job_id: job.id,
              storage_path: storagePath,
              file_name: name,
              file_size: buffer.length,
              file_type: contentType,
              simpro_file_id: fileId,
              folder,
              office_only: real.officeOnly,
            };
        const ins = await supabase.from(isPhoto ? "job_photos" : "job_documents").insert(payload);
        if (ins.error && ins.error.code !== "23505") throw new Error(`save: ${ins.error.message}`);
        row.copied_now++;
        totals.copied++;
        fr.goes_to = isPhoto ? "Photos" : "Documents";
        fr.hidden_from_technicians = isPhoto ? "" : real.officeOnly ? "yes" : "no";
        fr.result = "copied";
      } catch (err) {
        row.failed++;
        totals.failed++;
        fr.result = `failed: ${err.message}`;
      }
      fileRows.push(fr);
    }

    row.status = jobStatus({
      inSimpro: row.in_simpro,
      copied: row.already_in_app + row.copied_now,
      skipped: row.not_copied,
    });
    jobRows.push(row);
  }

  const counts = {};
  for (const r of jobRows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  console.log("\nJobs by state:");
  console.table(counts);
  console.log(
    COMMIT
      ? `Copied ${totals.copied}, re-filed ${totals.refiled}, failed ${totals.failed}, not copied (videos / too big) ${totals.skipped}.`
      : `Missing ${totals.missing} files to copy; ${totals.skipped} videos / big files won't be copied. Re-run with --commit.`
  );

  fs.mkdirSync(path.join(__dirname, "data"), { recursive: true });
  const ts = Date.now();
  const jobsPath = path.join(__dirname, "data", `simpro-attachments-jobs-${ts}.csv`);
  const filesPath = path.join(__dirname, "data", `simpro-attachments-files-${ts}.csv`);
  fs.writeFileSync(
    jobsPath,
    csv(jobRows, [
      "job_number",
      "title",
      "simpro_job_id",
      "status",
      "in_simpro",
      "already_in_app",
      "missing",
      "copied_now",
      "refiled_now",
      "not_copied",
      "failed",
      "note",
    ])
  );
  fs.writeFileSync(
    filesPath,
    csv(fileRows, [
      "job_number",
      "simpro_file_id",
      "file_name",
      "simpro_folder",
      "app_folder",
      "goes_to",
      "hidden_from_technicians",
      "result",
    ])
  );
  console.log(`\nReports:\n  ${jobsPath}\n  ${filesPath}`);
  if (COMMIT && totals.copied > 0) {
    console.log("\nNext: node --env-file=.env.local scripts/audit-job-documents.mjs --simpro-only --commit");
  }
}

main().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});
