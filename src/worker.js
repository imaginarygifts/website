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
  "counters",
  "productAnalytics",
  "notifications"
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
  "counters",
  "productAnalytics",
  "customerSessions",
  "notifications"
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
        try {
          await recordOrderAnalytics(env, finalOrder);
        } catch (analyticsError) {
          console.warn("Order analytics update skipped:", analyticsError);
        }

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

  /* CHANGE ADMIN PASSWORD */

  if (
    url.pathname === "/api/auth/change-password" &&
    request.method === "POST"
  ) {
    const originHeader = request.headers.get("origin");
    const requestedWith = request.headers.get("x-requested-with");
    if (originHeader && requestedWith !== "XMLHttpRequest") {
      let originHost = "";
      try {
        originHost = new URL(originHeader).host;
      } catch {
        originHost = "";
      }
      const expectedHost = request.headers.get("x-forwarded-host") || url.host;
      if (!originHost || originHost !== expectedHost) {
        return json({ error: "Forbidden." }, 403);
      }
    }

    const admin = await requireAdmin(request, env);
    if (!admin) {
      return json({ error: "Unauthorized." }, 401);
    }

    const { currentPassword, newPassword } = await readBody(request);

    if (
      typeof currentPassword !== "string" ||
      !currentPassword
    ) {
      return json({ error: "Current password is required." }, 400);
    }

    if (
      typeof newPassword !== "string" ||
      !newPassword
    ) {
      return json({ error: "New password is required." }, 400);
    }

    const user = await env.DB.prepare(`
      SELECT id, password_hash
      FROM admins
      WHERE id = ?
    `)
      .bind(admin.id)
      .first();

    if (!user || !(await passwordMatches(currentPassword, user.password_hash))) {
      return json({ error: "Current password is incorrect." }, 401);
    }

    const nextHash = await passwordHash(newPassword);

    await env.DB.prepare(`
      UPDATE admins
      SET password_hash = ?
      WHERE id = ?
    `)
      .bind(nextHash, admin.id)
      .run();

    // Revoke other active sessions while keeping the current session signed in
    const currentToken = cookie(request, "session");
    if (currentToken) {
      await env.DB.prepare(`
        DELETE FROM sessions
        WHERE admin_id = ?
          AND id != ?
      `)
        .bind(admin.id, currentToken)
        .run();
    }

    return json({ ok: true });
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
      !password
    ) {
      return json({
        error: "Email, username, and password are required."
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

    /* ANALYTICS & CUSTOMER TRACKING */

    if (url.pathname === "/api/analytics/event") {
      return handleAnalyticsEvent(request, env);
    }

    /* WEB PUSH NOTIFICATIONS */

    if (
      url.pathname === "/api/notifications/subscribe" ||
      url.pathname === "/api/notifications/poll" ||
      url.pathname === "/api/admin/notifications/send"
    ) {
      return handleNotifications(request, env, url);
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

/* ============================================================================
   ANALYTICS, CUSTOMER SESSIONS & WEB PUSH NOTIFICATIONS
============================================================================ */

function safeId(value, maxLen = 80) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return "";
  return trimmed.replace(/[^a-zA-Z0-9._:-]/g, "");
}

function safeText(value, maxLen = 200) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function isSafeHttpOrRelativeUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function upsertDoc(env, collectionName, docId, updater) {
  const existingRow = await env.DB.prepare(`
    SELECT data, created_at
    FROM documents
    WHERE collection = ? AND id = ?
  `)
    .bind(collectionName, docId)
    .first();

  let current = {};
  if (existingRow?.data) {
    try {
      current = JSON.parse(existingRow.data) || {};
    } catch {
      current = {};
    }
  }

  const next = updater(current);
  const now = new Date().toISOString();

  await env.DB.prepare(`
    INSERT INTO documents (collection, id, data, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(collection, id)
    DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at
  `)
    .bind(
      collectionName,
      docId,
      JSON.stringify(next),
      existingRow?.created_at || now,
      now
    )
    .run();

  return next;
}

function sanitizeCartItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.slice(0, 30).map(item => ({
    productId: safeId(String(item?.productId || item?.id || ""), 80),
    name: safeText(String(item?.name || item?.productName || "Product"), 140),
    price: Math.max(0, Number(item?.price || item?.salePrice || 0) || 0),
    quantity: Math.max(1, Math.min(99, Number(item?.quantity || 1) || 1)),
    image: isSafeHttpOrRelativeUrl(String(item?.image || "")) ? String(item.image).trim().slice(0, 500) : ""
  }));
}

async function recordOrderAnalytics(env, order) {
  const items = [];
  if (Array.isArray(order?.items) && order.items.length > 0) {
    for (const item of order.items) {
      const pid = safeId(String(item?.productId || item?.id || ""), 80);
      if (pid) {
        items.push({
          productId: pid,
          qty: Math.max(1, Number(item?.quantity || 1) || 1)
        });
      }
    }
  } else {
    const pid = safeId(String(order?.productId || order?.product?.id || ""), 80);
    if (pid) {
      items.push({
        productId: pid,
        qty: Math.max(1, Number(order?.quantity || 1) || 1)
      });
    }
  }

  for (const item of items) {
    await upsertDoc(env, "productAnalytics", item.productId, current => ({
      productId: item.productId,
      clicks: Number(current.clicks || 0),
      buys: Number(current.buys || 0) + item.qty,
      shares: Number(current.shares || 0),
      visits: Number(current.visits || 0),
      totalTimeMs: Number(current.totalTimeMs || 0),
      lastEventAt: Date.now()
    }));
  }

  const visitorId = safeId(String(order?.visitorId || ""), 80);
  if (visitorId) {
    const amount = Number(order?.finalAmount ?? order?.pricing?.finalAmount ?? order?.price ?? 0) || 0;
    const customerName = safeText(String(order?.customer?.name || order?.customerName || ""), 120);
    const customerPhone = safeText(String(order?.customer?.phone || order?.phone || ""), 30);

    await upsertDoc(env, "customerSessions", visitorId, current => ({
      ...current,
      visitorId,
      name: customerName || current.name || "",
      phone: customerPhone || current.phone || "",
      hasPurchased: true,
      abandonedCart: false,
      cartItems: [],
      cartValue: 0,
      ordersCount: Number(current.ordersCount || 0) + 1,
      totalSpent: Number(current.totalSpent || 0) + amount,
      lastPurchaseAt: Date.now(),
      lastSeenAt: Date.now()
    }));
  }
}

async function handleAnalyticsEvent(request, env) {
  if (!env.DB) {
    return json({ error: "Database unavailable." }, 503);
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const body = await readBody(request);
  const eventType = safeText(String(body.eventType || body.type || ""), 40);
  const productId = safeId(String(body.productId || ""), 80);
  const visitorId = safeId(String(body.visitorId || ""), 80);
  const nowMs = Date.now();

  const allowedTypes = new Set([
    "product_click",
    "product_share",
    "product_buy",
    "product_time",
    "session_heartbeat",
    "cart_update",
    "customer_identify"
  ]);

  if (!allowedTypes.has(eventType)) {
    return json({ error: "Invalid event type." }, 400);
  }

  if (
    productId &&
    (eventType === "product_click" ||
      eventType === "product_share" ||
      eventType === "product_buy" ||
      eventType === "product_time")
  ) {
    const durationMs = Math.max(0, Math.min(600000, Number(body.durationMs || 0) || 0));
    const quantity = Math.max(1, Math.min(99, Number(body.quantity || 1) || 1));

    await upsertDoc(env, "productAnalytics", productId, current => {
      const next = {
        productId,
        clicks: Number(current.clicks || 0),
        buys: Number(current.buys || 0),
        shares: Number(current.shares || 0),
        visits: Number(current.visits || 0),
        totalTimeMs: Number(current.totalTimeMs || 0),
        lastEventAt: nowMs
      };

      if (eventType === "product_click") {
        next.clicks += 1;
        next.visits += 1;
      } else if (eventType === "product_share") {
        next.shares += 1;
      } else if (eventType === "product_buy") {
        next.buys += quantity;
      } else if (eventType === "product_time") {
        next.totalTimeMs += durationMs;
        if (next.visits === 0 && durationMs > 0) next.visits = 1;
      }

      return next;
    });
  }

  if (visitorId) {
    const durationSec = Math.max(0, Math.min(300, Math.round(Number(body.durationSec || 0) || 0)));
    const page = safeText(String(body.page || ""), 160);
    const deviceType = safeText(String(body.deviceType || ""), 30);
    const hasCartPayload = Array.isArray(body.cartItems);
    const cartItems = hasCartPayload ? sanitizeCartItems(body.cartItems) : null;
    const cartValue = hasCartPayload
      ? cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
      : null;

    await upsertDoc(env, "customerSessions", visitorId, current => {
      const viewed = Array.isArray(current.viewedProducts) ? [...current.viewedProducts] : [];
      if (productId && eventType === "product_click" && !viewed.includes(productId)) {
        viewed.unshift(productId);
      }

      const nextCartItems = cartItems !== null ? cartItems : (Array.isArray(current.cartItems) ? current.cartItems : []);
      const nextCartValue = cartValue !== null ? cartValue : Number(current.cartValue || 0);
      const nextHasPurchased = eventType === "product_buy" ? true : Boolean(current.hasPurchased);
      const nextAbandoned = nextCartItems.length > 0 && eventType !== "product_buy";

      const customerName = safeText(String(body.customerName || ""), 120);
      const customerPhone = safeText(String(body.customerPhone || ""), 30);
      const customerEmail = safeText(String(body.customerEmail || ""), 140);

      const isNewSession = Boolean(body.newSession);

      return {
        visitorId,
        name: customerName || current.name || "",
        phone: customerPhone || current.phone || "",
        email: customerEmail || current.email || "",
        firstSeenAt: current.firstSeenAt || nowMs,
        lastSeenAt: nowMs,
        visitCount: Number(current.visitCount || 0) + (isNewSession ? 1 : current.visitCount ? 0 : 1),
        totalTimeSec: Number(current.totalTimeSec || 0) + durationSec,
        lastPage: page || current.lastPage || "/",
        deviceType: deviceType || current.deviceType || "Desktop",
        viewedProducts: viewed.slice(0, 40),
        cartItems: eventType === "product_buy" ? [] : nextCartItems,
        cartValue: eventType === "product_buy" ? 0 : nextCartValue,
        abandonedCart: eventType === "product_buy" ? false : nextAbandoned,
        hasPurchased: nextHasPurchased,
        ordersCount: Number(current.ordersCount || 0) + (eventType === "product_buy" ? 1 : 0),
        totalSpent: Number(current.totalSpent || 0),
        pushEnabled: Boolean(current.pushEnabled),
        pushPermission: current.pushPermission || "default",
        pushSubscription: current.pushSubscription || null,
        subscribedAt: current.subscribedAt || null
      };
    });
  }

  return json({ ok: true });
}

function visitorMatchesAudience(session, audience, targetVisitorIds) {
  const aud = String(audience || "all");
  if (aud === "selected") {
    return Array.isArray(targetVisitorIds) && targetVisitorIds.includes(session.visitorId);
  }
  if (aud === "abandoned_cart") {
    return Boolean(session.abandonedCart) || (Array.isArray(session.cartItems) && session.cartItems.length > 0);
  }
  if (aud === "buyers") {
    return Boolean(session.hasPurchased) || Number(session.ordersCount || 0) > 0;
  }
  if (aud === "engaged_5m") {
    return Number(session.totalTimeSec || 0) >= 300;
  }
  return true; // "all" or "subscribers"
}

async function handleNotifications(request, env, url) {
  if (!env.DB) {
    return json({ error: "Database unavailable." }, 503);
  }

  /* 1. SUBSCRIBE VISITOR */
  if (url.pathname === "/api/notifications/subscribe" && request.method === "POST") {
    const body = await readBody(request);
    const visitorId = safeId(String(body.visitorId || ""), 80);
    if (!visitorId) {
      return json({ error: "visitorId is required." }, 400);
    }

    const permission = ["granted", "denied", "default"].includes(body.permission)
      ? body.permission
      : "default";
    const deviceType = safeText(String(body.deviceType || ""), 30);
    const nowMs = Date.now();

    const rawSub = body.subscription || body.pushSubscription;
    let safeSub = null;
    if (rawSub && typeof rawSub === "object" && typeof rawSub.endpoint === "string") {
      safeSub = {
        endpoint: rawSub.endpoint.slice(0, 600),
        keys: rawSub.keys || null
      };
    }

    await upsertDoc(env, "customerSessions", visitorId, current => ({
      ...current,
      visitorId,
      firstSeenAt: current.firstSeenAt || nowMs,
      lastSeenAt: nowMs,
      visitCount: Number(current.visitCount || 1),
      totalTimeSec: Number(current.totalTimeSec || 0),
      deviceType: deviceType || current.deviceType || "Desktop",
      pushEnabled: permission === "granted",
      pushPermission: permission,
      pushSubscription: safeSub || current.pushSubscription || null,
      subscribedAt: permission === "granted" ? (current.subscribedAt || nowMs) : current.subscribedAt || null
    }));

    return json({ ok: true, pushEnabled: permission === "granted" });
  }

  /* 2. POLL MATCHING NOTIFICATIONS FOR SUBSCRIBED VISITOR */
  if (url.pathname === "/api/notifications/poll" && request.method === "GET") {
    const visitorId = safeId(url.searchParams.get("visitorId") || "", 80);
    const since = Number(url.searchParams.get("since") || 0) || 0;

    if (!visitorId) {
      return json({ notifications: [] });
    }

    const sessionRow = await env.DB.prepare(`
      SELECT data FROM documents WHERE collection = 'customerSessions' AND id = ?
    `)
      .bind(visitorId)
      .first();

    let session = { visitorId };
    if (sessionRow?.data) {
      try {
        session = { visitorId, ...JSON.parse(sessionRow.data) };
      } catch {
        session = { visitorId };
      }
    }

    const notifRows = await env.DB.prepare(`
      SELECT id, data, created_at
      FROM documents
      WHERE collection = 'notifications'
      ORDER BY created_at DESC
      LIMIT 25
    `).all();

    const matched = [];
    for (const row of notifRows.results || []) {
      let data;
      try {
        data = JSON.parse(row.data);
      } catch {
        continue;
      }

      const createdMs = Number(data.createdAt || Date.parse(row.created_at) || 0);
      if (since > 0 && createdMs <= since) continue;

      if (!visitorMatchesAudience(session, data.audience, data.targetVisitorIds)) {
        continue;
      }

      matched.push({
        id: row.id,
        title: data.title || "Store Update",
        message: data.message || "",
        url: data.url || "/",
        imageUrl: data.imageUrl || "",
        createdAt: createdMs
      });
    }

    return json({ notifications: matched.reverse(), serverTime: Date.now() });
  }

  /* 3. ADMIN SEND NOTIFICATION CAMPAIGN */
  if (url.pathname === "/api/admin/notifications/send" && request.method === "POST") {
    const originHeader = request.headers.get("origin");
    const requestedWith = request.headers.get("x-requested-with");
    if (originHeader && requestedWith !== "XMLHttpRequest") {
      let originHost = "";
      try {
        originHost = new URL(originHeader).host;
      } catch {
        originHost = "";
      }
      const expectedHost = request.headers.get("x-forwarded-host") || url.host;
      if (!originHost || originHost !== expectedHost) {
        return json({ error: "Forbidden." }, 403);
      }
    }

    const admin = await requireAdmin(request, env);
    if (!admin) {
      return json({ error: "Authentication required." }, 401);
    }

    const body = await readBody(request);
    const title = safeText(String(body.title || ""), 120);
    const message = safeText(String(body.message || ""), 500);
    const rawUrl = String(body.url || "/").trim();
    const rawImage = String(body.imageUrl || "").trim();
    const audience = ["all", "abandoned_cart", "buyers", "engaged_5m", "selected"].includes(body.audience)
      ? body.audience
      : "all";
    const rawTargets = Array.isArray(body.targetVisitorIds)
      ? body.targetVisitorIds
      : Array.isArray(body.targetVisitors)
        ? body.targetVisitors
        : [];
    const targetVisitorIds = rawTargets
      .map(v => safeId(String(v || ""), 80))
      .filter(Boolean)
      .slice(0, 500);

    if (!title || !message) {
      return json({ error: "Notification title and message are required." }, 400);
    }

    if (rawUrl && !isSafeHttpOrRelativeUrl(rawUrl)) {
      return json({ error: "Destination URL must start with /, http://, or https://." }, 400);
    }

    if (rawImage && !isSafeHttpOrRelativeUrl(rawImage)) {
      return json({ error: "Image URL must start with /, http://, or https://." }, 400);
    }

    if (audience === "selected" && targetVisitorIds.length === 0) {
      return json({ error: "Select at least one customer for targeted notification." }, 400);
    }

    // Count matching subscribed customers
    const sessRows = await env.DB.prepare(`
      SELECT id, data FROM documents WHERE collection = 'customerSessions' LIMIT 500
    `).all();

    let targetedSubscribers = 0;
    for (const r of sessRows.results || []) {
      let s;
      try {
        s = { visitorId: r.id, ...JSON.parse(r.data) };
      } catch {
        continue;
      }
      if (s.pushEnabled && visitorMatchesAudience(s, audience, targetVisitorIds)) {
        targetedSubscribers += 1;
      }
    }

    const notifId = id();
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const campaign = {
      title,
      message,
      url: rawUrl || "/",
      imageUrl: rawImage || "",
      audience,
      targetVisitorIds,
      targetedSubscribers,
      createdBy: admin.email || admin.username || "Admin",
      createdAt: nowMs
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('notifications', ?, ?, ?, ?)
    `)
      .bind(notifId, JSON.stringify(campaign), nowIso, nowIso)
      .run();

    return json({ ok: true, id: notifId, campaign: { id: notifId, ...campaign } }, 201);
  }

  return json({ error: "Method not allowed." }, 405);
}