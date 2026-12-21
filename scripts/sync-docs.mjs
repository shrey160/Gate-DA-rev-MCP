#!/usr/bin/env node
/**
 * Syncs Gate-DA-revision markdown study documents into Supabase Postgres (`study_docs`).
 * Zero external dependencies: uses only node:fs, node:path, node:crypto, and global fetch.
 *
 * Usage:
 *   node scripts/sync-docs.mjs --source ../Gate-DA-revision --dry-run
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/sync-docs.mjs --source ../Gate-DA-revision
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const EXCLUDED_DIRS = new Set([".git", "node_modules", "context", "Test"]);
const EXCLUDED_ROOT_FILES = new Set(["context.md"]);
const BATCH_SIZE = 50;

/**
 * Parse CLI arguments (`--source <dir>`, `--dry-run`).
 */
export function parseArgs(argv) {
  let source = path.resolve(process.cwd(), "..", "Gate-DA-revision");
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--source") {
      const next = argv[i + 1];
      if (!next) {
        throw new Error("Missing value for --source flag");
      }
      source = path.resolve(next);
      i += 1;
    } else if (arg.startsWith("--source=")) {
      const val = arg.slice("--source=".length);
      if (!val) {
        throw new Error("Missing value for --source flag");
      }
      source = path.resolve(val);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { source, dryRun };
}

/**
 * Normalize a relative path to use POSIX forward slashes.
 */
function toPosixPath(relPath) {
  return relPath.split(path.sep).join("/");
}

/**
 * Classify a relative markdown path into `{ doc_type, subject, doc_id }`.
 */
export function classifyDoc(relPosixPath) {
  if (relPosixPath === "INDEX.md") {
    return { doc_type: "index", subject: null, doc_id: null };
  }

  if (relPosixPath === "Pyqs/maths/cheatsheet.md") {
    return { doc_type: "cheatsheet", subject: "maths", doc_id: "cheatsheet" };
  }

  let match = relPosixPath.match(/^Flashcards\/([^/]+)\/checkpoints\/README\.md$/);
  if (match) {
    return { doc_type: "checkpoint", subject: match[1], doc_id: "checkpoints" };
  }

  match = relPosixPath.match(/^Flashcards\/([^/]+)\/(card-\d+)\/README\.md$/);
  if (match) {
    return { doc_type: "flashcard", subject: match[1], doc_id: match[2] };
  }

  match = relPosixPath.match(/^Pyqs\/([^/]+)\/([^/]+)\/README\.md$/);
  if (match) {
    return { doc_type: "pyq", subject: match[1], doc_id: match[2] };
  }

  match = relPosixPath.match(/^(?:Flashcards|Pyqs)\/([^/]+)\/README\.md$/);
  if (match) {
    return { doc_type: "subject_readme", subject: match[1], doc_id: null };
  }

  if (relPosixPath === "Flashcards/README.md" || relPosixPath === "Pyqs/README.md") {
    return { doc_type: "subject_readme", subject: null, doc_id: null };
  }

  if (!relPosixPath.includes("/") && relPosixPath.endsWith(".md")) {
    return { doc_type: "root_doc", subject: null, doc_id: null };
  }

  throw new Error(`Unrecognized markdown document path: ${relPosixPath}`);
}

/**
 * Extract the first markdown H1 title, or fall back to null if absent.
 */
export function extractTitle(content) {
  const match = content.match(/^#\s+(.+)$/m);
  return match ? match[1].trimEnd() : "";
}

/**
 * Compute SHA-256 hex digest of UTF-8 content.
 */
export function sha256Hex(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Recursively collect all non-excluded markdown files under `rootDir`.
 */
function collectMarkdownFiles(rootDir, currentDir = rootDir, results = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPosix = toPosixPath(path.relative(rootDir, fullPath));

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      collectMarkdownFiles(rootDir, fullPath, results);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      if (!relPosix.includes("/") && EXCLUDED_ROOT_FILES.has(entry.name)) {
        continue;
      }
      results.push({ fullPath, relPosix });
    }
  }

  return results;
}

/**
 * Build payload records and summary statistics from a source directory.
 */
export function scanSourceDir(sourceDir) {
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error(`Source directory does not exist or is not a directory: ${sourceDir}`);
  }

  const files = collectMarkdownFiles(sourceDir);
  const docs = [];
  const byDocType = {};
  const bySubject = {};

  for (const { fullPath, relPosix } of files) {
    const content = fs.readFileSync(fullPath, "utf8");
    const classification = classifyDoc(relPosix);
    const title = extractTitle(content);
    const sha256 = sha256Hex(content);

    const record = {
      path: relPosix,
      doc_type: classification.doc_type,
      subject: classification.subject,
      doc_id: classification.doc_id,
      title,
      content,
      sha256,
    };

    docs.push(record);
    byDocType[record.doc_type] = (byDocType[record.doc_type] || 0) + 1;
    const subjectKey = record.subject ?? "(none)";
    bySubject[subjectKey] = (bySubject[subjectKey] || 0) + 1;
  }

  return {
    docs,
    summary: {
      source: sourceDir,
      total: docs.length,
      by_doc_type: byDocType,
      by_subject: bySubject,
    },
  };
}

/**
 * Batch upsert records to Supabase PostgREST `study_docs`.
 */
async function upsertDocs(docs, supabaseUrl, serviceRoleKey) {
  const baseUrl = supabaseUrl.replace(/\/+$/, "");
  const endpoint = `${baseUrl}/rest/v1/study_docs?on_conflict=path`;
  const nowIso = new Date().toISOString();

  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const chunk = docs.slice(i, i + BATCH_SIZE).map((doc) => ({
      ...doc,
      updated_at: nowIso,
    }));

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(chunk),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      throw new Error(
        `Upsert failed for batch ${Math.floor(i / BATCH_SIZE) + 1} ` +
          `(items ${i + 1}-${i + chunk.length}): HTTP ${res.status} ${res.statusText} ${errorText}`
      );
    }

    console.log(
      `Upserted batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(docs.length / BATCH_SIZE)} ` +
        `(${Math.min(i + BATCH_SIZE, docs.length)}/${docs.length} docs)`
    );
  }
}

async function main() {
  const { source, dryRun } = parseArgs(process.argv.slice(2));
  const { docs, summary } = scanSourceDir(source);

  if (dryRun) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing required environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
    );
  }

  console.log(`Syncing ${docs.length} documents from ${source} to ${supabaseUrl}...`);
  await upsertDocs(docs, supabaseUrl, serviceRoleKey);
  console.log("Sync complete.");
  console.log(JSON.stringify(summary, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
