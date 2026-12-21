export const CANONICAL_SUBJECTS = [
  "maths",
  "dbms-warehousing",
  "python-dsa",
  "ml",
  "ai",
  "general-aptitude",
] as const;

export type CanonicalSubject = (typeof CANONICAL_SUBJECTS)[number];

export const INDEX_PATH = "INDEX.md";
export const MATHS_CHEATSHEET_PATH = "Pyqs/maths/cheatsheet.md";

const SUBJECT_ALIAS_GROUPS: Record<CanonicalSubject, readonly string[]> = {
  maths: [
    "maths",
    "math",
    "mathematics",
    "engineering math",
    "engineering mathematics",
    "probability",
    "statistics",
    "prob/stats",
    "prob",
    "stats",
    "linear algebra",
    "linalg",
    "calculus",
    "optimization",
  ],
  "dbms-warehousing": [
    "dbms-warehousing",
    "dbms",
    "databases",
    "database",
    "sql",
    "relational algebra",
    "trc",
    "normalization",
    "b+ trees",
    "b-trees",
    "data warehousing",
    "dw",
    "warehousing",
    "olap",
  ],
  "python-dsa": [
    "python-dsa",
    "python",
    "dsa",
    "data structures",
    "algorithms",
    "algo",
    "sorting",
    "graphs",
    "heaps",
    "trees",
    "hashing",
    "complexity",
  ],
  ml: [
    "ml",
    "machine learning",
    "regression",
    "ridge",
    "logistic",
    "knn",
    "naive bayes",
    "lda",
    "svm",
    "decision trees",
    "bias-variance",
    "cv",
    "mlp",
    "neural networks",
    "clustering",
    "pca",
  ],
  ai: [
    "ai",
    "artificial intelligence",
    "search",
    "bfs",
    "ucs",
    "a*",
    "ida*",
    "minimax",
    "alpha-beta",
    "expectimax",
    "logic",
    "fol",
    "cnf",
    "resolution",
    "unification",
    "bayesian networks",
    "bn",
    "d-separation",
    "ve",
    "sampling",
    "gibbs",
  ],
  "general-aptitude": [
    "general-aptitude",
    "ga",
    "general aptitude",
    "aptitude",
    "verbal",
    "quant",
    "quantitative",
    "analytical",
    "spatial",
    "syllogisms",
    "cubes",
  ],
};

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const SUBJECT_ALIAS_MAP: ReadonlyMap<string, CanonicalSubject> = (() => {
  const map = new Map<string, CanonicalSubject>();
  for (const subject of CANONICAL_SUBJECTS) {
    for (const alias of SUBJECT_ALIAS_GROUPS[subject]) {
      map.set(normalizeKey(alias), subject);
    }
  }
  return map;
})();

export function resolveSubject(input: string): CanonicalSubject {
  const key = normalizeKey(input);
  const resolved = SUBJECT_ALIAS_MAP.get(key);
  if (!resolved) {
    throw new Error(
      `Unknown subject "${input}". Valid canonical slugs are: ${CANONICAL_SUBJECTS.join(", ")}.`,
    );
  }
  return resolved;
}

export function normalizeCardId(input: string | number): string {
  let numStr: string;

  if (typeof input === "number") {
    if (!Number.isInteger(input) || input <= 0) {
      throw new Error(
        `Invalid card ID "${input}". Card number must be a positive integer.`,
      );
    }
    numStr = String(input);
  } else {
    const cleaned = normalizeKey(input);
    const match = cleaned.match(/^(?:card[\s-]*)?(\d+)$/);
    if (!match) {
      throw new Error(
        `Invalid card ID "${input}". Expected a positive integer or format like "card-05".`,
      );
    }
    numStr = match[1];
  }

  const parsed = Number.parseInt(numStr, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid card ID "${input}". Card number must be a positive integer.`,
    );
  }

  return `card-${String(parsed).padStart(2, "0")}`;
}

export function normalizePyqId(
  subject: CanonicalSubject,
  input: string | number,
): string {
  let prefix: string;
  let numStr: string;

  if (typeof input === "number") {
    if (!Number.isInteger(input) || input <= 0) {
      throw new Error(
        `Invalid PYQ ID "${input}". Question number must be a positive integer.`,
      );
    }
    if (subject === "maths") {
      throw new Error(
        `For subject "maths", PYQ ID must include a prefix: "p" (Prob/Stats), "l" (Linear Algebra), or "c" (Calculus), e.g., "p07", "l16", "c28".`,
      );
    }
    prefix = "q";
    numStr = String(input);
  } else {
    const cleaned = normalizeKey(input);
    const bareMatch = cleaned.match(/^(\d+)$/);
    if (bareMatch) {
      if (subject === "maths") {
        throw new Error(
          `For subject "maths", PYQ ID "${input}" must include a prefix: "p", "l", or "c" (e.g., "p07", "l05", "c09").`,
        );
      }
      prefix = "q";
      numStr = bareMatch[1];
    } else {
      const prefixedMatch = cleaned.match(/^([a-z])[\s-]*(\d+)$/);
      if (!prefixedMatch) {
        throw new Error(
          `Invalid PYQ ID "${input}" for subject "${subject}".`,
        );
      }
      prefix = prefixedMatch[1];
      numStr = prefixedMatch[2];
    }
  }

  if (subject === "maths") {
    if (prefix !== "p" && prefix !== "l" && prefix !== "c") {
      throw new Error(
        `Invalid PYQ prefix "${prefix}" for subject "maths". Expected "p", "l", or "c" (e.g., "p07", "l05", "c09").`,
      );
    }
  } else if (prefix !== "q") {
    throw new Error(
      `Invalid PYQ prefix "${prefix}" for subject "${subject}". Only "q" is valid for non-maths subjects (prefixes "p", "l", "c" are maths-only).`,
    );
  }

  const parsed = Number.parseInt(numStr, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid PYQ ID "${input}". Question number must be a positive integer.`,
    );
  }

  return `${prefix}${String(parsed).padStart(2, "0")}`;
}

export function buildFlashcardPath(
  subject: CanonicalSubject,
  cardId: string,
): string {
  return `Flashcards/${subject}/${cardId}/README.md`;
}

export function buildCheckpointsPath(subject: CanonicalSubject): string {
  return `Flashcards/${subject}/checkpoints/README.md`;
}

export function buildPyqPath(
  subject: CanonicalSubject,
  pyqId: string,
): string {
  return `Pyqs/${subject}/${pyqId}/README.md`;
}
