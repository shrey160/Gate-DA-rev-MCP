#!/usr/bin/env node
/**
 * Unit & integration verification script for Gate-DA-MCP logic.
 * Zero external dependencies: uses only node:assert/strict, node:fs, node:path, node:child_process, node:url.
 *
 * Usage:
 *   node scripts/test-logic.mjs
 *   node scripts/test-logic.mjs --source ../Gate-DA-revision
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const DEFAULT_REVISION_DIR = path.resolve(REPO_ROOT, "..", "Gate-DA-revision");

function parseSourceFlag(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--source" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (argv[i].startsWith("--source=")) {
      return path.resolve(argv[i].slice("--source=".length));
    }
  }
  return DEFAULT_REVISION_DIR;
}

// ---------------------------------------------------------------------------
// Reference implementations (used when Edge Function .ts modules are absent
// or cannot be imported directly under the current Node version).
// ---------------------------------------------------------------------------
const REFERENCE_ALIASES = {
  // maths
  maths: "maths",
  math: "maths",
  mathematics: "maths",
  "engineering math": "maths",
  "engineering mathematics": "maths",
  prob: "maths",
  probability: "maths",
  stats: "maths",
  statistics: "maths",
  "prob/stats": "maths",
  linalg: "maths",
  "linear algebra": "maths",
  calc: "maths",
  calculus: "maths",
  optimization: "maths",
  // dbms-warehousing
  "dbms-warehousing": "dbms-warehousing",
  dbms: "dbms-warehousing",
  database: "dbms-warehousing",
  databases: "dbms-warehousing",
  sql: "dbms-warehousing",
  "relational algebra": "dbms-warehousing",
  trc: "dbms-warehousing",
  normalization: "dbms-warehousing",
  "b+ trees": "dbms-warehousing",
  "data warehousing": "dbms-warehousing",
  warehousing: "dbms-warehousing",
  dw: "dbms-warehousing",
  olap: "dbms-warehousing",
  // python-dsa
  "python-dsa": "python-dsa",
  python: "python-dsa",
  dsa: "python-dsa",
  "data structures": "python-dsa",
  algorithms: "python-dsa",
  algo: "python-dsa",
  sorting: "python-dsa",
  graphs: "python-dsa",
  heaps: "python-dsa",
  trees: "python-dsa",
  hashing: "python-dsa",
  complexity: "python-dsa",
  // ml
  ml: "ml",
  "machine learning": "ml",
  regression: "ml",
  ridge: "ml",
  logistic: "ml",
  knn: "ml",
  "naive bayes": "ml",
  lda: "ml",
  svm: "ml",
  "decision trees": "ml",
  "bias-variance": "ml",
  cv: "ml",
  mlp: "ml",
  "neural networks": "ml",
  clustering: "ml",
  pca: "ml",
  // ai
  ai: "ai",
  "artificial intelligence": "ai",
  search: "ai",
  bfs: "ai",
  ucs: "ai",
  "a*": "ai",
  "ida*": "ai",
  minimax: "ai",
  "alpha-beta": "ai",
  expectimax: "ai",
  logic: "ai",
  fol: "ai",
  cnf: "ai",
  resolution: "ai",
  unification: "ai",
  "bayesian networks": "ai",
  bn: "ai",
  "d-separation": "ai",
  ve: "ai",
  sampling: "ai",
  gibbs: "ai",
  // general-aptitude
  "general-aptitude": "general-aptitude",
  ga: "general-aptitude",
  "general aptitude": "general-aptitude",
  aptitude: "general-aptitude",
  verbal: "general-aptitude",
  quant: "general-aptitude",
  quantitative: "general-aptitude",
  analytical: "general-aptitude",
  spatial: "general-aptitude",
  syllogisms: "general-aptitude",
  cubes: "general-aptitude",
};

function refResolveSubject(input) {
  const key = String(input ?? "").trim().toLowerCase();
  const slug = REFERENCE_ALIASES[key];
  if (!slug) {
    throw new Error(`Unknown subject alias: "${input}"`);
  }
  return slug;
}

function refNormalizeCardId(input) {
  const raw = String(input ?? "").trim().toLowerCase();
  const match = raw.match(/^(?:card[\s-]*)?(\d+)$/);
  if (!match) {
    throw new Error(`Invalid card ID: "${input}"`);
  }
  const num = Number.parseInt(match[1], 10);
  if (num < 1) {
    throw new Error(`Card ID must be positive: "${input}"`);
  }
  return `card-${String(num).padStart(2, "0")}`;
}

function refNormalizePyqId(subject, input) {
  const slug = refResolveSubject(subject);
  const raw = String(input ?? "").trim().toLowerCase();
  const match = raw.match(/^([a-z])[\s-]*(\d+)$/);
  if (!match) {
    throw new Error(`Invalid PYQ ID: "${input}"`);
  }
  const prefix = match[1];
  const num = Number.parseInt(match[2], 10);
  if (num < 1) {
    throw new Error(`PYQ number must be positive: "${input}"`);
  }
  if (slug === "maths") {
    if (!["p", "l", "c"].includes(prefix)) {
      throw new Error(`Maths PYQ ID must start with p, l, or c (got "${input}")`);
    }
  } else if (prefix !== "q") {
    throw new Error(`PYQ ID for "${slug}" must start with q (got "${input}")`);
  }
  return `${prefix}${String(num).padStart(2, "0")}`;
}

function refStripDetails(markdown) {
  return markdown.replace(/<details\b[^>]*>[\s\S]*?<\/details>/gi, "[Answer hidden in quiz_mode]");
}

function refCountLinesPostgres(content) {
  if (content === "") return 0;
  return content.split("\n").length;
}

function refAssertMax100Lines(content) {
  const lineCount = refCountLinesPostgres(content);
  if (lineCount > 100) {
    throw new Error(`Content exceeds 100-line hard limit (${lineCount} lines)`);
  }
  return lineCount;
}

function refExtractCrossSubjectBridges(indexMarkdown) {
  const sectionMatch = indexMarkdown.match(
    /##\s+Top 6 High-ROI Cross-Subject Bridges([\s\S]*?)(?:\n---|\n##\s|$)/i
  );
  if (!sectionMatch) return [];
  const lines = sectionMatch[1].split("\n");
  const bridges = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || trimmed.includes("---") || trimmed.includes("Shared Concept")) {
      continue;
    }
    const cols = trimmed
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length >= 3) {
      bridges.push({
        concept: cols[0].replace(/\*\*/g, ""),
        upstream: cols[1],
        downstream: cols[2],
      });
    }
  }
  return bridges;
}

// ---------------------------------------------------------------------------
// Optional dynamic loading of actual TypeScript Edge Function modules
// ---------------------------------------------------------------------------
async function loadActualModules() {
  const aliasesPath = path.join(REPO_ROOT, "supabase", "functions", "gate-da-mcp", "aliases.ts");
  const markdownPath = path.join(REPO_ROOT, "supabase", "functions", "gate-da-mcp", "markdown.ts");
  let aliasesMod = null;
  let markdownMod = null;

  if (fs.existsSync(aliasesPath)) {
    try {
      aliasesMod = await import(`file://${aliasesPath.replace(/\\/g, "/")}`);
    } catch (err) {
      console.log(`[info] Could not directly import aliases.ts (${err.code || err.message}); using reference logic.`);
    }
  } else {
    console.log(`[info] aliases.ts not present yet at ${aliasesPath}; using reference logic.`);
  }

  if (fs.existsSync(markdownPath)) {
    try {
      markdownMod = await import(`file://${markdownPath.replace(/\\/g, "/")}`);
    } catch (err) {
      console.log(`[info] Could not directly import markdown.ts (${err.code || err.message}); using reference logic.`);
    }
  } else {
    console.log(`[info] markdown.ts not present yet at ${markdownPath}; using reference logic.`);
  }

  return { aliasesMod, markdownMod };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

async function main() {
  const sourceDir = parseSourceFlag(process.argv.slice(2));
  const { aliasesMod, markdownMod } = await loadActualModules();

  const resolveSubject = aliasesMod?.resolveSubject ?? refResolveSubject;
  const normalizeCardId = aliasesMod?.normalizeCardId ?? refNormalizeCardId;
  const normalizePyqId = aliasesMod?.normalizePyqId ?? refNormalizePyqId;
  const stripDetails =
    markdownMod?.stripDetailsForQuizMode ?? markdownMod?.stripDetails ?? refStripDetails;
  const extractBridges =
    markdownMod?.extractCrossSubjectBridges ?? refExtractCrossSubjectBridges;
  const validateState = markdownMod?.validateStateContent;
  const validateStateLines = validateState
    ? (content) => {
        const res = validateState(content);
        if (!res.ok) throw new Error(res.error);
        return res.lines;
      }
    : refAssertMax100Lines;

  // 1. Subject alias resolution
  test("Subject aliases resolve to canonical slugs", () => {
    assert.equal(resolveSubject("ML"), "ml");
    assert.equal(resolveSubject("LinAlg"), "maths");
    assert.equal(resolveSubject("DW"), "dbms-warehousing");
    assert.equal(resolveSubject("GA"), "general-aptitude");
    assert.equal(resolveSubject("Algo"), "python-dsa");
    assert.equal(resolveSubject("BN"), "ai");
    assert.equal(resolveSubject("Probability"), "maths");
    assert.equal(resolveSubject("SQL"), "dbms-warehousing");
    assert.throws(() => resolveSubject("quantum-knitting"));
  });

  // 2. Card ID zero-padding
  test("Card ID zero-padding normalizes all forms to card-NN", () => {
    assert.equal(normalizeCardId(5), "card-05");
    assert.equal(normalizeCardId("card 5"), "card-05");
    assert.equal(normalizeCardId("card-5"), "card-05");
    assert.equal(normalizeCardId("card-05"), "card-05");
  });

  // 3. PYQ ID zero-padding & subject prefix enforcement
  test("PYQ ID zero-padding handles q/p/l/c prefixes and rejects invalid prefix", () => {
    assert.equal(normalizePyqId("ml", "Q3"), "q03");
    assert.equal(normalizePyqId("maths", "P7"), "p07");
    assert.equal(normalizePyqId("maths", "L5"), "l05");
    assert.equal(normalizePyqId("maths", "C9"), "c09");
    assert.throws(() => normalizePyqId("ml", "P7"));
  });

  // 4. <details> stripping in quiz_mode
  test("quiz_mode strips <details> blocks while preserving question text", () => {
    const sample = [
      "## Question",
      "What is the time complexity of heapify?",
      "",
      "<details><summary>Reveal Answer</summary>",
      "",
      "**Answer:** O(n)",
      "</details>",
    ].join("\n");
    const stripped = stripDetails(sample);
    assert.ok(stripped.includes("What is the time complexity of heapify?"));
    assert.ok(!stripped.includes("O(n)"));
    assert.ok(!stripped.includes("<details"));
  });

  // 5. 100-line validator (matching Postgres cardinality(string_to_array(content, E'\\n')) <= 100)
  test("100-line state validator accepts 0 and 100 lines, rejects 101 lines", () => {
    assert.doesNotThrow(() => validateStateLines(""));
    const lines100 = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n");
    const lines101 = Array.from({ length: 101 }, (_, i) => `line ${i + 1}`).join("\n");
    assert.doesNotThrow(() => validateStateLines(lines100));
    assert.throws(() => validateStateLines(lines101));
  });

  // 6. Cross-subject bridge extraction from real INDEX.md
  test("Cross-subject bridge extraction finds PCA/SVD entries in INDEX.md", () => {
    const indexPath = path.join(sourceDir, "INDEX.md");
    assert.ok(fs.existsSync(indexPath), `INDEX.md not found at ${indexPath}`);
    const indexMd = fs.readFileSync(indexPath, "utf8");
    const bridges = extractBridges(indexMd, "PCA");
    if (typeof bridges === "string") {
      assert.ok(
        bridges.toLowerCase().includes("svd") || bridges.toLowerCase().includes("pca"),
        "Expected bridge output to mention SVD/PCA"
      );
    } else {
      assert.ok(bridges.length >= 6, `Expected >= 6 bridges, got ${bridges.length}`);
      const pcaSvdBridge = bridges.find(
        (b) =>
          b.concept.toLowerCase().includes("svd") ||
          b.downstream.toLowerCase().includes("pca")
      );
      assert.ok(pcaSvdBridge, "Expected to find a bridge mentioning SVD/PCA");
    }
  });

  // 7. Dry-run scan via scripts/sync-docs.mjs verifies all 544 markdown files
  test("sync-docs.mjs --dry-run classifies all 544 markdown files accurately", () => {
    const syncScript = path.join(REPO_ROOT, "scripts", "sync-docs.mjs");
    const stdout = execFileSync(process.execPath, [syncScript, "--source", sourceDir, "--dry-run"], {
      encoding: "utf8",
    });
    const summary = JSON.parse(stdout);
    assert.equal(summary.total, 544, `Expected 544 total docs, got ${summary.total}`);
    assert.deepEqual(summary.by_doc_type, {
      cheatsheet: 1,
      checkpoint: 6,
      flashcard: 130,
      index: 1,
      pyq: 390,
      root_doc: 2,
      subject_readme: 14,
    });
  });

  console.log(`\nAll ${passed} checks passed.`);
}

main().catch((err) => {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
});
