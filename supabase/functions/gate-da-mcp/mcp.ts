import { McpServer } from "mcp-lite";
import { z } from "zod";
import {
  buildCheckpointsPath,
  buildFlashcardPath,
  buildPyqPath,
  INDEX_PATH,
  MATHS_CHEATSHEET_PATH,
  normalizeCardId,
  normalizePyqId,
  resolveSubject,
} from "./aliases.ts";
import {
  appendStudyLog,
  type AuthContext,
  getDocByPath,
  getStudyLogs,
  getStudyState,
  searchDocs,
  upsertStudyState,
} from "./data.ts";
import {
  countLines,
  extractCheckpointSection,
  extractCrossSubjectBridges,
  MAX_STATE_LINES,
  stripDetailsForQuizMode,
} from "./markdown.ts";

function toUriString(uri: URL | string): string {
  return typeof uri === "string" ? uri : uri.href;
}

function textResult(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    ...(isError ? { isError: true } : {}),
  };
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatLogsAsMarkdown(
  logs: Array<{ id: string | number; entry: string; created_at: string }>,
): string {
  if (logs.length === 0) {
    return "# Study Logs\n\nNo log entries recorded yet.";
  }
  const sections = logs.map(
    (row) => `### ${row.created_at} (id: ${row.id})\n\n${row.entry}`,
  );
  return `# Study Logs (Newest First — ${logs.length} entries)\n\n${sections.join("\n\n---\n\n")}`;
}

const DOC_TYPE_ENUM = z.enum([
  "flashcard",
  "checkpoint",
  "pyq",
  "index",
  "cheatsheet",
  "subject_readme",
  "root_doc",
]);

export function createGateDaMcpServer(ctx: AuthContext): McpServer {
  const mcp = new McpServer({
    name: "gate-da-mcp",
    version: "1.0.0",
    schemaAdapter: (schema) => z.toJSONSchema(schema as z.ZodType),
  });

  // ---------------------------------------------------------------------------
  // 8 Tools
  // ---------------------------------------------------------------------------

  mcp.tool("get_flashcard", {
    description:
      "Retrieve a GATE DA flashcard README by subject alias and card number (e.g., subject='ml', card_num=13).",
    inputSchema: z.object({
      subject: z.string().min(1),
      card_num: z.union([z.string(), z.number()]),
    }),
    handler: async ({ subject, card_num }) => {
      try {
        const canonical = resolveSubject(subject);
        const cardId = normalizeCardId(card_num);
        const path = buildFlashcardPath(canonical, cardId);
        const doc = await getDocByPath(ctx, path);
        if (!doc) {
          return textResult(`Flashcard not found at path "${path}".`, true);
        }
        return textResult(doc.content);
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("get_checkpoint", {
    description:
      "Retrieve a single worked checkpoint (e.g., checkpoint_num=5) or the entire checkpoints deck for a GATE DA subject.",
    inputSchema: z.object({
      subject: z.string().min(1),
      checkpoint_num: z.number().int().positive().optional(),
    }),
    handler: async ({ subject, checkpoint_num }) => {
      try {
        const canonical = resolveSubject(subject);
        const path = buildCheckpointsPath(canonical);
        const doc = await getDocByPath(ctx, path);
        if (!doc) {
          return textResult(
            `Checkpoints file not found at path "${path}".`,
            true,
          );
        }
        if (checkpoint_num !== undefined) {
          return textResult(
            extractCheckpointSection(doc.content, checkpoint_num),
          );
        }
        return textResult(doc.content);
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("get_pyq", {
    description:
      "Retrieve a GATE DA PYQ/revision-bank question README. Set quiz_mode=true to hide <details> answer blocks for active recall.",
    inputSchema: z.object({
      subject: z.string().min(1),
      question_id: z.union([z.string(), z.number()]),
      quiz_mode: z.boolean().optional().default(false),
    }),
    handler: async ({ subject, question_id, quiz_mode }) => {
      try {
        const canonical = resolveSubject(subject);
        const pyqId = normalizePyqId(canonical, question_id);
        const path = buildPyqPath(canonical, pyqId);
        const doc = await getDocByPath(ctx, path);
        if (!doc) {
          return textResult(`PYQ not found at path "${path}".`, true);
        }
        const output = quiz_mode
          ? stripDetailsForQuizMode(doc.content)
          : doc.content;
        return textResult(output);
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("search_topic", {
    description:
      "Full-text search across GATE DA flashcards, checkpoints, PYQs, cheatsheet, and index.",
    inputSchema: z.object({
      query: z.string().min(1),
      subject: z.string().min(1).optional(),
      doc_type: DOC_TYPE_ENUM.optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    handler: async ({ query, subject, doc_type, limit }) => {
      try {
        const canonicalSubject = subject ? resolveSubject(subject) : undefined;
        const results = await searchDocs(ctx, {
          query,
          subject: canonicalSubject,
          docType: doc_type,
          limit,
        });
        if (results.length === 0) {
          return textResult(`No study documents matched query "${query}".`);
        }
        const formatted = results.map((r, idx) => {
          const meta = [r.doc_type, r.subject, r.doc_id]
            .filter(Boolean)
            .join(" • ");
          const snippet = r.snippet ? `\n   ${r.snippet}` : "";
          return `${idx + 1}. **${r.title}** (\`${r.path}\`) — ${meta}${snippet}`;
        });
        return textResult(formatted.join("\n\n"));
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("get_cross_subject_bridges", {
    description:
      "Look up upstream/downstream cross-subject concept bridges from INDEX.md for a topic or card.",
    inputSchema: z.object({
      topic_or_card: z.string().min(1),
    }),
    handler: async ({ topic_or_card }) => {
      try {
        const doc = await getDocByPath(ctx, INDEX_PATH);
        if (!doc) {
          return textResult(`Index document not found at "${INDEX_PATH}".`, true);
        }
        return textResult(
          extractCrossSubjectBridges(doc.content, topic_or_card),
        );
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("read_state", {
    description:
      "Read the learner's live study state snapshot (hard limit: 100 lines) and its current line count.",
    inputSchema: z.object({}),
    handler: async () => {
      try {
        const state = await getStudyState(ctx);
        if (!state) {
          return textResult(
            `Study state has not been initialized yet (0/${MAX_STATE_LINES} lines). Call update_state to save your initial snapshot.`,
          );
        }
        const lines = countLines(state.content);
        return textResult(
          `<!-- study_state: ${lines}/${MAX_STATE_LINES} lines | updated_at: ${state.updated_at} -->\n\n${state.content}`,
        );
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("update_state", {
    description:
      "Replace the learner's live study state snapshot. Strictly enforces the 100-line hard limit.",
    inputSchema: z.object({
      content: z.string(),
    }),
    handler: async ({ content }) => {
      try {
        const result = await upsertStudyState(ctx, content);
        return textResult(
          `Study state updated (${result.lines}/${MAX_STATE_LINES} lines, updated_at: ${result.updated_at}).`,
        );
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  mcp.tool("append_log", {
    description:
      "Append a new timestamped summary entry to the learner's strictly append-only study logs.",
    inputSchema: z.object({
      entry: z.string().min(1),
    }),
    handler: async ({ entry }) => {
      try {
        const row = await appendStudyLog(ctx, entry);
        return textResult(
          `Appended study log entry (id: ${row.id}, created_at: ${row.created_at}).`,
        );
      } catch (err) {
        return textResult(formatError(err), true);
      }
    },
  });

  // ---------------------------------------------------------------------------
  // 7 Resources (4 static + 3 templated)
  // ---------------------------------------------------------------------------

  mcp.resource(
    "gate-da://index",
    {
      name: "GATE DA Master Index",
      description: "Master roadmap, flowchart, and cross-subject bridges (INDEX.md).",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const uriStr = toUriString(uri);
      const doc = await getDocByPath(ctx, INDEX_PATH);
      return {
        contents: [
          {
            uri: uriStr,
            mimeType: "text/markdown",
            text: doc?.content ?? `Document not found: ${INDEX_PATH}`,
          },
        ],
      };
    },
  );

  mcp.resource(
    "gate-da://maths/cheatsheet",
    {
      name: "Maths Master Formula Cheatsheet",
      description: "Engineering Mathematics formula cheatsheet (Pyqs/maths/cheatsheet.md).",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const uriStr = toUriString(uri);
      const doc = await getDocByPath(ctx, MATHS_CHEATSHEET_PATH);
      return {
        contents: [
          {
            uri: uriStr,
            mimeType: "text/markdown",
            text: doc?.content ?? `Document not found: ${MATHS_CHEATSHEET_PATH}`,
          },
        ],
      };
    },
  );

  mcp.resource(
    "gate-da://context/state",
    {
      name: "Learner Study State",
      description: "Live session snapshot (<= 100 lines).",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const uriStr = toUriString(uri);
      const state = await getStudyState(ctx);
      const text = state
        ? `<!-- study_state: ${countLines(state.content)}/${MAX_STATE_LINES} lines | updated_at: ${state.updated_at} -->\n\n${state.content}`
        : `Study state has not been initialized yet (0/${MAX_STATE_LINES} lines).`;
      return {
        contents: [
          {
            uri: uriStr,
            mimeType: "text/markdown",
            text,
          },
        ],
      };
    },
  );

  mcp.resource(
    "gate-da://context/logs",
    {
      name: "Learner Study Logs",
      description: "Append-only dated session logs (newest first).",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const uriStr = toUriString(uri);
      const logs = await getStudyLogs(ctx, 50);
      return {
        contents: [
          {
            uri: uriStr,
            mimeType: "text/markdown",
            text: formatLogsAsMarkdown(logs),
          },
        ],
      };
    },
  );

  mcp.resource(
    "gate-da://flashcards/{subject}/{card_id}",
    {
      name: "GATE DA Flashcard",
      description: "Flashcard README for a given subject and card ID (e.g., card-05).",
      mimeType: "text/markdown",
    },
    async (uri, vars) => {
      const uriStr = toUriString(uri);
      const subjectParam = String(vars?.subject ?? "");
      const cardParam = String(vars?.card_id ?? "");
      try {
        const canonical = resolveSubject(subjectParam);
        const cardId = normalizeCardId(cardParam);
        const path = buildFlashcardPath(canonical, cardId);
        const doc = await getDocByPath(ctx, path);
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: doc?.content ?? `Flashcard not found at "${path}".`,
            },
          ],
        };
      } catch (err) {
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: formatError(err),
            },
          ],
        };
      }
    },
  );

  mcp.resource(
    "gate-da://flashcards/{subject}/checkpoints",
    {
      name: "GATE DA Subject Checkpoints",
      description: "All embedded worked checkpoints for a given subject.",
      mimeType: "text/markdown",
    },
    async (uri, vars) => {
      const uriStr = toUriString(uri);
      const subjectParam = String(vars?.subject ?? "");
      try {
        const canonical = resolveSubject(subjectParam);
        const path = buildCheckpointsPath(canonical);
        const doc = await getDocByPath(ctx, path);
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: doc?.content ?? `Checkpoints not found at "${path}".`,
            },
          ],
        };
      } catch (err) {
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: formatError(err),
            },
          ],
        };
      }
    },
  );

  mcp.resource(
    "gate-da://pyqs/{subject}/{question_id}",
    {
      name: "GATE DA PYQ",
      description: "Revision-bank / PYQ README for a given subject and question ID.",
      mimeType: "text/markdown",
    },
    async (uri, vars) => {
      const uriStr = toUriString(uri);
      const subjectParam = String(vars?.subject ?? "");
      const questionParam = String(vars?.question_id ?? "");
      try {
        const canonical = resolveSubject(subjectParam);
        const pyqId = normalizePyqId(canonical, questionParam);
        const path = buildPyqPath(canonical, pyqId);
        const doc = await getDocByPath(ctx, path);
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: doc?.content ?? `PYQ not found at "${path}".`,
            },
          ],
        };
      } catch (err) {
        return {
          contents: [
            {
              uri: uriStr,
              mimeType: "text/markdown",
              text: formatError(err),
            },
          ],
        };
      }
    },
  );

  return mcp;
}
