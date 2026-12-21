import { createClient } from "@supabase/supabase-js";
import type { AuthContext } from "./data.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, x-api-key, Content-Type, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export function getOriginUrl(req: Request): string {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim().replace(/\/$/, "");
  if (supabaseUrl && supabaseUrl.startsWith("https://")) {
    return new URL(supabaseUrl).origin;
  }
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedProto && forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  const parsed = new URL(req.url);
  if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    return `https://${parsed.host}`;
  }
  return parsed.origin;
}

export function getProtectedResourceMetadata(req: Request) {
  const origin = getOriginUrl(req);
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? origin).replace(/\/$/, "");
  return {
    resource: `${origin}/functions/v1/gate-da-mcp`,
    authorization_servers: [`${supabaseUrl}/auth/v1`],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "profile", "email"],
    resource_name: "GATE DA 2027 Revision MCP",
  };
}

export function unauthorizedResponse(req: Request, message: string): Response {
  const origin = getOriginUrl(req);
  const metadataUrl = `${origin}/functions/v1/gate-da-mcp/.well-known/oauth-protected-resource`;
  return new Response(
    JSON.stringify({ error: "unauthorized", message }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl}"`,
        ...CORS_HEADERS,
      },
    },
  );
}

function serverErrorResponse(message: string): Response {
  return new Response(
    JSON.stringify({ error: "server_misconfigured", message }),
    {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        ...CORS_HEADERS,
      },
    },
  );
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.get("Authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (match && match[1].trim().length > 0) {
    return match[1].trim();
  }
  const apiKeyHeader = req.headers.get("x-api-key")?.trim();
  if (apiKeyHeader && apiKeyHeader.length > 0) {
    return apiKeyHeader;
  }
  return null;
}

export async function authenticateRequest(
  req: Request,
): Promise<{ ok: true; ctx: AuthContext } | { ok: false; response: Response }> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey =
    Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const mcpApiKey = Deno.env.get("MCP_API_KEY");
  const mcpOwnerUserId = Deno.env.get("MCP_OWNER_USER_ID");

  const token = extractToken(req);
  if (!token) {
    return {
      ok: false,
      response: unauthorizedResponse(req, "Missing Bearer token or x-api-key header."),
    };
  }

  // Mode 2: Personal Headless Agent API Key
  if (mcpApiKey && mcpOwnerUserId && timingSafeEqual(token, mcpApiKey)) {
    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return {
        ok: false,
        response: serverErrorResponse(
          "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.",
        ),
      };
    }
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return {
      ok: true,
      ctx: {
        mode: "api_key",
        userId: mcpOwnerUserId,
        supabase,
      },
    };
  }

  // Mode 1: Supabase Auth / OAuth 2.1 User JWT
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      response: serverErrorResponse(
        "SUPABASE_URL or SUPABASE_ANON_KEY is not configured.",
      ),
    };
  }

  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await anonClient.auth.getUser(token);
  if (error || !data.user) {
    return {
      ok: false,
      response: unauthorizedResponse(req, "Invalid or expired authentication token."),
    };
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  return {
    ok: true,
    ctx: {
      mode: "jwt",
      userId: data.user.id,
      supabase: userClient,
    },
  };
}
