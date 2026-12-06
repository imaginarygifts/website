const encoder = new TextEncoder();


const PUBLIC_COLLECTIONS = new Set([
  "products", "categories", "tags", "siteSettings", "siteContent",
  "homepageSections", "reviews", "youtube", "gallery"
]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}
function id() { return crypto.randomUUID(); }
function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    if (value._serverTimestamp) return new Date().toISOString();
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
  }
  return value;
}
function base64(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))); }
function fromBase64(text) { return Uint8Array.from(atob(text), c => c.charCodeAt(0)); }
async function passwordHash(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256
  );
  return base64(salt) + ":" + base64(bits);
}
async function passwordMatches(password, stored) {
  const [salt] = stored.split(":");
  return (await passwordHash(password, fromBase64(salt))) === stored;
}
function cookie(request, name) {
  return (request.headers.get("cookie") || "").split(";").map(x => x.trim())
    .find(x => x.startsWith(name + "="))?.slice(name.length + 1);
}
function sessionCookie(value, maxAge = 0) {
  return "session=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + maxAge;
}
async function requireAdmin(request, env) {
  const token = cookie(request, "session");
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT a.id, a.email, a.username, a.role FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.id=? AND s.expires_at > ?"
  ).bind(token, new Date().toISOString()).first();
  return row || null;
}
async function readBody(request) {
  try { return await request.json(); } catch { return {}; }
}
function filterRows(rows, filters) {
  return rows.filter(row => filters.every(f => {
    const value = row.data?.[f.field];
    if (f.op === "==") return value === f.value;
    if (f.op === "!=") return value !== f.value;
    if (f.op === ">") return value > f.value;
    if (f.op === ">=") return value >= f.value;
    if (f.op === "<") return value < f.value;
    if (f.op === "<=") return value <= f.value;
    if (f.op === "array-contains") return Array.isArray(value) && value.includes(f.value);
    return false;
  }));
}
async function documents(request, env, url, collection, docId) {
  if (!env.DB) return json({ error: "Bind your D1 database as DB before using the API." }, 503);
  const admin = await requireAdmin(request, env);
  const publicRead = PUBLIC_COLLECTIONS.has(collection);
  const publicCreate = request.method === "POST" && !docId && (collection === "orders" || collection === "reviews");
  if ((request.method !== "GET" && !admin && !publicCreate) || (request.method === "GET" && !publicRead && !admin)) {
    return json({ error: "Authentication required." }, 401);
  }

  if (request.method === "GET") {
    if (docId) {
      const row = await env.DB.prepare("SELECT id, data, created_at, updated_at FROM documents WHERE collection=? AND id=?")
        .bind(collection, docId).first();
      if (!row) return json({ error: "Not found." }, 404);
      return json({ id: row.id, ...JSON.parse(row.data), createdAt: row.created_at, updatedAt: row.updated_at });
    }
    const filters = JSON.parse(url.searchParams.get("filters") || "[]");
    const order = JSON.parse(url.searchParams.get("order") || "null");
    const limit = Math.min(Number(url.searchParams.get("limit") || 500), 500);
    const result = await env.DB.prepare("SELECT id, data, created_at, updated_at FROM documents WHERE collection=? ORDER BY updated_at DESC LIMIT ?")
      .bind(collection, limit).all();
    let rows = result.results.map(r => ({ id: r.id, data: JSON.parse(r.data), createdAt: r.created_at, updatedAt: r.updated_at }));
    rows = filterRows(rows, filters);
    if (order?.field) rows.sort((a, b) => {
      const av = a.data?.[order.field], bv = b.data?.[order.field];
      return (av > bv ? 1 : av < bv ? -1 : 0) * (order.direction === "desc" ? -1 : 1);
    });
    return json(rows.map(r => ({ id: r.id, ...r.data, createdAt: r.createdAt, updatedAt: r.updatedAt })));
  }

  const payload = clean(await readBody(request));
  if (request.method === "POST" && !docId) {
    const newId = id(), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO documents (collection,id,data,created_at,updated_at) VALUES (?,?,?,?,?)")
      .bind(collection, newId, JSON.stringify(payload), now, now).run();
    return json({ id: newId, ...payload }, 201);
  }
  if (!docId) return json({ error: "Document id is required." }, 400);
  if (request.method === "PUT") {
    const now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO documents (collection,id,data,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at")
      .bind(collection, docId, JSON.stringify(payload), now, now).run();
    return json({ id: docId, ...payload });
  }
  if (request.method === "PATCH") {
    const current = await env.DB.prepare("SELECT data FROM documents WHERE collection=? AND id=?").bind(collection, docId).first();
    if (!current) return json({ error: "Not found." }, 404);
    const merged = { ...JSON.parse(current.data), ...payload };
    await env.DB.prepare("UPDATE documents SET data=?,updated_at=? WHERE collection=? AND id=?")
      .bind(JSON.stringify(merged), new Date().toISOString(), collection, docId).run();
    return json({ id: docId, ...merged });
  }
  if (request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM documents WHERE collection=? AND id=?").bind(collection, docId).run();
    return new Response(null, { status: 204 });
  }
  return json({ error: "Method not allowed." }, 405);
}
async function upload(request, env, url) {
  if (!env.BUCKET) return json({ error: "Bind your R2 bucket as BUCKET before uploading." }, 503);
  const admin = await requireAdmin(request, env);
  if (request.method === "GET") {
    const prefix = url.searchParams.get("prefix") || "";
    const listed = await env.BUCKET.list({ prefix, limit: 500 });
    return json(listed.objects.map(o => ({ name: o.key, size: o.size, uploaded: o.uploaded })));
  }
  if (!admin) return json({ error: "Authentication required." }, 401);
  if (request.method === "POST") {
    const form = await request.formData(), file = form.get("file"), key = String(form.get("key") || "");
    if (!(file instanceof File) || !key || key.includes("..")) return json({ error: "A file and safe key are required." }, 400);
    await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type || "application/octet-stream" } });
    return json({ key, url: "/media/" + encodeURIComponent(key) }, 201);
  }
  if (request.method === "DELETE") {
    const key = url.searchParams.get("key");
    if (!key) return json({ error: "key is required." }, 400);
    await env.BUCKET.delete(key);
    return new Response(null, { status: 204 });
  }
  return json({ error: "Method not allowed." }, 405);
}
async function auth(request, env, url) {
  if (!env.DB) return json({ error: "Bind your D1 database as DB before using authentication." }, 503);
  if (url.pathname === "/api/auth/me") {
    const user = await requireAdmin(request, env);
    return user ? json({ user }) : json({ user: null });
  }
  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    const token = cookie(request, "session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(token).run();
    return new Response(null, { status: 204, headers: { "set-cookie": sessionCookie("", 0) } });
  }
  if (url.pathname === "/api/auth/login" && request.method === "POST") {
    const { email, password } = await readBody(request);
    const user = await env.DB.prepare("SELECT * FROM admins WHERE email=? OR username=?").bind(email, email).first();
    if (!user || !(await passwordMatches(password || "", user.password_hash))) return json({ error: "Invalid login." }, 401);
    const token = id(), expires = new Date(Date.now() + 7 * 86400000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (id,admin_id,expires_at) VALUES (?,?,?)").bind(token, user.id, expires).run();
    return new Response(JSON.stringify({ user: { id: user.id, email: user.email, username: user.username, role: user.role } }), {
      headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, 604800) }
    });
  }
  if (url.pathname === "/api/setup" && request.method === "POST") {
    if (!env.SETUP_KEY || request.headers.get("x-setup-key") !== env.SETUP_KEY) return json({ error: "Invalid setup key." }, 403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM admins").first();
    if (count.total) return json({ error: "An admin already exists." }, 409);
    const { email, username, password } = await readBody(request);
    if (!email || !username || !password || password.length < 12) return json({ error: "Email, username, and a 12-character password are required." }, 400);
    const adminId = id();
    await env.DB.prepare("INSERT INTO admins (id,email,username,password_hash,role,created_at) VALUES (?,?,?,?,?,?)")
      .bind(adminId, email, username, await passwordHash(password), "admin", new Date().toISOString()).run();
    return json({ id: adminId, email, username }, 201);
  }
  return json({ error: "Not found." }, 404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/media/")) {
      if (!env.BUCKET) return new Response("R2 bucket binding BUCKET is missing.", { status: 503 });
      const key = decodeURIComponent(url.pathname.slice(7));
      const object = await env.BUCKET.get(key);
      return object ? new Response(object.body, { headers: object.httpMetadata?.contentType ? { "content-type": object.httpMetadata.contentType } : {} }) : new Response("Not found", { status: 404 });
    }
    if (url.pathname.startsWith("/api/auth") || url.pathname === "/api/setup") return auth(request, env, url);
    if (url.pathname === "/api/uploads") return upload(request, env, url);
    const parts = url.pathname.match(/^\/api\/data\/([^/]+)(?:\/([^/]+))?$/);
    if (parts) return documents(request, env, url, decodeURIComponent(parts[1]), parts[2] && decodeURIComponent(parts[2]));
    return env.ASSETS.fetch(request);
  }
};