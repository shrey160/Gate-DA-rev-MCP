import type { SupabaseClient } from "@supabase/supabase-js";
import { validateStateContent } from "./markdown.ts";

export interface AuthContext {
  mode: "jwt" | "api_key";
  userId: string;
  supabase: SupabaseClient;
}

export interface StudyDoc {
  path: string;
  doc_type: string;
  subject: string | null;
  doc_id: string | null;
  title: string;
  content: string;
  updated_at: string;
}

export interface SearchStudyDocResult {
  path: string;
  doc_type: string;
  subject: string | null;
  doc_id: string | null;
  title: string;
  snippet?: string;
  rank?: number;
}

export interface StudyState {
  content: string;
  updated_at: string;
}

export interface StudyLog {
  id: string | number;
  entry: string;
  created_at: string;
}

export async function getDocByPath(
  ctx: AuthContext,
  path: string,
): Promise<StudyDoc | null> {
  const { data, error } = await ctx.supabase
    .from("study_docs")
    .select("path, doc_type, subject, doc_id, title, content, updated_at")
    .eq("path", path)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch document "${path}": ${error.message}`);
  }
  return data as StudyDoc | null;
}

export async function searchDocs(
  ctx: AuthContext,
  params: {
    query: string;
    subject?: string;
    docType?: string;
    limit?: number;
  },
): Promise<SearchStudyDocResult[]> {
  const maxResults = Math.min(Math.max(params.limit ?? 10, 1), 50);

  const { data, error } = await ctx.supabase.rpc("search_study_docs", {
    search_query: params.query,
    filter_subject: params.subject ?? null,
    filter_type: params.docType ?? null,
    max_results: maxResults,
  });

  if (error) {
    throw new Error(`Search failed: ${error.message}`);
  }
  return (data ?? []) as SearchStudyDocResult[];
}

export async function getStudyState(
  ctx: AuthContext,
): Promise<StudyState | null> {
  const { data, error } = await ctx.supabase
    .from("study_state")
    .select("content, updated_at")
    .eq("user_id", ctx.userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to read study state: ${error.message}`);
  }
  return data as StudyState | null;
}

export async function upsertStudyState(
  ctx: AuthContext,
  content: string,
): Promise<{ content: string; updated_at: string; lines: number }> {
  const validation = validateStateContent(content);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const updatedAt = new Date().toISOString();
  const { data, error } = await ctx.supabase
    .from("study_state")
    .upsert(
      {
        user_id: ctx.userId,
        content,
        updated_at: updatedAt,
      },
      { onConflict: "user_id" },
    )
    .select("content, updated_at")
    .eq("user_id", ctx.userId)
    .single();

  if (error) {
    throw new Error(`Failed to update study state: ${error.message}`);
  }

  return {
    content: (data as StudyState).content,
    updated_at: (data as StudyState).updated_at,
    lines: validation.lines,
  };
}

export async function getStudyLogs(
  ctx: AuthContext,
  limit = 50,
): Promise<StudyLog[]> {
  const clampedLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);

  const { data, error } = await ctx.supabase
    .from("study_logs")
    .select("id, entry, created_at")
    .eq("user_id", ctx.userId)
    .order("created_at", { ascending: false })
    .limit(clampedLimit);

  if (error) {
    throw new Error(`Failed to read study logs: ${error.message}`);
  }
  return (data ?? []) as StudyLog[];
}

export async function appendStudyLog(
  ctx: AuthContext,
  entry: string,
): Promise<StudyLog> {
  const trimmed = entry.trim();
  if (trimmed.length === 0) {
    throw new Error("Log entry cannot be empty.");
  }

  const { data, error } = await ctx.supabase
    .from("study_logs")
    .insert({
      user_id: ctx.userId,
      entry: trimmed,
    })
    .select("id, entry, created_at")
    .single();

  if (error) {
    throw new Error(`Failed to append study log: ${error.message}`);
  }
  return data as StudyLog;
}
