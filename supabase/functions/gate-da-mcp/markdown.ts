export const MAX_STATE_LINES = 100;

export function stripDetailsForQuizMode(markdown: string): string {
  return markdown.replace(
    /<details>[\s\S]*?<\/details>/gi,
    "\n> **[Answer hidden in quiz_mode — re-call `get_pyq` with `quiz_mode: false` to reveal.]**\n",
  );
}

/**
 * Matches Postgres `cardinality(string_to_array(content, E'\n'))`:
 * - "" -> 0
 * - "a" -> 1
 * - "a\nb" -> 2
 * - "a\n" -> 2
 */
export function countLines(content: string): number {
  const normalized = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.length === 0) return 0;
  return normalized.split("\n").length;
}

export function validateStateContent(
  content: string,
): { ok: true; lines: number } | { ok: false; lines: number; error: string } {
  const lines = countLines(content);
  if (lines > MAX_STATE_LINES) {
    return {
      ok: false,
      lines,
      error: `State content has ${lines} lines, exceeding the hard limit of ${MAX_STATE_LINES} lines. Please compress or prune mastered items and archive details via append_log before calling update_state again.`,
    };
  }
  return { ok: true, lines };
}

export function extractCheckpointSection(
  checkpointsMarkdown: string,
  checkpointNum: number,
): string {
  if (!Number.isInteger(checkpointNum) || checkpointNum <= 0) {
    return `Invalid checkpoint number "${checkpointNum}". Expected a positive integer (e.g., 1, 5, 10).`;
  }

  const lines = checkpointsMarkdown.replace(/\r\n/g, "\n").split("\n");
  const targetPattern = new RegExp(`\\b(?:checkpoint\\s+)?q0*${checkpointNum}\\b`, "i");

  let startIdx = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^(#{1,6})\s+(.+)$/);
    if (!headingMatch) continue;
    const [, hashes, title] = headingMatch;
    if (targetPattern.test(title)) {
      startIdx = i;
      startLevel = hashes.length;
      break;
    }
  }

  if (startIdx === -1) {
    return `Checkpoint Q${checkpointNum} was not found in this subject's checkpoints file.`;
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^(#{1,6})\s+/);
    if (headingMatch && headingMatch[1].length <= startLevel) {
      endIdx = i;
      break;
    }
  }

  return lines.slice(startIdx, endIdx).join("\n").trim();
}

function extractMarkdownSection(
  markdown: string,
  headingPattern: RegExp,
): string | null {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let startIdx = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^(#{1,6})\s+(.+)$/);
    if (!headingMatch) continue;
    if (headingPattern.test(headingMatch[2])) {
      startIdx = i;
      startLevel = headingMatch[1].length;
      break;
    }
  }

  if (startIdx === -1) return null;

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^(#{1,6})\s+/);
    if (headingMatch && headingMatch[1].length <= startLevel) {
      endIdx = i;
      break;
    }
  }

  return lines.slice(startIdx, endIdx).join("\n").trim();
}

export function extractCrossSubjectBridges(
  indexMarkdown: string,
  query: string,
): string {
  const themesSection = extractMarkdownSection(
    indexMarkdown,
    /Three Core Unifying Themes/i,
  );
  const bridgesSection = extractMarkdownSection(
    indexMarkdown,
    /Top 6 High-ROI Cross-Subject Bridges/i,
  );

  if (!bridgesSection && !themesSection) {
    return "Could not locate the Cross-Subject Bridges section in INDEX.md.";
  }

  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9*+-]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) {
    return [themesSection, bridgesSection].filter(Boolean).join("\n\n---\n\n");
  }

  const matchedThemes: string[] = [];
  if (themesSection) {
    for (const line of themesSection.split("\n")) {
      if (/^\d+\.\s+/.test(line.trim())) {
        const lower = line.toLowerCase();
        if (tokens.some((tok) => lower.includes(tok))) {
          matchedThemes.push(line);
        }
      }
    }
  }

  const matchedTableHeader: string[] = [];
  const matchedRows: string[] = [];
  if (bridgesSection) {
    const lines = bridgesSection.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) continue;
      if (
        matchedTableHeader.length < 2 &&
        (trimmed.includes("Shared Concept") || /^\|[\s:|-]+\|$/.test(trimmed))
      ) {
        matchedTableHeader.push(line);
        continue;
      }
      const lower = trimmed.toLowerCase();
      if (tokens.some((tok) => lower.includes(tok))) {
        matchedRows.push(line);
      }
    }
  }

  if (matchedRows.length === 0 && matchedThemes.length === 0) {
    return [
      `No exact bridge rows matched "${query}". Returning the full Cross-Subject Bridges reference from INDEX.md:`,
      themesSection,
      bridgesSection,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  const parts: string[] = [];
  if (matchedThemes.length > 0) {
    parts.push("## Matching Unifying Themes\n\n" + matchedThemes.join("\n"));
  }
  if (matchedRows.length > 0) {
    const header =
      matchedTableHeader.length === 2
        ? matchedTableHeader
        : [
            "| Shared Concept | Where You Learn It First | Where It Pays Off Downstream |",
            "| :--- | :--- | :--- |",
          ];
    parts.push(
      "## Matching Cross-Subject Bridges\n\n" +
        [...header, ...matchedRows].join("\n"),
    );
  }

  return parts.join("\n\n");
}
