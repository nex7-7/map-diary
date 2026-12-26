import { Hono } from "hono";
import { cors } from "hono/cors";
import { AUTH_HEADERS } from "@map-diary/crypto";
import { accounts, me } from "./accounts";
import { admin, appInvitesOpen } from "./admin";
import { adminTools } from "./admin-tools";
import { assistantRoutes, unlockStored } from "./assistant";
import { backupFetch, backupWrite } from "./backup";
import { boards } from "./boards";
import { claude } from "./claude";
import { devices } from "./devices";
import { envelopes } from "./envelopes";
import { groups } from "./groups";
import { mcp } from "./mcp";
import { ownerWraps } from "./owner-wraps";
import { pairingsOpen, pairingsSigned } from "./pairings";
import { resolverJobs, resolverWork } from "./resolver";
import { tiles } from "./tiles";

// Every API route lives under /api so the web app can later own the rest of
// map.snehilsinha.com on the same origin.
export const app = new Hono<{ Bindings: Env }>().basePath("/api");

// Only for local web development (`next dev` calling `wrangler dev`); in production the web
// app and the API share an origin, so no other origin is ever allowed.
const DEV_WEB_ORIGIN = "http://localhost:3000";
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
app.use(
  "*",
  cors({
    origin: (origin, c) => (origin === DEV_WEB_ORIGIN && LOCAL_HOSTS.includes(new URL(c.req.url).hostname) ? origin : null),
    allowMethods: ["GET", "HEAD", "POST", "PUT", "DELETE"],
    allowHeaders: ["Content-Type", "Authorization", "Range", "If-None-Match", ...Object.values(AUTH_HEADERS)],
    exposeHeaders: ["Content-Range", "Content-Length", "ETag"],
    maxAge: 86400,
  }),
);

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT COUNT(*) AS migrations FROM d1_migrations",
  ).first<{ migrations: number }>();
  return c.json({ ok: true, migrations: row?.migrations ?? 0 });
});

app.route("/", accounts);
app.route("/", me);
app.route("/", admin);
app.route("/", adminTools);
app.route("/", assistantRoutes(unlockStored));
app.route("/", appInvitesOpen);
app.route("/", backupFetch);
app.route("/", backupWrite);
app.route("/", boards);
app.route("/", claude);
app.route("/", devices);
app.route("/", envelopes);
app.route("/", groups);
app.route("/", mcp);
app.route("/", ownerWraps);
app.route("/", pairingsOpen);
app.route("/", pairingsSigned);
app.route("/", resolverWork);
app.route("/", resolverJobs);
app.route("/", tiles);

app.notFound((c) => c.json({ error: "not_found" }, 404));

// Never echo request bodies or error details: they may carry envelope data.
app.onError((err, c) => {
  console.error("unhandled error", err.name);
  return c.json({ error: "internal" }, 500);
});
