import { Hono } from "hono";
import { cors } from "hono/cors";
import { StreamableHttpTransport } from "mcp-lite";
import { authenticateRequest, getProtectedResourceMetadata } from "./auth.ts";
import { createGateDaMcpServer } from "./mcp.ts";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Authorization",
      "x-api-key",
      "Content-Type",
      "Mcp-Session-Id",
      "MCP-Protocol-Version",
    ],
    exposeHeaders: ["Mcp-Session-Id"],
  }),
);

const healthResponse = () => ({
  status: "ok",
  server: "gate-da-mcp",
  version: "1.0.0",
});

app.get("/health", (c) => c.json(healthResponse()));
app.get("/gate-da-mcp/health", (c) => c.json(healthResponse()));

app.get("/.well-known/oauth-protected-resource", (c) =>
  c.json(getProtectedResourceMetadata(c.req.raw))
);
app.get("/gate-da-mcp/.well-known/oauth-protected-resource", (c) =>
  c.json(getProtectedResourceMetadata(c.req.raw))
);

const handleMcp = async (c: { req: { raw: Request } }) => {
  const auth = await authenticateRequest(c.req.raw);
  if (!auth.ok) {
    return auth.response;
  }
  const mcp = createGateDaMcpServer(auth.ctx);
  const transport = new StreamableHttpTransport();
  const httpHandler = transport.bind(mcp);
  return await httpHandler(c.req.raw);
};

app.all("/", handleMcp);
app.all("/mcp", handleMcp);
app.all("/gate-da-mcp", handleMcp);
app.all("/gate-da-mcp/mcp", handleMcp);

Deno.serve(app.fetch);
