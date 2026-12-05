const API = "/api";
export const db = {};
export const storage = {};
export const auth = { currentUser: null };

async function request(path, options = {}) {
  const response = await fetch(API + path, {
    credentials: "same-origin",
    headers: { ...(options.body instanceof FormData ? {} : { "content-type": "application/json" }), ...(options.headers || {}) },
    ...options
  });
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}
function snapshot(row) {
  return {
    id: row.id,
    exists: () => Boolean(row),
    data: () => {
      const copy = { ...row };
      delete copy.id;
      return copy;
    }
  };
}
function valueOf(value) {
  if (value && typeof value === "object" && value._serverTimestamp) return new Date().toISOString();
  if (value instanceof Timestamp) return value.toDate().toISOString();
  return value;
}
function body(data) {
  return JSON.stringify(Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, valueOf(v)])));
}
export function collection(_db, name) { return { kind: "collection", name, filters: [], order: null, take: null }; }
export function doc(a, b, c) {
  if (typeof c === "undefined") return { kind: "doc", collection: a.name, id: b };
  return { kind: "doc", collection: b, id: c };
}
export function query(source, ...constraints) {
  const next = { ...source, filters: [...(source.filters || [])] };
  for (const constraint of constraints) {
    if (constraint.type === "where") next.filters.push(constraint);
    if (constraint.type === "order") next.order = constraint;
    if (constraint.type === "limit") next.take = constraint.value;
  }
  return next;
}
export function where(field, op, value) { return { type: "where", field, op, value }; }
export function orderBy(field, direction = "asc") { return { type: "order", field, direction }; }
export function limit(value) { return { type: "limit", value }; }
export async function getDocs(source) {
  const params = new URLSearchParams();
  if (source.filters?.length) params.set("filters", JSON.stringify(source.filters.map(({ field, op, value }) => ({ field, op, value: valueOf(value) }))));
  if (source.order) params.set("order", JSON.stringify(source.order));
  if (source.take) params.set("limit", source.take);
  const rows = await request("/data/" + encodeURIComponent(source.name) + (params.size ? "?" + params : ""));
  return { empty: !rows.length, size: rows.length, docs: rows.map(snapshot), forEach(callback) { this.docs.forEach(callback); } };
}
export async function getDoc(reference) {
  try { return snapshot(await request("/data/" + encodeURIComponent(reference.collection) + "/" + encodeURIComponent(reference.id))); }
  catch (error) { if (error.message === "Not found.") return { id: reference.id, exists: () => false, data: () => undefined }; throw error; }
}
export async function addDoc(source, data) {
  const row = await request("/data/" + encodeURIComponent(source.name), { method: "POST", body: body(data) });
  return { id: row.id };
}
export async function setDoc(reference, data, options = {}) {
  if (options.merge) return updateDoc(reference, data);
  await request("/data/" + encodeURIComponent(reference.collection) + "/" + encodeURIComponent(reference.id), { method: "PUT", body: body(data) });
}
export async function updateDoc(reference, data) {
  await request("/data/" + encodeURIComponent(reference.collection) + "/" + encodeURIComponent(reference.id), { method: "PATCH", body: body(data) });
}
export async function deleteDoc(reference) {
  await request("/data/" + encodeURIComponent(reference.collection) + "/" + encodeURIComponent(reference.id), { method: "DELETE" });
}
export function serverTimestamp() { return { _serverTimestamp: true }; }
export class Timestamp {
  constructor(seconds, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
  toDate() { return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1000000)); }
  toMillis() { return this.toDate().getTime(); }
  static now() { return Timestamp.fromDate(new Date()); }
  static fromDate(date) { return new Timestamp(Math.floor(date.getTime() / 1000), (date.getTime() % 1000) * 1000000); }
}
export async function onSnapshot(source, callback, error) {
  try { callback(source.kind === "doc" ? await getDoc(source) : await getDocs(source)); } catch (e) { if (error) error(e); }
  return () => {};
}
export async function runTransaction(_db, callback) {
  const transaction = { get: getDoc, set: setDoc, update: updateDoc, delete: deleteDoc };
  return callback(transaction);
}
export function ref(_storage, path) { return { path: String(path).replace(/^\/+/, "") }; }
export async function uploadBytes(reference, file) {
  const form = new FormData();
  form.append("key", reference.path);
  if (reference.path.startsWith("reviews/")) form.append("public", "true");
  form.append("file", file);
  const row = await request("/uploads", { method: "POST", body: form });
  return { ref: reference, metadata: { fullPath: row.key } };
}
export async function getDownloadURL(reference) { return "/media/" + reference.path.split("/").map(encodeURIComponent).join("/"); }
export async function deleteObject(reference) { await request("/uploads?key=" + encodeURIComponent(reference.path), { method: "DELETE" }); }
export async function listAll(reference) {
  const rows = await request("/uploads?prefix=" + encodeURIComponent(reference.path));
  return { items: rows.map(x => ref(storage, x.name)), prefixes: [] };
}
export async function getMetadata(reference) {
  const rows = await request("/uploads?prefix=" + encodeURIComponent(reference.path));
  const found = rows.find(x => x.name === reference.path);
  if (!found) throw new Error("Not found.");
  return { fullPath: found.name, size: found.size, timeCreated: found.uploaded };
}
export function getAuth() { return auth; }
export async function signInWithEmailAndPassword(_auth, email, password) {
  const result = await request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  auth.currentUser = result.user;
  return { user: result.user };
}
export async function signOut() { await request("/auth/logout", { method: "POST" }); auth.currentUser = null; }
export async function onAuthStateChanged(_auth, callback) {
  const result = await request("/auth/me");
  auth.currentUser = result.user;
  callback(result.user);
  return () => {};
}
export const EmailAuthProvider = { credential(email, password) { return { email, password }; } };
export async function reauthenticateWithCredential(_user, credential) { return signInWithEmailAndPassword(auth, credential.email, credential.password); }
export async function updatePassword() { throw new Error("Password changes are managed through the Cloudflare admin API."); }
export async function getToken() { return null; }