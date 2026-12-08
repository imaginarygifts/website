const encoder = new TextEncoder();

/* DATABASE PERMISSIONS */

const PUBLIC_READ_COLLECTIONS = new Set([
  "products",
  "categories",
  "subcategories",
  "tags",
  "coupons",
  "homepageSections",
  "settings",
  "reviews",
  "counters"
]);

const ADMIN_COLLECTIONS = new Set([
  "products",
  "categories",
  "subcategories",
  "tags",
  "coupons",
  "orders",
  "homepageSections",
  "settings",
  "reviews",
  "counters"
]);

/* STORAGE PERMISSIONS */

const STORAGE_PUBLIC_PREFIXES = [
  "product-images/",
  "products/",
  "custom-images/",
  "reviews/customer-images/",
  "reviews/product-images/",
  "homepage/",
  "settings/"
];

const STORAGE_ADMIN_WRITE_PREFIXES = [
  "product-images/",
  "products/",
  "homepage/",
  "settings/"
];

const STORAGE_CUSTOMER_UPLOAD_PREFIXES = [
  "custom-images/",
  "reviews/customer-images/",
  "reviews/product-images/"
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function id() {
  return crypto.randomUUID();
}

function clean(value) {
  if (Array.isArray(value)) return value.map(clean);

  if (value && typeof value === "object") {
    if (value._serverTimestamp) return new Date().toISOString();

    return Object.fromEntries(
      Object.entries(value).map(([key, val]) => [key, clean(val)])
    );
  }

  return value;
}

function base64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

/* PASSWORD HASHING */

async function passwordHash(
  password,
  salt = crypto.getRandomValues(new Uint8Array(16))
) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    key,
    256
  );

  return base64(salt) + ":" + base64(bits);
}

async function passwordMatches(password, stored) {
  try {
    const [salt] = stored.split(":");
    if (!salt) return false;

    return (
      await passwordHash(password, fromBase64(salt))
    ) === stored;
  } catch {
    return false;
  }
}

/* SESSION HELPERS */

function cookie(request, name) {
  return (request.headers.get("cookie") || "")
    .split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(name + "="))
    ?.slice(name.length + 1);
}

function sessionCookie(value, maxAge = 0) {
  return (
    "session=" + value +
    "; Path=/" +
    "; HttpOnly" +
    "; Secure" +
    "; SameSite=Lax" +
    "; Max-Age=" + maxAge
  );
}

async function requireAdmin(request, env) {
  const token = cookie(request, "session");
  if (!token) return null;

  const row = await env.DB.prepare(`
    SELECT a.id, a.email, a.username, a.role
    FROM sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.id = ?
      AND s.expires_at > ?
  `)
    .bind(token, new Date().toISOString())
    .first();

  return row || null;
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

/* FILTER HELPERS */

function filterRows(rows, filters) {
  if (!Array.isArray(filters)) return rows;

  return rows.filter(row =>
    filters.every(filter => {
      const value = row.data?.[filter.field];

      if (filter.op === "==") return value === filter.value;
      if (filter.op === "!=") return value !== filter.value;
      if (filter.op === ">") return value > filter.value;
      if (filter.op === ">=") return value >= filter.value;
      if (filter.op === "<") return value < filter.value;
      if (filter.op === "<=") return value <= filter.value;

      if (filter.op === "array-contains") {
        return Array.isArray(value) && value.includes(filter.value);
      }

      return false;
    })
  );
}

function parseJsonParam(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function isValidReview(data) {
  return (
    typeof data.name === "string" &&
    data.name.trim().length > 0 &&
    data.name.length <= 100 &&
    Number.isInteger(data.rating) &&
    data.rating >= 1 &&
    data.rating <= 5 &&
    typeof data.review === "string" &&
    data.review.trim().length > 0 &&
    data.review.length <= 2000 &&
    data.approved === false &&
    data.published === false
  );
}

/* COUNTER HELPERS */

/*
 * Manual counter creation is admin-only.
 * The order API initializes its own counter at 1000.
 */

async function createCounter(env, docId, payload) {
  if (!Number.isInteger(payload.current) || payload.current < 1000) {
    return json({ error: "Invalid counter value." }, 400);
  }

  const now = new Date().toISOString();

  try {
    await env.DB.prepare(`
      INSERT INTO documents
        (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
      .bind(
        "counters",
        docId,
        JSON.stringify(payload),
        now,
        now
      )
      .run();

    return json({ id: docId, ...payload }, 201);
  } catch {
    return json({ error: "Counter already exists." }, 409);
  }
}

async function updateCounter(env, docId, payload, isPatch) {
  const currentRow = await env.DB.prepare(`
    SELECT data
    FROM documents
    WHERE collection = ? AND id = ?
  `)
    .bind("counters", docId)
    .first();

  if (!currentRow) {
    if (isPatch) {
      return json({ error: "Not found." }, 404);
    }

    return createCounter(env, docId, payload);
  }

  let previous;

  try {
    previous = JSON.parse(currentRow.data);
  } catch {
    return json({ error: "Invalid counter data." }, 500);
  }

  const merged = isPatch
    ? { ...previous, ...payload }
    : payload;

  if (
    !Number.isInteger(previous.current) ||
    !Number.isInteger(merged.current) ||
    merged.current !== previous.current + 1
  ) {
    return json({
      error: "Counter can only increase by exactly one."
    }, 403);
  }

  const result = await env.DB.prepare(`
    UPDATE documents
    SET data = ?, updated_at = ?
    WHERE collection = ?
      AND id = ?
      AND data = ?
  `)
    .bind(
      JSON.stringify(merged),
      new Date().toISOString(),
      "counters",
      docId,
      currentRow.data
    )
    .run();

  if (!result.meta?.changes) {
    return json({
      error: "Counter changed concurrently. Please retry."
    }, 409);
  }

  return json({ id: docId, ...merged });
}

/* SHARED ORDER CREATION API */

/*
 * All public orders must use this endpoint.
 *
 * It:
 * 1. Reads the current order counter.
 * 2. Reserves the next number using a conditional update.
 * 3. Saves the order in the same D1 batch.
 * 4. Retries if another request wins the counter update.
 *
 * Counter starts at 1000, so the first order is 1001.
 */

async function createOrder(request, env) {
  if (!env.DB) {
    return json({ error: "D1 database is not configured." }, 503);
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);

  if (contentLength > 100000) {
    return json({ error: "Order request is too large." }, 413);
  }

  const rawPayload = await readBody(request);

  if (
    !rawPayload ||
    typeof rawPayload !== "object" ||
    Array.isArray(rawPayload)
  ) {
    return json({ error: "Invalid order data." }, 400);
  }

  const payload = clean(rawPayload);

  const prefix =
    typeof payload.orderPrefix === "string" &&
    /^[A-Za-z0-9_-]{1,10}$/.test(payload.orderPrefix)
      ? payload.orderPrefix
      : "IG";

  const orderId = id();
  const now = new Date().toISOString();

  /*
   * Never trust an order number supplied by the browser.
   * The server always generates it.
   */

  const orderData = {
    ...payload,
    orderNumber: null,
    createdAt: now,
    updatedAt: now
  };

  delete orderData.id;
  delete orderData.orderId;

  for (let attempt = 0; attempt < 8; attempt++) {
    const counterRow = await env.DB.prepare(`
      SELECT data
      FROM documents
      WHERE collection = 'counters'
        AND id = 'orders'
    `).first();

    let current = 1000;

    if (counterRow) {
      try {
        const counterData = JSON.parse(counterRow.data);
        current = Number(counterData.current);

        if (!Number.isInteger(current) || current < 1000) {
          return json({ error: "Order counter data is invalid." }, 500);
        }
      } catch {
        return json({ error: "Unable to read order counter." }, 500);
      }
    }

    const nextNumber = current + 1;
    const orderNumber = `${prefix}-${nextNumber}`;
    const marker = id();

    const finalOrder = {
      ...orderData,
      orderNumber
    };

    const counterJson = JSON.stringify({ current: 1000 });
    const orderJson = JSON.stringify(finalOrder);

    try {
      const results = await env.DB.batch([
        /*
         * Create the initial counter if it does not exist.
         * INSERT OR IGNORE preserves an existing counter.
         */
        env.DB.prepare(`
          INSERT OR IGNORE INTO documents
            (collection, id, data, created_at, updated_at)
          VALUES ('counters', 'orders', ?, ?, ?)
        `).bind(counterJson, now, now),

        /*
         * Only one concurrent request can update the expected
         * current value. The marker identifies this request.
         */
        env.DB.prepare(`
          UPDATE documents
          SET
            data = json_set(data, '$.current', ?),
            updated_at = ?
          WHERE collection = 'counters'
            AND id = 'orders'
            AND CAST(json_extract(data, '$.current') AS INTEGER) = ?
        `).bind(nextNumber, marker, current),

        /*
         * Save the order only if this request successfully
         * updated the counter.
         */
        env.DB.prepare(`
          INSERT INTO documents
            (collection, id, data, created_at, updated_at)
          SELECT
            'orders', ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1
            FROM documents
            WHERE collection = 'counters'
              AND id = 'orders'
              AND updated_at = ?
              AND CAST(json_extract(data, '$.current') AS INTEGER) = ?
          )
        `).bind(
          orderId,
          orderJson,
          now,
          now,
          marker,
          nextNumber
        )
      ]);

      const counterUpdated = results[1]?.meta?.changes === 1;
      const orderSaved = results[2]?.meta?.changes === 1;

      if (counterUpdated && orderSaved) {
        return json({
          success: true,
          id: orderId,
          orderNumber,
          order: {
            ...finalOrder,
            id: orderId
          }
        }, 201);
      }
    } catch (error) {
      console.error("Order creation failed:", error);
      return json({ error: "Unable to save order. Please retry." }, 500);
    }
  }

  return json({
    error: "Order counter is busy. Please submit the order again."
  }, 409);
}

/* DATABASE API */

async function documents(request, env, url, collection, docId) {
  if (!env.DB) {
    return json({
      error: "Bind your D1 database as DB before using the API."
    }, 503);
  }

  const method = request.method;
  const admin = await requireAdmin(request, env);

  if (collection === "admins") {
    if (method !== "GET" || !docId) {
      return json({ error: "Collection access denied." }, 403);
    }

    if (!admin) {
      return json({ error: "Authentication required." }, 401);
    }

    if (admin.id !== docId) {
      return json({ error: "Not found." }, 404);
    }

    return json({
      id: admin.id,
      uid: admin.id,
      email: admin.email,
      username: admin.username,
      role: admin.role
    });
  }

  if (
    !ADMIN_COLLECTIONS.has(collection) &&
    collection !== "siteContent"
  ) {
    return json({ error: "Collection access denied." }, 403);
  }

  if (collection === "siteContent" && docId !== "general") {
    return json({ error: "Document access denied." }, 403);
  }

  const publicRead =
    PUBLIC_READ_COLLECTIONS.has(collection) ||
    (collection === "siteContent" && docId === "general");

  const publicReviewCreate =
    method === "POST" &&
    !docId &&
    collection === "reviews";

  if (method === "GET") {
    if (!publicRead && !admin) {
      return json({ error: "Authentication required." }, 401);
    }

    if (collection === "siteContent" && docId !== "general") {
      return json({ error: "Document access denied." }, 403);
    }

    if (docId) {
      const row = await env.DB.prepare(`
        SELECT id, data, created_at, updated_at
        FROM documents
        WHERE collection = ? AND id = ?
      `)
        .bind(collection, docId)
        .first();

      if (!row) return json({ error: "Not found." }, 404);

      let data;

      try {
        data = JSON.parse(row.data);
      } catch {
        return json({ error: "Invalid document data." }, 500);
      }

      if (
        collection === "reviews" &&
        !admin &&
        !(data.approved === true && data.published === true)
      ) {
        return json({ error: "Not found." }, 404);
      }

      return json({
        ...data,
        id: row.id,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      });
    }

    const filters = parseJsonParam(
      url.searchParams.get("filters"),
      []
    );

    const order = parseJsonParam(
      url.searchParams.get("order"),
      null
    );

    const requestedLimit = Number(
      url.searchParams.get("limit") || 500
    );

    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(requestedLimit, 500))
      : 500;

    const result = await env.DB.prepare(`
      SELECT id, data, created_at, updated_at
      FROM documents
      WHERE collection = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `)
      .bind(collection, limit)
      .all();

    let rows = result.results.map(row => ({
      id: row.id,
      data: JSON.parse(row.data),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));

    if (collection === "reviews" && !admin) {
      rows = rows.filter(row =>
        row.data.approved === true &&
        row.data.published === true
      );
    }

    rows = filterRows(rows, filters);

    if (order?.field) {
      rows.sort((a, b) => {
        const av = a.data?.[order.field];
        const bv = b.data?.[order.field];

        return (
          (av > bv ? 1 : av < bv ? -1 : 0) *
          (order.direction === "desc" ? -1 : 1)
        );
      });
    }

    return json(
      rows.map(row => ({
        ...row.data,
        id: row.id,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      }))
    );
  }

  const payload = clean(await readBody(request));

  /*
   * COUNTERS
   * Direct counter changes are admin-only.
   * Public order creation must use /api/orders/create.
   */

  if (collection === "counters") {
    if (!admin) {
      return json({
        error: "Counter changes require administrator access."
      }, 403);
    }

    if (method === "DELETE") {
      return json({ error: "Counter deletion is not allowed." }, 403);
    }

    if (method === "POST" && !docId) {
      return createCounter(env, id(), payload);
    }

    if (
      (method === "PUT" || method === "PATCH") &&
      docId
    ) {
      return updateCounter(
        env,
        docId,
        payload,
        method === "PATCH"
      );
    }

    return json({ error: "Counter operation not allowed." }, 403);
  }

  /*
   * PUBLIC REVIEW CREATION
   */

  if (publicReviewCreate && !admin) {
    if (!isValidReview(payload)) {
      return json({
        error: "Invalid review. Check name, rating, review text, approval and publication status."
      }, 400);
    }

    const newId = id();
    const now = new Date().toISOString();

    await env.DB.prepare(`
      INSERT INTO documents
        (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
      .bind(
        collection,
        newId,
        JSON.stringify(payload),
        now,
        now
      )
      .run();

    return json({ id: newId, ...payload }, 201);
  }

  /*
   * All other writes require an admin.
   * This includes orders through the generic data API.
   */

  if (!admin) {
    return json({ error: "Authentication required." }, 401);
  }

  if (method === "POST" && !docId) {
    const newId = id();
    const now = new Date().toISOString();

    await env.DB.prepare(`
      INSERT INTO documents
        (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
      .bind(
        collection,
        newId,
        JSON.stringify(payload),
        now,
        now
      )
      .run();

    return json({ id: newId, ...payload }, 201);
  }

  if (!docId) {
    return json({ error: "Document id is required." }, 400);
  }

  if (method === "PUT") {
    const now = new Date().toISOString();

    await env.DB.prepare(`
      INSERT INTO documents
        (collection, id, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(collection, id)
      DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `)
      .bind(
        collection,
        docId,
        JSON.stringify(payload),
        now,
        now
      )
      .run();

    return json({ id: docId, ...payload });
  }

  if (method === "PATCH") {
    const current = await env.DB.prepare(`
      SELECT data
      FROM documents
      WHERE collection = ? AND id = ?
    `)
      .bind(collection, docId)
      .first();

    if (!current) {
      return json({ error: "Not found." }, 404);
    }

    const merged = {
      ...JSON.parse(current.data),
      ...payload
    };

    await env.DB.prepare(`
      UPDATE documents
      SET data = ?, updated_at = ?
      WHERE collection = ? AND id = ?
    `)
      .bind(
        JSON.stringify(merged),
        new Date().toISOString(),
        collection,
        docId
      )
      .run();

    return json({ id: docId, ...merged });
  }

  if (method === "DELETE") {
    await env.DB.prepare(`
      DELETE FROM documents
      WHERE collection = ? AND id = ?
    `)
      .bind(collection, docId)
      .run();

    return new Response(null, { status: 204 });
  }

  return json({ error: "Method not allowed." }, 405);
}

/* STORAGE HELPERS */

function matchingStoragePrefix(key) {
  return STORAGE_PUBLIC_PREFIXES.find(prefix =>
    key.startsWith(prefix)
  );
}

function normalizeStoragePrefix(prefix) {
  if (!prefix) return "";

  return prefix.endsWith("/")
    ? prefix
    : prefix + "/";
}

function validStorageKey(key) {
  return (
    typeof key === "string" &&
    key.length > 0 &&
    !key.startsWith("/") &&
    !key.includes("..") &&
    !key.includes("\\") &&
    !key.includes("\0") &&
    Boolean(matchingStoragePrefix(key))
  );
}

function isCustomerUploadKey(key) {
  return STORAGE_CUSTOMER_UPLOAD_PREFIXES.some(prefix =>
    key.startsWith(prefix)
  );
}

function isAdminStorageWriteKey(key) {
  return STORAGE_ADMIN_WRITE_PREFIXES.some(prefix =>
    key.startsWith(prefix)
  );
}

function isReviewImageKey(key) {
  return (
    key.startsWith("reviews/customer-images/") ||
    key.startsWith("reviews/product-images/")
  );
}

function isPublicImageFile(file) {
  return (
    file.size < 5 * 1024 * 1024 &&
    /^image\/.+$/i.test(file.type || "")
  );
}

/* R2 STORAGE API */

async function upload(request, env, url) {
  if (!env.BUCKET) {
    return json({
      error: "Bind your R2 bucket as BUCKET before uploading."
    }, 503);
  }

  const admin = await requireAdmin(request, env);

  if (request.method === "GET") {
    const prefix = normalizeStoragePrefix(
      url.searchParams.get("prefix") || ""
    );

    if (
      !prefix ||
      !STORAGE_PUBLIC_PREFIXES.some(folder =>
        prefix.startsWith(folder)
      )
    ) {
      return json({ error: "Storage listing not allowed." }, 403);
    }

    const listed = await env.BUCKET.list({
      prefix,
      limit: 500
    });

    return json(
      listed.objects.map(object => ({
        name: object.key,
        size: object.size,
        uploaded: object.uploaded
      }))
    );
  }

  if (request.method === "POST") {
    const form = await request.formData();

    const file = form.get("file");
    const key = String(form.get("key") || "");

    if (!(file instanceof File) || !validStorageKey(key)) {
      return json({
        error: "A file and an allowed storage key are required."
      }, 400);
    }

    const customerUpload = isCustomerUploadKey(key);
    const adminWrite = isAdminStorageWriteKey(key);

    if (!admin && !customerUpload) {
      return json({ error: "Authentication required." }, 401);
    }

    if (!admin && isReviewImageKey(key)) {
      if (!isPublicImageFile(file)) {
        return json({
          error: "Review images must be images smaller than 5 MB."
        }, 400);
      }

      const existing = await env.BUCKET.head(key);

      if (existing) {
        return json({
          error: "Customers cannot replace an existing review image."
        }, 403);
      }
    }

    if (admin && !adminWrite && !customerUpload) {
      return json({ error: "Upload not allowed." }, 403);
    }

    await env.BUCKET.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type || "application/octet-stream"
      }
    });

    return json({
      key,
      url: "/media/" + key.split("/").map(encodeURIComponent).join("/")
    }, 201);
  }

  if (request.method === "DELETE") {
    const key = url.searchParams.get("key") || "";

    if (!validStorageKey(key)) {
      return json({ error: "Invalid storage key." }, 400);
    }

    const customerCustomImage = key.startsWith("custom-images/");
    const adminWrite = isAdminStorageWriteKey(key);

    if (!admin && !customerCustomImage) {
      return json({ error: "Authentication required." }, 401);
    }

    if (
      admin &&
      !adminWrite &&
      !customerCustomImage &&
      !isReviewImageKey(key)
    ) {
      return json({ error: "Delete not allowed." }, 403);
    }

    await env.BUCKET.delete(key);

    return new Response(null, { status: 204 });
  }

  return json({ error: "Method not allowed." }, 405);
}

/* AUTHENTICATION API */

async function auth(request, env, url) {
  if (!env.DB) {
    return json({
      error: "Bind your D1 database as DB before using authentication."
    }, 503);
  }

  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    const user = await requireAdmin(request, env);

    return user
      ? json({ user })
      : json({ user: null });
  }

  if (
    url.pathname === "/api/auth/logout" &&
    request.method === "POST"
  ) {
    const token = cookie(request, "session");

    if (token) {
      await env.DB.prepare(
        "DELETE FROM sessions WHERE id = ?"
      )
        .bind(token)
        .run();
    }

    return new Response(null, {
      status: 204,
      headers: {
        "set-cookie": sessionCookie("", 0)
      }
    });
  }

  if (
    url.pathname === "/api/auth/login" &&
    request.method === "POST"
  ) {
    const { email, password } = await readBody(request);

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return json({ error: "Email/username and password are required." }, 400);
    }

    const user = await env.DB.prepare(`
      SELECT *
      FROM admins
      WHERE email = ? OR username = ?
    `)
      .bind(email.trim(), email.trim())
      .first();

    if (
      !user ||
      !(await passwordMatches(password, user.password_hash))
    ) {
      return json({ error: "Invalid login." }, 401);
    }

    const token = id();

    const expires = new Date(
      Date.now() + 7 * 86400000
    ).toISOString();

    await env.DB.prepare(`
      INSERT INTO sessions (id, admin_id, expires_at)
      VALUES (?, ?, ?)
    `)
      .bind(token, user.id, expires)
      .run();

    return new Response(
      JSON.stringify({
        user: {
          id: user.id,
          email: user.email,
          username: user.username,
          role: user.role
        }
      }),
      {
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
          "set-cookie": sessionCookie(token, 604800)
        }
      }
    );
  }

  /* FIRST ADMIN SETUP */

  if (
    url.pathname === "/api/setup" &&
    request.method === "POST"
  ) {
    if (
      !env.SETUP_KEY ||
      request.headers.get("x-setup-key") !== env.SETUP_KEY
    ) {
      return json({ error: "Invalid setup key." }, 403);
    }

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM admins"
    ).first();

    if (count.total) {
      return json({ error: "An admin already exists." }, 409);
    }

    const { email, username, password } = await readBody(request);

    if (
      typeof email !== "string" ||
      typeof username !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !username.trim() ||
      password.length < 12
    ) {
      return json({
        error: "Email, username, and a 12-character password are required."
      }, 400);
    }

    const adminId = id();

    await env.DB.prepare(`
      INSERT INTO admins
        (id, email, username, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
      .bind(
        adminId,
        email.trim(),
        username.trim(),
        await passwordHash(password),
        "admin",
        new Date().toISOString()
      )
      .run();

    return json({
      id: adminId,
      email: email.trim(),
      username: username.trim()
    }, 201);
  }

  return json({ error: "Not found." }, 404);
}

/* MAIN WORKER */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    /* PUBLIC MEDIA */

    if (url.pathname.startsWith("/media/")) {
      if (!env.BUCKET) {
        return new Response(
          "R2 bucket binding BUCKET is missing.",
          { status: 503 }
        );
      }

      let key;

      try {
        key = decodeURIComponent(url.pathname.slice(7));
      } catch {
        return new Response("Invalid media path.", { status: 400 });
      }

      if (!validStorageKey(key)) {
        return new Response("Access denied.", { status: 403 });
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed.", { status: 405 });
      }

      const object = await env.BUCKET.get(key);

      if (!object) {
        return new Response("Not found.", { status: 404 });
      }

      const headers = new Headers({
        "cache-control": "public, max-age=3600",
        "x-content-type-options": "nosniff"
      });

      if (object.httpMetadata?.contentType) {
        headers.set(
          "content-type",
          object.httpMetadata.contentType
        );
      }

      if (object.httpMetadata?.cacheControl) {
        headers.set(
          "cache-control",
          object.httpMetadata.cacheControl
        );
      }

      if (request.method === "HEAD") {
        return new Response(null, { headers });
      }

      return new Response(object.body, { headers });
    }

    /* AUTHENTICATION */

    if (
      url.pathname.startsWith("/api/auth") ||
      url.pathname === "/api/setup"
    ) {
      return auth(request, env, url);
    }

    /* SHARED ORDER CREATION */

    if (url.pathname === "/api/orders/create") {
      return createOrder(request, env);
    }

    /* R2 UPLOADS */

    if (url.pathname === "/api/uploads") {
      return upload(request, env, url);
    }

    /* DATABASE DOCUMENTS */

    const parts = url.pathname.match(
      /^\/api\/data\/([^/]+)(?:\/([^/]+))?$/
    );

    if (parts) {
      let collection;
      let docId;

      try {
        collection = decodeURIComponent(parts[1]);
        docId = parts[2]
          ? decodeURIComponent(parts[2])
          : undefined;
      } catch {
        return json({ error: "Invalid API path." }, 400);
      }

      return documents(
        request,
        env,
        url,
        collection,
        docId
      );
    }

    return env.ASSETS.fetch(request);
  }
};