// Generated API docs for mounted routes (routes/<api>/...).
//
//   GET /docs.json, /docs.md               every API
//   GET /<api>/docs.json, /<api>/docs.md   one API
//
// Sources, all optional:
//   routes/<api>/_api.json              { "title": "...", "description": "..." }
//   export const docs = { ... }         in each route file (see AGENTS.md, section 12)
//
// Method, path and path params always come from the file name, so undocumented routes
// still show up (marked "documented": false).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const METHOD_ORDER = ["get", "post", "put", "patch", "delete", "head", "options"];
const ROUTE_FILE = /^(.+)\.(get|post|put|patch|delete|head|options)\.js$/;
const PARAM_PART = /^\[([A-Za-z0-9_]+)\]$/;

export const DOC_FILES = new Set(["docs.json", "docs.md"]);

/** Every route file under an API folder, the same way plof/mount.js resolves them. */
export function listRouteFiles(apiDir) {
  const out = [];
  const walk = (dir, segs) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      if (e.isDirectory()) {
        walk(join(dir, e.name), [...segs, e.name]);
        continue;
      }
      const m = e.isFile() && ROUTE_FILE.exec(e.name);
      if (!m) continue;
      const parts = m[1] === "index" ? segs : [...segs, m[1]];
      out.push({ file: join(dir, e.name), method: m[2], parts });
    }
  };
  walk(apiDir, []);
  return out;
}

/** List the API folders in routes/. */
export function listApiDirs(root, isValidApiName) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && isValidApiName(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** { name: {...} | "description" } or [{ name, ... }] -> [{ name, ... }] */
function normalizeFields(input, where) {
  if (!input || typeof input !== "object") return [];
  const list = Array.isArray(input)
    ? input
    : Object.entries(input).map(([name, v]) =>
        typeof v === "string" ? { name, description: v } : { name, ...(v || {}) },
      );
  return list
    .filter((f) => f && str(f.name))
    .map((f) => {
      const field = {
        name: f.name,
        in: where,
        type: str(f.type) ?? "string",
        required: where === "path" ? true : Boolean(f.required),
      };
      if (str(f.description)) field.description = str(f.description);
      if (f.default !== undefined) field.default = f.default;
      if (f.example !== undefined) field.example = f.example;
      if (Array.isArray(f.enum)) field.enum = f.enum;
      return field;
    });
}

function normalizeBody(body) {
  if (!body || typeof body !== "object") return undefined;
  const out = { contentType: str(body.contentType) ?? "application/json" };
  if (str(body.description)) out.description = str(body.description);
  const fields = normalizeFields(body.fields, "body");
  if (fields.length) out.fields = fields;
  if (body.example !== undefined) out.example = body.example;
  return out;
}

function normalizeResponses(responses) {
  if (!responses || typeof responses !== "object") return [];
  return Object.entries(responses)
    .map(([status, v]) => {
      const r = typeof v === "string" ? { description: v } : { ...(v || {}) };
      const out = { status: Number(status) || status };
      if (str(r.description)) out.description = str(r.description);
      out.contentType = str(r.contentType) ?? "application/json";
      if (r.example !== undefined) out.example = r.example;
      return out;
    })
    .sort((a, b) => String(a.status).localeCompare(String(b.status)));
}

function readApiMeta(apiDir) {
  try {
    const meta = JSON.parse(readFileSync(join(apiDir, "_api.json"), "utf8"));
    return meta && typeof meta === "object" ? meta : {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    return { _error: "routes/<api>/_api.json is not valid JSON" };
  }
}

/**
 * Docs for one API. `loadModule(file)` returns the route module's namespace
 * (the same cached load plof/mount.js uses to serve it).
 */
export async function buildApiDocs({ api, apiDir, baseUrl, loadModule }) {
  const meta = readApiMeta(apiDir);
  const routes = listRouteFiles(apiDir);
  const endpoints = [];

  for (const r of routes) {
    const pathParams = r.parts.map((p) => PARAM_PART.exec(p)?.[1]).filter(Boolean);
    const path = "/" + [api, ...r.parts.map((p) => (PARAM_PART.test(p) ? `:${PARAM_PART.exec(p)[1]}` : p))].join("/");
    const ep = {
      method: r.method.toUpperCase(),
      path,
      file: relative(apiDir, r.file).split("\\").join("/"),
      documented: false,
    };

    let docs;
    try {
      const mod = await loadModule(r.file);
      docs = mod?.docs;
    } catch {
      ep.error = "Route failed to load";
    }

    if (docs && typeof docs === "object") {
      ep.documented = true;
      if (str(docs.summary)) ep.summary = str(docs.summary);
      if (str(docs.description)) ep.description = str(docs.description);
      if (str(docs.auth)) ep.auth = str(docs.auth);
      if (docs.deprecated) ep.deprecated = true;
      if (Array.isArray(docs.tags)) ep.tags = docs.tags.filter((t) => typeof t === "string");
    }

    // Path params: always from the file name, enriched by docs.params.
    const documentedParams = normalizeFields(docs?.params, "path");
    ep.params = pathParams.map(
      (name) => documentedParams.find((p) => p.name === name) ?? { name, in: "path", type: "string", required: true },
    );
    ep.query = normalizeFields(docs?.query, "query");
    ep.headers = normalizeFields(docs?.headers, "header");
    const body = normalizeBody(docs?.body);
    if (body) ep.body = body;
    ep.responses = normalizeResponses(docs?.responses);
    ep.example = curlExample(baseUrl, ep);

    endpoints.push(ep);
  }

  endpoints.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      METHOD_ORDER.indexOf(a.method.toLowerCase()) - METHOD_ORDER.indexOf(b.method.toLowerCase()),
  );

  const out = { api, title: str(meta.title) ?? api };
  if (str(meta.description)) out.description = str(meta.description);
  if (meta._error) out.error = meta._error;
  out.baseUrl = `${baseUrl}/${api}`;
  out.docs = { json: `${baseUrl}/${api}/docs.json`, markdown: `${baseUrl}/${api}/docs.md` };
  out.endpoints = endpoints;
  return out;
}

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const exampleValue = (f) => (f.example ?? f.default ?? `<${f.name}>`);

function curlExample(baseUrl, ep) {
  let path = ep.path.replace(/:([A-Za-z0-9_]+)/g, (_, name) => {
    const p = ep.params.find((x) => x.name === name);
    const v = p?.example ?? p?.default;
    return v === undefined ? `<${name}>` : encodeURIComponent(String(v));
  });
  const qs = ep.query
    .filter((q) => q.required || q.example !== undefined)
    .map((q) => {
      const v = q.example ?? q.default;
      return `${encodeURIComponent(q.name)}=${v === undefined ? `<${q.name}>` : encodeURIComponent(String(v))}`;
    })
    .join("&");
  if (qs) path += `?${qs}`;

  const parts = ["curl"];
  if (ep.method !== "GET") parts.push("-X", ep.method);
  parts.push(shellQuote(baseUrl + path));
  for (const h of ep.headers.filter((h) => h.required || h.example !== undefined)) {
    parts.push("-H", shellQuote(`${h.name}: ${exampleValue(h)}`));
  }
  if (ep.body) {
    parts.push("-H", shellQuote(`content-type: ${ep.body.contentType}`));
    if (ep.body.example !== undefined) {
      const data = typeof ep.body.example === "string" ? ep.body.example : JSON.stringify(ep.body.example);
      parts.push("-d", shellQuote(data));
    }
  }
  return parts.join(" ");
}

// ---------------------------------------------------------------- Markdown

const cell = (v) =>
  v === undefined || v === null || v === "" ? "" : String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** `json` \| `text` for enums, e.g. `Matthias` for examples, "" otherwise. */
function valuesCell(f) {
  if (f.enum) return f.enum.map((e) => `\`${cell(e)}\``).join(" \\| ");
  if (f.example !== undefined) return `e.g. \`${cell(f.example)}\``;
  return "";
}

/** Name, type, required, default, [values], description. "Values" only appears when a field has options or an example. */
function fieldTable(fields) {
  const withValues = fields.some((f) => f.enum || f.example !== undefined);
  const head = ["Name", "Type", "Required", "Default", ...(withValues ? ["Values"] : []), "Description"];
  const lines = [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`];
  for (const f of fields) {
    const row = [
      `\`${f.name}\``,
      cell(f.type),
      f.required ? "yes" : "no",
      f.default === undefined ? "" : `\`${cell(f.default)}\``,
      ...(withValues ? [valuesCell(f)] : []),
      cell(f.description ?? ""),
    ];
    lines.push(`| ${row.join(" | ")} |`.replace(/ {2,}\|/g, " |"));
  }
  return lines.join("\n");
}

function codeBlock(value, contentType = "") {
  const isJson = typeof value !== "string" || contentType.includes("json");
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return "```" + (isJson ? "json" : "") + "\n" + text + "\n```";
}

const anchor = (ep) => `${ep.method}-${ep.path}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function apiDocsToMarkdown(doc, level = 1) {
  const h = (n) => "#".repeat(Math.min(level + n - 1, 6));
  const out = [`${h(1)} ${doc.title}`];
  if (doc.description) out.push(doc.description);
  if (doc.error) out.push(`> ${doc.error}`);
  out.push(`Base URL: \`${doc.baseUrl}\``);

  if (!doc.endpoints.length) {
    out.push("_No endpoints._");
    return out.join("\n\n");
  }

  out.push(
    ["| Method | Path | Summary |", "| --- | --- | --- |"]
      .concat(doc.endpoints.map((ep) => `| ${ep.method} | [\`${ep.path}\`](#${anchor(ep)}) | ${cell(ep.summary ?? (ep.documented ? "" : "_undocumented_"))} |`))
      .join("\n"),
  );

  for (const ep of doc.endpoints) {
    out.push(`${h(2)} ${ep.method} ${ep.path}`);
    const notes = [];
    if (ep.deprecated) notes.push("**Deprecated.**");
    if (ep.summary) notes.push(ep.summary);
    if (notes.length) out.push(notes.join(" "));
    if (ep.description) out.push(ep.description);
    if (ep.error) out.push(`> ${ep.error} (\`${ep.file}\`)`);
    if (!ep.documented && !ep.error) out.push(`_Undocumented. Add \`export const docs = { ... }\` to \`${ep.file}\`._`);
    if (ep.auth) out.push(`**Auth:** ${ep.auth}`);
    if (ep.params.length) out.push(`**Path parameters**\n\n${fieldTable(ep.params)}`);
    if (ep.query.length) out.push(`**Query parameters**\n\n${fieldTable(ep.query)}`);
    if (ep.headers.length) out.push(`**Headers**\n\n${fieldTable(ep.headers)}`);
    if (ep.body) {
      const parts = [`**Request body** (\`${ep.body.contentType}\`)`];
      if (ep.body.description) parts.push(ep.body.description);
      if (ep.body.fields) parts.push(fieldTable(ep.body.fields));
      if (ep.body.example !== undefined) parts.push(codeBlock(ep.body.example, ep.body.contentType));
      out.push(parts.join("\n\n"));
    }
    if (ep.responses.length) {
      const parts = ["**Responses**"];
      for (const r of ep.responses) {
        parts.push(`\`${r.status}\` ${r.description ?? ""} (\`${r.contentType}\`)`.replace("  ", " "));
        if (r.example !== undefined) parts.push(codeBlock(r.example, r.contentType));
      }
      out.push(parts.join("\n\n"));
    }
    out.push(`**Example**\n\n\`\`\`sh\n${ep.example}\n\`\`\``);
  }
  return out.join("\n\n");
}

export function indexToMarkdown(index) {
  const out = ["# APIs", `Base URL: \`${index.baseUrl}\``];
  out.push(
    ["| API | Endpoints | Description |", "| --- | --- | --- |"]
      .concat(index.apis.map((a) => `| [${cell(a.title)}](#${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}) (\`/${a.api}\`) | ${a.endpoints.length} | ${cell(a.description)} |`))
      .join("\n"),
  );
  for (const a of index.apis) out.push(apiDocsToMarkdown(a, 2));
  return out.join("\n\n") + "\n";
}

/** Public base URL: PLOF_PUBLIC_URL, else the request's (proxy-aware) origin. */
export function publicBaseUrl(event) {
  const fixed = process.env.PLOF_PUBLIC_URL;
  if (fixed) return fixed.replace(/\/+$/, "");
  const h = event.req.headers;
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || event.url.protocol.replace(":", "");
  const host = h.get("x-forwarded-host")?.split(",")[0].trim() || h.get("host") || event.url.host;
  return `${proto}://${host}`;
}
