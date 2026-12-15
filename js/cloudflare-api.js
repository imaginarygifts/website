
const API = "/api";

export const db = {};
export const storage = {};
export const auth = {
  currentUser: null,
  signOut: () => signOut()
};

function normalizeUser(user) {
  if (!user) return null;
  const resolvedId = user.uid || user.id || "";
  return {
    ...user,
    id: user.id || resolvedId,
    uid: resolvedId
  };
}

/* ==========================================
   API REQUEST
========================================== */

async function request(path, options = {}) {
  const {
    headers: customHeaders = {},
    ...fetchOptions
  } = options;

  const isFormData = fetchOptions.body instanceof FormData;

  const headers = {
    "x-requested-with": "XMLHttpRequest",
    ...(isFormData ? {} : { "content-type": "application/json" }),
    ...customHeaders
  };

  const response = await fetch(API + path, {
    ...fetchOptions,
    credentials: "same-origin",
    headers
  });

  if (response.status === 204) {
    return null;
  }

  const responseBody = await response.json().catch(() => ({}));

  if (!response.ok) {
    const err = new Error(
      responseBody.error || "Request failed."
    );
    err.status = response.status;
    throw err;
  }

  return responseBody;
}

/* ==========================================
   SNAPSHOT
========================================== */

function snapshot(row) {
  return {
    id: row.id,

    exists: () => Boolean(row),

    data: () => {
      if (!row) return undefined;

      const copy = { ...row };
      delete copy.id;

      return copy;
    }
  };
}

/* ==========================================
   TIMESTAMP AND DATA HELPERS
========================================== */

function valueOf(value) {
  if (
    value &&
    typeof value === "object" &&
    value._serverTimestamp
  ) {
    return new Date().toISOString();
  }

  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }

  if (Array.isArray(value)) {
    return value.map(valueOf);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, val]) => [
        key,
        valueOf(val)
      ])
    );
  }

  return value;
}

function body(data) {
  return JSON.stringify(valueOf(data || {}));
}

/* ==========================================
   DATABASE REFERENCES
========================================== */

export function collection(_db, name) {
  return {
    kind: "collection",
    name,
    filters: [],
    order: null,
    take: null
  };
}

export function doc(a, b, c) {
  if (typeof c === "undefined") {
    return {
      kind: "doc",
      collection: a.name,
      id: b
    };
  }

  return {
    kind: "doc",
    collection: b,
    id: c
  };
}

/* ==========================================
   QUERIES
========================================== */

export function query(source, ...constraints) {
  const next = {
    ...source,
    filters: [...(source.filters || [])]
  };

  for (const constraint of constraints) {
    if (constraint.type === "where") {
      next.filters.push(constraint);
    }

    if (constraint.type === "order") {
      next.order = constraint;
    }

    if (constraint.type === "limit") {
      next.take = constraint.value;
    }
  }

  return next;
}

export function where(field, op, value) {
  return {
    type: "where",
    field,
    op,
    value
  };
}

export function orderBy(field, direction = "asc") {
  return {
    type: "order",
    field,
    direction
  };
}

export function limit(value) {
  return {
    type: "limit",
    value
  };
}

/* ==========================================
   GET COLLECTION DOCUMENTS
========================================== */

export async function getDocs(source) {
  const params = new URLSearchParams();

  if (source.filters?.length) {
    params.set(
      "filters",
      JSON.stringify(
        source.filters.map(({ field, op, value }) => ({
          field,
          op,
          value: valueOf(value)
        }))
      )
    );
  }

  if (source.order) {
    params.set("order", JSON.stringify(source.order));
  }

  if (source.take) {
    params.set("limit", source.take);
  }

  const path =
    "/data/" +
    encodeURIComponent(source.name) +
    (params.size ? "?" + params.toString() : "");

  const rows = await request(path);

  return {
    empty: !rows.length,
    size: rows.length,
    docs: rows.map(snapshot),

    forEach(callback) {
      this.docs.forEach(callback);
    }
  };
}

/* ==========================================
   GET SINGLE DOCUMENT
========================================== */

export async function getDoc(reference) {
  if (reference?.collection === "admins") {
    let currentUser = normalizeUser(auth.currentUser);

    if (!currentUser) {
      try {
        const me = await request("/auth/me");
        currentUser = normalizeUser(me?.user || null);
        auth.currentUser = currentUser;
      } catch {
        currentUser = null;
      }
    }

    const targetId = reference.id;
    const matchesCurrent =
      Boolean(currentUser) &&
      (!targetId ||
        targetId === "undefined" ||
        currentUser.id === targetId ||
        currentUser.uid === targetId);

    if (matchesCurrent) {
      return snapshot({
        id: currentUser.id || currentUser.uid,
        email: currentUser.email || "",
        username: currentUser.username || "",
        role: currentUser.role || "admin"
      });
    }

    return {
      id: reference.id,
      exists: () => false,
      data: () => undefined
    };
  }

  try {
    const row = await request(
      "/data/" +
      encodeURIComponent(reference.collection) +
      "/" +
      encodeURIComponent(reference.id)
    );

    return snapshot(row);

  } catch (error) {
    if (error.message === "Not found.") {
      return {
        id: reference.id,
        exists: () => false,
        data: () => undefined
      };
    }

    throw error;
  }
}

/* ==========================================
   ADD DOCUMENT
========================================== */

export async function addDoc(source, data) {
  const row = await request(
    "/data/" + encodeURIComponent(source.name),
    {
      method: "POST",
      body: body(data)
    }
  );

  return {
    id: row.id
  };
}

/* ==========================================
   SET DOCUMENT
   FIXED: SUPPORTS MERGE AND NEW DOCUMENTS
========================================== */

export async function setDoc(reference, data, options = {}) {
  let finalData = valueOf(data || {});

  if (options.merge) {
    const existing = await getDoc(reference);

    if (existing.exists()) {
      finalData = {
        ...existing.data(),
        ...finalData
      };
    }
  }

  return request(
    "/data/" +
    encodeURIComponent(reference.collection) +
    "/" +
    encodeURIComponent(reference.id),
    {
      method: "PUT",
      body: body(finalData)
    }
  );
}

/* ==========================================
   UPDATE DOCUMENT
========================================== */

export async function updateDoc(reference, data) {
  return request(
    "/data/" +
    encodeURIComponent(reference.collection) +
    "/" +
    encodeURIComponent(reference.id),
    {
      method: "PATCH",
      body: body(data)
    }
  );
}

/* ==========================================
   DELETE DOCUMENT
========================================== */

export async function deleteDoc(reference) {
  return request(
    "/data/" +
    encodeURIComponent(reference.collection) +
    "/" +
    encodeURIComponent(reference.id),
    {
      method: "DELETE"
    }
  );
}

/* ==========================================
   SERVER TIMESTAMP
========================================== */

export function serverTimestamp() {
  return {
    _serverTimestamp: true
  };
}

/* ==========================================
   TIMESTAMP CLASS
========================================== */

export class Timestamp {
  constructor(seconds, nanoseconds = 0) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }

  toDate() {
    return new Date(
      this.seconds * 1000 +
      Math.floor(this.nanoseconds / 1000000)
    );
  }

  toMillis() {
    return this.toDate().getTime();
  }

  static now() {
    return Timestamp.fromDate(new Date());
  }

  static fromDate(date) {
    return new Timestamp(
      Math.floor(date.getTime() / 1000),
      (date.getTime() % 1000) * 1000000
    );
  }
}

/* ==========================================
   SNAPSHOT LISTENER
   ONE-TIME FETCH, NOT REALTIME
========================================== */

export async function onSnapshot(source, callback, error) {
  try {
    const result =
      source.kind === "doc"
        ? await getDoc(source)
        : await getDocs(source);

    callback(result);

  } catch (e) {
    if (error) {
      error(e);
    } else {
      console.error("Snapshot error:", e);
    }
  }

  return () => {};
}

/* ==========================================
   TRANSACTION COMPATIBILITY
   NOT AN ATOMIC D1 TRANSACTION
========================================== */

export async function runTransaction(_db, callback) {
  const transaction = {
    get: getDoc,
    set: setDoc,
    update: updateDoc,
    delete: deleteDoc
  };

  return callback(transaction);
}

/* ==========================================
   STORAGE REFERENCES
========================================== */

export function ref(_storage, path, meta = null) {
  const clean = String(path || "").replace(/^\/+/, "").replace(/\/{2,}/g, "/");
  const trimmed = clean.replace(/\/+$/, "");
  const parts = trimmed.split("/").filter(Boolean);
  const name = parts.length ? parts[parts.length - 1] : "";

  const obj = {
    path: clean,
    fullPath: clean,
    name
  };

  if (meta && typeof meta === "object") {
    if (meta.size !== undefined) obj.size = Number(meta.size || 0);
    if (meta.uploaded !== undefined) obj.timeCreated = meta.uploaded;
    else if (meta.timeCreated !== undefined) obj.timeCreated = meta.timeCreated;
  }

  return obj;
}

/* ==========================================
   UPLOAD FILE TO R2
========================================== */

export async function uploadBytes(reference, file) {
  const form = new FormData();
  const key = String(reference?.fullPath || reference?.path || "").replace(/^\/+/, "");

  form.append("key", key);

  if (key.startsWith("reviews/")) {
    form.append("public", "true");
  }

  const fallbackName = key.split("/").filter(Boolean).pop() || "file";
  if (file instanceof File) {
    form.append("file", file, file.name || fallbackName);
  } else {
    form.append("file", file, fallbackName);
  }

  const row = await request("/uploads", {
    method: "POST",
    body: form
  });

  return {
    ref: reference,
    metadata: {
      fullPath: row.key
    }
  };
}

/* ==========================================
   GET DOWNLOAD URL
========================================== */

export async function getDownloadURL(reference) {
  const key = String(reference?.fullPath || reference?.path || "").replace(/^\/+/, "");
  return (
    "/media/" +
    key
      .split("/")
      .map(encodeURIComponent)
      .join("/")
  );
}

/* ==========================================
   DELETE R2 OBJECT
========================================== */

export async function deleteObject(reference) {
  const key = String(reference?.fullPath || reference?.path || "").replace(/^\/+/, "");
  return request(
    "/uploads?key=" + encodeURIComponent(key),
    {
      method: "DELETE"
    }
  );
}

/* ==========================================
   LIST R2 OBJECTS (HIERARCHICAL FOLDERS + FILES)
========================================== */

export async function listAll(reference) {
  const rawBase = String(reference?.fullPath || reference?.path || "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  const prefixWithSlash = rawBase ? rawBase + "/" : "";

  const rows = await request(
    "/uploads?prefix=" +
    encodeURIComponent(prefixWithSlash)
  );

  const items = [];
  const folderMap = new Map();

  for (const row of Array.isArray(rows) ? rows : []) {
    const key = String(row?.name || "").replace(/^\/+/, "");
    if (!key) continue;

    let relative = key;
    if (prefixWithSlash && key.startsWith(prefixWithSlash)) {
      relative = key.slice(prefixWithSlash.length);
    }
    if (!relative) continue;

    const slashIndex = relative.indexOf("/");
    if (slashIndex !== -1) {
      const folderName = relative.slice(0, slashIndex);
      if (folderName && !folderMap.has(folderName)) {
        folderMap.set(folderName, ref(storage, prefixWithSlash + folderName));
      }
    } else {
      items.push(ref(storage, key, row));
    }
  }

  return {
    items,
    prefixes: Array.from(folderMap.values())
  };
}

/* ==========================================
   LIST ALL R2 OBJECTS RECURSIVELY (FLAT)
========================================== */

export async function listAllRecursive(reference) {
  const rawBase = String(reference?.fullPath || reference?.path || "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  const prefixWithSlash = rawBase ? rawBase + "/" : "";

  const rows = await request(
    "/uploads?prefix=" +
    encodeURIComponent(prefixWithSlash)
  );

  return (Array.isArray(rows) ? rows : [])
    .filter(row => row && row.name)
    .map(row => ref(storage, row.name, row));
}

/* ==========================================
   GET R2 FILE METADATA
========================================== */

export async function getMetadata(reference) {
  const path = String(reference?.fullPath || reference?.path || "").replace(/^\/+/, "");

  if (reference && reference.timeCreated !== undefined && reference.size !== undefined) {
    return {
      fullPath: path,
      size: Number(reference.size || 0),
      timeCreated: reference.timeCreated
    };
  }

  const lastSlash = path.lastIndexOf("/");

  const parentFolder =
    lastSlash >= 0
      ? path.substring(0, lastSlash + 1)
      : path;

  const rows = await request(
    "/uploads?prefix=" +
    encodeURIComponent(parentFolder)
  );

  const found = rows.find(item => item.name === path);

  if (!found) {
    throw new Error("Not found.");
  }

  return {
    fullPath: found.name,
    size: found.size,
    timeCreated: found.uploaded
  };
}

/* ==========================================
   AUTHENTICATION
========================================== */

export function getAuth() {
  return auth;
}

/* ==========================================
   ADMIN LOGIN
========================================== */

export async function signInWithEmailAndPassword(
  _auth,
  email,
  password
) {
  const cleanedIdentifier = String(email || "").trim();
  let result;

  try {
    result = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: cleanedIdentifier,
        password
      })
    });
  } catch (err) {
    const lowerIdentifier = cleanedIdentifier.toLowerCase();
    if (err?.status === 401 && lowerIdentifier && lowerIdentifier !== cleanedIdentifier) {
      result = await request("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: lowerIdentifier,
          password
        })
      });
    } else {
      throw err;
    }
  }

  const normalizedUser = normalizeUser(result.user);
  auth.currentUser = normalizedUser;

  return {
    user: normalizedUser
  };
}

/* ==========================================
   ADMIN LOGOUT
========================================== */

export async function signOut() {
  try {
    await request("/auth/logout", {
      method: "POST"
    });
  } finally {
    auth.currentUser = null;
  }
}

/* ==========================================
   AUTH STATE
========================================== */

export async function onAuthStateChanged(_auth, callback) {
  try {
    const result = await request("/auth/me");
    const normalizedUser = normalizeUser(result?.user || null);
    auth.currentUser = normalizedUser;
    callback(normalizedUser);
  } catch (error) {
    console.warn("Auth state check failed:", error);
    auth.currentUser = null;
    callback(null);
  }

  return () => {};
}

/* ==========================================
   EMAIL AUTH PROVIDER
========================================== */

export const EmailAuthProvider = {
  credential(email, password) {
    return {
      email,
      password
    };
  }
};

/* ==========================================
   REAUTHENTICATION
========================================== */

export async function reauthenticateWithCredential(
  _user,
  credential
) {
  return signInWithEmailAndPassword(
    auth,
    credential.email,
    credential.password
  );
}

/* ==========================================
   PASSWORD UPDATE
========================================== */

export async function changePassword(currentPassword, newPassword) {
  return request("/auth/change-password", {
    method: "POST",
    body: JSON.stringify({
      currentPassword,
      newPassword
    })
  });
}

export async function updatePassword(_user, newPassword, currentPassword = "") {
  return changePassword(currentPassword, newPassword);
}

/* ==========================================
   ADMIN WEB NOTIFICATIONS
========================================== */

export async function sendAdminNotification(payload) {
  return request("/admin/notifications/send", {
    method: "POST",
    body: JSON.stringify(payload || {})
  });
}

/* ==========================================
   AUTH TOKEN COMPATIBILITY
========================================== */

export async function getToken() {
  return null;
}
