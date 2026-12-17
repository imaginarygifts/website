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
  "customers",
  "notifications",
  "blogs",
  "blogComments"
]);

/* STORAGE PERMISSIONS */

const STORAGE_PUBLIC_PREFIXES = [
  "product-images/",
  "products/",
  "custom-images/",
  "reviews/customer-images/",
  "reviews/product-images/",
  "homepage/",
  "settings/",
  "seo/",
  "blogs/admin-media/",
  "blogs/customer-media/"
];

const STORAGE_ADMIN_WRITE_PREFIXES = [
  "product-images/",
  "products/",
  "homepage/",
  "settings/",
  "seo/",
  "blogs/admin-media/"
];

const STORAGE_CUSTOMER_UPLOAD_PREFIXES = [
  "custom-images/",
  "reviews/customer-images/",
  "reviews/product-images/",
  "blogs/customer-media/"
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

function customerSessionCookie(value, maxAge = 0) {
  return (
    "customer_session=" + value +
    "; Path=/" +
    "; HttpOnly" +
    "; Secure" +
    "; SameSite=None" +
    "; Partitioned" +
    "; Max-Age=" + maxAge
  );
}

async function sha256Hex(input) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(String(input || "")));
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomHex(byteLength = 16) {
  const arr = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualStr(a, b) {
  const s1 = String(a || "");
  const s2 = String(b || "");
  if (s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function hasValidCustomerOriginOrHeader(request) {
  const xrw = String(request.headers.get("x-requested-with") || "").trim();
  if (xrw) return true;
  const origin = String(request.headers.get("origin") || "").trim();
  if (!origin) return false;
  try {
    const reqUrl = new URL(request.url);
    return origin === reqUrl.origin;
  } catch {
    return false;
  }
}

async function requireCustomer(request, env) {
  if (!env.DB) return null;
  const token = cookie(request, "customer_session");
  if (!token || token.length < 16 || token.length > 200) return null;

  const sessionRow = await env.DB.prepare(`
    SELECT data
    FROM documents
    WHERE collection = 'customerAuthSessions'
      AND id = ?
  `)
    .bind(token)
    .first();

  if (!sessionRow?.data) return null;

  let session;
  try {
    session = JSON.parse(sessionRow.data);
  } catch {
    return null;
  }

  const expiresMs = Date.parse(String(session?.expiresAt || ""));
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now() || !session?.customerId) {
    await env.DB.prepare(`
      DELETE FROM documents
      WHERE collection = 'customerAuthSessions' AND id = ?
    `)
      .bind(token)
      .run()
      .catch(() => {});
    return null;
  }

  const customerRow = await env.DB.prepare(`
    SELECT data
    FROM documents
    WHERE collection = 'customers'
      AND id = ?
  `)
    .bind(String(session.customerId))
    .first();

  if (!customerRow?.data) return null;

  let customer;
  try {
    customer = JSON.parse(customerRow.data);
  } catch {
    return null;
  }

  return {
    sessionToken: token,
    customer: {
      id: String(session.customerId),
      ...customer
    }
  };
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

/* WHATSAPP CLOUD API HELPERS (CONDITIONAL AUTO-MESSAGING) */

async function loadWhatsappConfig(env) {
  if (!env?.DB) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = 'privateIntegrations' AND id = 'whatsapp'"
    ).first();
    if (!row?.data) return null;
    const parsed = JSON.parse(row.data);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function isWhatsappConnected(cfg) {
  return Boolean(
    cfg &&
    cfg.enabled === true &&
    /^\d{5,30}$/.test(String(cfg.phoneNumberId || "").trim()) &&
    String(cfg.accessToken || "").trim()
  );
}

function formatWhatsappRecipient(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return "";
}

async function sendWhatsappTextMessage(env, rawPhone, messageText) {
  const cfg = await loadWhatsappConfig(env);
  if (!isWhatsappConnected(cfg)) {
    return { sent: false, reason: "not_connected" };
  }

  const recipient = formatWhatsappRecipient(rawPhone);
  if (!recipient) {
    return { sent: false, reason: "invalid_phone" };
  }

  const phoneNumberId = String(cfg.phoneNumberId).trim();
  const accessToken = String(cfg.accessToken).trim();

  try {
    const resp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          "authorization": `Bearer ${accessToken}`,
          "content-type": "application/json",
          "accept": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "text",
          text: {
            preview_url: false,
            body: String(messageText || "").slice(0, 4000)
          }
        })
      }
    );

    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        sent: false,
        error: data?.error?.message || `WhatsApp API error (${resp.status}).`
      };
    }

    return {
      sent: true,
      messageId: String(data?.messages?.[0]?.id || "")
    };
  } catch (err) {
    return {
      sent: false,
      error: err?.message || "Failed to send WhatsApp message."
    };
  }
}

async function sendOrderConfirmationWhatsapp(env, orderId, order) {
  const cfg = await loadWhatsappConfig(env);
  if (!isWhatsappConnected(cfg)) {
    return { sent: false, reason: "not_connected" };
  }

  const customer = order?.customer || {};
  const customerName = String(customer.name || "Customer").trim();
  const orderNumber = String(order?.orderNumber || orderId || "").trim();
  const storeName = String(order?.companyName || "ShopCom Store").trim();
  const total = Number(order?.pricing?.finalAmount ?? order?.finalAmount ?? order?.price ?? 0) || 0;
  const itemsList = Array.isArray(order?.items) && order.items.length
    ? order.items
        .slice(0, 8)
        .map((it, idx) => {
          const qty = Math.max(1, Math.round(Number(it?.quantity ?? it?.qty ?? 1) || 1));
          const title = String(it?.productName || it?.name || `Item ${idx + 1}`).trim();
          return `${idx + 1}. ${title} × ${qty}`;
        })
        .join("\n")
    : String(order?.productName || "Custom Order Item").trim();

  const payMode = String(order?.payment?.mode || order?.paymentMode || "pending").toUpperCase();
  const payStatus = String(order?.payment?.status || order?.paymentStatus || "pending").toUpperCase();

  const text =
    `Hello ${customerName},\n\n` +
    `Thank you for ordering from *${storeName}*!\n\n` +
    `*Order No:* ${orderNumber}\n` +
    `*Items:*\n${itemsList}\n\n` +
    `*Order Total:* INR ${total}\n` +
    `*Payment:* ${payMode} (${payStatus})\n\n` +
    `We have received your order and will notify you here once it is shipped with your tracking details.`;

  return sendWhatsappTextMessage(env, customer.phone, text);
}

async function sendOrderShipmentWhatsapp(env, order) {
  const cfg = await loadWhatsappConfig(env);
  if (!isWhatsappConnected(cfg)) {
    return { sent: false, reason: "not_connected" };
  }

  const sr = order?.shiprocket || {};
  const awbCode = String(sr.awbCode || "").trim();
  const courierName = String(sr.courierName || "Courier Partner").trim();
  const trackingUrl = String(
    sr.trackingUrl || (awbCode ? `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}` : "")
  ).trim();

  if (!awbCode && !trackingUrl) {
    return { sent: false, reason: "missing_tracking" };
  }

  const customer = order?.customer || {};
  const customerName = String(customer.name || "Customer").trim();
  const orderNumber = String(order?.orderNumber || order?.id || "").trim();
  const storeName = String(order?.companyName || "ShopCom Store").trim();

  const lines = [
    `Hello ${customerName},`,
    "",
    `Great news! Your order *${orderNumber}* from *${storeName}* has been shipped.`
  ];

  if (courierName) lines.push(`*Courier:* ${courierName}`);
  if (awbCode) lines.push(`*AWB Number:* ${awbCode}`);
  if (trackingUrl) lines.push(`*Track Order:* ${trackingUrl}`);

  lines.push("", "Thank you for shopping with us!");

  return sendWhatsappTextMessage(env, customer.phone, lines.join("\n"));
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
      : "SC";

  const orderId = id();
  const now = new Date().toISOString();

  /*
   * Never trust an order number or customerId supplied by the browser.
   * The server always generates the order number and links authenticated customers.
   */

  const loggedInCustomer = await requireCustomer(request, env).catch(() => null);
  const customerAccountsEnabled = await isCustomerAccountsEnabled(env).catch(() => false);

  if (customerAccountsEnabled && !loggedInCustomer) {
    return json({
      error: "Please sign in to place your order.",
      code: "CUSTOMER_AUTH_REQUIRED"
    }, 401);
  }

  const orderData = {
    ...payload,
    customerId: loggedInCustomer?.customer?.id || null,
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
        if (loggedInCustomer?.customer?.id) {
          try {
            const cust = loggedInCustomer.customer;
            const orderCust = finalOrder?.customer || {};
            const updatedCust = {
              ...cust,
              name: cust.name || String(orderCust.name || "").trim().slice(0, 80),
              email: cust.email || String(orderCust.email || "").trim().slice(0, 120),
              address: cust.address?.line1
                ? cust.address
                : {
                    line1: String(orderCust.address || orderCust.addressLine1 || "").trim().slice(0, 220),
                    line2: String(orderCust.landmark || orderCust.addressLine2 || "").trim().slice(0, 160),
                    city: String(orderCust.city || "").trim().slice(0, 80),
                    state: String(orderCust.state || "").trim().slice(0, 80),
                    pincode: String(orderCust.pincode || "").trim().slice(0, 16)
                  },
              lastOrderAt: now,
              updatedAt: now
            };
            delete updatedCust.id;
            await env.DB.prepare(`
              UPDATE documents
              SET data = ?, updated_at = ?
              WHERE collection = 'customers' AND id = ?
            `)
              .bind(JSON.stringify(updatedCust), now, cust.id)
              .run();
          } catch (custSyncErr) {
            console.warn("Customer profile backfill skipped:", custSyncErr);
          }
        }

        try {
          await recordOrderAnalytics(env, finalOrder);
        } catch (analyticsError) {
          console.warn("Order analytics update skipped:", analyticsError);
        }

        let responseOrder = {
          ...finalOrder,
          id: orderId
        };

        if (payload.syncShiprocket !== false) {
          try {
            const srConfig = await loadShiprocketConfig(env);
            if (srConfig.enabled && srConfig.autoSyncOrders && srConfig.email && srConfig.password) {
              const synced = await pushOrderToShiprocket(env, orderId, finalOrder, srConfig);
              if (synced?.order) {
                responseOrder = {
                  ...synced.order,
                  id: orderId
                };
              }
            }
          } catch (srErr) {
            console.warn("Shiprocket auto-sync skipped:", srErr?.message || srErr);
          }
        }

        let whatsappAutoSent = false;
        try {
          const waResult = await sendOrderConfirmationWhatsapp(env, orderId, responseOrder);
          whatsappAutoSent = Boolean(waResult?.sent);
          if (whatsappAutoSent) {
            responseOrder = await updateOrderDocInDb(env, orderId, {
              ...responseOrder,
              whatsappOrderNotifiedAt: new Date().toISOString()
            });
          }
        } catch (waErr) {
          console.warn("WhatsApp auto-confirmation skipped:", waErr?.message || waErr);
        }

        return json({
          success: true,
          id: orderId,
          orderNumber,
          whatsappAutoSent,
          order: responseOrder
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

  if (collection === "settings" && docId === "general" && (method === "PUT" || method === "PATCH")) {
    if (payload.enableCustomerAccounts === true) {
      const waCfg = await loadWhatsappConfig(env).catch(() => ({}));
      if (!isWhatsappConnected(waCfg)) {
        return json({
          error: "Connect WhatsApp Business API in API Integrations before enabling Customer Login, Wishlist & My Orders."
        }, 400);
      }
    }
    if ("enableCustomerAccounts" in payload) {
      payload.enableCustomerAccounts = Boolean(payload.enableCustomerAccounts);
    }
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

function isCustomerBlogMediaKey(key) {
  return key.startsWith("blogs/customer-media/");
}

function isPublicImageFile(file) {
  return (
    file.size < 5 * 1024 * 1024 &&
    /^image\/.+$/i.test(file.type || "")
  );
}

function isCustomerBlogMediaFile(file) {
  const mime = String(file.type || "").toLowerCase();
  if (/^image\/(jpeg|jpg|png|webp|gif|avif)$/.test(mime)) {
    return file.size <= 8 * 1024 * 1024;
  }
  if (/^video\/(mp4|webm|quicktime|ogg)$/.test(mime)) {
    return file.size <= 25 * 1024 * 1024;
  }
  return false;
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

    const allObjects = [];
    let cursor = undefined;
    for (let page = 0; page < 10; page++) {
      const listed = await env.BUCKET.list({
        prefix,
        limit: 500,
        ...(cursor ? { cursor } : {})
      });
      for (const object of listed.objects || []) {
        allObjects.push({
          name: object.key,
          size: object.size,
          uploaded: object.uploaded
        });
      }
      if (!listed.truncated || !listed.cursor) {
        break;
      }
      cursor = listed.cursor;
    }

    return json(allObjects);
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

    if (!admin && isCustomerBlogMediaKey(key)) {
      if (!isCustomerBlogMediaFile(file)) {
        return json({
          error: "Blog uploads must be images (max 8 MB) or MP4/WebM/MOV videos (max 25 MB)."
        }, 400);
      }

      const existing = await env.BUCKET.head(key);

      if (existing) {
        return json({
          error: "Customers cannot replace an existing blog media file."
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
      !isReviewImageKey(key) &&
      !isCustomerBlogMediaKey(key)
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

    const lookupValue = email.trim();
    const user = await env.DB.prepare(`
      SELECT *
      FROM admins
      WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)
    `)
      .bind(lookupValue, lookupValue)
      .first();

    if (
      !user ||
      !(await passwordMatches(password, user.password_hash))
    ) {
      return json({ error: "Invalid email/username or password." }, 401);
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

  /* FIRST-RUN ADMIN SETUP STATUS */

  if (
    url.pathname === "/api/auth/setup-status" &&
    request.method === "GET"
  ) {
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM admins"
    ).first();

    return json({
      hasAdmin: Boolean(count && Number(count.total) > 0),
      requiresSetupKey: Boolean(typeof env.SETUP_KEY === "string" && env.SETUP_KEY.trim())
    });
  }

  /* FIRST ADMIN SETUP */

  if (
    url.pathname === "/api/setup" &&
    request.method === "POST"
  ) {
    const configuredSetupKey = typeof env.SETUP_KEY === "string" ? env.SETUP_KEY.trim() : "";
    if (configuredSetupKey) {
      const providedKey = String(request.headers.get("x-setup-key") || "");
      if (!timingSafeEqualStr(providedKey, configuredSetupKey)) {
        return json({ error: "Invalid setup key." }, 403);
      }
    }

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM admins"
    ).first();

    if (count && Number(count.total) > 0) {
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

    if (password.length < 6) {
      return json({
        error: "Password must be at least 6 characters."
      }, 400);
    }

    const adminId = id();
    const cleanEmail = email.trim().toLowerCase();
    const cleanUsername = username.trim();

    await env.DB.prepare(`
      INSERT INTO admins
        (id, email, username, password_hash, role, created_at)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM admins)
    `)
      .bind(
        adminId,
        cleanEmail,
        cleanUsername,
        await passwordHash(password),
        "admin",
        new Date().toISOString()
      )
      .run();

    const created = await env.DB.prepare(
      "SELECT id, email, username FROM admins WHERE id = ?"
    )
      .bind(adminId)
      .first();

    if (!created) {
      return json({ error: "An admin already exists." }, 409);
    }

    return json({
      id: created.id,
      email: created.email,
      username: created.username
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

      const rangeHeader = request.headers.get("range");
      let object = null;
      let status = 200;
      let contentRange = "";

      if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
        const headObj = await env.BUCKET.head(key);
        if (!headObj) {
          return new Response("Not found.", { status: 404 });
        }
        const totalSize = Number(headObj.size || 0);
        const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2]
          ? Math.min(Number(match[2]), totalSize - 1)
          : Math.max(0, totalSize - 1);

        if (totalSize > 0 && start <= end && start < totalSize) {
          const length = end - start + 1;
          object = await env.BUCKET.get(key, {
            range: { offset: start, length }
          });
          status = 206;
          contentRange = `bytes ${start}-${end}/${totalSize}`;
        }
      }

      if (!object) {
        object = await env.BUCKET.get(key);
      }

      if (!object) {
        return new Response("Not found.", { status: 404 });
      }

      const headers = new Headers({
        "cache-control": "public, max-age=3600",
        "x-content-type-options": "nosniff",
        "accept-ranges": "bytes"
      });

      const storedCt = String(object.httpMetadata?.contentType || "").trim();
      const inferredCt = inferMediaMimeFromUrl(key);
      if (storedCt && storedCt.toLowerCase() !== "application/octet-stream") {
        headers.set("content-type", storedCt);
      } else if (inferredCt) {
        headers.set("content-type", inferredCt);
      } else if (storedCt) {
        headers.set("content-type", storedCt);
      }

      if (contentRange) {
        headers.set("content-range", contentRange);
        const rangeLen = object.range?.length;
        if (typeof rangeLen === "number" && rangeLen >= 0) {
          headers.set("content-length", String(rangeLen));
        }
      } else if (typeof object.size === "number" && object.size >= 0) {
        headers.set("content-length", String(object.size));
      }

      if (object.httpMetadata?.cacheControl) {
        headers.set(
          "cache-control",
          object.httpMetadata.cacheControl
        );
      }

      if (request.method === "HEAD") {
        return new Response(null, { status, headers });
      }

      return new Response(object.body, { status, headers });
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

    /* CUSTOMER WHATSAPP OTP AUTH, PROFILE, ORDERS & WISHLIST */

    if (url.pathname.startsWith("/api/customer/")) {
      return handleCustomerApi(request, env, url);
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

    /* BLOGS PUBLIC API (VERIFIED BLOGS, CUSTOMER SUBMISSIONS, LIKES & MODERATED COMMENTS) */

    if (url.pathname === "/api/blogs" || url.pathname.startsWith("/api/blogs/")) {
      return handleBlogsApi(request, env, url);
    }

    /* ADMIN AI COPYWRITING & IMAGE ANALYSIS API */

    if (url.pathname === "/api/ai/generate") {
      return handleAiGenerate(request, env);
    }

    /* PUBLIC STOREFRONT AI SHOPPING ASSISTANT API */

    if (url.pathname === "/api/ai/chat/meta" || url.pathname === "/api/ai/chat") {
      return handleStorefrontAiChat(request, env, url);
    }

    /* WHATSAPP / SOCIAL OG IMAGE PROXY (FIXES OCTET-STREAM FIREBASE IMAGES) */

    if (url.pathname === "/api/og-image") {
      return handleOgImageProxy(request, url);
    }

    /* PUBLIC WHATSAPP API CONNECTION STATUS (NO SECRETS) */

    if (url.pathname === "/api/whatsapp/status") {
      if (request.method !== "GET") {
        return json({ error: "Method not allowed." }, 405);
      }
      const cfg = await loadWhatsappConfig(env);
      return json({ connected: isWhatsappConnected(cfg) });
    }

    /* PUBLIC INTEGRATION AVAILABILITY STATUS (BOOLEANS ONLY, NO SECRETS) */

    if (url.pathname === "/api/integrations/public") {
      if (request.method !== "GET") {
        return json({ error: "Method not allowed." }, 405);
      }
      return json(await buildPublicIntegrationStatus(env));
    }

    /* CENTRALIZED API INTEGRATIONS HUB */

    if (url.pathname === "/api/integrations" || url.pathname.startsWith("/api/integrations/")) {
      return handleIntegrationsApi(request, env, url);
    }

    /* SHIPROCKET SHIPPING INTEGRATION API */

    if (url.pathname.startsWith("/api/shiprocket/")) {
      return handleShiprocketApi(request, env, url);
    }

    /* SEO, META ADS MANAGER, GOOGLE ADSENSE & GOOGLE SHOPPING API */

    if (url.pathname.startsWith("/api/seo/")) {
      return handleSeoApi(request, env, url);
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

    /* SITEMAP, ROBOTS, ADS.TXT, LLMS.TXT & SHOPPING FEEDS */

    if (url.pathname === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
      return handleRobotsTxt(env, url);
    }

    if (url.pathname === "/ads.txt" && (request.method === "GET" || request.method === "HEAD")) {
      return handleAdsTxt(env);
    }

    if (
      (url.pathname === "/llms.txt" || url.pathname === "/llms-full.txt") &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      return handleLlmsTxt(env, url, url.pathname === "/llms-full.txt");
    }

    if (
      (url.pathname === "/feeds/google-shopping.xml" ||
        url.pathname === "/google-shopping-feed.xml" ||
        url.pathname === "/feeds/meta-catalog.xml") &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      return handleShoppingFeedXml(env, url);
    }

    if (url.pathname === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
      return handleSitemapXml(env, url);
    }

    /* SERVER-SIDE SEO & SLUG ROUTING (HOMEPAGE, SHOP, CATEGORY, PRODUCT) */

    if (request.method === "GET" || request.method === "HEAD") {
      const seoResponse = await handleSeoAndSlugRoutes(request, env, url);
      if (seoResponse) {
        return seoResponse;
      }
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

/* ============================================================================
   BLOGS API (VERIFIED PUBLIC BLOGS, CUSTOMER SUBMISSIONS, LIKES, APPROVED COMMENTS)
============================================================================ */

function extractSafeYouTubeId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : "";
    }
    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const v = parsed.searchParams.get("v") || "";
      if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (
        segs.length >= 2 &&
        ["embed", "shorts", "live", "v"].includes(segs[0].toLowerCase()) &&
        /^[A-Za-z0-9_-]{11}$/.test(segs[1])
      ) {
        return segs[1];
      }
    }
  } catch {
    return "";
  }
  return "";
}

function isVerifiedBlogDoc(blog) {
  return Boolean(blog && blog.verified === true && blog.status === "approved");
}

function sanitizeMediaUrlList(arr, maxItems = 12) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const val = String(raw || "").trim();
    if (!val || !isSafeHttpOrRelativeUrl(val) || seen.has(val)) continue;
    seen.add(val);
    out.push(val.slice(0, 1200));
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeYouTubeList(arr, maxItems = 6) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const vid = extractSafeYouTubeId(raw);
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);
    out.push(`https://www.youtube.com/watch?v=${vid}`);
    if (out.length >= maxItems) break;
  }
  return out;
}

function toPublicBlogSummary(blog, approvedCommentCount = 0, visitorId = "") {
  const likedIds = Array.isArray(blog.likedVisitorIds) ? blog.likedVisitorIds : [];
  return {
    id: blog.id,
    title: String(blog.title || ""),
    slug: seoSlugify(blog.slug || blog.title || "") || blog.id,
    excerpt: String(blog.excerpt || ""),
    content: String(blog.content || ""),
    category: String(blog.category || "Stories"),
    authorName: String(blog.authorName || "ShopCom Team"),
    source: blog.source === "customer" ? "customer" : "admin",
    coverImage: isSafeHttpOrRelativeUrl(blog.coverImage || "") ? String(blog.coverImage) : "",
    images: sanitizeMediaUrlList(blog.images, 12),
    videos: sanitizeMediaUrlList(blog.videos, 6),
    youtubeUrls: sanitizeYouTubeList(blog.youtubeUrls, 6),
    linkedProductIds: Array.isArray(blog.linkedProductIds)
      ? blog.linkedProductIds.map((p) => String(p || "").trim()).filter(Boolean).slice(0, 12)
      : [],
    seoKeywords: Array.isArray(blog.seoKeywords)
      ? blog.seoKeywords
      : typeof blog.seoKeywords === "string"
        ? blog.seoKeywords
        : "",
    likesCount: Math.max(Number(blog.likesCount || 0) || 0, likedIds.length),
    likedByMe: Boolean(visitorId && likedIds.includes(visitorId)),
    approvedCommentCount,
    createdAt: blog.createdAt || blog.publishedAt || "",
    publishedAt: blog.publishedAt || blog.createdAt || ""
  };
}

async function handleBlogsApi(request, env, url) {
  if (!env.DB) {
    return json({ error: "Bind your D1 database as DB before using the API." }, 503);
  }

  const pathname = url.pathname.replace(/\/+$/, "");

  /* 1. PUBLIC LIST OF VERIFIED BLOGS */
  if (pathname === "/api/blogs" && request.method === "GET") {
    const visitorId = safeId(url.searchParams.get("visitorId") || "", 80);
    const [allBlogs, allComments] = await Promise.all([
      readCollectionDocs(env, "blogs", 500),
      readCollectionDocs(env, "blogComments", 2000)
    ]);

    const commentCountByBlog = new Map();
    for (const c of allComments) {
      if (c && c.status === "approved" && c.blogId) {
        commentCountByBlog.set(c.blogId, (commentCountByBlog.get(c.blogId) || 0) + 1);
      }
    }

    const verified = allBlogs
      .filter(isVerifiedBlogDoc)
      .sort((a, b) => {
        const aTime = Date.parse(a.publishedAt || a.createdAt || 0) || 0;
        const bTime = Date.parse(b.publishedAt || b.createdAt || 0) || 0;
        return bTime - aTime;
      })
      .map((b) => toPublicBlogSummary(b, commentCountByBlog.get(b.id) || 0, visitorId));

    return json({ blogs: verified });
  }

  /* 2. CUSTOMER BLOG SUBMISSION (ALWAYS PENDING ADMIN VERIFICATION) */
  if (pathname === "/api/blogs/submit" && request.method === "POST") {
    const body = await readBody(request);
    const title = safeText(String(body.title || ""), 180);
    const content = String(body.content || "").trim().slice(0, 25000);
    const authorName = safeText(String(body.authorName || ""), 80);
    const authorEmail = safeText(String(body.authorEmail || ""), 120);
    const category = safeText(String(body.category || "Customer Story"), 50) || "Customer Story";
    const excerpt = safeText(String(body.excerpt || ""), 260) || truncateMeta(content, 160);
    const coverImage = isSafeHttpOrRelativeUrl(String(body.coverImage || "").trim())
      ? String(body.coverImage).trim().slice(0, 1200)
      : "";
    const images = sanitizeMediaUrlList(body.images, 10);
    const videos = sanitizeMediaUrlList(body.videos, 4);
    const youtubeUrls = sanitizeYouTubeList(body.youtubeUrls, 4);
    const linkedProductIds = Array.isArray(body.linkedProductIds)
      ? body.linkedProductIds
          .map((pid) => safeId(String(pid || ""), 120))
          .filter(Boolean)
          .slice(0, 12)
      : [];

    if (title.length < 3) {
      return json({ error: "Please enter a blog title (at least 3 characters)." }, 400);
    }
    if (content.length < 15) {
      return json({ error: "Please write your blog story (at least 15 characters)." }, 400);
    }
    if (!authorName) {
      return json({ error: "Please enter your name." }, 400);
    }

    const blogId = id();
    const baseSlug = seoSlugify(title) || `blog-${blogId.slice(0, 8)}`;
    const nowIso = new Date().toISOString();

    const blogDoc = {
      title,
      slug: `${baseSlug}-${blogId.slice(0, 6)}`,
      excerpt,
      content,
      category,
      authorName,
      authorEmail,
      source: "customer",
      status: "pending",
      verified: false,
      coverImage: coverImage || images[0] || "",
      images,
      videos,
      youtubeUrls,
      linkedProductIds,
      seoKeywords: "",
      likesCount: 0,
      likedVisitorIds: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('blogs', ?, ?, ?, ?)
    `)
      .bind(blogId, JSON.stringify(blogDoc), nowIso, nowIso)
      .run();

    return json(
      {
        ok: true,
        id: blogId,
        status: "pending",
        message: "Blog submitted for admin verification."
      },
      201
    );
  }

  /* 3. LIKE / UNLIKE A VERIFIED BLOG */
  const likeMatch = pathname.match(/^\/api\/blogs\/([^/]+)\/like$/);
  if (likeMatch && request.method === "POST") {
    let blogId = "";
    try {
      blogId = decodeURIComponent(likeMatch[1]);
    } catch {
      return json({ error: "Invalid blog ID." }, 400);
    }

    const body = await readBody(request);
    const visitorId = safeId(String(body.visitorId || ""), 80);
    if (!visitorId) {
      return json({ error: "Visitor ID is required to like a blog." }, 400);
    }

    const blog = await readSingleDoc(env, "blogs", blogId);
    if (!isVerifiedBlogDoc(blog)) {
      return json({ error: "Blog not found." }, 404);
    }

    const likedIds = Array.isArray(blog.likedVisitorIds) ? [...blog.likedVisitorIds] : [];
    const existingIndex = likedIds.indexOf(visitorId);
    let liked = false;
    if (existingIndex >= 0) {
      likedIds.splice(existingIndex, 1);
      liked = false;
    } else {
      likedIds.push(visitorId);
      liked = true;
    }

    const trimmedLikes = likedIds.slice(-5000);
    const likesCount = trimmedLikes.length;
    const nowIso = new Date().toISOString();

    const updated = { ...blog };
    delete updated.id;
    updated.likedVisitorIds = trimmedLikes;
    updated.likesCount = likesCount;
    updated.updatedAt = nowIso;

    await env.DB.prepare(`
      UPDATE documents SET data = ?, updated_at = ?
      WHERE collection = 'blogs' AND id = ?
    `)
      .bind(JSON.stringify(updated), nowIso, blogId)
      .run();

    return json({ ok: true, liked, likesCount });
  }

  /* 4. POST A COMMENT (ALWAYS PENDING ADMIN APPROVAL) */
  const commentMatch = pathname.match(/^\/api\/blogs\/([^/]+)\/comments$/);
  if (commentMatch && request.method === "POST") {
    let blogId = "";
    try {
      blogId = decodeURIComponent(commentMatch[1]);
    } catch {
      return json({ error: "Invalid blog ID." }, 400);
    }

    const blog = await readSingleDoc(env, "blogs", blogId);
    if (!isVerifiedBlogDoc(blog)) {
      return json({ error: "Blog not found." }, 404);
    }

    const body = await readBody(request);
    const authorName = safeText(String(body.authorName || ""), 80);
    const content = safeText(String(body.content || ""), 2000);

    if (!authorName) {
      return json({ error: "Please enter your name." }, 400);
    }
    if (content.length < 2) {
      return json({ error: "Please enter a comment." }, 400);
    }

    const commentId = id();
    const nowIso = new Date().toISOString();
    const commentDoc = {
      blogId: blog.id,
      blogTitle: String(blog.title || ""),
      authorName,
      content,
      status: "pending",
      approved: false,
      createdAt: nowIso
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('blogComments', ?, ?, ?, ?)
    `)
      .bind(commentId, JSON.stringify(commentDoc), nowIso, nowIso)
      .run();

    return json(
      {
        ok: true,
        id: commentId,
        status: "pending",
        message: "Comment submitted and awaiting admin approval."
      },
      201
    );
  }

  /* 5. SINGLE VERIFIED BLOG + APPROVED COMMENTS ONLY */
  const singleMatch = pathname.match(/^\/api\/blogs\/([^/]+)$/);
  if (singleMatch && request.method === "GET") {
    let lookup = "";
    try {
      lookup = decodeURIComponent(singleMatch[1]);
    } catch {
      return json({ error: "Invalid blog path." }, 400);
    }

    const visitorId = safeId(url.searchParams.get("visitorId") || "", 80);

    let blog = await readSingleDoc(env, "blogs", lookup);
    if (!blog) {
      const allBlogs = await readCollectionDocs(env, "blogs", 500);
      const targetSlug = seoSlugify(lookup);
      blog =
        allBlogs.find(
          (b) =>
            isVerifiedBlogDoc(b) &&
            (b.id === lookup ||
              (targetSlug && seoSlugify(b.slug || "") === targetSlug) ||
              (targetSlug && seoSlugify(b.title || "") === targetSlug))
        ) || null;
    }

    if (!isVerifiedBlogDoc(blog)) {
      return json({ error: "Blog not found." }, 404);
    }

    const allComments = await readCollectionDocs(env, "blogComments", 2000);
    const approvedComments = allComments
      .filter((c) => c && c.blogId === blog.id && c.status === "approved")
      .sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0))
      .map((c) => ({
        id: c.id,
        blogId: c.blogId,
        authorName: String(c.authorName || "Reader"),
        content: String(c.content || ""),
        createdAt: c.createdAt || ""
      }));

    return json({
      blog: toPublicBlogSummary(blog, approvedComments.length, visitorId),
      comments: approvedComments
    });
  }

  return json({ error: "Not found." }, 404);
}

/* ============================================================================
   SERVER-SIDE SEO, OPEN GRAPH (WHATSAPP / SOCIAL CARDS) & CLEAN SLUG ROUTING
============================================================================ */

function seoSlugify(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

function escapeHtmlAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function stripHtmlText(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateMeta(text, maxLen = 160) {
  const clean = stripHtmlText(text);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim() + "…";
}

function toSafeAbsoluteUrl(rawUrl, origin) {
  const value = String(rawUrl || "").trim();
  if (!value) return "";
  if (value.startsWith("/") && !value.startsWith("//")) {
    return origin.replace(/\/+$/, "") + value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {}
  return "";
}

function mergeSeoKeywords(...sources) {
  const seen = new Set();
  const out = [];
  for (const src of sources) {
    const list = Array.isArray(src)
      ? src
      : typeof src === "string"
        ? src.split(/[,;\n]+/)
        : [];
    for (const item of list) {
      const cleaned = String(item || "")
        .replace(/-/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= 40) return out.join(", ");
    }
  }
  return out.join(", ");
}

async function readSingleDoc(env, col, docId) {
  if (!env.DB) return null;
  try {
    const row = await env.DB.prepare(`
      SELECT id, data FROM documents WHERE collection = ? AND id = ?
    `)
      .bind(col, docId)
      .first();
    if (!row?.data) return null;
    return { id: row.id, ...JSON.parse(row.data) };
  } catch {
    return null;
  }
}

async function readCollectionDocs(env, col, maxRows = 1000) {
  if (!env.DB) return [];
  try {
    const rows = await env.DB.prepare(`
      SELECT id, data FROM documents WHERE collection = ? LIMIT ?
    `)
      .bind(col, maxRows)
      .all();
    const out = [];
    for (const r of rows.results || []) {
      try {
        out.push({ id: r.id, ...JSON.parse(r.data) });
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

function getEffectiveOrigin(url, seoSettings) {
  const configured = String(seoSettings?.canonicalBaseUrl || "").trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\//i.test(configured)) {
    try {
      return new URL(configured).origin;
    } catch {}
  }
  return url.origin;
}

const OG_IMAGE_ALLOWED_HOSTS = new Set([
  "firebasestorage.googleapis.com",
  "storage.googleapis.com",
  "lh3.googleusercontent.com",
  "res.cloudinary.com",
  "cdn.shopify.com",
  "images.unsplash.com",
  "i.ytimg.com"
]);

function inferImageMimeFromUrl(rawUrl) {
  const clean = String(rawUrl || "").split("?")[0].split("#")[0].toLowerCase();
  if (/\.png$/i.test(clean)) return "image/png";
  if (/\.jpe?g$/i.test(clean)) return "image/jpeg";
  if (/\.webp$/i.test(clean)) return "image/webp";
  if (/\.gif$/i.test(clean)) return "image/gif";
  if (/\.avif$/i.test(clean)) return "image/avif";
  if (/\.svg$/i.test(clean)) return "image/svg+xml";
  return "";
}

function inferMediaMimeFromUrl(rawUrl) {
  const imgMime = inferImageMimeFromUrl(rawUrl);
  if (imgMime) return imgMime;
  const clean = String(rawUrl || "").split("?")[0].split("#")[0].toLowerCase();
  if (/\.mp4$/i.test(clean) || /\.m4v$/i.test(clean)) return "video/mp4";
  if (/\.webm$/i.test(clean)) return "video/webm";
  if (/\.mov$/i.test(clean)) return "video/quicktime";
  if (/\.ogv$/i.test(clean)) return "video/ogg";
  return "";
}

function detectImageMimeFromBytes(bytes, fallbackUrl) {
  if (bytes && bytes.length >= 12) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image/png";
    }
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return "image/gif";
    }
  }
  return inferImageMimeFromUrl(fallbackUrl);
}

function toWhatsAppSafeOgImage(rawImageUrl, origin) {
  const abs = toSafeAbsoluteUrl(rawImageUrl, origin);
  if (!abs) return { url: "", mime: "" };
  try {
    const parsed = new URL(abs);
    const mime = inferImageMimeFromUrl(parsed.pathname) || "image/jpeg";
    // Proxy Firebase / GCS images via same-origin endpoint so WhatsApp receives a valid image/* Content-Type
    if (
      parsed.hostname === "firebasestorage.googleapis.com" ||
      parsed.hostname === "storage.googleapis.com"
    ) {
      return {
        url: `${origin}/api/og-image?url=${encodeURIComponent(abs)}`,
        mime
      };
    }
    return { url: abs, mime };
  } catch {
    return { url: abs, mime: "image/jpeg" };
  }
}

async function handleOgImageProxy(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405 });
  }
  const rawTarget = String(url.searchParams.get("url") || "").trim();
  if (!rawTarget || rawTarget.length > 1500) {
    return new Response("Missing image url.", { status: 400 });
  }

  let target;
  try {
    target = new URL(rawTarget);
  } catch {
    return new Response("Invalid image url.", { status: 400 });
  }

  if (target.protocol !== "https:" || !OG_IMAGE_ALLOWED_HOSTS.has(target.hostname.toLowerCase())) {
    return new Response("Image host not allowed.", { status: 403 });
  }

  try {
    const upstream = await fetch(target.toString(), {
      method: "GET",
      redirect: "follow",
      headers: {
        accept: "image/jpeg,image/png,image/webp,image/*;q=0.8"
      }
    });

    if (!upstream.ok) {
      return new Response("Image unavailable.", { status: 502 });
    }

    const buf = await upstream.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 5 * 1024 * 1024) {
      return new Response("Image size out of range.", { status: 413 });
    }

    const bytes = new Uint8Array(buf);
    const upstreamCt = String(upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const detectedMime =
      detectImageMimeFromBytes(bytes, target.pathname) ||
      (upstreamCt.startsWith("image/") ? upstreamCt : "");

    if (!detectedMime) {
      return new Response("Unsupported media type.", { status: 415 });
    }

    return new Response(request.method === "HEAD" ? null : buf, {
      status: 200,
      headers: {
        "content-type": detectedMime,
        "content-length": String(buf.byteLength),
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff"
      }
    });
  } catch {
    return new Response("Failed to fetch image.", { status: 502 });
  }
}

function buildSeoHtmlResponse(request, html) {
  const byteLength = new TextEncoder().encode(html).byteLength;
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-length": String(byteLength),
      "cache-control": "public, max-age=60"
    }
  });
}

function sanitizePixelId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return /^\d{8,24}$/.test(digits) ? digits : "";
}

function normalizeAdsensePublisherId(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (/^ca-pub-\d{10,20}$/.test(raw)) return raw;
  if (/^pub-\d{10,20}$/.test(raw)) return `ca-${raw}`;
  if (/^\d{10,20}$/.test(raw)) return `ca-pub-${raw}`;
  return "";
}

function sanitizeVerificationToken(value) {
  let raw = String(value || "").trim();
  const contentMatch = raw.match(/content=["']([^"']+)["']/i);
  if (contentMatch) raw = contentMatch[1].trim();
  return /^[A-Za-z0-9._-]{8,128}$/.test(raw) ? raw : "";
}

function sanitizeMerchantId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return /^\d{5,24}$/.test(digits) ? digits : "";
}

function sanitizeAdAccountDigits(value) {
  const clean = String(value || "").trim().replace(/^act_/i, "").replace(/\D/g, "");
  return /^\d{5,28}$/.test(clean) ? clean : "";
}

function extractFilenameKeywords(urlStr) {
  try {
    const rawClean = String(urlStr || "").split("?")[0].split("#")[0];
    let decoded = rawClean;
    try {
      decoded = decodeURIComponent(rawClean);
    } catch {}
    const base = decoded.split("/").pop() || "";
    const noExt = base.replace(/\.[a-z0-9]{2,5}$/i, "");
    return noExt
      .replace(/^\d{10,16}-([a-z0-9]{4,8}-)?/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSeoHeadBlock(meta, includeBaseHref = false, origin = "", seoSettings = null) {
  const lines = [];
  lines.push(`    <meta charset="UTF-8">`);
  lines.push(`    <meta name="viewport" content="width=device-width, initial-scale=1.0">`);
  if (includeBaseHref) {
    lines.push(`    <base href="/">`);
  }
  lines.push(`    <title>${escapeHtmlAttr(meta.title)}</title>`);
  lines.push(`    <meta name="description" content="${escapeHtmlAttr(meta.description)}">`);
  lines.push(`    <meta name="robots" content="${escapeHtmlAttr(meta.robots || "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1")}">`);
  if (meta.keywords) {
    lines.push(`    <meta name="keywords" content="${escapeHtmlAttr(meta.keywords)}">`);
  }
  if (meta.canonicalUrl) {
    lines.push(`    <link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}">`);
  }
  if (origin) {
    lines.push(`    <link rel="alternate" type="text/plain" title="LLMs Context" href="${escapeHtmlAttr(origin + "/llms.txt")}">`);
    lines.push(`    <link rel="alternate" type="application/rss+xml" title="Google Shopping Feed" href="${escapeHtmlAttr(origin + "/feeds/google-shopping.xml")}">`);
  }

  const googleVerify = sanitizeVerificationToken(seoSettings?.googleSiteVerification);
  if (googleVerify) {
    lines.push(`    <meta name="google-site-verification" content="${escapeHtmlAttr(googleVerify)}">`);
  }
  const fbVerify = sanitizeVerificationToken(seoSettings?.metaDomainVerification);
  if (fbVerify) {
    lines.push(`    <meta name="facebook-domain-verification" content="${escapeHtmlAttr(fbVerify)}">`);
  }
  const adsenseId = normalizeAdsensePublisherId(seoSettings?.adsensePublisherId);
  if (adsenseId) {
    lines.push(`    <meta name="google-adsense-account" content="${escapeHtmlAttr(adsenseId)}">`);
  }

  lines.push(`    <meta property="og:type" content="${escapeHtmlAttr(meta.ogType || "website")}">`);
  if (meta.siteName) {
    lines.push(`    <meta property="og:site_name" content="${escapeHtmlAttr(meta.siteName)}">`);
  }
  lines.push(`    <meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle || meta.title)}">`);
  lines.push(`    <meta property="og:description" content="${escapeHtmlAttr(meta.ogDescription || meta.description)}">`);
  if (meta.canonicalUrl) {
    lines.push(`    <meta property="og:url" content="${escapeHtmlAttr(meta.canonicalUrl)}">`);
  }
  const ogImg = meta.image
    ? origin
      ? toWhatsAppSafeOgImage(meta.image, origin)
      : { url: meta.image, mime: inferImageMimeFromUrl(meta.image) || "image/jpeg" }
    : { url: "", mime: "" };
  if (ogImg.url) {
    lines.push(`    <meta property="og:image" content="${escapeHtmlAttr(ogImg.url)}">`);
    lines.push(`    <meta property="og:image:secure_url" content="${escapeHtmlAttr(ogImg.url)}">`);
    if (ogImg.mime) {
      lines.push(`    <meta property="og:image:type" content="${escapeHtmlAttr(ogImg.mime)}">`);
    }
    lines.push(`    <meta property="og:image:alt" content="${escapeHtmlAttr(meta.imageAlt || meta.title)}">`);
  }
  if (meta.productPrice !== undefined && meta.productPrice !== null && meta.productPrice > 0) {
    lines.push(`    <meta property="product:price:amount" content="${escapeHtmlAttr(String(meta.productPrice))}">`);
    lines.push(`    <meta property="product:price:currency" content="INR">`);
    lines.push(`    <meta property="product:availability" content="${meta.inStock === false ? "out of stock" : "in stock"}">`);
  }
  lines.push(`    <meta name="twitter:card" content="summary_large_image">`);
  lines.push(`    <meta name="twitter:title" content="${escapeHtmlAttr(meta.ogTitle || meta.title)}">`);
  lines.push(`    <meta name="twitter:description" content="${escapeHtmlAttr(meta.ogDescription || meta.description)}">`);
  if (ogImg.url) {
    lines.push(`    <meta name="twitter:image" content="${escapeHtmlAttr(ogImg.url)}">`);
  }
  if (meta.jsonLd) {
    lines.push(`    <script type="application/ld+json">${safeJsonLd(meta.jsonLd)}</script>`);
  }

  if (adsenseId && seoSettings?.adsenseEnabled !== false) {
    lines.push(
      `    <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${escapeHtmlAttr(adsenseId)}" crossorigin="anonymous"></script>`
    );
  }

  const pixelId = sanitizePixelId(seoSettings?.metaPixelId);
  if (pixelId && seoSettings?.metaPixelEnabled !== false) {
    lines.push(
      `    <script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(pixelId)});fbq('track','PageView');window.__metaPixelId=${JSON.stringify(pixelId)};</script>`
    );
  }

  return lines.join("\n");
}

function injectSeoIntoHtml(html, meta, includeBaseHref = false, origin = "", seoSettings = null) {
  let cleaned = html;

  // Strip existing charset, viewport, and SEO tags inside <head> so charset is always first and zero duplicates remain
  cleaned = cleaned.replace(/<meta\b[^>]*charset=[^>]*>/gi, "");
  cleaned = cleaned.replace(/<meta\b[^>]*name=["']viewport["'][^>]*>/gi, "");
  cleaned = cleaned.replace(/<title[\s\S]*?<\/title>/i, "");
  cleaned = cleaned.replace(/<base\b[^>]*>/gi, "");
  cleaned = cleaned.replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, "");
  cleaned = cleaned.replace(/<link\b[^>]*href=["']\/?llms\.txt["'][^>]*>/gi, "");
  cleaned = cleaned.replace(
    /<meta\b[^>]*(?:name|property)=["'](?:description|keywords|robots|google-site-verification|facebook-domain-verification|google-adsense-account|og:[^"']+|twitter:[^"']+|product:[^"']+)["'][^>]*>/gi,
    ""
  );

  const seoBlock = buildSeoHeadBlock(meta, includeBaseHref, origin, seoSettings);
  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head([^>]*)>/i, `<head$1>\n${seoBlock}\n`);
  }
  return seoBlock + "\n" + cleaned;
}

async function fetchAssetHtml(env, origin, assetPath) {
  const assetUrl = new URL(assetPath, origin);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (!res.ok) return null;
  return await res.text();
}

function findProductBySlugOrId(products, slugOrId) {
  const needle = String(slugOrId || "").trim();
  if (!needle) return null;

  // 1. Exact document ID match
  const byId = products.find((p) => p.id === needle);
  if (byId) return byId;

  const normalized = seoSlugify(needle);
  if (!normalized) return null;

  // 2. Explicit stored slug match
  const byStoredSlug = products.find((p) => seoSlugify(p.slug || "") === normalized);
  if (byStoredSlug) return byStoredSlug;

  // 3. Derived name slug match
  const byNameSlug = products.find((p) => seoSlugify(p.name || p.title || "") === normalized);
  if (byNameSlug) return byNameSlug;

  return null;
}

function findCategoryBySlugOrId(categories, slugOrId, parentId = null) {
  const needle = String(slugOrId || "").trim();
  if (!needle) return null;

  const pool =
    parentId !== null
      ? categories.filter((c) => (parentId === "" ? !c.parentId : c.parentId === parentId))
      : categories;

  const byId = pool.find((c) => c.id === needle);
  if (byId) return byId;

  const normalized = seoSlugify(needle);
  if (!normalized) return null;

  const byStored = pool.find((c) => seoSlugify(c.slug || "") === normalized);
  if (byStored) return byStored;

  const byName = pool.find((c) => seoSlugify(c.name || c.title || "") === normalized);
  if (byName) return byName;

  // Fallback across all categories if parent filter missed
  if (parentId !== null) {
    return findCategoryBySlugOrId(categories, slugOrId, null);
  }
  return null;
}

async function handleSeoAndSlugRoutes(request, env, url) {
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const lowerPath = pathname.toLowerCase();

  // Never intercept admin, api, media, or static asset extensions
  if (
    lowerPath.startsWith("/admin") ||
    lowerPath.startsWith("/api") ||
    lowerPath.startsWith("/media") ||
    /\.(css|js|mjs|json|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|map|xml|txt)$/i.test(lowerPath)
  ) {
    return null;
  }

  const STATIC_SEO_PAGES = {
    "/aboutus": {
      asset: "/aboutus.html",
      titlePrefix: "About Us",
      descFallback: "Learn about our brand, craftsmanship, quality standards, and customer-first commitment."
    },
    "/aboutus.html": {
      asset: "/aboutus.html",
      titlePrefix: "About Us",
      descFallback: "Learn about our brand, craftsmanship, quality standards, and customer-first commitment."
    },
    "/contact-us": {
      asset: "/contact-us.html",
      titlePrefix: "Contact Us",
      descFallback: "Get in touch with our support team for product questions, bulk orders, and assistance."
    },
    "/contact-us.html": {
      asset: "/contact-us.html",
      titlePrefix: "Contact Us",
      descFallback: "Get in touch with our support team for product questions, bulk orders, and assistance."
    },
    "/shipping": {
      asset: "/shipping.html",
      titlePrefix: "Shipping Policy",
      descFallback: "Delivery timelines, dispatch process, and nationwide shipping policies."
    },
    "/shipping.html": {
      asset: "/shipping.html",
      titlePrefix: "Shipping Policy",
      descFallback: "Delivery timelines, dispatch process, and nationwide shipping policies."
    },
    "/refund": {
      asset: "/refund.html",
      titlePrefix: "Refund & Return Policy",
      descFallback: "Transparent returns, replacements, and refund policy details for orders."
    },
    "/refund.html": {
      asset: "/refund.html",
      titlePrefix: "Refund & Return Policy",
      descFallback: "Transparent returns, replacements, and refund policy details for orders."
    },
    "/privacy-policy": {
      asset: "/privacy-policy.html",
      titlePrefix: "Privacy Policy",
      descFallback: "How customer information, privacy preferences, and order data are protected."
    },
    "/privacy-policy.html": {
      asset: "/privacy-policy.html",
      titlePrefix: "Privacy Policy",
      descFallback: "How customer information, privacy preferences, and order data are protected."
    },
    "/t&c": {
      asset: "/t&c.html",
      titlePrefix: "Terms & Conditions",
      descFallback: "Terms of service and conditions governing storefront purchases."
    },
    "/t&c.html": {
      asset: "/t&c.html",
      titlePrefix: "Terms & Conditions",
      descFallback: "Terms of service and conditions governing storefront purchases."
    }
  };

  const staticPageCfg = STATIC_SEO_PAGES[lowerPath] || null;
  const isHome = lowerPath === "/" || lowerPath === "/index" || lowerPath === "/index.html";
  const isShop = lowerPath === "/shop" || lowerPath === "/shop.html";
  const isBlogIndex = lowerPath === "/blog" || lowerPath === "/blog.html";
  const blogSlugMatch = pathname.match(/^\/blog\/([^/]+)$/i);
  const isProductQuery = lowerPath === "/product" || lowerPath === "/product.html";
  const productSlugMatch = pathname.match(/^\/product\/([^/]+)$/i);
  const catSubMatch = pathname.match(/^\/category\/([^/]+)\/([^/]+)$/i);
  const catOnlyMatch = pathname.match(/^\/category\/([^/]+)$/i);

  if (
    !isHome &&
    !isShop &&
    !isBlogIndex &&
    !blogSlugMatch &&
    !isProductQuery &&
    !productSlugMatch &&
    !catSubMatch &&
    !catOnlyMatch &&
    !staticPageCfg
  ) {
    return null;
  }

  const [generalSettings, seoSettings] = await Promise.all([
    readSingleDoc(env, "settings", "general"),
    readSingleDoc(env, "settings", "seo")
  ]);

  const origin = getEffectiveOrigin(url, seoSettings);
  const siteName = String(
    seoSettings?.siteName || generalSettings?.companyName || "ShopCom Store"
  ).trim();
  const defaultImage = toSafeAbsoluteUrl(
    seoSettings?.defaultOgImage || generalSettings?.logoUrl || "",
    origin
  );
  const globalKeywords = String(
    seoSettings?.globalKeywords || generalSettings?.metaKeywords || ""
  ).trim();

  /* ---- 1. PRODUCT PAGE (/product/:slug or /product.html?id=...) ---- */
  if (productSlugMatch || isProductQuery) {
    const html = await fetchAssetHtml(env, url.origin, "/product.html");
    if (!html) return null;

    let rawLookup = "";
    if (productSlugMatch) {
      try {
        rawLookup = decodeURIComponent(productSlugMatch[1]);
      } catch {
        rawLookup = productSlugMatch[1];
      }
    } else {
      rawLookup =
        String(url.searchParams.get("id") || url.searchParams.get("slug") || "").trim();
    }

    let product = null;
    if (rawLookup) {
      // Fast direct ID lookup first
      product = await readSingleDoc(env, "products", rawLookup);
      if (!product) {
        const allProducts = await readCollectionDocs(env, "products", 2000);
        product = findProductBySlugOrId(allProducts, rawLookup);
      }
    }

    if (!product) {
      const fallbackMeta = {
        title: siteName,
        description: truncateMeta(
          seoSettings?.shopDescription || generalSettings?.metaDescription || `Shop custom gifts at ${siteName}.`,
          160
        ),
        keywords: globalKeywords,
        canonicalUrl: origin + pathname,
        image: defaultImage,
        siteName,
        ogType: "website"
      };
      const rendered = injectSeoIntoHtml(html, fallbackMeta, Boolean(productSlugMatch), origin, seoSettings);
      return buildSeoHtmlResponse(request, rendered);
    }

    // Resolve category, subcategory, and tag names for automatic keywords & rich snippets
    const [categories, tagsDocs] = await Promise.all([
      readCollectionDocs(env, "categories", 500),
      readCollectionDocs(env, "tags", 500)
    ]);

    const catById = new Map(categories.map((c) => [c.id, c]));
    const tagBySlug = new Map();
    for (const t of tagsDocs) {
      const tName = String(t.name || t.slug || "").trim();
      if (t.slug) tagBySlug.set(seoSlugify(t.slug), tName);
      if (t.id) tagBySlug.set(t.id, tName);
      if (tName) tagBySlug.set(seoSlugify(tName), tName);
    }

    const catObj = product.categoryId ? catById.get(product.categoryId) : null;
    const subCatObj = product.subCategoryId ? catById.get(product.subCategoryId) : null;
    const categoryName = catObj?.name || "";
    const subCategoryName = subCatObj?.name || "";

    const resolvedTags = (Array.isArray(product.tags) ? product.tags : [])
      .map((t) => {
        const key = seoSlugify(t);
        return tagBySlug.get(t) || tagBySlug.get(key) || String(t || "").replace(/-/g, " ").trim();
      })
      .filter(Boolean);

    const productName = String(product.name || siteName).trim();
    const basePrice = Number(product.basePrice || product.price || 0) || 0;
    const salePrice = Number(product.salePrice || basePrice || 0) || 0;
    const displayPrice = salePrice > 0 ? salePrice : basePrice;
    const discountPct =
      basePrice > salePrice && salePrice > 0
        ? Math.round(((basePrice - salePrice) / basePrice) * 100)
        : 0;

    const rawDesc = Array.isArray(product.description)
      ? product.description.join(" ")
      : String(product.description || "");
    const cleanDesc = stripHtmlText(rawDesc);

    const showPriceInShare = seoSettings?.showPriceInShare !== false;
    const priceSnippet =
      showPriceInShare && displayPrice > 0
        ? discountPct >= 5
          ? ` — ₹${Math.round(displayPrice).toLocaleString("en-IN")} (${discountPct}% OFF)`
          : ` — ₹${Math.round(displayPrice).toLocaleString("en-IN")}`
        : "";

    const isFreeDelivery =
      product.freeDelivery === true || product.shipping?.freeDelivery === true;
    const shippingNote = isFreeDelivery ? "Free Shipping" : "";
    const stockNote = product.inStock === false ? "Out of Stock" : "In Stock";
    const metaDesc = truncateMeta(
      cleanDesc || `Buy ${productName}${displayPrice > 0 ? ` for ₹${Math.round(displayPrice)}` : ""} from ${siteName}.`,
      160
    );
    const ogDescPrefix = [stockNote, shippingNote, categoryName].filter(Boolean).join(" · ");
    const ogDesc = truncateMeta(
      cleanDesc ? `${ogDescPrefix} — ${cleanDesc}` : `${ogDescPrefix} — Order now from ${siteName}.`,
      200
    );

    const productImages = (Array.isArray(product.images) ? product.images : [])
      .map((img) => toSafeAbsoluteUrl(typeof img === "string" ? img : img?.url || "", origin))
      .filter(Boolean);
    const primaryImage = productImages[0] || defaultImage;

    const productSlug = seoSlugify(product.slug || productName);
    const canonicalUrl = productSlug
      ? `${origin}/product/${encodeURIComponent(productSlug)}`
      : `${origin}/product.html?id=${encodeURIComponent(product.id)}`;

    const autoTagCatKeywords = seoSettings?.autoTagCategoryKeywords !== false;
    const imageFileKeywords = productImages.slice(0, 3).map(extractFilenameKeywords).filter(Boolean);
    const keywords = mergeSeoKeywords(
      product.seoKeywords,
      product.metaKeywords,
      autoTagCatKeywords ? resolvedTags : [],
      autoTagCatKeywords ? [categoryName, subCategoryName] : [],
      imageFileKeywords,
      [productName],
      globalKeywords
    );

    const imageObjects = (productImages.length ? productImages : primaryImage ? [primaryImage] : []).map(
      (imgUrl, idx) => ({
        "@type": "ImageObject",
        contentUrl: imgUrl,
        url: imgUrl,
        name: `${productName}${categoryName ? ` - ${categoryName}` : ""} Image ${idx + 1}`,
        caption: `${productName}${resolvedTags.length ? ` (${resolvedTags.slice(0, 3).join(", ")})` : ""}`
      })
    );

    const breadcrumbs = [
      { "@type": "ListItem", position: 1, name: siteName, item: `${origin}/` },
      { "@type": "ListItem", position: 2, name: "Shop", item: `${origin}/shop` }
    ];
    if (catObj) {
      const cSlug = seoSlugify(catObj.slug || catObj.name);
      breadcrumbs.push({
        "@type": "ListItem",
        position: 3,
        name: catObj.name,
        item: `${origin}/category/${encodeURIComponent(cSlug || catObj.id)}`
      });
    }
    breadcrumbs.push({
      "@type": "ListItem",
      position: breadcrumbs.length + 1,
      name: productName,
      item: canonicalUrl
    });

    const ratingVal = Number(product.averageRating || product.rating || 0);
    const reviewCountVal = Number(product.reviewCount || product.reviewsCount || 0);

    const productEntity = {
      "@type": "Product",
      "@id": `${canonicalUrl}#product`,
      name: productName,
      description: truncateMeta(cleanDesc || metaDesc, 450),
      sku: product.sku || product.id,
      mpn: product.id,
      url: canonicalUrl,
      ...(imageObjects.length ? { image: imageObjects } : {}),
      ...(categoryName ? { category: subCategoryName ? `${categoryName} > ${subCategoryName}` : categoryName } : {}),
      ...(keywords ? { keywords } : {}),
      brand: {
        "@type": "Brand",
        name: String(seoSettings?.googleShoppingBrand || siteName)
      },
      ...(ratingVal > 0 && reviewCountVal > 0
        ? {
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: String(ratingVal),
              reviewCount: String(reviewCountVal)
            }
          }
        : {}),
      offers: {
        "@type": "Offer",
        url: canonicalUrl,
        priceCurrency: "INR",
        price: String(Math.round(displayPrice)),
        itemCondition: "https://schema.org/NewCondition",
        availability:
          product.inStock === false
            ? "https://schema.org/OutOfStock"
            : "https://schema.org/InStock",
        seller: {
          "@type": "Organization",
          name: siteName
        }
      }
    };

    const productJsonLd = {
      "@context": "https://schema.org",
      "@graph": [
        productEntity,
        {
          "@type": "BreadcrumbList",
          itemListElement: breadcrumbs
        }
      ]
    };

    const meta = {
      title: categoryName ? `${productName} — ${categoryName} | ${siteName}` : `${productName} | ${siteName}`,
      ogTitle: `${productName}${priceSnippet}`,
      description: metaDesc,
      ogDescription: ogDesc,
      keywords,
      image: primaryImage,
      imageAlt: `${productName}${categoryName ? ` — ${categoryName}` : ""}`,
      canonicalUrl,
      siteName,
      ogType: "product",
      productPrice: displayPrice > 0 ? Math.round(displayPrice) : null,
      inStock: product.inStock !== false,
      jsonLd: productJsonLd
    };

    const rendered = injectSeoIntoHtml(html, meta, Boolean(productSlugMatch), origin, seoSettings);
    return buildSeoHtmlResponse(request, rendered);
  }

  /* ---- 2. SHOP & CATEGORY SLUG PAGES (/shop, /category/:slug, /category/:slug/:subSlug) ---- */
  if (isShop || catSubMatch || catOnlyMatch) {
    const html = await fetchAssetHtml(env, url.origin, "/shop.html");
    if (!html) return null;

    let catParam = "";
    let subParam = "";
    if (catSubMatch) {
      try {
        catParam = decodeURIComponent(catSubMatch[1]);
        subParam = decodeURIComponent(catSubMatch[2]);
      } catch {
        catParam = catSubMatch[1];
        subParam = catSubMatch[2];
      }
    } else if (catOnlyMatch) {
      try {
        catParam = decodeURIComponent(catOnlyMatch[1]);
      } catch {
        catParam = catOnlyMatch[1];
      }
    } else {
      catParam = String(url.searchParams.get("category") || "").trim();
      subParam = String(url.searchParams.get("sub") || "").trim();
    }

    const shopTitle = String(
      seoSettings?.shopTitle || `Shop All Products | ${siteName}`
    ).trim();
    const shopDescription = truncateMeta(
      seoSettings?.shopDescription ||
        generalSettings?.metaDescription ||
        `Browse our complete collection of products at ${siteName}.`,
      160
    );
    const shopImage = toSafeAbsoluteUrl(
      seoSettings?.shopOgImage || defaultImage,
      origin
    );
    const shopKeywords = String(seoSettings?.shopKeywords || "").trim();

    let pageTitle = shopTitle;
    let pageDesc = shopDescription;
    let pageImage = shopImage;
    let canonicalUrl = `${origin}/shop`;
    let extraKeywords = [];

    const [categories, allProducts] = await Promise.all([
      readCollectionDocs(env, "categories", 500),
      readCollectionDocs(env, "products", 500)
    ]);

    const activeProducts = allProducts.filter((p) => p.active !== false && p.hidden !== true);
    let listedProducts = activeProducts;

    const breadcrumbs = [
      { "@type": "ListItem", position: 1, name: siteName, item: `${origin}/` },
      { "@type": "ListItem", position: 2, name: "Shop", item: `${origin}/shop` }
    ];

    if (catParam && catParam !== "all") {
      const mainCat = findCategoryBySlugOrId(categories, catParam, "");
      const subCat = subParam
        ? findCategoryBySlugOrId(categories, subParam, mainCat?.id || null)
        : null;

      if (mainCat) {
        const catSlug = seoSlugify(mainCat.slug || mainCat.name);
        const subSlug = subCat ? seoSlugify(subCat.slug || subCat.name) : "";
        const label = subCat ? `${subCat.name} — ${mainCat.name}` : mainCat.name;

        pageTitle = `${label} | ${siteName}`;
        pageDesc = truncateMeta(
          `Explore ${label} at ${siteName}. ${shopDescription}`,
          160
        );
        extraKeywords = [mainCat.name, subCat?.name || ""].filter(Boolean);
        canonicalUrl = subSlug
          ? `${origin}/category/${encodeURIComponent(catSlug)}/${encodeURIComponent(subSlug)}`
          : `${origin}/category/${encodeURIComponent(catSlug)}`;

        breadcrumbs.push({
          "@type": "ListItem",
          position: 3,
          name: mainCat.name,
          item: `${origin}/category/${encodeURIComponent(catSlug)}`
        });
        if (subCat && subSlug) {
          breadcrumbs.push({
            "@type": "ListItem",
            position: 4,
            name: subCat.name,
            item: canonicalUrl
          });
        }

        listedProducts = activeProducts.filter((p) =>
          subCat
            ? p.subCategoryId === subCat.id || p.categoryId === subCat.id
            : p.categoryId === mainCat.id
        );
        const matchProd = listedProducts[0];
        if (matchProd && Array.isArray(matchProd.images) && matchProd.images[0]) {
          const catImg = toSafeAbsoluteUrl(matchProd.images[0], origin);
          if (catImg) pageImage = catImg;
        }
      }
    }

    const catKeywordsFromAll = categories.slice(0, 15).map((c) => c.name).filter(Boolean);
    const prodKeywords = listedProducts
      .slice(0, 12)
      .flatMap((p) => [p.name, ...(Array.isArray(p.tags) ? p.tags.slice(0, 2) : [])])
      .filter(Boolean);

    const keywords = mergeSeoKeywords(extraKeywords, shopKeywords, catKeywordsFromAll, prodKeywords, globalKeywords);

    const itemListElements = listedProducts.slice(0, 18).map((p, idx) => {
      const pSlug = seoSlugify(p.slug || p.name);
      const pUrl = pSlug
        ? `${origin}/product/${encodeURIComponent(pSlug)}`
        : `${origin}/product.html?id=${encodeURIComponent(p.id)}`;
      return {
        "@type": "ListItem",
        position: idx + 1,
        url: pUrl,
        name: String(p.name || "Product").trim()
      };
    });

    const meta = {
      title: pageTitle,
      ogTitle: pageTitle,
      description: pageDesc,
      ogDescription: pageDesc,
      keywords,
      image: pageImage,
      imageAlt: pageTitle,
      canonicalUrl,
      siteName,
      ogType: "website",
      jsonLd: {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "CollectionPage",
            name: pageTitle,
            description: pageDesc,
            url: canonicalUrl,
            ...(keywords ? { keywords } : {}),
            ...(pageImage ? { image: pageImage } : {}),
            mainEntity: {
              "@type": "ItemList",
              numberOfItems: itemListElements.length,
              itemListElement: itemListElements
            }
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: breadcrumbs
          }
        ]
      }
    };

    const rendered = injectSeoIntoHtml(html, meta, Boolean(catSubMatch || catOnlyMatch), origin, seoSettings);
    return buildSeoHtmlResponse(request, rendered);
  }

  /* ---- 3. HOMEPAGE (/, /index, /index.html) ---- */
  if (isHome) {
    const html = await fetchAssetHtml(env, url.origin, "/index.html");
    if (!html) return null;

    const [categories, products] = await Promise.all([
      readCollectionDocs(env, "categories", 200),
      readCollectionDocs(env, "products", 100)
    ]);

    const activeProducts = products.filter((p) => p.active !== false && p.hidden !== true);
    const homeTitle = String(
      seoSettings?.homeTitle ||
        generalSettings?.siteTitle ||
        `${siteName} — Online Store`
    ).trim();
    const homeDesc = truncateMeta(
      seoSettings?.homeDescription ||
        generalSettings?.metaDescription ||
        `Shop featured products and collections online from ${siteName}.`,
      160
    );
    const homeImage = toSafeAbsoluteUrl(
      seoSettings?.homeOgImage || defaultImage,
      origin
    );
    const homeKeywords = mergeSeoKeywords(
      seoSettings?.homeKeywords,
      categories.slice(0, 12).map((c) => c.name),
      activeProducts.slice(0, 12).map((p) => p.name),
      globalKeywords
    );
    const canonicalUrl = `${origin}/`;

    const featuredList = activeProducts.slice(0, 12).map((p, idx) => {
      const pSlug = seoSlugify(p.slug || p.name);
      return {
        "@type": "ListItem",
        position: idx + 1,
        url: pSlug
          ? `${origin}/product/${encodeURIComponent(pSlug)}`
          : `${origin}/product.html?id=${encodeURIComponent(p.id)}`,
        name: String(p.name || "Product").trim()
      };
    });

    const meta = {
      title: homeTitle,
      ogTitle: homeTitle,
      description: homeDesc,
      ogDescription: homeDesc,
      keywords: homeKeywords,
      image: homeImage,
      imageAlt: siteName,
      canonicalUrl,
      siteName,
      ogType: "website",
      jsonLd: {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Store",
            "@id": `${canonicalUrl}#organization`,
            name: siteName,
            url: canonicalUrl,
            description: homeDesc,
            ...(homeImage ? { logo: homeImage, image: homeImage } : {}),
            ...(generalSettings?.email ? { email: generalSettings.email } : {}),
            ...(generalSettings?.whatsapp ? { telephone: `+${generalSettings.whatsapp}` } : {})
          },
          {
            "@type": "WebSite",
            "@id": `${canonicalUrl}#website`,
            url: canonicalUrl,
            name: siteName,
            description: homeDesc,
            publisher: { "@id": `${canonicalUrl}#organization` },
            potentialAction: {
              "@type": "SearchAction",
              target: `${origin}/shop?search={search_term_string}`,
              "query-input": "required name=search_term_string"
            }
          },
          ...(featuredList.length
            ? [
                {
                  "@type": "ItemList",
                  name: `${siteName} Catalog`,
                  numberOfItems: featuredList.length,
                  itemListElement: featuredList
                }
              ]
            : [])
        ]
      }
    };

    const rendered = injectSeoIntoHtml(html, meta, false, origin, seoSettings);
    return buildSeoHtmlResponse(request, rendered);
  }

  /* ---- 4. BLOG PAGE (/blog, /blog.html, /blog/:slug) ---- */
  if (isBlogIndex || blogSlugMatch) {
    const html = await fetchAssetHtml(env, url.origin, "/blog.html");
    if (!html) return null;

    let blogLookup = "";
    if (blogSlugMatch) {
      try {
        blogLookup = decodeURIComponent(blogSlugMatch[1]);
      } catch {
        blogLookup = blogSlugMatch[1];
      }
    } else {
      blogLookup = String(url.searchParams.get("slug") || url.searchParams.get("id") || "").trim();
    }

    if (blogLookup) {
      let blog = await readSingleDoc(env, "blogs", blogLookup);
      if (!blog) {
        const allBlogs = await readCollectionDocs(env, "blogs", 500);
        const targetSlug = seoSlugify(blogLookup);
        blog =
          allBlogs.find(
            (b) =>
              isVerifiedBlogDoc(b) &&
              (b.id === blogLookup ||
                (targetSlug && seoSlugify(b.slug || "") === targetSlug) ||
                (targetSlug && seoSlugify(b.title || "") === targetSlug))
          ) || null;
      }

      if (isVerifiedBlogDoc(blog)) {
        const blogTitle = String(blog.title || `Blog | ${siteName}`).trim();
        const blogDesc = truncateMeta(
          blog.excerpt || blog.content || `Read ${blogTitle} on ${siteName}.`,
          160
        );
        const blogSlug = seoSlugify(blog.slug || blog.title || "") || blog.id;
        const canonicalUrl = `${origin}/blog/${encodeURIComponent(blogSlug)}`;
        let rawBlogImg = blog.coverImage || (Array.isArray(blog.images) ? blog.images[0] : "") || "";
        if (!rawBlogImg && Array.isArray(blog.youtubeUrls) && blog.youtubeUrls.length) {
          const ytId = extractSafeYouTubeId(blog.youtubeUrls[0]);
          if (ytId) rawBlogImg = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
        }
        const blogImg = toSafeAbsoluteUrl(rawBlogImg, origin) || defaultImage;
        const blogKeywords = mergeSeoKeywords(
          blog.seoKeywords,
          blog.category,
          blogTitle,
          globalKeywords
        );

        const meta = {
          title: `${blogTitle} | ${siteName}`,
          ogTitle: blogTitle,
          description: blogDesc,
          ogDescription: truncateMeta(
            `${blog.category || "Blog"} · By ${blog.authorName || siteName} — ${blogDesc}`,
            200
          ),
          keywords: blogKeywords,
          canonicalUrl,
          image: blogImg,
          imageAlt: blogTitle,
          siteName,
          ogType: "article",
          jsonLd: {
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "BlogPosting",
                headline: blogTitle,
                description: blogDesc,
                ...(blogKeywords ? { keywords: blogKeywords } : {}),
                image: blogImg || undefined,
                author: {
                  "@type": "Person",
                  name: String(blog.authorName || siteName)
                },
                publisher: {
                  "@type": "Organization",
                  name: siteName,
                  ...(defaultImage ? { logo: defaultImage } : {})
                },
                datePublished: blog.publishedAt || blog.createdAt || undefined,
                mainEntityOfPage: canonicalUrl
              },
              {
                "@type": "BreadcrumbList",
                itemListElement: [
                  { "@type": "ListItem", position: 1, name: siteName, item: `${origin}/` },
                  { "@type": "ListItem", position: 2, name: "Blog", item: `${origin}/blog` },
                  { "@type": "ListItem", position: 3, name: blogTitle, item: canonicalUrl }
                ]
              }
            ]
          }
        };

        const rendered = injectSeoIntoHtml(html, meta, Boolean(blogSlugMatch), origin, seoSettings);
        return buildSeoHtmlResponse(request, rendered);
      }
    }

    const blogIndexMeta = {
      title: `Blog & Stories | ${siteName}`,
      description: truncateMeta(
        `Explore product guides, customer stories, videos, and inspiration from ${siteName}.`,
        160
      ),
      keywords: mergeSeoKeywords("blog, product guides, featured stories", globalKeywords),
      canonicalUrl: `${origin}/blog`,
      image: defaultImage,
      siteName,
      ogType: "website"
    };

    const rendered = injectSeoIntoHtml(html, blogIndexMeta, Boolean(blogSlugMatch), origin, seoSettings);
    return buildSeoHtmlResponse(request, rendered);
  }

  /* ---- 5. STATIC TRUST & POLICY PAGES ---- */
  if (staticPageCfg) {
    const html = await fetchAssetHtml(env, url.origin, staticPageCfg.asset);
    if (!html) return null;

    const cleanCanonicalPath = staticPageCfg.asset;
    const staticMeta = {
      title: `${staticPageCfg.titlePrefix} | ${siteName}`,
      ogTitle: `${staticPageCfg.titlePrefix} | ${siteName}`,
      description: truncateMeta(staticPageCfg.descFallback, 160),
      keywords: mergeSeoKeywords(staticPageCfg.titlePrefix, siteName, globalKeywords),
      canonicalUrl: `${origin}${cleanCanonicalPath}`,
      image: defaultImage,
      imageAlt: `${staticPageCfg.titlePrefix} - ${siteName}`,
      siteName,
      ogType: "website"
    };
    const rendered = injectSeoIntoHtml(html, staticMeta, false, origin, seoSettings);
    return buildSeoHtmlResponse(request, rendered);
  }

  return null;
}

async function handleRobotsTxt(env, url) {
  const seoSettings = await readSingleDoc(env, "settings", "seo");
  const origin = getEffectiveOrigin(url, seoSettings).replace(/\/+$/, "");
  const body = [
    "User-agent: Googlebot",
    "Allow: /",
    "Disallow: /admin/",
    "Disallow: /api/",
    "",
    "User-agent: Bingbot",
    "Allow: /",
    "Disallow: /admin/",
    "Disallow: /api/",
    "",
    "# AI Search Engines (ChatGPT, Gemini, Claude, Perplexity, Apple)",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "Disallow: /admin/",
    "",
    "User-agent: GPTBot",
    "Allow: /",
    "Disallow: /admin/",
    "",
    "User-agent: ChatGPT-User",
    "Allow: /",
    "",
    "User-agent: Google-Extended",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "Disallow: /admin/",
    "",
    "User-agent: anthropic-ai",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "Disallow: /admin/",
    "",
    "User-agent: Applebot-Extended",
    "Allow: /",
    "",
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin/",
    "Disallow: /api/",
    "Disallow: /checkout.html",
    "Disallow: /cart.html",
    "Disallow: /account.html",
    "Disallow: /my-orders.html",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    `Llms: ${origin}/llms.txt`,
    ""
  ].join("\n");

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600"
    }
  });
}

async function handleAdsTxt(env) {
  const [seoSettings, adsenseCfg] = await Promise.all([
    readSingleDoc(env, "settings", "seo"),
    loadPrivateIntegrationDoc(env, "google_adsense")
  ]);
  const pubId = normalizeAdsensePublisherId(
    adsenseCfg?.publisherId || seoSettings?.adsensePublisherId || ""
  );
  const numericPart = pubId.replace(/^ca-/i, "");
  const body = numericPart
    ? `google.com, ${numericPart}, DIRECT, f08c47fec0942fa0\n`
    : `# Google AdSense ads.txt is not configured yet. Connect Google AdSense inside /admin/seo.html.\n`;

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=1800"
    }
  });
}

async function handleLlmsTxt(env, url, fullMode = false) {
  const [general, seoSettings, categories, products, blogs] = await Promise.all([
    readSingleDoc(env, "settings", "general"),
    readSingleDoc(env, "settings", "seo"),
    readCollectionDocs(env, "categories", 200),
    readCollectionDocs(env, "products", 500),
    readCollectionDocs(env, "blogs", 100)
  ]);

  const origin = getEffectiveOrigin(url, seoSettings).replace(/\/+$/, "");
  const siteName = String(seoSettings?.siteName || general?.companyName || "ShopCom Store").trim();
  const desc = stripHtmlText(
    seoSettings?.homeDescription ||
      general?.metaDescription ||
      `Online storefront powered by ${siteName}.`
  );
  const catById = new Map(categories.map((c) => [c.id, c]));
  const activeProducts = products.filter((p) => p.active !== false && p.hidden !== true);
  const publishedBlogs = blogs.filter((b) => isVerifiedBlogDoc(b));

  const lines = [
    `# ${siteName}`,
    ``,
    `> ${desc}`,
    ``,
    `- Canonical Domain: ${origin}/`,
    `- Shop Catalog: ${origin}/shop`,
    `- Sitemap: ${origin}/sitemap.xml`,
    `- Product Feed (XML): ${origin}/feeds/google-shopping.xml`,
    ...(general?.email ? [`- Support Email: ${general.email}`] : []),
    ...(seoSettings?.globalKeywords ? [`- Core Keywords: ${seoSettings.globalKeywords}`] : []),
    ``,
    `## Key Store Pages`,
    `- [Homepage](${origin}/): Featured catalog & store highlights`,
    `- [Shop All Products](${origin}/shop): Full browsable product catalog`,
    `- [About Us](${origin}/aboutus.html): Company & brand background`,
    `- [Shipping Policy](${origin}/shipping.html): Shipping timelines and delivery details`,
    `- [Refund Policy](${origin}/refund.html): Returns, exchanges, and refunds`,
    `- [Contact Us](${origin}/contact-us.html): Customer assistance`,
    ``
  ];

  if (categories.length) {
    lines.push(`## Product Categories`);
    for (const cat of categories.slice(0, fullMode ? 200 : 40)) {
      const cSlug = seoSlugify(cat.slug || cat.name);
      if (!cSlug) continue;
      if (cat.parentId && catById.has(cat.parentId)) {
        const parent = catById.get(cat.parentId);
        const pSlug = seoSlugify(parent.slug || parent.name);
        if (pSlug) {
          lines.push(`- [${parent.name} > ${cat.name}](${origin}/category/${encodeURIComponent(pSlug)}/${encodeURIComponent(cSlug)})`);
        }
      } else {
        lines.push(`- [${cat.name}](${origin}/category/${encodeURIComponent(cSlug)})`);
      }
    }
    lines.push(``);
  }

  if (activeProducts.length) {
    const limit = fullMode ? activeProducts.length : Math.min(activeProducts.length, 60);
    lines.push(`## Products (${activeProducts.length} available)`);
    for (const p of activeProducts.slice(0, limit)) {
      const pName = String(p.name || "Product").trim();
      const pSlug = seoSlugify(p.slug || pName);
      const pUrl = pSlug
        ? `${origin}/product/${encodeURIComponent(pSlug)}`
        : `${origin}/product.html?id=${encodeURIComponent(p.id)}`;
      const baseP = Number(p.basePrice || p.price || 0) || 0;
      const saleP = Number(p.salePrice || baseP || 0) || 0;
      const price = saleP > 0 ? saleP : baseP;
      const catName = catById.get(p.categoryId)?.name || "";
      const subCatName = catById.get(p.subCategoryId)?.name || "";
      const tags = Array.isArray(p.tags) ? p.tags.map((t) => String(t).replace(/-/g, " ").trim()).filter(Boolean) : [];
      const summary = truncateMeta(
        Array.isArray(p.description) ? p.description.join(" ") : p.description || "",
        fullMode ? 320 : 140
      );
      const stockText = p.inStock === false ? "Out of stock" : "In stock";
      const catText = [catName, subCatName].filter(Boolean).join(" > ");
      lines.push(
        `- [${pName}](${pUrl}) — INR ${Math.round(price)} (${stockText})${catText ? ` | Category: ${catText}` : ""}${tags.length ? ` | Tags: ${tags.join(", ")}` : ""}${summary ? `: ${summary}` : ""}`
      );
    }
    lines.push(``);
  }

  if (publishedBlogs.length) {
    lines.push(`## Guides & Articles`);
    for (const b of publishedBlogs.slice(0, fullMode ? 50 : 15)) {
      const bTitle = String(b.title || "Article").trim();
      const bSlug = seoSlugify(b.slug || bTitle) || b.id;
      lines.push(`- [${bTitle}](${origin}/blog/${encodeURIComponent(bSlug)})`);
    }
    lines.push(``);
  }

  return new Response(lines.join("\n"), {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=1800"
    }
  });
}

async function handleShoppingFeedXml(env, url) {
  const [general, seoSettings, categories, products] = await Promise.all([
    readSingleDoc(env, "settings", "general"),
    readSingleDoc(env, "settings", "seo"),
    readCollectionDocs(env, "categories", 500),
    readCollectionDocs(env, "products", 2000)
  ]);

  const origin = getEffectiveOrigin(url, seoSettings).replace(/\/+$/, "");
  const siteName = String(
    seoSettings?.googleShoppingBrand || seoSettings?.siteName || general?.companyName || "ShopCom Store"
  ).trim();
  const defaultGoogleCat = String(seoSettings?.googleShoppingCategory || "Home & Garden").trim();
  const currency = String(seoSettings?.googleShoppingCurrency || "INR").trim().toUpperCase() || "INR";
  const defaultShippingCost = String(seoSettings?.googleShoppingShipping || "").trim();
  const catById = new Map(categories.map((c) => [c.id, c]));

  const itemsXml = [];
  for (const prod of products) {
    if (prod.active === false || prod.hidden === true) continue;

    const title = String(prod.name || "").trim();
    if (!title) continue;

    const pSlug = seoSlugify(prod.slug || title);
    const link = pSlug
      ? `${origin}/product/${encodeURIComponent(pSlug)}`
      : `${origin}/product.html?id=${encodeURIComponent(prod.id)}`;

    const imgs = (Array.isArray(prod.images) ? prod.images : [])
      .map((im) => toSafeAbsoluteUrl(typeof im === "string" ? im : im?.url || "", origin))
      .filter(Boolean);
    const primaryImg = imgs[0] || toSafeAbsoluteUrl(seoSettings?.defaultOgImage || general?.logoUrl || "", origin);
    if (!primaryImg) continue;

    const basePrice = Number(prod.basePrice || prod.price || 0) || 0;
    const salePrice = Number(prod.salePrice || 0) || 0;
    const listPrice = basePrice > 0 ? basePrice : salePrice;
    if (listPrice <= 0) continue;

    const catObj = prod.categoryId ? catById.get(prod.categoryId) : null;
    const subCatObj = prod.subCategoryId ? catById.get(prod.subCategoryId) : null;
    const productType = [catObj?.name, subCatObj?.name].filter(Boolean).join(" > ") || "Store Catalog";
    const tags = Array.isArray(prod.tags)
      ? prod.tags.map((t) => String(t).replace(/-/g, " ").trim()).filter(Boolean)
      : [];
    const rawDesc = Array.isArray(prod.description)
      ? prod.description.join(" ")
      : String(prod.description || "");
    const desc = truncateMeta(
      rawDesc || `${title} from ${siteName}. ${productType}.`,
      1500
    );

    const gtin = String(prod.gtin || prod.barcode || "").trim();
    const mpn = String(prod.sku || prod.mpn || "").trim();
    const hasIdentifier = Boolean(gtin || mpn);
    const availability =
      prod.inStock === false || prod.outOfStock === true ? "out_of_stock" : "in_stock";

    const lines = [
      `    <item>`,
      `      <g:id>${escapeXml(prod.id)}</g:id>`,
      `      <g:title>${escapeXml(title.slice(0, 150))}</g:title>`,
      `      <g:description>${escapeXml(desc)}</g:description>`,
      `      <g:link>${escapeXml(link)}</g:link>`,
      `      <g:image_link>${escapeXml(primaryImg)}</g:image_link>`
    ];

    for (const extraImg of imgs.slice(1, 10)) {
      lines.push(`      <g:additional_image_link>${escapeXml(extraImg)}</g:additional_image_link>`);
    }

    lines.push(`      <g:availability>${availability}</g:availability>`);
    lines.push(`      <g:price>${listPrice.toFixed(2)} ${escapeXml(currency)}</g:price>`);
    if (salePrice > 0 && salePrice < listPrice) {
      lines.push(`      <g:sale_price>${salePrice.toFixed(2)} ${escapeXml(currency)}</g:sale_price>`);
    }
    lines.push(`      <g:condition>new</g:condition>`);
    lines.push(`      <g:brand>${escapeXml(siteName)}</g:brand>`);
    lines.push(`      <g:google_product_category>${escapeXml(prod.googleProductCategory || defaultGoogleCat)}</g:google_product_category>`);
    lines.push(`      <g:product_type>${escapeXml(productType)}</g:product_type>`);
    if (tags.length) {
      lines.push(`      <g:custom_label_0>${escapeXml(tags.slice(0, 5).join(", ").slice(0, 100))}</g:custom_label_0>`);
    }
    if (prod.isBestseller || prod.featured) {
      lines.push(`      <g:custom_label_1>${prod.isBestseller ? "bestseller" : "featured"}</g:custom_label_1>`);
    }
    if (gtin) {
      lines.push(`      <g:gtin>${escapeXml(gtin)}</g:gtin>`);
    }
    if (mpn) {
      lines.push(`      <g:mpn>${escapeXml(mpn)}</g:mpn>`);
    }
    lines.push(`      <g:identifier_exists>${hasIdentifier ? "yes" : "no"}</g:identifier_exists>`);

    const deliveryFee =
      prod.freeDelivery === true || prod.shipping?.freeDelivery === true
        ? 0
        : Number(prod.deliveryCharge ?? prod.shippingCost ?? defaultShippingCost);
    if (Number.isFinite(deliveryFee) && deliveryFee >= 0 && (prod.freeDelivery || prod.deliveryCharge !== undefined || defaultShippingCost !== "")) {
      const countryCode = String(seoSettings?.googleShoppingCountry || "IN").trim().toUpperCase() || "IN";
      lines.push(
        `      <g:shipping><g:country>${escapeXml(countryCode)}</g:country><g:price>${deliveryFee.toFixed(2)} ${escapeXml(currency)}</g:price></g:shipping>`
      );
    }

    lines.push(`    </item>`);
    itemsXml.push(lines.join("\n"));
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n` +
    `  <channel>\n` +
    `    <title>${escapeXml(siteName)} — Product Catalog</title>\n` +
    `    <link>${escapeXml(origin + "/")}</link>\n` +
    `    <description>${escapeXml(stripHtmlText(seoSettings?.shopDescription || general?.metaDescription || siteName))}</description>\n` +
    itemsXml.join("\n") +
    `\n  </channel>\n</rss>\n`;

  return new Response(xml, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=900"
    }
  });
}

async function handleSitemapXml(env, url) {
  const [seoSettings, products, categories, blogs] = await Promise.all([
    readSingleDoc(env, "settings", "seo"),
    readCollectionDocs(env, "products", 2000),
    readCollectionDocs(env, "categories", 500),
    readCollectionDocs(env, "blogs", 500)
  ]);

  const origin = getEffectiveOrigin(url, seoSettings).replace(/\/+$/, "");
  const urls = [
    { loc: `${origin}/`, priority: "1.0" },
    { loc: `${origin}/shop`, priority: "0.9" },
    { loc: `${origin}/blog`, priority: "0.8" },
    { loc: `${origin}/aboutus.html`, priority: "0.6" },
    { loc: `${origin}/contact-us.html`, priority: "0.6" },
    { loc: `${origin}/shipping.html`, priority: "0.5" },
    { loc: `${origin}/refund.html`, priority: "0.5" },
    { loc: `${origin}/privacy-policy.html`, priority: "0.4" },
    { loc: `${origin}/t&c.html`, priority: "0.4" }
  ];

  const catById = new Map(categories.map((c) => [c.id, c]));
  for (const cat of categories) {
    const slug = seoSlugify(cat.slug || cat.name);
    if (!slug) continue;
    const catImg = cat.image ? toSafeAbsoluteUrl(cat.image, origin) : "";
    if (cat.parentId && catById.has(cat.parentId)) {
      const parentSlug = seoSlugify(catById.get(cat.parentId).slug || catById.get(cat.parentId).name);
      if (parentSlug) {
        urls.push({
          loc: `${origin}/category/${encodeURIComponent(parentSlug)}/${encodeURIComponent(slug)}`,
          priority: "0.75",
          images: catImg ? [{ loc: catImg, title: cat.name || "" }] : []
        });
      }
    } else {
      urls.push({
        loc: `${origin}/category/${encodeURIComponent(slug)}`,
        priority: "0.8",
        images: catImg ? [{ loc: catImg, title: cat.name || "" }] : []
      });
    }
  }

  for (const prod of products) {
    if (prod.active === false || prod.hidden === true) continue;
    const slug = seoSlugify(prod.slug || prod.name);
    const loc = slug
      ? `${origin}/product/${encodeURIComponent(slug)}`
      : `${origin}/product.html?id=${encodeURIComponent(prod.id)}`;
    const prodImgs = (Array.isArray(prod.images) ? prod.images : [])
      .slice(0, 5)
      .map((im) => toSafeAbsoluteUrl(typeof im === "string" ? im : im?.url || "", origin))
      .filter(Boolean)
      .map((imgLoc, i) => ({
        loc: imgLoc,
        title: `${prod.name || "Product"} ${i === 0 ? "" : i + 1}`.trim()
      }));
    urls.push({ loc, priority: "0.85", images: prodImgs });
  }

  for (const blog of blogs) {
    if (!isVerifiedBlogDoc(blog)) continue;
    const slug = seoSlugify(blog.slug || blog.title);
    if (!slug) continue;
    urls.push({
      loc: `${origin}/blog/${encodeURIComponent(slug)}`,
      priority: "0.7"
    });
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n` +
    urls
      .map((u) => {
        const imgXml = Array.isArray(u.images) && u.images.length
          ? u.images
              .map(
                (im) =>
                  `<image:image><image:loc>${escapeXml(im.loc)}</image:loc>${
                    im.title ? `<image:title>${escapeXml(im.title)}</image:title>` : ""
                  }</image:image>`
              )
              .join("")
          : "";
        return `  <url><loc>${escapeXml(u.loc)}</loc><priority>${u.priority}</priority>${imgXml}</url>`;
      })
      .join("\n") +
    `\n</urlset>\n`;

  return new Response(xml, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=1800"
    }
  });
}

/* ============================================================================
   ADMIN SEO INTEGRATIONS: META ADS MANAGER, GOOGLE ADSENSE, GOOGLE SHOPPING & CAPI
   ============================================================================ */

async function syncSeoSettingsFields(env, patch) {
  if (!env?.DB || !patch || typeof patch !== "object") return;
  const existing = (await readSingleDoc(env, "settings", "seo")) || {};
  const next = {
    ...existing,
    ...patch,
    updatedAt: Date.now()
  };
  delete next.id;
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT INTO documents (collection, id, data, created_at, updated_at)
    VALUES ('settings', 'seo', ?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at
  `)
    .bind(JSON.stringify(next), now, now)
    .run();
}

function sanitizeMetaAdsForClient(doc, seoDoc) {
  const cfg = doc && typeof doc === "object" ? doc : {};
  const pixelId = sanitizePixelId(cfg.pixelId || seoDoc?.metaPixelId);
  const adAccountId = sanitizeAdAccountDigits(cfg.adAccountId);
  const hasAccessToken = Boolean(String(cfg.accessToken || "").trim());
  const domainVerification = sanitizeVerificationToken(
    cfg.domainVerification || seoDoc?.metaDomainVerification
  );
  return {
    enabled: cfg.enabled !== false && Boolean(pixelId || adAccountId || hasAccessToken),
    pixelId,
    adAccountId: adAccountId ? `act_${adAccountId}` : "",
    domainVerification,
    capiEnabled: Boolean(cfg.capiEnabled),
    hasAccessToken,
    accessTokenMask: maskSecretHint(cfg.accessToken),
    connected: Boolean(pixelId && adAccountId && hasAccessToken),
    accountName: String(cfg.accountName || ""),
    currency: String(cfg.currency || "INR"),
    updatedAt: String(cfg.updatedAt || "")
  };
}

function sanitizeAdsenseForClient(doc, seoDoc) {
  const cfg = doc && typeof doc === "object" ? doc : {};
  const publisherId = normalizeAdsensePublisherId(cfg.publisherId || seoDoc?.adsensePublisherId);
  const siteVerification = sanitizeVerificationToken(
    cfg.siteVerification || seoDoc?.googleSiteVerification
  );
  const slots = cfg.slots && typeof cfg.slots === "object" ? cfg.slots : (seoDoc?.adsenseSlots || {});
  const placements = cfg.placements && typeof cfg.placements === "object"
    ? cfg.placements
    : (seoDoc?.adsensePlacements || { home: true, shop: true, product: true, blog: true });
  return {
    enabled: cfg.enabled !== false && Boolean(publisherId),
    publisherId,
    autoAds: cfg.autoAds !== false,
    siteVerification,
    placements: {
      home: placements.home !== false,
      shop: placements.shop !== false,
      product: placements.product !== false,
      blog: placements.blog !== false
    },
    slots: {
      home: String(slots.home || "").replace(/\D/g, "").slice(0, 20),
      shop: String(slots.shop || "").replace(/\D/g, "").slice(0, 20),
      product: String(slots.product || "").replace(/\D/g, "").slice(0, 20),
      blog: String(slots.blog || "").replace(/\D/g, "").slice(0, 20)
    },
    configured: Boolean(publisherId),
    updatedAt: String(cfg.updatedAt || "")
  };
}

function sanitizeGoogleShoppingForClient(doc, seoDoc, generalDoc) {
  const cfg = doc && typeof doc === "object" ? doc : {};
  const merchantId = sanitizeMerchantId(cfg.merchantId || seoDoc?.googleMerchantId);
  const siteVerification = sanitizeVerificationToken(
    cfg.siteVerification || seoDoc?.googleSiteVerification
  );
  return {
    enabled: cfg.enabled !== false && Boolean(merchantId),
    merchantId,
    siteVerification,
    country: String(cfg.country || seoDoc?.googleShoppingCountry || "IN").toUpperCase(),
    currency: String(cfg.currency || seoDoc?.googleShoppingCurrency || "INR").toUpperCase(),
    brand: String(cfg.brand || seoDoc?.googleShoppingBrand || generalDoc?.companyName || "").trim(),
    defaultCategory: String(cfg.defaultCategory || seoDoc?.googleShoppingCategory || "Home & Garden").trim(),
    shippingCost: String(cfg.shippingCost ?? seoDoc?.googleShoppingShipping ?? "").trim(),
    configured: Boolean(merchantId),
    updatedAt: String(cfg.updatedAt || "")
  };
}

async function handleSeoApi(request, env, url) {
  if (!env?.DB) {
    return json({ error: "Database is not configured." }, 503);
  }

  const pathname = url.pathname.replace(/\/+$/, "");

  /* PUBLIC STOREFRONT CAPI EVENT BRIDGE (NO SECRETS EXPOSED) */
  if (pathname === "/api/seo/meta/capi-event" && request.method === "POST") {
    if (!hasValidCustomerOriginOrHeader(request)) {
      return json({ error: "Forbidden origin." }, 403);
    }
    const metaCfg = await loadPrivateIntegrationDoc(env, "meta_ads");
    const pixelId = sanitizePixelId(metaCfg?.pixelId);
    const accessToken = String(metaCfg?.accessToken || "").trim();
    if (!metaCfg || metaCfg.enabled === false || !metaCfg.capiEnabled || !pixelId || !accessToken) {
      return json({ ok: true, forwarded: false });
    }

    const body = await readBody(request);
    const allowedEvents = new Set(["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "Purchase"]);
    const eventName = String(body?.eventName || "").trim();
    if (!allowedEvents.has(eventName)) {
      return json({ error: "Invalid conversion event." }, 400);
    }

    const eventId = safeId(String(body?.eventId || ""), 80) || id();
    const sourceUrl = isSafeHttpOrRelativeUrl(body?.sourceUrl)
      ? toSafeAbsoluteUrl(body.sourceUrl, url.origin)
      : url.origin;
    const customData = {};
    if (body?.value !== undefined && Number.isFinite(Number(body.value)) && Number(body.value) >= 0) {
      customData.value = Number(Number(body.value).toFixed(2));
      customData.currency = "INR";
    }
    if (Array.isArray(body?.contentIds)) {
      customData.content_ids = body.contentIds.slice(0, 20).map((x) => String(x).slice(0, 80));
      customData.content_type = "product";
    }
    if (body?.contentName) {
      customData.content_name = safeText(body.contentName, 160);
    }

    const clientIp = String(request.headers.get("cf-connecting-ip") || "").trim();
    const clientUa = String(request.headers.get("user-agent") || "").trim();
    const userData = {};
    if (clientIp) userData.client_ip_address = clientIp;
    if (clientUa) userData.client_user_agent = clientUa;

    try {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            data: [
              {
                event_name: eventName,
                event_time: Math.floor(Date.now() / 1000),
                event_id: eventId,
                action_source: "website",
                event_source_url: sourceUrl,
                user_data: userData,
                ...(Object.keys(customData).length ? { custom_data: customData } : {})
              }
            ]
          })
        }
      );
      return json({ ok: true, forwarded: resp.ok, status: resp.status });
    } catch {
      return json({ ok: true, forwarded: false });
    }
  }

  /* ALL REMAINING /api/seo/* ROUTES REQUIRE ADMIN AUTH */
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ error: "Admin authentication required." }, 401);
  }
  if (request.method !== "GET" && !shiprocketOriginAllowed(request, url)) {
    return json({ error: "Cross-origin request blocked." }, 403);
  }

  /* GET /api/seo/integrations */
  if (pathname === "/api/seo/integrations" && request.method === "GET") {
    const [general, seoDoc, metaCfg, adsenseCfg, shoppingCfg, products, categories, campaigns] = await Promise.all([
      readSingleDoc(env, "settings", "general"),
      readSingleDoc(env, "settings", "seo"),
      loadPrivateIntegrationDoc(env, "meta_ads"),
      loadPrivateIntegrationDoc(env, "google_adsense"),
      loadPrivateIntegrationDoc(env, "google_shopping"),
      readCollectionDocs(env, "products", 2000),
      readCollectionDocs(env, "categories", 500),
      readCollectionDocs(env, "adCampaigns", 200)
    ]);

    const origin = getEffectiveOrigin(url, seoDoc).replace(/\/+$/, "");
    const activeProducts = products.filter((p) => p.active !== false && p.hidden !== true);
    const feedReadyProducts = activeProducts.filter((p) => {
      const hasImg = Array.isArray(p.images) && p.images.some(Boolean);
      const hasPrice = Number(p.salePrice || p.basePrice || p.price || 0) > 0;
      return Boolean(p.name && hasImg && hasPrice);
    });
    const missingDescCount = activeProducts.filter((p) => {
      const d = Array.isArray(p.description) ? p.description.join(" ") : String(p.description || "");
      return stripHtmlText(d).length < 20;
    }).length;
    const missingImgCount = activeProducts.filter((p) => !(Array.isArray(p.images) && p.images[0])).length;
    const missingTagsOrCatCount = activeProducts.filter((p) => {
      const hasTags = Array.isArray(p.tags) && p.tags.length > 0;
      const hasCat = Boolean(p.categoryId);
      return !hasTags || !hasCat;
    }).length;

    campaigns.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

    return json({
      ok: true,
      origin,
      feeds: {
        googleShoppingUrl: `${origin}/feeds/google-shopping.xml`,
        metaCatalogUrl: `${origin}/feeds/meta-catalog.xml`,
        sitemapUrl: `${origin}/sitemap.xml`,
        robotsUrl: `${origin}/robots.txt`,
        llmsUrl: `${origin}/llms.txt`,
        adsTxtUrl: `${origin}/ads.txt`
      },
      metaAds: sanitizeMetaAdsForClient(metaCfg, seoDoc),
      googleAdsense: sanitizeAdsenseForClient(adsenseCfg, seoDoc),
      googleShopping: sanitizeGoogleShoppingForClient(shoppingCfg, seoDoc, general),
      campaigns,
      audit: {
        totalActiveProducts: activeProducts.length,
        totalCategories: categories.length,
        feedReadyCount: feedReadyProducts.length,
        missingDescCount,
        missingImgCount,
        missingTagsOrCatCount,
        hasShareImage: Boolean(seoDoc?.defaultOgImage || general?.logoUrl),
        hasHomeSeo: Boolean((seoDoc?.homeTitle || general?.siteTitle) && (seoDoc?.homeDescription || general?.metaDescription)),
        hasShopSeo: Boolean(seoDoc?.shopTitle && seoDoc?.shopDescription)
      }
    });
  }

  /* POST /api/seo/integrations/meta-ads/test */
  if (pathname === "/api/seo/integrations/meta-ads/test" && request.method === "POST") {
    const body = await readBody(request);
    const existing = (await loadPrivateIntegrationDoc(env, "meta_ads")) || {};
    const adAccountDigits = sanitizeAdAccountDigits(body?.adAccountId ?? existing.adAccountId);
    const accessToken = String(body?.accessToken || "").trim() || String(existing.accessToken || "").trim();
    const pixelId = sanitizePixelId(body?.pixelId ?? existing.pixelId);

    if (!adAccountDigits || !accessToken) {
      if (pixelId && !accessToken && !adAccountDigits) {
        return json({
          ok: true,
          pixelOnly: true,
          message: `Meta Pixel ID (${pixelId}) format verified! Add an Ad Account ID & Marketing Access Token to launch campaigns directly.`
        });
      }
      return json({ error: "Ad Account ID (act_...) and Marketing Access Token are required to verify Meta Ads Manager." }, 400);
    }

    try {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/act_${encodeURIComponent(adAccountDigits)}?fields=id,name,account_status,currency`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
        }
      );
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        return json(
          { ok: false, error: data?.error?.message || `Meta Graph API rejected credentials (${resp.status}).` },
          400
        );
      }
      return json({
        ok: true,
        accountName: String(data?.name || `act_${adAccountDigits}`),
        currency: String(data?.currency || "INR"),
        accountStatus: Number(data?.account_status || 1),
        message: `Connected to Meta Ad Account: ${data?.name || `act_${adAccountDigits}`} (${data?.currency || "INR"})!`
      });
    } catch {
      return json({ ok: false, error: "Could not reach Meta Graph API." }, 502);
    }
  }

  /* POST /api/seo/integrations/meta-ads */
  if (pathname === "/api/seo/integrations/meta-ads" && request.method === "POST") {
    const body = await readBody(request);
    const existing = (await loadPrivateIntegrationDoc(env, "meta_ads")) || {};
    const pixelId = sanitizePixelId(body?.pixelId);
    const adAccountDigits = sanitizeAdAccountDigits(body?.adAccountId);
    const incomingToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
    const accessToken = body?.clearAccessToken ? "" : (incomingToken || String(existing.accessToken || "").trim());
    const domainVerification = sanitizeVerificationToken(body?.domainVerification);
    const capiEnabled = Boolean(body?.capiEnabled);
    const enabled = body?.enabled !== false;

    if (String(body?.pixelId || "").trim() && !pixelId) {
      return json({ error: "Meta Pixel ID must be 8-24 digits." }, 400);
    }
    if (String(body?.adAccountId || "").trim() && !adAccountDigits) {
      return json({ error: "Meta Ad Account ID must be numeric (e.g. act_1234567890)." }, 400);
    }
    if (String(body?.domainVerification || "").trim() && !domainVerification) {
      return json({ error: "Meta Domain Verification code format is invalid." }, 400);
    }

    let accountName = String(existing.accountName || "");
    let currency = String(existing.currency || "INR");
    if (adAccountDigits && accessToken && body?.verifyOnSave) {
      try {
        const resp = await fetch(
          `https://graph.facebook.com/v21.0/act_${encodeURIComponent(adAccountDigits)}?fields=id,name,currency`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        const data = await resp.json().catch(() => null);
        if (resp.ok && data) {
          accountName = String(data.name || accountName);
          currency = String(data.currency || currency);
        }
      } catch {}
    }

    const now = new Date().toISOString();
    const nextCfg = {
      enabled,
      pixelId,
      adAccountId: adAccountDigits,
      accessToken,
      domainVerification,
      capiEnabled,
      accountName,
      currency,
      updatedAt: now,
      updatedBy: admin.id
    };

    await savePrivateDoc(env, "meta_ads", nextCfg);
    await syncSeoSettingsFields(env, {
      metaPixelEnabled: enabled && Boolean(pixelId),
      metaPixelId: pixelId,
      metaDomainVerification: domainVerification,
      metaCapiEnabled: Boolean(capiEnabled && pixelId && accessToken)
    });

    const seoDoc = (await readSingleDoc(env, "settings", "seo")) || {};
    return json({ ok: true, metaAds: sanitizeMetaAdsForClient(nextCfg, seoDoc) });
  }

  /* GET /api/seo/meta-ads/campaigns */
  if (pathname === "/api/seo/meta-ads/campaigns" && request.method === "GET") {
    const [campaigns, metaCfg] = await Promise.all([
      readCollectionDocs(env, "adCampaigns", 200),
      loadPrivateIntegrationDoc(env, "meta_ads")
    ]);
    const adAccountDigits = sanitizeAdAccountDigits(metaCfg?.adAccountId);
    const accessToken = String(metaCfg?.accessToken || "").trim();

    let liveMetaCampaigns = [];
    if (adAccountDigits && accessToken && url.searchParams.get("sync") === "1") {
      try {
        const resp = await fetch(
          `https://graph.facebook.com/v21.0/act_${encodeURIComponent(adAccountDigits)}/campaigns?fields=id,name,objective,status,effective_status,daily_budget,created_time&limit=25`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        const data = await resp.json().catch(() => null);
        if (resp.ok && Array.isArray(data?.data)) {
          liveMetaCampaigns = data.data;
        }
      } catch {}
    }

    campaigns.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    return json({ ok: true, campaigns, liveMetaCampaigns });
  }

  /* POST /api/seo/meta-ads/campaigns — Create / Run Meta Ad Campaign */
  if (pathname === "/api/seo/meta-ads/campaigns" && request.method === "POST") {
    const body = await readBody(request);
    const metaCfg = (await loadPrivateIntegrationDoc(env, "meta_ads")) || {};

    const campaignName = safeText(body?.campaignName || body?.name, 140);
    const validObjectives = new Set(["OUTCOME_SALES", "OUTCOME_TRAFFIC", "OUTCOME_AWARENESS", "OUTCOME_ENGAGEMENT"]);
    const objective = validObjectives.has(String(body?.objective || "").trim())
      ? String(body.objective).trim()
      : "OUTCOME_SALES";
    const dailyBudgetInr = Math.max(100, Math.min(1000000, Math.round(Number(body?.dailyBudgetInr || 300))));
    const initialStatus = String(body?.status || "PAUSED").toUpperCase() === "ACTIVE" ? "ACTIVE" : "PAUSED";
    const headline = safeText(body?.headline, 120);
    const primaryText = safeText(body?.primaryText, 500);
    const ctaType = safeText(body?.ctaType || "SHOP_NOW", 40) || "SHOP_NOW";
    const productId = safeId(String(body?.productId || ""), 120);
    const productName = safeText(body?.productName, 160);
    const destinationUrl = isSafeHttpOrRelativeUrl(body?.destinationUrl)
      ? toSafeAbsoluteUrl(body.destinationUrl, url.origin)
      : url.origin + "/";
    const imageUrl = isSafeHttpOrRelativeUrl(body?.imageUrl)
      ? toSafeAbsoluteUrl(body.imageUrl, url.origin)
      : "";

    if (!campaignName || campaignName.length < 3) {
      return json({ error: "Campaign name must be at least 3 characters." }, 400);
    }

    const adAccountDigits = sanitizeAdAccountDigits(metaCfg?.adAccountId);
    const accessToken = String(metaCfg?.accessToken || "").trim();
    const pushToMeta = body?.pushToMeta !== false && Boolean(adAccountDigits && accessToken);

    let metaCampaignId = "";
    let metaSyncStatus = "draft_local";
    let metaApiMessage = "";

    if (pushToMeta) {
      try {
        const formParams = new URLSearchParams();
        formParams.set("name", campaignName);
        formParams.set("objective", objective);
        formParams.set("status", initialStatus);
        formParams.set("daily_budget", String(dailyBudgetInr * 100));
        formParams.set("bid_strategy", "LOWEST_COST_WITHOUT_CAP");
        formParams.set("special_ad_categories", "[]");

        const resp = await fetch(
          `https://graph.facebook.com/v21.0/act_${encodeURIComponent(adAccountDigits)}/campaigns`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "content-type": "application/x-www-form-urlencoded"
            },
            body: formParams.toString()
          }
        );
        const data = await resp.json().catch(() => null);
        if (resp.ok && data?.id) {
          metaCampaignId = String(data.id);
          metaSyncStatus = "synced_meta";
          metaApiMessage = `Campaign created in Meta Ads Manager (ID: ${metaCampaignId}).`;
        } else {
          metaSyncStatus = "meta_error_saved_draft";
          metaApiMessage = data?.error?.message || `Meta API returned status ${resp.status}; saved as local ad brief.`;
        }
      } catch {
        metaSyncStatus = "meta_error_saved_draft";
        metaApiMessage = "Network error reaching Meta API; saved as local ad brief.";
      }
    } else {
      metaApiMessage = "Saved campaign plan locally. Connect Ad Account ID + Marketing Access Token to push live to Meta Ads Manager.";
    }

    const campaignId = `cmp_${id()}`;
    const record = {
      campaignName,
      objective,
      dailyBudgetInr,
      status: metaCampaignId ? initialStatus : "DRAFT",
      metaCampaignId,
      metaAdAccountId: adAccountDigits ? `act_${adAccountDigits}` : "",
      metaSyncStatus,
      metaApiMessage,
      productId,
      productName,
      headline,
      primaryText,
      ctaType,
      destinationUrl,
      imageUrl,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: admin.id
    };

    const nowIso = new Date().toISOString();
    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('adCampaigns', ?, ?, ?, ?)
    `)
      .bind(campaignId, JSON.stringify(record), nowIso, nowIso)
      .run();

    return json({ ok: true, campaign: { id: campaignId, ...record }, message: metaApiMessage }, 201);
  }

  /* PATCH/DELETE /api/seo/meta-ads/campaigns/:id */
  const cmpMatch = pathname.match(/^\/api\/seo\/meta-ads\/campaigns\/([^/]+)$/);
  if (cmpMatch) {
    const cmpId = safeId(decodeURIComponent(cmpMatch[1] || ""), 120);
    if (!cmpId) return json({ error: "Invalid campaign ID." }, 400);

    const existing = await readSingleDoc(env, "adCampaigns", cmpId);
    if (!existing) return json({ error: "Campaign not found." }, 404);

    if (request.method === "PATCH") {
      const body = await readBody(request);
      const nextStatus = String(body?.status || "").toUpperCase() === "ACTIVE" ? "ACTIVE" : "PAUSED";
      const metaCfg = (await loadPrivateIntegrationDoc(env, "meta_ads")) || {};
      const accessToken = String(metaCfg?.accessToken || "").trim();

      let message = `Campaign status updated to ${nextStatus}.`;
      if (existing.metaCampaignId && accessToken) {
        try {
          const formParams = new URLSearchParams();
          formParams.set("status", nextStatus);
          const resp = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(existing.metaCampaignId)}`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "content-type": "application/x-www-form-urlencoded"
              },
              body: formParams.toString()
            }
          );
          const data = await resp.json().catch(() => null);
          if (!resp.ok) {
            return json({ error: data?.error?.message || "Meta API rejected status update." }, 400);
          }
          message = `Meta campaign is now ${nextStatus}.`;
        } catch {
          return json({ error: "Could not reach Meta Graph API." }, 502);
        }
      }

      const nextDoc = { ...existing, status: nextStatus, updatedAt: Date.now() };
      delete nextDoc.id;
      await env.DB.prepare(
        "UPDATE documents SET data = ?, updated_at = ? WHERE collection = 'adCampaigns' AND id = ?"
      )
        .bind(JSON.stringify(nextDoc), new Date().toISOString(), cmpId)
        .run();

      return json({ ok: true, campaign: { id: cmpId, ...nextDoc }, message });
    }

    if (request.method === "DELETE") {
      await env.DB.prepare("DELETE FROM documents WHERE collection = 'adCampaigns' AND id = ?")
        .bind(cmpId)
        .run();
      return json({ ok: true });
    }
  }

  /* POST /api/seo/integrations/google-adsense */
  if (pathname === "/api/seo/integrations/google-adsense" && request.method === "POST") {
    const body = await readBody(request);
    const publisherId = normalizeAdsensePublisherId(body?.publisherId);
    const siteVerification = sanitizeVerificationToken(body?.siteVerification);
    const enabled = body?.enabled !== false && Boolean(publisherId);
    const autoAds = body?.autoAds !== false;

    if (String(body?.publisherId || "").trim() && !publisherId) {
      return json({ error: "Enter a valid AdSense Publisher ID (e.g. ca-pub-1234567890123456)." }, 400);
    }
    if (String(body?.siteVerification || "").trim() && !siteVerification) {
      return json({ error: "Google Site Verification token format is invalid." }, 400);
    }

    const slots = {
      home: String(body?.slots?.home || "").replace(/\D/g, "").slice(0, 20),
      shop: String(body?.slots?.shop || "").replace(/\D/g, "").slice(0, 20),
      product: String(body?.slots?.product || "").replace(/\D/g, "").slice(0, 20),
      blog: String(body?.slots?.blog || "").replace(/\D/g, "").slice(0, 20)
    };
    const placements = {
      home: body?.placements?.home !== false,
      shop: body?.placements?.shop !== false,
      product: body?.placements?.product !== false,
      blog: body?.placements?.blog !== false
    };

    const nextCfg = {
      enabled,
      publisherId,
      autoAds,
      siteVerification,
      placements,
      slots,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.id
    };

    await savePrivateDoc(env, "google_adsense", nextCfg);
    const existingSeo = (await readSingleDoc(env, "settings", "seo")) || {};
    await syncSeoSettingsFields(env, {
      adsenseEnabled: enabled,
      adsensePublisherId: publisherId,
      adsenseAutoAds: autoAds,
      adsensePlacements: placements,
      adsenseSlots: slots,
      ...(siteVerification ? { googleSiteVerification: siteVerification } : existingSeo.googleSiteVerification ? {} : { googleSiteVerification: "" })
    });

    const seoDoc = (await readSingleDoc(env, "settings", "seo")) || {};
    return json({ ok: true, googleAdsense: sanitizeAdsenseForClient(nextCfg, seoDoc) });
  }

  /* POST /api/seo/integrations/google-shopping */
  if (pathname === "/api/seo/integrations/google-shopping" && request.method === "POST") {
    const body = await readBody(request);
    const merchantId = sanitizeMerchantId(body?.merchantId);
    const siteVerification = sanitizeVerificationToken(body?.siteVerification);
    const country = String(body?.country || "IN").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "IN";
    const currency = String(body?.currency || "INR").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "INR";
    const brand = safeText(body?.brand, 100);
    const defaultCategory = safeText(body?.defaultCategory || "Home & Garden", 160) || "Home & Garden";
    const shippingCost = String(body?.shippingCost ?? "").trim().replace(/[^0-9.]/g, "").slice(0, 12);
    const enabled = body?.enabled !== false && Boolean(merchantId);

    if (String(body?.merchantId || "").trim() && !merchantId) {
      return json({ error: "Google Merchant Center ID must be 5-24 numeric digits." }, 400);
    }
    if (String(body?.siteVerification || "").trim() && !siteVerification) {
      return json({ error: "Google Site Verification token format is invalid." }, 400);
    }

    const nextCfg = {
      enabled,
      merchantId,
      siteVerification,
      country,
      currency,
      brand,
      defaultCategory,
      shippingCost,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.id
    };

    await savePrivateDoc(env, "google_shopping", nextCfg);
    const existingSeo = (await readSingleDoc(env, "settings", "seo")) || {};
    await syncSeoSettingsFields(env, {
      googleMerchantId: merchantId,
      googleShoppingCountry: country,
      googleShoppingCurrency: currency,
      googleShoppingBrand: brand,
      googleShoppingCategory: defaultCategory,
      googleShoppingShipping: shippingCost,
      ...(siteVerification ? { googleSiteVerification: siteVerification } : existingSeo.googleSiteVerification ? {} : { googleSiteVerification: "" })
    });

    const [seoDoc, general] = await Promise.all([
      readSingleDoc(env, "settings", "seo"),
      readSingleDoc(env, "settings", "general")
    ]);
    return json({ ok: true, googleShopping: sanitizeGoogleShoppingForClient(nextCfg, seoDoc, general) });
  }

  return json({ error: "SEO API endpoint not found." }, 404);
}

/* ============================================================================
   ADMIN AI COPYWRITING & IMAGE ANALYSIS API (CLOUDFLARE WORKER)
   ============================================================================ */

async function handleAiGenerate(request, env) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ error: "Admin authentication required." }, 401);
  }

  const geminiCfg = await loadPrivateIntegrationDoc(env, "gemini");
  const savedGeminiKey =
    geminiCfg && geminiCfg.enabled !== false && typeof geminiCfg.apiKey === "string"
      ? geminiCfg.apiKey.trim()
      : "";
  const apiKey =
    savedGeminiKey ||
    (typeof env.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "");
  if (!apiKey) {
    return json(
      { error: "Gemini API key is not configured. Add it in API Integrations or Worker Secrets." },
      503
    );
  }
  if (geminiCfg && geminiCfg.enabled === false) {
    return json({ error: "Gemini AI integration is currently disabled in API Integrations." }, 403);
  }
  if (geminiCfg && geminiCfg.enableAdminCopywriter === false) {
    return json({ error: "Admin AI copywriter is disabled in API Integrations." }, 403);
  }

  const payload = await readBody(request);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Invalid request payload." }, 400);
  }

  const validModes = new Set([
    "product-title",
    "product-description",
    "product-bundle",
    "blog-title",
    "blog-content",
    "blog-bundle"
  ]);
  if (!validModes.has(payload.mode)) {
    return json({ error: "Invalid AI generation mode." }, 400);
  }

  const cleanStr = (v, max) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
  const cleanArr = (v, maxItems, maxLen) =>
    Array.isArray(v) ? v.map((x) => cleanStr(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];

  const allowedMimes = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"]);
  const images = [];
  if (Array.isArray(payload.images)) {
    for (const item of payload.images) {
      if (images.length >= 3) break;
      if (!item || typeof item !== "object") continue;
      let mime = cleanStr(item.mimeType, 40).toLowerCase();
      let data = cleanStr(item.data, 2_600_128);
      const m = data.match(/^data:([a-zA-Z0-9/+-]+);base64,(.+)$/);
      if (m) {
        mime = m[1].toLowerCase();
        data = m[2];
      }
      if (mime === "image/jpg") mime = "image/jpeg";
      if (!allowedMimes.has(mime) || !data || data.length > 2_600_000) continue;
      if (!/^[A-Za-z0-9+/=]+$/.test(data)) continue;
      images.push({ mimeType: mime, data });
    }
  }

  const title = cleanStr(payload.title, 220);
  const description = cleanStr(payload.description, 2500);
  const excerpt = cleanStr(payload.excerpt, 400);
  const content = cleanStr(payload.content, 4000);
  const category = cleanStr(payload.category, 100);
  const tags = cleanArr(payload.tags, 15, 50);
  const linkedProducts = cleanArr(payload.linkedProducts, 10, 120);
  const extraPrompt = cleanStr(payload.prompt, 500);
  const previousOptions = cleanArr(payload.previousOptions, 9, 400);
  const attempt = Number.isFinite(payload.attempt) ? Math.max(1, Number(payload.attempt)) : 1;

  if (!title && !description && !content && !extraPrompt && !category && !linkedProducts.length && !images.length) {
    return json(
      { error: "Enter a draft title/notes or upload at least one image so AI knows what to generate." },
      400
    );
  }

  const imageNote = images.length
    ? `Analyze the ${images.length} attached image(s) carefully (colors, material, design, style, craftsmanship, occasion) and base your copy accurately on what is visible.`
    : "No images attached; use the provided text inputs to craft engaging, high-converting e-commerce store copy.";
  const regenNote =
    previousOptions.length || attempt > 1
      ? `Regeneration attempt #${attempt}: generate completely fresh angles without repeating:\n- ${previousOptions.join("\n- ")}`
      : "";
  const ctx = [
    title ? `Current Title: ${title}` : "",
    category ? `Category: ${category}` : "",
    tags.length ? `Tags: ${tags.join(", ")}` : "",
    description ? `Current Description: ${description}` : "",
    excerpt ? `Current Excerpt: ${excerpt}` : "",
    content ? `Current Draft: ${content}` : "",
    linkedProducts.length ? `Linked Products: ${linkedProducts.join(", ")}` : "",
    extraPrompt ? `Additional Instructions: ${extraPrompt}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  const tripletSchema = {
    type: "OBJECT",
    properties: {
      short: { type: "STRING" },
      medium: { type: "STRING" },
      long: { type: "STRING" }
    },
    required: ["short", "medium", "long"]
  };

  const articleOptionSchema = {
    type: "OBJECT",
    properties: {
      excerpt: { type: "STRING" },
      content: { type: "STRING" },
      keywords: { type: "STRING" }
    },
    required: ["excerpt", "content", "keywords"]
  };

  let taskPrompt = "";
  let responseSchema = {};

  if (payload.mode === "product-title") {
    taskPrompt =
      "Generate 3 product title options: short (3-6 words), medium (6-10 words), and long (11-16 SEO words).";
    responseSchema = { type: "OBJECT", properties: { titles: tripletSchema }, required: ["titles"] };
  } else if (payload.mode === "product-description") {
    taskPrompt =
      "Generate 3 product description options: short (40-60 words), medium (90-130 words), and long (160-220 words with blank lines between paragraphs).";
    responseSchema = {
      type: "OBJECT",
      properties: { descriptions: tripletSchema },
      required: ["descriptions"]
    };
  } else if (payload.mode === "product-bundle") {
    taskPrompt =
      "Generate 3 product titles (short/medium/long), 3 product descriptions (short/medium/long), and 6-10 comma-separated SEO keywords.";
    responseSchema = {
      type: "OBJECT",
      properties: {
        titles: tripletSchema,
        descriptions: tripletSchema,
        keywords: { type: "STRING" }
      },
      required: ["titles", "descriptions", "keywords"]
    };
  } else if (payload.mode === "blog-title") {
    taskPrompt =
      "Generate 3 engaging blog headline options: short (4-7 words), medium (8-12 words), and long (12-18 SEO words).";
    responseSchema = { type: "OBJECT", properties: { titles: tripletSchema }, required: ["titles"] };
  } else if (payload.mode === "blog-content") {
    taskPrompt =
      "Generate 3 complete blog article versions: short (~150-200 words), medium (~300-400 words), and long (~500-650 words), each with excerpt, plain-text content with blank lines between paragraphs, and 6-10 comma-separated SEO keywords.";
    responseSchema = {
      type: "OBJECT",
      properties: {
        articles: {
          type: "OBJECT",
          properties: {
            short: articleOptionSchema,
            medium: articleOptionSchema,
            long: articleOptionSchema
          },
          required: ["short", "medium", "long"]
        }
      },
      required: ["articles"]
    };
  } else {
    taskPrompt =
      "Generate 3 blog titles (short/medium/long) and 3 complete blog articles (short ~180 words, medium ~350 words, long ~550 words) with excerpt and SEO keywords. Use plain text with blank lines between paragraphs.";
    responseSchema = {
      type: "OBJECT",
      properties: {
        titles: tripletSchema,
        articles: {
          type: "OBJECT",
          properties: {
            short: articleOptionSchema,
            medium: articleOptionSchema,
            long: articleOptionSchema
          },
          required: ["short", "medium", "long"]
        }
      },
      required: ["titles", "articles"]
    };
  }

  const parts = images.map((img) => ({ inline_data: { mime_type: img.mimeType, data: img.data } }));
  parts.push({
    text: [taskPrompt, imageNote, regenNote, ctx ? `Context:\n${ctx}` : ""]
      .filter(Boolean)
      .join("\n\n")
  });

  const geminiResp = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
        "user-agent": "aistudio-build"
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [
            {
              text: "You are an expert e-commerce copywriter and SEO strategist for a modern online store built on ShopCom. Write clear, engaging, natural English copy without markdown symbols (#, **) or emoji clutter. Return valid JSON matching the schema."
            }
          ]
        },
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema,
          thinkingConfig: { thinkingLevel: "LOW" }
        }
      })
    }
  );

  const geminiJson = await geminiResp.json().catch(() => null);
  if (!geminiResp.ok) {
    const errMsg = geminiJson?.error?.message || "Gemini API request failed.";
    return json({ error: errMsg }, geminiResp.status === 429 ? 429 : 502);
  }

  const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (!rawText) {
    return json({ error: "AI returned an empty response. Please try regenerating." }, 502);
  }

  try {
    const parsed = JSON.parse(rawText);
    return json({
      mode: payload.mode,
      analyzedImages: images.length,
      ...(parsed.titles ? { titles: parsed.titles } : {}),
      ...(parsed.descriptions ? { descriptions: parsed.descriptions } : {}),
      ...(parsed.articles ? { articles: parsed.articles } : {}),
      ...(parsed.keywords ? { keywords: parsed.keywords } : {})
    });
  } catch {
    return json({ error: "Could not parse AI response. Please try regenerating." }, 502);
  }
}

/* ============================================================================
   PUBLIC STOREFRONT AI SHOPPING ASSISTANT (CLOUDFLARE WORKER)
   ============================================================================ */

async function handleStorefrontAiChat(request, env, url) {
  const stripHtml = (s) =>
    String(s || "")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const cleanStr = (v, max) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

  const [general, seo, categoriesRaw, tagsRaw, productsRaw] = await Promise.all([
    readSingleDoc(env, "settings", "general"),
    readSingleDoc(env, "settings", "seo"),
    readCollectionDocs(env, "categories", 200),
    readCollectionDocs(env, "tags", 200),
    readCollectionDocs(env, "products", 250)
  ]);

  const catMap = new Map();
  const categories = [];
  for (const c of categoriesRaw) {
    const n = cleanStr(c.name, 80);
    if (c.id && n) catMap.set(c.id, n);
    if (n && !categories.includes(n)) categories.push(n);
  }

  const tagMap = new Map();
  const tags = [];
  for (const t of tagsRaw) {
    const n = cleanStr(t.name, 60);
    if (t.id && n) tagMap.set(t.id, n);
    if (n && !tags.includes(n)) tags.push(n);
  }

  const products = [];
  for (const p of productsRaw) {
    const name = cleanStr(p.name, 160);
    if (!p.id || !name) continue;
    const slug = seoSlugify(p.slug || name);
    const prodUrl = slug ? `/product/${encodeURIComponent(slug)}` : `/product.html?id=${encodeURIComponent(p.id)}`;
    const firstImg = Array.isArray(p.images) && typeof p.images[0] === "string" ? p.images[0] : (typeof p.image === "string" ? p.image : "");
    const safeImg = firstImg.startsWith("/") || firstImg.startsWith("https://") || firstImg.startsWith("http://") ? firstImg : "";
    const rawBasePrice = Number(p.basePrice ?? p.price ?? 0) || 0;
    const rawSale = p.salePrice !== undefined && p.salePrice !== null && p.salePrice !== "" ? Number(p.salePrice) : null;
    const price = rawBasePrice > 0 ? rawBasePrice : (rawSale && rawSale > 0 ? rawSale : 0);
    const salePrice = rawSale && rawSale > 0 && rawSale < price ? rawSale : null;
    const catRaw = cleanStr(p.categoryId || p.category, 80);
    const subCatRaw = cleanStr(p.subCategoryId || p.subCategory, 80);
    const primaryCat = catMap.get(catRaw) || (catRaw && !/^[0-9a-f-]{20,}$/i.test(catRaw) ? catRaw : "");
    const subCat = catMap.get(subCatRaw) || (subCatRaw && !/^[0-9a-f-]{20,}$/i.test(subCatRaw) ? subCatRaw : "");
    const category = [primaryCat, subCat].filter(Boolean).join(" / ") || "General";
    const resolvedTags = (Array.isArray(p.tags) ? p.tags : [])
      .map((t) => tagMap.get(String(t || "").trim()) || String(t || "").trim())
      .filter(Boolean)
      .slice(0, 10);
    const variantsObj = p.variants && typeof p.variants === "object" ? p.variants : {};
    const rawColors = Array.isArray(variantsObj.colors) ? variantsObj.colors : (Array.isArray(p.colors) ? p.colors : []);
    const colors = rawColors
      .map((c) => (typeof c === "string" ? c : cleanStr(c?.name, 40)))
      .filter(Boolean)
      .slice(0, 10);
    const rawSizes = Array.isArray(variantsObj.sizes) ? variantsObj.sizes : (Array.isArray(p.sizes) ? p.sizes : []);
    const sizes = rawSizes
      .map((s) => (typeof s === "string" ? s : cleanStr(s?.name, 40)))
      .filter(Boolean)
      .slice(0, 10);
    const customOptions = (Array.isArray(p.customOptions) ? p.customOptions : [])
      .map((o) => {
        const lbl = cleanStr(o?.label || o?.name, 50);
        const typ = cleanStr(o?.type, 20);
        return lbl ? (typ ? `${lbl} (${typ})` : lbl) : "";
      })
      .filter(Boolean)
      .slice(0, 8);
    const payment = p.payment && typeof p.payment === "object" ? p.payment : {};
    const shipping = p.shipping && typeof p.shipping === "object" ? p.shipping : {};
    products.push({
      id: p.id,
      name,
      slug,
      url: prodUrl,
      image: safeImg,
      price,
      salePrice,
      inStock: p.inStock !== false && p.stockStatus !== false && p.stockStatus !== "false",
      category,
      tags: resolvedTags,
      description: stripHtml(cleanStr(p.description || p.desc, 600)).slice(0, 260),
      colors,
      sizes,
      customOptions,
      customizable: customOptions.length > 0 || /custom|personaliz|engrav|name/i.test(`${name} ${resolvedTags.join(" ")}`),
      freeDelivery: p.freeDelivery === true || shipping.freeDelivery === true,
      shippingType: (p.freeDelivery === true || shipping.freeDelivery === true) ? "free" : "shiprocket",
      shippingAmount: 0,
      allowOnline: payment.allowOnline !== undefined ? Boolean(payment.allowOnline) : p.allowOnline !== false,
      allowCOD: payment.allowCOD !== undefined ? Boolean(payment.allowCOD) : Boolean(p.allowCOD),
      allowAdvance: payment.allowAdvance !== undefined ? Boolean(payment.allowAdvance) : Boolean(p.allowAdvance)
    });
  }

  const companyName = cleanStr(general?.companyName || seo?.siteName, 80) || "Our Store";
  const whatsapp = cleanStr(general?.whatsapp, 30);

  if (url.pathname === "/api/ai/chat/meta") {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    const hasCustom = products.some((p) => p.customizable);
    const starters = [];
    if (categories[0] && categories[1]) {
      starters.push(`Suggest the best ${categories[0]} or ${categories[1]} for me`);
    } else if (categories[0]) {
      starters.push(`Suggest your best ${categories[0]} products`);
    } else {
      starters.push("Suggest your most popular products");
    }
    if (hasCustom) starters.push("Can I customize a product?");
    starters.push("How do I place an order?");
    starters.push("When will I get delivery?");
    return new Response(
      JSON.stringify({
        storeName: companyName,
        whatsapp,
        hasCustomizableProducts: hasCustom,
        starterPrompts: starters.slice(0, 4)
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=60"
        }
      }
    );
  }

  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const geminiCfg = await loadPrivateIntegrationDoc(env, "gemini");
  const savedGeminiKey =
    geminiCfg && geminiCfg.enabled !== false && typeof geminiCfg.apiKey === "string"
      ? geminiCfg.apiKey.trim()
      : "";
  const apiKey =
    savedGeminiKey ||
    (typeof env.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "");
  if (!apiKey) {
    return json({ error: "Shopping assistant is not configured yet (missing Gemini API key)." }, 503);
  }
  if (geminiCfg && (geminiCfg.enabled === false || geminiCfg.enableStorefrontChat === false)) {
    return json({ error: "Storefront AI assistant is currently disabled." }, 503);
  }

  const body = await readBody(request);
  const message = cleanStr(body?.message, 600);
  if (!message) return json({ error: "Please type a question first." }, 400);

  const history = Array.isArray(body?.history)
    ? body.history
        .filter((h) => h && (h.role === "user" || h.role === "assistant") && typeof h.text === "string" && h.text.trim())
        .slice(-8)
        .map((h) => ({ role: h.role, text: cleanStr(h.text, 500) }))
    : [];

  const curPid = cleanStr(body?.currentPage?.productId, 100);
  const curSlug = seoSlugify(cleanStr(body?.currentPage?.productSlug, 100));
  const curName = cleanStr(body?.currentPage?.productName, 160);
  const queryTokens = `${message} ${curName} ${history.slice(-3).map((h) => h.text).join(" ")}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const relevant = products
    .map((p, idx) => {
      let score = p.inStock ? 2 : 0;
      if ((curPid && p.id === curPid) || (curSlug && p.slug === curSlug)) score += 500;
      const hay = `${p.name} ${p.category} ${p.tags.join(" ")} ${p.description} ${p.customOptions.join(" ")}`.toLowerCase();
      for (const tok of queryTokens) {
        if (p.name.toLowerCase().includes(tok)) score += 10;
        else if (p.category.toLowerCase().includes(tok)) score += 6;
        else if (hay.includes(tok)) score += 3;
      }
      return { p, score, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, 55)
    .map((x) => x.p);

  const catalogText = relevant
    .map((p) => {
      const priceStr = p.salePrice ? `₹${p.salePrice} (MRP ₹${p.price})` : `₹${p.price}`;
      const pay = [p.allowOnline ? "Online" : "", p.allowCOD ? "COD" : "", p.allowAdvance ? "Advance" : ""].filter(Boolean).join("/");
      const ship = p.shippingType === "free" ? "Free shipping" : `Shipping ₹${p.shippingAmount}`;
      const cust = p.customOptions.length ? `Custom options: ${p.customOptions.join(", ")}` : (p.customizable ? "Customizable" : "Standard");
      return `[ID:${p.id}] ${p.name} | Price: ${priceStr} | Stock: ${p.inStock ? "In Stock" : "Out of Stock"} | Category: ${p.category} — ${cust} — Payment: ${pay || "Online"} | ${ship}${p.description ? ` — ${p.description}` : ""}`;
    })
    .join("\n");

  const orderButton = cleanStr(general?.orderButton, 30) || "whatsapp";
  const orderGuide =
    orderButton === "razorpay" || orderButton === "buyNow"
      ? "Customers open the product page, choose customization/variants, add to cart or click Buy Now, enter their shipping details, and confirm the order on the website."
      : "Customers open the product page, pick their options/customization, and order directly via WhatsApp or website checkout.";

  const storeProfile = [
    `Store Name: ${companyName}`,
    `Site Title: ${cleanStr(general?.siteTitle || seo?.homeTitle, 140)}`,
    `Description: ${cleanStr(general?.metaDescription || seo?.homeDescription, 320)}`,
    categories.length ? `Categories: ${categories.join(", ")}` : "",
    tags.length ? `Tags: ${tags.join(", ")}` : "",
    `How to Order: ${orderGuide}`,
    whatsapp ? `WhatsApp: ${whatsapp}` : "",
    general?.email ? `Email: ${cleanStr(general.email, 100)}` : "",
    general?.shippingPolicy ? `Shipping Policy: ${stripHtml(cleanStr(general.shippingPolicy, 1600)).slice(0, 800)}` : "",
    general?.refundPolicy ? `Refund Policy: ${stripHtml(cleanStr(general.refundPolicy, 1200)).slice(0, 500)}` : "",
    general?.aboutUs ? `About: ${stripHtml(cleanStr(general.aboutUs, 1200)).slice(0, 500)}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  const curProd = products.find((p) => (curPid && p.id === curPid) || (curSlug && p.slug === curSlug));
  const prompt = [
    "=== STORE PROFILE & POLICIES ===",
    storeProfile,
    "",
    `=== LIVE CATALOG (${relevant.length} of ${products.length} products) ===`,
    catalogText || "No products listed yet.",
    curProd ? `\nCustomer is viewing: [ID:${curProd.id}] ${curProd.name} (Customizable: ${curProd.customizable ? "Yes" : "No"}, Options: ${curProd.customOptions.join(", ") || "None"})` : "",
    history.length ? "\nRECENT CONVERSATION:\n" + history.map((h) => `${h.role === "user" ? "Customer" : "Assistant"}: ${h.text}`).join("\n") : "",
    `\nCustomer Message: ${message}`
  ]
    .filter(Boolean)
    .join("\n");

  const modelsToTry = [
    { name: "gemini-4-hydrogen", useThinking: true },
    { name: "gemini-3.5-flash-lite", useThinking: false }
  ];
  let geminiResp = null;
  let geminiJson = null;

  for (let i = 0; i < modelsToTry.length; i++) {
    const modelCfg = modelsToTry[i];
    const generationConfig = {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          reply: { type: "STRING" },
          recommendedProductIds: { type: "ARRAY", items: { type: "STRING" } },
          followUpQuestions: { type: "ARRAY", items: { type: "STRING" } }
        },
        required: ["reply", "recommendedProductIds", "followUpQuestions"]
      }
    };
    if (modelCfg.useThinking) {
      generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
    }

    geminiResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelCfg.name}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
          "user-agent": "aistudio-build"
        },
        body: JSON.stringify({
          system_instruction: {
            parts: [
              {
                text: `You are the helpful, friendly shopping assistant for "${companyName}". Adapt automatically to whatever niche this store operates in based strictly on STORE PROFILE & LIVE CATALOG. Only recommend real product IDs from the catalog (up to 4). Never invent prices, delivery promises, or non-existent products. Keep answers warm, clear, concise plain text without markdown ** or #. Always return valid JSON matching the schema.`
              }
            ]
          },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig
        })
      }
    );

    geminiJson = await geminiResp.json().catch(() => null);
    if (geminiResp.ok) break;
    if (i < modelsToTry.length - 1 && (geminiResp.status === 503 || geminiResp.status === 429)) {
      continue;
    }
    break;
  }

  if (!geminiResp || !geminiResp.ok) {
    return json(
      { error: "Our shopping assistant is temporarily busy. Please try again in a moment." },
      geminiResp?.status === 429 ? 429 : 503
    );
  }

  const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  try {
    const parsed = JSON.parse(rawText);
    const byId = new Map(products.map((p) => [p.id, p]));
    const seen = new Set();
    const recommendedProducts = [];
    for (const rawId of Array.isArray(parsed.recommendedProductIds) ? parsed.recommendedProductIds : []) {
      const cid = String(rawId || "").replace(/^ID:/i, "").trim();
      if (!cid || seen.has(cid) || !byId.has(cid)) continue;
      seen.add(cid);
      const found = byId.get(cid);
      recommendedProducts.push({
        id: found.id,
        name: found.name,
        slug: found.slug,
        url: found.url,
        image: found.image,
        price: found.price,
        salePrice: found.salePrice,
        inStock: found.inStock,
        customizable: found.customizable,
        category: found.category
      });
      if (recommendedProducts.length >= 4) break;
    }
    const followUpQuestions = (Array.isArray(parsed.followUpQuestions) ? parsed.followUpQuestions : [])
      .map((q) => cleanStr(q, 80))
      .filter(Boolean)
      .slice(0, 3);
    return json({
      reply: cleanStr(parsed.reply, 2000) || "How can I help you find the right product today?",
      recommendedProducts,
      followUpQuestions
    });
  } catch {
    return json({ error: "Could not parse assistant response. Please try again." }, 502);
  }
}

/* ============================================================================
   SHIPROCKET SHIPPING INTEGRATION (PRIVATE CONFIG, SERVICEABILITY, ORDER SYNC,
   AUTO-DETECT SHIPMENT STATUS & WEBHOOK)
============================================================================ */

const SHIPROCKET_API_BASE = "https://apiv2.shiprocket.in/v1/external";
const SHIPROCKET_COLLECTION = "privateIntegrations";
const SHIPROCKET_CONFIG_ID = "shiprocket";
const SHIPROCKET_TOKEN_ID = "shiprocket_token";

function shiprocketOriginAllowed(request, url) {
  const xrw = request.headers.get("x-requested-with");
  const origin = request.headers.get("origin");
  if (xrw) return true;
  if (!origin) return true;
  return origin === url.origin;
}

function timingSafeEqualString(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function defaultShiprocketConfig(env) {
  return {
    enabled: false,
    autoSyncOrders: true,
    email: String(env?.SHIPROCKET_EMAIL || "").trim(),
    password: String(env?.SHIPROCKET_PASSWORD || "").trim(),
    pickupLocation: "Primary",
    pickupPincode: "",
    defaultWeight: 0.5,
    defaultLength: 15,
    defaultBreadth: 12,
    defaultHeight: 10,
    webhookSecret: String(env?.SHIPROCKET_WEBHOOK_SECRET || "").trim(),
    updatedAt: ""
  };
}

async function loadShiprocketConfig(env) {
  const defaults = defaultShiprocketConfig(env);
  if (!env?.DB) return defaults;

  const row = await env.DB.prepare(
    "SELECT data FROM documents WHERE collection = ? AND id = ?"
  )
    .bind(SHIPROCKET_COLLECTION, SHIPROCKET_CONFIG_ID)
    .first();

  if (!row?.data) return defaults;

  try {
    const stored = JSON.parse(row.data);
    return {
      enabled: Boolean(stored.enabled),
      autoSyncOrders: stored.autoSyncOrders !== false,
      email: String(stored.email || defaults.email || "").trim(),
      password: String(stored.password || defaults.password || ""),
      pickupLocation: String(stored.pickupLocation || "Primary").trim() || "Primary",
      pickupPincode: String(stored.pickupPincode || "").replace(/\D/g, "").slice(0, 6),
      pickupVerified: Boolean(stored.pickupVerified),
      defaultWeight: Math.max(0.05, Number(stored.defaultWeight) || 0.5),
      defaultLength: Math.max(1, Number(stored.defaultLength) || 15),
      defaultBreadth: Math.max(1, Number(stored.defaultBreadth) || 12),
      defaultHeight: Math.max(1, Number(stored.defaultHeight) || 10),
      webhookSecret: String(stored.webhookSecret || defaults.webhookSecret || "").trim(),
      updatedAt: String(stored.updatedAt || "")
    };
  } catch {
    return defaults;
  }
}

async function savePrivateDoc(env, docId, payload) {
  const now = new Date().toISOString();
  const body = JSON.stringify(payload);
  await env.DB.prepare(`
    INSERT INTO documents (collection, id, data, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at
  `)
    .bind(SHIPROCKET_COLLECTION, docId, body, now, now)
    .run();
}

async function clearShiprocketTokenCache(env) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare("DELETE FROM documents WHERE collection = ? AND id = ?")
      .bind(SHIPROCKET_COLLECTION, SHIPROCKET_TOKEN_ID)
      .run();
  } catch {
    // ignore
  }
}

async function loginShiprocket(email, password) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");
  if (!cleanEmail || !cleanPassword) {
    throw new Error("Shiprocket API email and password are required.");
  }

  const resp = await fetch(`${SHIPROCKET_API_BASE}/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept": "application/json"
    },
    body: JSON.stringify({
      email: cleanEmail,
      password: cleanPassword
    })
  });

  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.token) {
    const msg =
      data?.message ||
      data?.error ||
      `Shiprocket authentication failed (${resp.status}).`;
    throw new Error(msg);
  }

  return String(data.token);
}

async function fetchShiprocketPrimaryPickup(token) {
  if (!token) return null;
  try {
    const resp = await fetch(`${SHIPROCKET_API_BASE}/settings/company/pickup`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json"
      }
    });
    const data = await resp.json().catch(() => null);
    const list = Array.isArray(data?.data?.shipping_address)
      ? data.data.shipping_address
      : [];
    const locations = list
      .map((loc) => ({
        pickupLocation: String(loc?.pickup_location || "").trim(),
        pickupPincode: String(loc?.pin_code || "").replace(/\D/g, "").slice(0, 6),
        isPrimary: Boolean(loc?.is_primary_location),
        isActive: loc?.status === undefined || loc?.status === null ? true : Boolean(Number(loc.status) !== 0 && loc.status !== false)
      }))
      .filter((loc) => Boolean(loc.pickupLocation));

    const activeList = locations.filter((loc) => loc.isActive);
    const pool = activeList.length ? activeList : locations;

    const chosen =
      pool.find((loc) => loc.isPrimary && /^\d{6}$/.test(loc.pickupPincode)) ||
      pool.find((loc) => /^\d{6}$/.test(loc.pickupPincode)) ||
      pool.find((loc) => loc.isPrimary) ||
      pool[0];

    if (!chosen) return { pickupLocation: "", pickupPincode: "", locations };
    return {
      pickupLocation: chosen.pickupLocation,
      pickupPincode: chosen.pickupPincode,
      locations
    };
  } catch {
    return null;
  }
}

async function getShiprocketToken(env, config, forceRefresh = false) {
  if (!forceRefresh && env?.DB) {
    const cachedRow = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = ? AND id = ?"
    )
      .bind(SHIPROCKET_COLLECTION, SHIPROCKET_TOKEN_ID)
      .first();

    if (cachedRow?.data) {
      try {
        const cached = JSON.parse(cachedRow.data);
        if (
          cached?.token &&
          cached?.email === config.email &&
          cached?.expiresAt &&
          Date.parse(cached.expiresAt) > Date.now() + 60 * 60 * 1000
        ) {
          return String(cached.token);
        }
      } catch {
        // ignore invalid cache
      }
    }
  }

  const token = await loginShiprocket(config.email, config.password);
  if (env?.DB) {
    const expiresAt = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString();
    await savePrivateDoc(env, SHIPROCKET_TOKEN_ID, {
      token,
      email: config.email,
      expiresAt,
      cachedAt: new Date().toISOString()
    });
  }
  return token;
}

async function shiprocketRequest(env, config, endpointPath, options = {}) {
  const { method = "GET", body = undefined, retryAuth = true } = options;
  let token = await getShiprocketToken(env, config, false);

  const doCall = async (bearer) => {
    const init = {
      method,
      headers: {
        "authorization": `Bearer ${bearer}`,
        "accept": "application/json"
      }
    };
    if (body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const resp = await fetch(`${SHIPROCKET_API_BASE}${endpointPath}`, init);
    const data = await resp.json().catch(() => null);
    return { resp, data };
  };

  let result = await doCall(token);
  if (result.resp.status === 401 && retryAuth) {
    await clearShiprocketTokenCache(env);
    token = await getShiprocketToken(env, config, true);
    result = await doCall(token);
  }
  return result;
}

function formatShiprocketDate(isoDate) {
  const d = isoDate ? new Date(isoDate) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  // Convert to IST (+05:30) for Shiprocket order_date
  const ist = new Date(valid.getTime() + 330 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())} ${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`;
}

function splitFullName(fullName) {
  const cleaned = String(fullName || "Customer").trim().replace(/\s+/g, " ");
  const parts = cleaned.split(" ");
  if (parts.length === 1) {
    return { first: parts[0].slice(0, 60), last: "." };
  }
  return {
    first: parts[0].slice(0, 60),
    last: parts.slice(1).join(" ").slice(0, 60)
  };
}

function cleanIndianPhone(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits || "9999999999";
}

function getOrderTotalQuantity(order) {
  if (Array.isArray(order?.items) && order.items.length) {
    return order.items.reduce(
      (sum, item) => sum + Math.max(1, Math.round(Number(item?.quantity ?? item?.qty ?? 1) || 1)),
      0
    );
  }
  return Math.max(1, Math.round(Number(order?.quantity || 1) || 1));
}

function resolveOrderPackageDimensions(order, config, override = null) {
  const items = Array.isArray(order?.items) ? order.items : [];
  let itemWeightTotal = 0;
  let hasItemWeight = false;
  let maxLen = 0;
  let maxBreadth = 0;
  let sumHeight = 0;
  let hasItemDims = false;

  const toPosNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  for (const it of items) {
    const qty = Math.max(1, Math.round(Number(it?.quantity ?? it?.qty ?? 1) || 1));
    const itemSize = it?.variants?.size || it?.size || null;
    const sizeName = String(
      typeof itemSize === "string" ? itemSize : itemSize?.name || ""
    ).trim().toLowerCase();
    const matchedProdSize =
      sizeName && Array.isArray(it?.product?.variants?.sizes)
        ? it.product.variants.sizes.find(
            (s) => String(s?.name || "").trim().toLowerCase() === sizeName
          )
        : null;

    const itemDims = it?.packageDimensions || {};
    const sizeObj = (itemSize && typeof itemSize === "object" ? itemSize : null) || matchedProdSize || null;
    const sizeDims = sizeObj?.packageDimensions || sizeObj || {};
    const prodDims = it?.product?.packageDimensions || {};

    const w = toPosNum(
      itemDims.weight ??
      it?.packageWeight ??
      it?.weight ??
      sizeDims.weight ??
      matchedProdSize?.weight ??
      matchedProdSize?.packageDimensions?.weight ??
      prodDims.weight ??
      it?.product?.packageWeight
    );
    if (w !== null) {
      itemWeightTotal += w * qty;
      hasItemWeight = true;
    }

    const l = toPosNum(
      itemDims.length ??
      it?.packageLength ??
      sizeDims.length ??
      matchedProdSize?.length ??
      matchedProdSize?.packageDimensions?.length ??
      prodDims.length ??
      it?.product?.packageLength
    );
    const b = toPosNum(
      itemDims.breadth ??
      it?.packageBreadth ??
      sizeDims.breadth ??
      matchedProdSize?.breadth ??
      matchedProdSize?.packageDimensions?.breadth ??
      prodDims.breadth ??
      it?.product?.packageBreadth
    );
    const h = toPosNum(
      itemDims.height ??
      it?.packageHeight ??
      sizeDims.height ??
      matchedProdSize?.height ??
      matchedProdSize?.packageDimensions?.height ??
      prodDims.height ??
      it?.product?.packageHeight
    );
    if (l !== null && b !== null && h !== null) {
      maxLen = Math.max(maxLen, l);
      maxBreadth = Math.max(maxBreadth, b);
      sumHeight += h * qty;
      hasItemDims = true;
    }
  }

  const saved = order?.packageDimensions || {};
  const rawWeight =
    override?.weight ??
    saved.weight ??
    (hasItemWeight ? itemWeightTotal : null) ??
    order?.packageWeight ??
    config.defaultWeight;
  const rawLength =
    override?.length ??
    saved.length ??
    (hasItemDims ? maxLen : null) ??
    order?.packageLength ??
    config.defaultLength;
  const rawBreadth =
    override?.breadth ??
    saved.breadth ??
    (hasItemDims ? maxBreadth : null) ??
    order?.packageBreadth ??
    config.defaultBreadth;
  const rawHeight =
    override?.height ??
    saved.height ??
    (hasItemDims ? sumHeight : null) ??
    order?.packageHeight ??
    config.defaultHeight;

  const clampDim = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
  };

  return {
    weight: clampDim(rawWeight, 0.05, 100, Number(config.defaultWeight) || 0.5),
    length: clampDim(rawLength, 1, 300, Number(config.defaultLength) || 15),
    breadth: clampDim(rawBreadth, 1, 300, Number(config.defaultBreadth) || 12),
    height: clampDim(rawHeight, 1, 300, Number(config.defaultHeight) || 10)
  };
}

function buildShiprocketOrderPayload(orderId, order, config, dimsOverride = null) {
  const customer = order?.customer || {};
  const pricing = order?.pricing || {};
  const payment = order?.payment || {};
  const { first, last } = splitFullName(customer.name || "Customer");

  const billingAddress = String(customer.address || "").trim() || "Address not provided";
  const billingCity = String(customer.city || "").trim() || "Mumbai";
  const billingState = String(customer.state || "").trim() || "Maharashtra";
  const billingPincode = String(customer.pincode || "").replace(/\D/g, "").slice(0, 6);
  const billingPhone = cleanIndianPhone(customer.phone);
  const billingEmail = String(customer.email || "").trim() || `order-${billingPhone}@customer.local`;

  const rawItems = Array.isArray(order?.items) && order.items.length
    ? order.items
    : [{
        productId: order?.productId || orderId,
        productName: order?.productName || "Store Order Item",
        quantity: Number(order?.quantity) || 1,
        price: Number(pricing.finalAmount ?? order?.finalAmount ?? 1) || 1
      }];

  const orderItems = rawItems.map((item, idx) => {
    const qty = Math.max(1, Math.round(Number(item.quantity ?? item.qty ?? 1) || 1));
    const unitPrice = Math.max(1, Number(item.price ?? item.unitPrice ?? item.salePrice ?? 1) || 1);
    const skuBase = String(item.sku || item.productId || `ITEM-${idx + 1}`)
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 40) || `ITEM-${idx + 1}`;
    return {
      name: String(item.productName || item.name || `Item ${idx + 1}`).trim().slice(0, 180),
      sku: `${skuBase}-${idx + 1}`.slice(0, 48),
      units: qty,
      selling_price: Math.round(unitPrice * 100) / 100
    };
  });

  const itemsSubtotal = Math.round(
    orderItems.reduce((sum, it) => sum + it.selling_price * it.units, 0) * 100
  ) / 100;

  const shippingCharges = Math.max(0, Number(pricing.shipping || 0) || 0);
  const baseDiscount = Math.max(0, Number(pricing.discount || 0) || 0);
  const finalTotal = Math.max(
    1,
    Number(pricing.finalAmount ?? order?.finalAmount ?? (itemsSubtotal + shippingCharges - baseDiscount)) || itemsSubtotal
  );

  const payStatus = String(payment.status || "").toLowerCase();
  const paidAmount = Math.max(0, Number(payment.paidAmount || 0) || 0);
  const balanceAmount =
    payment.balanceAmount !== undefined && payment.balanceAmount !== null
      ? Math.max(0, Number(payment.balanceAmount) || 0)
      : Math.max(0, finalTotal - paidAmount);

  let paymentMethod = "COD";
  let totalDiscount = baseDiscount;
  let comment = String(order?.notes || "").trim();

  if (payStatus === "paid" || (payStatus === "partial" && balanceAmount <= 0)) {
    paymentMethod = "Prepaid";
  } else if (payStatus === "partial" && paidAmount > 0) {
    paymentMethod = "COD";
    totalDiscount = Math.min(itemsSubtotal, Math.round((baseDiscount + paidAmount) * 100) / 100);
    const partialNote = `Partially paid: INR ${paidAmount} received, INR ${balanceAmount} balance COD`;
    comment = comment ? `${comment} | ${partialNote}` : partialNote;
  } else {
    paymentMethod = "COD";
  }

  const dims = resolveOrderPackageDimensions(order, config, dimsOverride);

  return {
    order_id: String(order?.orderNumber || orderId).slice(0, 50),
    order_date: formatShiprocketDate(order?.createdAt),
    pickup_location: config.pickupLocation || "Primary",
    channel_id: "",
    comment: comment.slice(0, 240),
    billing_customer_name: first,
    billing_last_name: last,
    billing_address: billingAddress.slice(0, 190),
    billing_address_2: "",
    billing_city: billingCity.slice(0, 60),
    billing_pincode: billingPincode || config.pickupPincode || "400001",
    billing_state: billingState.slice(0, 60),
    billing_country: "India",
    billing_email: billingEmail.slice(0, 100),
    billing_phone: billingPhone,
    shipping_is_billing: true,
    order_items: orderItems,
    payment_method: paymentMethod,
    shipping_charges: shippingCharges,
    giftwrap_charges: 0,
    transaction_charges: 0,
    total_discount: totalDiscount,
    sub_total: itemsSubtotal,
    length: dims.length,
    breadth: dims.breadth,
    height: dims.height,
    weight: dims.weight
  };
}

function mapShiprocketStatusToOrderStatus(srStatusRaw, awbCode, currentOrderStatus) {
  const statusUpper = String(srStatusRaw || "").trim().toUpperCase();
  const hasAwb = Boolean(String(awbCode || "").trim());

  if (statusUpper.includes("DELIVERED") && !statusUpper.includes("UNDELIVERED") && !statusUpper.includes("RTO")) {
    return "delivered";
  }
  if (statusUpper.includes("RTO") || statusUpper.includes("RETURN")) {
    return "returned";
  }
  if (statusUpper.includes("CANCEL")) {
    return "cancelled";
  }
  if (
    statusUpper.includes("IN TRANSIT") ||
    statusUpper.includes("IN-TRANSIT") ||
    statusUpper.includes("OUT FOR DELIVERY") ||
    statusUpper.includes("REACHED AT DESTINATION")
  ) {
    return "in-transit";
  }
  if (
    hasAwb ||
    statusUpper.includes("SHIPPED") ||
    statusUpper.includes("PICKED UP") ||
    statusUpper.includes("PICKUP SCHEDULED") ||
    statusUpper.includes("OUT FOR PICKUP") ||
    statusUpper.includes("MANIFEST") ||
    statusUpper.includes("READY TO SHIP") ||
    statusUpper.includes("AWB ASSIGNED")
  ) {
    return "shipped";
  }

  return currentOrderStatus || "confirmed";
}

async function updateOrderDocInDb(env, orderId, updatedOrder) {
  const now = new Date().toISOString();
  const toSave = {
    ...updatedOrder,
    updatedAt: now
  };
  delete toSave.id;

  await env.DB.prepare(`
    UPDATE documents
    SET data = ?, updated_at = ?
    WHERE collection = 'orders' AND id = ?
  `)
    .bind(JSON.stringify(toSave), now, orderId)
    .run();

  return { id: orderId, ...toSave };
}

async function ensureShiprocketPickupLocation(env, config, { forceRefresh = false } = {}) {
  const currentLocation = String(config.pickupLocation || "").trim();
  const hasValidPin = /^\d{6}$/.test(String(config.pickupPincode || ""));
  if (
    !forceRefresh &&
    config.pickupVerified &&
    currentLocation &&
    currentLocation.toLowerCase() !== "primary" &&
    hasValidPin
  ) {
    return config;
  }

  try {
    const token = await getShiprocketToken(env, config);
    const detected = await fetchShiprocketPrimaryPickup(token);
    const locations = Array.isArray(detected?.locations) ? detected.locations : [];

    const matchedCurrent = currentLocation
      ? locations.find(
          (loc) => loc.pickupLocation.toLowerCase() === currentLocation.toLowerCase()
        )
      : null;

    const chosenLocation = matchedCurrent?.pickupLocation || detected?.pickupLocation || "";
    const chosenPincode =
      (matchedCurrent && /^\d{6}$/.test(matchedCurrent.pickupPincode)
        ? matchedCurrent.pickupPincode
        : "") ||
      (/^\d{6}$/.test(String(detected?.pickupPincode || "")) ? detected.pickupPincode : "") ||
      String(config.pickupPincode || "");

    if (chosenLocation) {
      config.pickupLocation = chosenLocation;
      if (/^\d{6}$/.test(chosenPincode)) {
        config.pickupPincode = chosenPincode;
      }
      config.pickupVerified = true;
      await savePrivateDoc(env, SHIPROCKET_CONFIG_ID, {
        ...config,
        pickupLocation: config.pickupLocation,
        pickupPincode: config.pickupPincode,
        pickupVerified: true,
        updatedAt: new Date().toISOString()
      });
    }
  } catch {
    // handled by caller
  }
  return config;
}

async function ensureShiprocketPickupPincode(env, config) {
  return ensureShiprocketPickupLocation(env, config, {
    forceRefresh: !/^\d{6}$/.test(String(config.pickupPincode || ""))
  });
}

async function fetchOrderServiceableCouriers(env, config, order, dimsOverride = null) {
  await ensureShiprocketPickupPincode(env, config);
  if (!/^\d{6}$/.test(String(config.pickupPincode || ""))) {
    throw new Error("No pickup address pincode found in your Shiprocket account.");
  }

  const deliveryPincode = String(order?.customer?.pincode || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(deliveryPincode)) {
    throw new Error("Order must have a valid 6-digit delivery pincode.");
  }

  const dims = resolveOrderPackageDimensions(order, config, dimsOverride);
  const payStatus = String(order?.payment?.status || "").toLowerCase();
  const finalTotal = Number(order?.pricing?.finalAmount ?? order?.finalAmount ?? order?.price ?? 0) || 0;
  const paidAmount = Number(order?.payment?.paidAmount ?? 0) || 0;
  const isCod = payStatus !== "paid" && !(payStatus === "partial" && paidAmount >= finalTotal);

  const qs = new URLSearchParams({
    pickup_postcode: config.pickupPincode,
    delivery_postcode: deliveryPincode,
    weight: String(dims.weight),
    length: String(dims.length),
    breadth: String(dims.breadth),
    height: String(dims.height),
    cod: isCod ? "1" : "0"
  });

  if (order?.shiprocket?.orderId) {
    qs.set("order_id", String(order.shiprocket.orderId));
  }

  const { resp, data } = await shiprocketRequest(
    env,
    config,
    `/courier/serviceability/?${qs.toString()}`,
    { method: "GET" }
  );

  if (!resp.ok) {
    throw new Error(data?.message || `Shiprocket courier lookup failed (${resp.status}).`);
  }

  const rawCouriers = Array.isArray(data?.data?.available_courier_companies)
    ? data.data.available_courier_companies
    : [];

  const recommendedId = Number(data?.data?.recommended_courier_company_id || 0);
  const couriers = rawCouriers
    .map((c) => {
      const days = Number(c.estimated_delivery_days);
      const courierId = Number(c.courier_company_id);
      return {
        courierId,
        name: String(c.courier_name || "Courier").trim(),
        rate: Math.round((Number(c.rate) || 0) * 100) / 100,
        etd: String(c.etd || "").trim(),
        days: Number.isFinite(days) && days > 0 ? Math.round(days) : null,
        cod: Number(c.cod) === 1,
        isRecommended: Boolean(recommendedId && courierId === recommendedId)
      };
    })
    .filter((c) => Number.isInteger(c.courierId) && c.courierId > 0)
    .sort((a, b) => {
      if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
      if (a.rate !== b.rate) return a.rate - b.rate;
      if (a.days !== null && b.days !== null) return a.days - b.days;
      return 0;
    });

  return { couriers, dimensions: dims };
}

async function pushOrderToShiprocket(env, orderId, order, providedConfig = null, dimsOverride = null) {
  const config = providedConfig || await loadShiprocketConfig(env);
  if (!config.email || !config.password) {
    throw new Error("Shiprocket API credentials are not configured in Admin API Integrations.");
  }

  const pincode = String(order?.customer?.pincode || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(pincode)) {
    throw new Error("Customer order requires a valid 6-digit pincode before syncing to Shiprocket.");
  }

  await ensureShiprocketPickupLocation(env, config);

  let payload = buildShiprocketOrderPayload(orderId, order, config, dimsOverride);
  let { resp, data } = await shiprocketRequest(env, config, "/orders/create/adhoc", {
    method: "POST",
    body: payload
  });

  if (!resp.ok || (!data?.order_id && !data?.shipment_id)) {
    const firstErrMsg =
      data?.message ||
      (data?.errors ? Object.values(data.errors).flat().join(" ") : "") ||
      `Shiprocket rejected the order (${resp.status}).`;

    if (/pickup\s*location|wrong\s*pickup/i.test(String(firstErrMsg))) {
      await ensureShiprocketPickupLocation(env, config, { forceRefresh: true });
      payload = buildShiprocketOrderPayload(orderId, order, config, dimsOverride);
      const retryRes = await shiprocketRequest(env, config, "/orders/create/adhoc", {
        method: "POST",
        body: payload
      });
      resp = retryRes.resp;
      data = retryRes.data;
    }
  }

  if (!resp.ok || (!data?.order_id && !data?.shipment_id)) {
    const rawErrMsg =
      data?.message ||
      (data?.errors ? Object.values(data.errors).flat().join(" ") : "") ||
      `Shiprocket rejected the order (${resp.status}).`;

    const errMsg = /pickup\s*location|wrong\s*pickup/i.test(String(rawErrMsg))
      ? `${rawErrMsg} Please verify at least one active Pickup Address in Shiprocket (Settings → Pickup Addresses).`
      : rawErrMsg;

    const failedOrder = await updateOrderDocInDb(env, orderId, {
      ...order,
      shiprocket: {
        ...(order.shiprocket || {}),
        lastCheckedAt: new Date().toISOString(),
        lastError: String(errMsg).slice(0, 300)
      }
    });
    return { ok: false, error: errMsg, order: failedOrder };
  }

  const awbCode = String(data.awb_code || "").trim();
  const courierName = String(data.courier_name || "").trim();
  const srStatus = String(data.status || "NEW").trim();
  const nextOrderStatus = mapShiprocketStatusToOrderStatus(srStatus, awbCode, order.orderStatus);
  const now = new Date().toISOString();

  const updated = await updateOrderDocInDb(env, orderId, {
    ...order,
    orderStatus: nextOrderStatus,
    packageDimensions: {
      weight: payload.weight,
      length: payload.length,
      breadth: payload.breadth,
      height: payload.height
    },
    shiprocket: {
      ...(order.shiprocket || {}),
      orderId: data.order_id || null,
      shipmentId: data.shipment_id || null,
      channelOrderId: payload.order_id,
      awbCode: awbCode || order.shiprocket?.awbCode || "",
      courierName: courierName || order.shiprocket?.courierName || "",
      status: srStatus,
      statusCode: data.status_code ?? null,
      trackingUrl: awbCode ? `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}` : (order.shiprocket?.trackingUrl || ""),
      syncedAt: now,
      lastCheckedAt: now,
      lastError: ""
    }
  });

  return { ok: true, order: updated, shiprocket: updated.shiprocket };
}

async function shipSingleOrderViaShiprocket(env, config, orderId, order, opts = {}) {
  const totalQty = getOrderTotalQuantity(order);
  const rawWeight = Number(opts.weight);
  const rawLength = Number(opts.length);
  const rawBreadth = Number(opts.breadth);
  const rawHeight = Number(opts.height);

  if (
    !Number.isFinite(rawWeight) || rawWeight < 0.05 || rawWeight > 100 ||
    !Number.isFinite(rawLength) || rawLength < 1 || rawLength > 300 ||
    !Number.isFinite(rawBreadth) || rawBreadth < 1 || rawBreadth > 300 ||
    !Number.isFinite(rawHeight) || rawHeight < 1 || rawHeight > 300
  ) {
    throw new Error("Please enter valid positive package weight (kg) and box dimensions (L × B × H cm).");
  }

  if (totalQty > 1 && opts.dimensionsConfirmed !== true) {
    throw new Error(
      `Order ${order.orderNumber || orderId} has ${totalQty} items. Please re-enter and confirm final weight and dimensions before shipping.`
    );
  }

  const dims = {
    weight: Math.round(rawWeight * 100) / 100,
    length: Math.round(rawLength * 100) / 100,
    breadth: Math.round(rawBreadth * 100) / 100,
    height: Math.round(rawHeight * 100) / 100
  };

  let workingOrder = { ...order };
  let srOrderId = workingOrder.shiprocket?.orderId || null;
  let shipmentId = workingOrder.shiprocket?.shipmentId || null;
  let awbCode = String(workingOrder.shiprocket?.awbCode || "").trim();
  let courierName = String(workingOrder.shiprocket?.courierName || "").trim();
  let chosenCourierId = Number(opts.courierId || workingOrder.shiprocket?.courierId || 0) || null;
  let srStatus = String(workingOrder.shiprocket?.status || "NEW").trim();
  let channelOrderId = String(workingOrder.shiprocket?.channelOrderId || workingOrder.orderNumber || orderId);

  if (!shipmentId) {
    const pushRes = await pushOrderToShiprocket(env, orderId, workingOrder, config, dims);
    if (!pushRes.ok) {
      return { ok: false, orderId, error: pushRes.error, order: pushRes.order };
    }
    workingOrder = pushRes.order;
    srOrderId = workingOrder.shiprocket?.orderId || null;
    shipmentId = workingOrder.shiprocket?.shipmentId || null;
    awbCode = String(workingOrder.shiprocket?.awbCode || "").trim();
    courierName = String(workingOrder.shiprocket?.courierName || "").trim();
    srStatus = String(workingOrder.shiprocket?.status || "NEW").trim();
    channelOrderId = String(workingOrder.shiprocket?.channelOrderId || channelOrderId);
  } else if (!awbCode && srOrderId) {
    // Update dimensions/weight on existing unshipped Shiprocket order
    try {
      const updatePayload = buildShiprocketOrderPayload(orderId, workingOrder, config, dims);
      await shiprocketRequest(env, config, "/orders/update/adhoc", {
        method: "POST",
        body: updatePayload
      });
    } catch {
      // non-fatal if order already locked in Shiprocket
    }
  }

  if (!shipmentId) {
    throw new Error("Shiprocket did not return a shipment ID for this order.");
  }

  if (!awbCode) {
    const serviceability = await fetchOrderServiceableCouriers(env, config, workingOrder, dims);
    if (!serviceability.couriers.length) {
      const noCourierOrder = await updateOrderDocInDb(env, orderId, {
        ...workingOrder,
        packageDimensions: dims,
        packageWeight: dims.weight,
        packageLength: dims.length,
        packageBreadth: dims.breadth,
        packageHeight: dims.height,
        shiprocket: {
          ...(workingOrder.shiprocket || {}),
          lastCheckedAt: new Date().toISOString(),
          lastError: "No serviceable courier available for this pincode and dimensions."
        }
      });
      return {
        ok: false,
        orderId,
        error: "No serviceable courier available for this pincode and box dimensions.",
        order: noCourierOrder
      };
    }

    const chosenCourier =
      (chosenCourierId && serviceability.couriers.find(c => c.courierId === chosenCourierId)) ||
      serviceability.couriers[0];

    chosenCourierId = chosenCourier.courierId;
    courierName = chosenCourier.name;

    const awbCall = await shiprocketRequest(env, config, "/courier/assign/awb", {
      method: "POST",
      body: {
        shipment_id: shipmentId,
        courier_id: chosenCourierId
      }
    });

    const awbNode = awbCall.data?.response?.data || awbCall.data?.data || awbCall.data || {};
    awbCode = String(awbNode?.awb_code || awbCall.data?.awb_code || "").trim();
    if (awbNode?.courier_name) {
      courierName = String(awbNode.courier_name).trim();
    }

    if (!awbCall.resp.ok || !awbCode) {
      const errMsg =
        awbCall.data?.message ||
        awbCall.data?.response?.data?.awb_assign_error ||
        awbNode?.awb_assign_error ||
        `Shiprocket could not assign AWB (${awbCall.resp.status}). Check Shiprocket wallet balance or pickup location.`;

      const failedOrder = await updateOrderDocInDb(env, orderId, {
        ...workingOrder,
        packageDimensions: dims,
        packageWeight: dims.weight,
        packageLength: dims.length,
        packageBreadth: dims.breadth,
        packageHeight: dims.height,
        shiprocket: {
          ...(workingOrder.shiprocket || {}),
          lastCheckedAt: new Date().toISOString(),
          lastError: String(errMsg).slice(0, 300)
        }
      });
      return { ok: false, orderId, error: errMsg, order: failedOrder };
    }
  }

  let pickupScheduled = Boolean(workingOrder.shiprocket?.pickupScheduled);
  try {
    const pickupCall = await shiprocketRequest(env, config, "/courier/generate/pickup", {
      method: "POST",
      body: { shipment_id: [shipmentId] }
    });
    if (pickupCall.resp.ok) {
      pickupScheduled = true;
    }
  } catch {
    // non-fatal
  }

  let labelUrl = String(workingOrder.shiprocket?.labelUrl || "").trim();
  try {
    const labelCall = await shiprocketRequest(env, config, "/courier/generate/label", {
      method: "POST",
      body: { shipment_id: [shipmentId] }
    });
    if (labelCall.resp.ok && labelCall.data?.label_url) {
      labelUrl = String(labelCall.data.label_url).trim();
    }
  } catch {
    // non-fatal
  }

  const now = new Date().toISOString();
  const trackingUrl = awbCode
    ? `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}`
    : (workingOrder.shiprocket?.trackingUrl || "");

  let updatedOrder = await updateOrderDocInDb(env, orderId, {
    ...workingOrder,
    orderStatus: "shipped",
    shippedAt: workingOrder.shippedAt || now,
    packageDimensions: dims,
    packageWeight: dims.weight,
    packageLength: dims.length,
    packageBreadth: dims.breadth,
    packageHeight: dims.height,
    shiprocket: {
      ...(workingOrder.shiprocket || {}),
      orderId: srOrderId,
      shipmentId,
      channelOrderId,
      awbCode,
      courierId: chosenCourierId,
      courierName,
      status: srStatus === "NEW" ? "AWB Assigned / Shipped" : srStatus,
      trackingUrl,
      labelUrl,
      pickupScheduled,
      syncedAt: workingOrder.shiprocket?.syncedAt || now,
      shippedAt: workingOrder.shiprocket?.shippedAt || now,
      lastCheckedAt: now,
      lastError: ""
    }
  });

  let whatsappAutoSent = false;
  if (awbCode && updatedOrder.shiprocket?.whatsappNotifiedAwb !== awbCode) {
    try {
      const waRes = await sendOrderShipmentWhatsapp(env, updatedOrder);
      if (waRes?.sent) {
        whatsappAutoSent = true;
        updatedOrder = await updateOrderDocInDb(env, orderId, {
          ...updatedOrder,
          shiprocket: {
            ...updatedOrder.shiprocket,
            whatsappNotifiedAt: now,
            whatsappNotifiedAwb: awbCode
          }
        });
      }
    } catch {
      // non-fatal
    }
  }

  return {
    ok: true,
    orderId,
    whatsappAutoSent,
    order: updatedOrder,
    shiprocket: updatedOrder.shiprocket
  };
}

async function fetchShiprocketShipmentSnapshot(env, config, srOrderId, shipmentId) {
  let orderShowData = null;
  if (srOrderId) {
    const res = await shiprocketRequest(
      env,
      config,
      `/orders/show/${encodeURIComponent(String(srOrderId))}`,
      { method: "GET" }
    );
    if (res.resp.ok && res.data?.data) {
      orderShowData = res.data.data;
    }
  }

  const shipmentsObj = orderShowData?.shipments;
  const primaryShipment = Array.isArray(shipmentsObj)
    ? shipmentsObj[0]
    : (shipmentsObj && typeof shipmentsObj === "object" ? shipmentsObj : null);

  let awbCode = String(primaryShipment?.awb || orderShowData?.awb_code || "").trim();
  let courierName = String(primaryShipment?.courier || orderShowData?.courier_name || "").trim();
  let srStatus = String(orderShowData?.status || primaryShipment?.status || "").trim();
  let etd = String(primaryShipment?.etd || orderShowData?.etd || "").trim();
  let trackUrl = String(primaryShipment?.track_url || "").trim();
  const resolvedShipmentId = primaryShipment?.id || shipmentId || null;

  // Fallback / enrichment via shipment tracking API if shipmentId exists
  if (resolvedShipmentId && (!awbCode || !trackUrl || !srStatus)) {
    try {
      const trackRes = await shiprocketRequest(
        env,
        config,
        `/courier/track/shipment/${encodeURIComponent(String(resolvedShipmentId))}`,
        { method: "GET" }
      );
      const trackData = trackRes.data?.tracking_data;
      const trackItem = Array.isArray(trackData?.shipment_track) ? trackData.shipment_track[0] : null;
      if (trackItem) {
        awbCode = awbCode || String(trackItem.awb_code || "").trim();
        courierName = courierName || String(trackItem.courier_name || "").trim();
        srStatus = String(trackItem.current_status || srStatus || "").trim();
        etd = etd || String(trackItem.edd || trackData?.etd || "").trim();
      }
      if (trackData?.track_url) {
        trackUrl = String(trackData.track_url).trim();
      }
    } catch {
      // keep orderShowData
    }
  }

  if (!trackUrl && awbCode) {
    trackUrl = `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}`;
  }

  return {
    found: Boolean(orderShowData || awbCode || srStatus),
    shipmentId: resolvedShipmentId,
    awbCode,
    courierName,
    srStatus,
    etd,
    trackUrl
  };
}

async function refreshSingleOrderShiprocketStatus(env, config, orderId, order) {
  const sr = order?.shiprocket;
  if (!sr?.orderId && !sr?.shipmentId) {
    return { orderId, updated: false, skipped: true, order };
  }

  const snap = await fetchShiprocketShipmentSnapshot(env, config, sr.orderId, sr.shipmentId);
  if (!snap.found) {
    return { orderId, updated: false, order };
  }

  const nextOrderStatus = mapShiprocketStatusToOrderStatus(
    snap.srStatus,
    snap.awbCode,
    order.orderStatus
  );

  const now = new Date().toISOString();
  const changed =
    nextOrderStatus !== order.orderStatus ||
    snap.awbCode !== (sr.awbCode || "") ||
    snap.courierName !== (sr.courierName || "") ||
    snap.srStatus !== (sr.status || "") ||
    snap.trackUrl !== (sr.trackingUrl || "") ||
    snap.etd !== (sr.etd || "");

  let updatedOrder = await updateOrderDocInDb(env, orderId, {
    ...order,
    orderStatus: nextOrderStatus,
    shiprocket: {
      ...sr,
      shipmentId: snap.shipmentId || sr.shipmentId || null,
      awbCode: snap.awbCode || sr.awbCode || "",
      courierName: snap.courierName || sr.courierName || "",
      status: snap.srStatus || sr.status || "",
      etd: snap.etd || sr.etd || "",
      trackingUrl: snap.trackUrl || sr.trackingUrl || "",
      lastCheckedAt: now,
      lastError: ""
    }
  });

  const resolvedAwb = updatedOrder.shiprocket?.awbCode || "";
  if (
    resolvedAwb &&
    (nextOrderStatus === "shipped" || nextOrderStatus === "in-transit") &&
    sr.whatsappNotifiedAwb !== resolvedAwb
  ) {
    try {
      const waRes = await sendOrderShipmentWhatsapp(env, updatedOrder);
      if (waRes?.sent) {
        updatedOrder = await updateOrderDocInDb(env, orderId, {
          ...updatedOrder,
          shiprocket: {
            ...updatedOrder.shiprocket,
            whatsappNotifiedAt: now,
            whatsappNotifiedAwb: resolvedAwb
          }
        });
      }
    } catch {
      // non-fatal
    }
  }

  return {
    orderId,
    updated: changed,
    previousStatus: order.orderStatus || "",
    orderStatus: nextOrderStatus,
    order: updatedOrder
  };
}

async function handleShiprocketApi(request, env, url) {
  if (!env.DB) {
    return json({ error: "Database is not configured." }, 503);
  }

  const path = url.pathname;

  /* 1. PUBLIC PINCODE DELIVERY TIME CHECKER */
  if (path === "/api/shiprocket/serviceability") {
    if (request.method !== "GET") {
      return json({ error: "Method not allowed." }, 405);
    }

    const deliveryPincode = String(url.searchParams.get("pincode") || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(deliveryPincode)) {
      return json({ error: "Please enter a valid 6-digit Indian pincode." }, 400);
    }

    const config = await loadShiprocketConfig(env);
    if (!config.enabled || !config.email || !config.password) {
      return json({
        configured: false,
        serviceable: false,
        pincode: deliveryPincode,
        message: "Delivery time check is not configured yet. Connect Shiprocket in Admin Settings."
      });
    }

    if (!/^\d{6}$/.test(config.pickupPincode)) {
      try {
        const token = await getShiprocketToken(env, config);
        const detected = await fetchShiprocketPrimaryPickup(token);
        if (detected?.pickupPincode && /^\d{6}$/.test(detected.pickupPincode)) {
          config.pickupPincode = detected.pickupPincode;
          if (detected.pickupLocation) {
            config.pickupLocation = detected.pickupLocation;
          }
          await savePrivateDoc(env, SHIPROCKET_CONFIG_ID, {
            ...config,
            updatedAt: new Date().toISOString()
          });
        }
      } catch {
        // handled below if still missing
      }
    }

    if (!/^\d{6}$/.test(config.pickupPincode)) {
      return json({
        configured: false,
        serviceable: false,
        pincode: deliveryPincode,
        message: "No pickup address pincode found in your Shiprocket account."
      });
    }

    const reqWeight = Number(url.searchParams.get("weight"));
    const weight = Number.isFinite(reqWeight) && reqWeight >= 0.05 && reqWeight <= 100
      ? Math.round(reqWeight * 100) / 100
      : (Number(config.defaultWeight) || 0.5);

    const reqLength = Number(url.searchParams.get("length"));
    const reqBreadth = Number(url.searchParams.get("breadth"));
    const reqHeight = Number(url.searchParams.get("height"));
    const codParam = String(url.searchParams.get("cod") || "0").trim().toLowerCase();
    const codFlag = codParam === "1" || codParam === "true" ? "1" : "0";

    try {
      const qs = new URLSearchParams({
        pickup_postcode: config.pickupPincode,
        delivery_postcode: deliveryPincode,
        weight: String(weight),
        cod: codFlag
      });

      if (Number.isFinite(reqLength) && reqLength > 0 && reqLength <= 300) {
        qs.set("length", String(Math.round(reqLength * 100) / 100));
      }
      if (Number.isFinite(reqBreadth) && reqBreadth > 0 && reqBreadth <= 300) {
        qs.set("breadth", String(Math.round(reqBreadth * 100) / 100));
      }
      if (Number.isFinite(reqHeight) && reqHeight > 0 && reqHeight <= 300) {
        qs.set("height", String(Math.round(reqHeight * 100) / 100));
      }

      const { resp, data } = await shiprocketRequest(
        env,
        config,
        `/courier/serviceability/?${qs.toString()}`,
        { method: "GET" }
      );

      if (!resp.ok) {
        return json({
          configured: true,
          serviceable: false,
          pincode: deliveryPincode,
          message: data?.message || "Could not check delivery availability right now."
        }, 502);
      }

      const couriers = Array.isArray(data?.data?.available_courier_companies)
        ? data.data.available_courier_companies
        : [];

      if (!couriers.length) {
        return json({
          configured: true,
          serviceable: false,
          pincode: deliveryPincode,
          message: "Sorry, delivery is currently not serviceable at this pincode."
        });
      }

      const parsedCouriers = couriers
        .map((c) => {
          const days = Number(c.estimated_delivery_days);
          return {
            name: String(c.courier_name || "Standard Courier").trim(),
            days: Number.isFinite(days) && days > 0 ? Math.round(days) : null,
            etd: String(c.etd || "").trim(),
            cod: Number(c.cod) === 1,
            rate: Number(c.rate) || 0,
            city: String(c.city || "").trim(),
            state: String(c.state || "").trim(),
            isRecommended: Number(c.courier_company_id) === Number(data?.data?.recommended_courier_company_id)
          };
        })
        .sort((a, b) => {
          if (a.days !== null && b.days !== null && a.days !== b.days) return a.days - b.days;
          if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
          return a.rate - b.rate;
        });

      const fastest = parsedCouriers[0];
      const positiveRateCouriers = parsedCouriers.filter((c) => Number.isFinite(c.rate) && c.rate > 0);
      const rateCourier =
        positiveRateCouriers.find((c) => c.isRecommended) ||
        positiveRateCouriers.slice().sort((a, b) => a.rate - b.rate)[0] ||
        fastest;
      const shippingCharge =
        rateCourier && Number.isFinite(rateCourier.rate) && rateCourier.rate > 0
          ? Math.round(rateCourier.rate)
          : 0;

      const codAvailable = parsedCouriers.some((c) => c.cod);
      const validDays = parsedCouriers.map((c) => c.days).filter((d) => d !== null);
      const minDays = validDays.length ? Math.min(...validDays) : null;
      const maxDays = validDays.length
        ? Math.min(Math.max(...validDays), (minDays || 3) + 2)
        : null;

      return new Response(JSON.stringify({
        configured: true,
        serviceable: true,
        pincode: deliveryPincode,
        city: fastest.city || "",
        state: fastest.state || "",
        codAvailable,
        cod: codFlag === "1",
        weight,
        shippingCharge,
        recommendedCourier: rateCourier?.name || fastest.name || "",
        estimatedDaysMin: minDays,
        estimatedDaysMax: maxDays,
        estimatedDeliveryDate: fastest.etd || "",
        fastestCourier: fastest.name,
        couriers: parsedCouriers.slice(0, 3)
      }), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=300"
        }
      });
    } catch (err) {
      return json({
        configured: true,
        serviceable: false,
        pincode: deliveryPincode,
        message: err?.message || "Unable to reach Shiprocket right now."
      }, 502);
    }
  }

  /* 2. SHIPROCKET REAL-TIME WEBHOOK */
  if (path === "/api/shiprocket/webhook") {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const config = await loadShiprocketConfig(env);
    if (config.webhookSecret) {
      const providedSecret =
        request.headers.get("x-api-key") ||
        request.headers.get("x-shiprocket-token") ||
        (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();

      if (!providedSecret || !timingSafeEqualString(providedSecret, config.webhookSecret)) {
        return json({ error: "Unauthorized webhook request." }, 401);
      }
    }

    const payload = await readBody(request);
    if (!payload || typeof payload !== "object") {
      return json({ error: "Invalid webhook payload." }, 400);
    }

    const srOrderId = String(payload.sr_order_id || payload.order_id || "").trim();
    const channelOrderId = String(payload.channel_order_id || payload.order_id || "").trim();
    const shipmentId = String(payload.shipment_id || "").trim();
    const awbCode = String(payload.awb || payload.awb_code || "").trim();
    const courierName = String(payload.courier_name || "").trim();
    const srStatus = String(payload.current_status || payload.shipment_status || payload.status || "").trim();
    const etd = String(payload.etd || "").trim();

    const rows = await env.DB.prepare(
      "SELECT id, data FROM documents WHERE collection = 'orders' ORDER BY created_at DESC LIMIT 500"
    ).all();

    let matchedRow = null;
    let matchedOrder = null;

    for (const row of rows.results || []) {
      try {
        const doc = JSON.parse(row.data);
        const docSrOrderId = String(doc?.shiprocket?.orderId || "");
        const docSrShipId = String(doc?.shiprocket?.shipmentId || "");
        const docOrderNum = String(doc?.orderNumber || "");

        if (
          (srOrderId && docSrOrderId && docSrOrderId === srOrderId) ||
          (shipmentId && docSrShipId && docSrShipId === shipmentId) ||
          (channelOrderId && docOrderNum && docOrderNum === channelOrderId)
        ) {
          matchedRow = row;
          matchedOrder = doc;
          break;
        }
      } catch {
        // skip
      }
    }

    if (!matchedRow || !matchedOrder) {
      return json({ ok: true, matched: false });
    }

    const nextOrderStatus = mapShiprocketStatusToOrderStatus(
      srStatus,
      awbCode || matchedOrder.shiprocket?.awbCode,
      matchedOrder.orderStatus
    );

    const now = new Date().toISOString();
    const resolvedAwb = awbCode || matchedOrder.shiprocket?.awbCode || "";
    const trackingUrl = resolvedAwb
      ? `https://shiprocket.co/tracking/${encodeURIComponent(resolvedAwb)}`
      : (matchedOrder.shiprocket?.trackingUrl || "");

    let savedOrder = await updateOrderDocInDb(env, matchedRow.id, {
      ...matchedOrder,
      orderStatus: nextOrderStatus,
      shiprocket: {
        ...(matchedOrder.shiprocket || {}),
        orderId: matchedOrder.shiprocket?.orderId || srOrderId || null,
        shipmentId: matchedOrder.shiprocket?.shipmentId || shipmentId || null,
        awbCode: resolvedAwb,
        courierName: courierName || matchedOrder.shiprocket?.courierName || "",
        status: srStatus || matchedOrder.shiprocket?.status || "",
        etd: etd || matchedOrder.shiprocket?.etd || "",
        trackingUrl,
        lastCheckedAt: now,
        lastWebhookAt: now,
        lastError: ""
      }
    });

    if (
      resolvedAwb &&
      (nextOrderStatus === "shipped" || nextOrderStatus === "in-transit") &&
      matchedOrder.shiprocket?.whatsappNotifiedAwb !== resolvedAwb
    ) {
      try {
        const waRes = await sendOrderShipmentWhatsapp(env, savedOrder);
        if (waRes?.sent) {
          savedOrder = await updateOrderDocInDb(env, matchedRow.id, {
            ...savedOrder,
            shiprocket: {
              ...savedOrder.shiprocket,
              whatsappNotifiedAt: now,
              whatsappNotifiedAwb: resolvedAwb
            }
          });
        }
      } catch {
        // non-fatal
      }
    }

    return json({ ok: true, matched: true, orderId: matchedRow.id, orderStatus: nextOrderStatus });
  }

  /* 3. ADMIN-ONLY SHIPROCKET ENDPOINTS */
  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ error: "Admin authentication required." }, 401);
  }

  if (request.method !== "GET" && !shiprocketOriginAllowed(request, url)) {
    return json({ error: "Cross-origin request blocked." }, 403);
  }

  /* 3A. GET / POST /api/shiprocket/settings */
  if (path === "/api/shiprocket/settings") {
    if (request.method === "GET") {
      const cfg = await loadShiprocketConfig(env);
      return json({
        enabled: cfg.enabled,
        autoSyncOrders: cfg.autoSyncOrders,
        email: cfg.email,
        hasPassword: Boolean(cfg.password),
        pickupLocation: cfg.pickupLocation,
        pickupPincode: cfg.pickupPincode,
        defaultWeight: cfg.defaultWeight,
        defaultLength: cfg.defaultLength,
        defaultBreadth: cfg.defaultBreadth,
        defaultHeight: cfg.defaultHeight,
        hasWebhookSecret: Boolean(cfg.webhookSecret),
        webhookUrl: `${url.origin}/api/shiprocket/webhook`,
        updatedAt: cfg.updatedAt
      });
    }

    if (request.method === "POST") {
      const body = await readBody(request);
      const existing = await loadShiprocketConfig(env);

      const email = body.email !== undefined ? String(body.email || "").trim() : existing.email;
      const incomingPassword = typeof body.password === "string" ? body.password : "";
      const password = body.clearPassword
        ? ""
        : (incomingPassword.trim() ? incomingPassword : existing.password);

      const incomingSecret = typeof body.webhookSecret === "string" ? body.webhookSecret : "";
      const webhookSecret = body.clearWebhookSecret
        ? ""
        : (incomingSecret.trim() ? incomingSecret.trim() : existing.webhookSecret);

      const pickupLocation =
        body.pickupLocation !== undefined
          ? (String(body.pickupLocation || "").trim() || "Primary")
          : existing.pickupLocation;

      const pickupPincode =
        body.pickupPincode !== undefined
          ? String(body.pickupPincode || "").replace(/\D/g, "").slice(0, 6)
          : existing.pickupPincode;

      const defaultWeight = Math.max(0.05, Math.min(50, Number(body.defaultWeight ?? existing.defaultWeight) || 0.5));
      const defaultLength = Math.max(1, Math.min(200, Number(body.defaultLength ?? existing.defaultLength) || 15));
      const defaultBreadth = Math.max(1, Math.min(200, Number(body.defaultBreadth ?? existing.defaultBreadth) || 12));
      const defaultHeight = Math.max(1, Math.min(200, Number(body.defaultHeight ?? existing.defaultHeight) || 10));

      const nextConfig = {
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled,
        autoSyncOrders: body.autoSyncOrders !== undefined ? Boolean(body.autoSyncOrders) : existing.autoSyncOrders,
        email,
        password,
        pickupLocation,
        pickupPincode,
        defaultWeight,
        defaultLength,
        defaultBreadth,
        defaultHeight,
        webhookSecret,
        updatedAt: new Date().toISOString()
      };

      if (body.action === "test") {
        try {
          const token = await loginShiprocket(nextConfig.email, nextConfig.password);
          let pickupLocations = [];
          try {
            const pickResp = await fetch(`${SHIPROCKET_API_BASE}/settings/company/pickup`, {
              method: "GET",
              headers: {
                "authorization": `Bearer ${token}`,
                "accept": "application/json"
              }
            });
            const pickData = await pickResp.json().catch(() => null);
            const list = Array.isArray(pickData?.data?.shipping_address)
              ? pickData.data.shipping_address
              : [];
            pickupLocations = list.map((loc) => ({
              name: String(loc.pickup_location || "").trim(),
              pincode: String(loc.pin_code || "").trim(),
              city: String(loc.city || "").trim(),
              state: String(loc.state || "").trim()
            })).filter((l) => l.name);
          } catch {
            // non-fatal
          }

          return json({
            ok: true,
            connected: true,
            message: pickupLocations.length
              ? `Connected to Shiprocket! Found ${pickupLocations.length} pickup location(s).`
              : "Connected to Shiprocket API successfully!",
            pickupLocations
          });
        } catch (err) {
          return json({
            ok: false,
            connected: false,
            error: err?.message || "Shiprocket connection test failed."
          }, 400);
        }
      }

      if (nextConfig.pickupPincode && !/^\d{6}$/.test(nextConfig.pickupPincode)) {
        return json({ error: "Pickup pincode must be a valid 6-digit Indian pincode." }, 400);
      }

      await savePrivateDoc(env, SHIPROCKET_CONFIG_ID, nextConfig);
      if (email !== existing.email || incomingPassword.trim()) {
        await clearShiprocketTokenCache(env);
      }

      return json({
        ok: true,
        enabled: nextConfig.enabled,
        autoSyncOrders: nextConfig.autoSyncOrders,
        email: nextConfig.email,
        hasPassword: Boolean(nextConfig.password),
        pickupLocation: nextConfig.pickupLocation,
        pickupPincode: nextConfig.pickupPincode,
        defaultWeight: nextConfig.defaultWeight,
        defaultLength: nextConfig.defaultLength,
        defaultBreadth: nextConfig.defaultBreadth,
        defaultHeight: nextConfig.defaultHeight,
        hasWebhookSecret: Boolean(nextConfig.webhookSecret),
        webhookUrl: `${url.origin}/api/shiprocket/webhook`,
        updatedAt: nextConfig.updatedAt
      });
    }

    return json({ error: "Method not allowed." }, 405);
  }

  /* 3B. POST /api/shiprocket/orders/sync */
  if (path === "/api/shiprocket/orders/sync") {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const body = await readBody(request);
    const orderId = safeId(body.orderId, 120);
    if (!orderId) {
      return json({ error: "Valid orderId is required." }, 400);
    }

    const row = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = 'orders' AND id = ?"
    )
      .bind(orderId)
      .first();

    if (!row?.data) {
      return json({ error: "Order not found." }, 404);
    }

    let order;
    try {
      order = JSON.parse(row.data);
    } catch {
      return json({ error: "Invalid order record." }, 500);
    }

    if (order?.shiprocket?.orderId && !body.force) {
      return json({
        ok: true,
        alreadySynced: true,
        order: { id: orderId, ...order }
      });
    }

    try {
      const result = await pushOrderToShiprocket(env, orderId, order);
      if (!result.ok) {
        return json({ ok: false, error: result.error, order: result.order }, 400);
      }
      return json({ ok: true, order: result.order, shiprocket: result.shiprocket });
    } catch (err) {
      return json({ ok: false, error: err?.message || "Failed to sync order to Shiprocket." }, 400);
    }
  }

  /* 3C. POST /api/shiprocket/orders/refresh */
  if (path === "/api/shiprocket/orders/refresh") {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const config = await loadShiprocketConfig(env);
    if (!config.enabled || !config.email || !config.password) {
      return json({
        ok: true,
        configured: false,
        checked: 0,
        updated: 0,
        results: []
      });
    }

    const body = await readBody(request);
    const singleOrderId = safeId(body.orderId, 120);
    const targets = [];

    if (singleOrderId) {
      const row = await env.DB.prepare(
        "SELECT id, data FROM documents WHERE collection = 'orders' AND id = ?"
      )
        .bind(singleOrderId)
        .first();
      if (row?.data) {
        try {
          targets.push({ id: row.id, order: JSON.parse(row.data) });
        } catch {
          // ignore
        }
      }
    } else {
      const rows = await env.DB.prepare(
        "SELECT id, data FROM documents WHERE collection = 'orders' ORDER BY created_at DESC LIMIT 120"
      ).all();

      const terminal = new Set(["delivered", "cancelled", "returned"]);
      for (const row of rows.results || []) {
        try {
          const doc = JSON.parse(row.data);
          if (
            (doc?.shiprocket?.orderId || doc?.shiprocket?.shipmentId) &&
            !terminal.has(String(doc.orderStatus || "").toLowerCase())
          ) {
            targets.push({ id: row.id, order: doc });
          }
        } catch {
          // ignore
        }
        if (targets.length >= 20) break;
      }
    }

    const results = [];
    let updatedCount = 0;

    for (const target of targets) {
      try {
        const res = await refreshSingleOrderShiprocketStatus(
          env,
          config,
          target.id,
          target.order
        );
        if (res.updated) updatedCount++;
        results.push(res);
      } catch (err) {
        results.push({
          orderId: target.id,
          updated: false,
          error: err?.message || "Refresh failed"
        });
      }
    }

    return json({
      ok: true,
      configured: true,
      checked: targets.length,
      updated: updatedCount,
      results
    });
  }

  /* 3D. POST /api/shiprocket/orders/couriers */
  if (path === "/api/shiprocket/orders/couriers") {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const config = await loadShiprocketConfig(env);
    if (!config.enabled || !config.email || !config.password) {
      return json({ error: "Connect Shiprocket in Admin API Integrations first." }, 400);
    }

    const body = await readBody(request);
    const orderId = safeId(body.orderId, 120);
    if (!orderId) {
      return json({ error: "Valid orderId is required." }, 400);
    }

    const row = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = 'orders' AND id = ?"
    )
      .bind(orderId)
      .first();

    if (!row?.data) {
      return json({ error: "Order not found." }, 404);
    }

    let order;
    try {
      order = JSON.parse(row.data);
    } catch {
      return json({ error: "Invalid order record." }, 500);
    }

    const overrideDims = {
      weight: body.weight !== undefined ? Number(body.weight) : undefined,
      length: body.length !== undefined ? Number(body.length) : undefined,
      breadth: body.breadth !== undefined ? Number(body.breadth) : undefined,
      height: body.height !== undefined ? Number(body.height) : undefined
    };

    try {
      const res = await fetchOrderServiceableCouriers(env, config, order, overrideDims);
      return json({ ok: true, ...res });
    } catch (err) {
      return json({ ok: false, error: err?.message || "Could not load serviceable couriers." }, 400);
    }
  }

  /* 3E. POST /api/shiprocket/orders/ship (SINGLE & BULK DIRECT SHIPMENT) */
  if (path === "/api/shiprocket/orders/ship") {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    const config = await loadShiprocketConfig(env);
    if (!config.enabled || !config.email || !config.password) {
      return json({ error: "Connect Shiprocket in Admin API Integrations first." }, 400);
    }

    const body = await readBody(request);
    const batchItems = Array.isArray(body.orders)
      ? body.orders.slice(0, 50)
      : [body];

    if (!batchItems.length) {
      return json({ error: "No orders selected to ship." }, 400);
    }

    const results = [];
    let shippedCount = 0;
    let failedCount = 0;
    let whatsappSentCount = 0;

    for (const item of batchItems) {
      const orderId = safeId(item?.orderId, 120);
      if (!orderId) {
        failedCount++;
        results.push({ ok: false, orderId: "", error: "Invalid order ID." });
        continue;
      }

      const row = await env.DB.prepare(
        "SELECT data FROM documents WHERE collection = 'orders' AND id = ?"
      )
        .bind(orderId)
        .first();

      if (!row?.data) {
        failedCount++;
        results.push({ ok: false, orderId, error: "Order not found." });
        continue;
      }

      let order;
      try {
        order = JSON.parse(row.data);
      } catch {
        failedCount++;
        results.push({ ok: false, orderId, error: "Invalid order record." });
        continue;
      }

      try {
        const res = await shipSingleOrderViaShiprocket(env, config, orderId, order, {
          weight: item.weight,
          length: item.length,
          breadth: item.breadth,
          height: item.height,
          courierId: item.courierId,
          dimensionsConfirmed: Boolean(item.dimensionsConfirmed)
        });
        if (res.ok) {
          shippedCount++;
          if (res.whatsappAutoSent) whatsappSentCount++;
        } else {
          failedCount++;
        }
        results.push(res);
      } catch (err) {
        failedCount++;
        results.push({
          ok: false,
          orderId,
          error: err?.message || "Failed to create shipment.",
          order: { id: orderId, ...order }
        });
      }
    }

    const isSingle = !Array.isArray(body.orders);
    if (isSingle && failedCount > 0 && shippedCount === 0) {
      const first = results[0];
      return json({
        ok: false,
        error: first?.error || "Failed to ship order.",
        order: first?.order,
        results
      }, 400);
    }

    return json({
      ok: shippedCount > 0,
      shippedCount,
      failedCount,
      whatsappSentCount,
      order: isSingle ? results[0]?.order : undefined,
      shiprocket: isSingle ? results[0]?.shiprocket : undefined,
      whatsappAutoSent: isSingle ? Boolean(results[0]?.whatsappAutoSent) : undefined,
      results
    });
  }

  return json({ error: "Not found." }, 404);
}

/* ============================================================================
   CENTRALIZED API INTEGRATIONS HUB (ADMIN RE-CONFIRMATION REQUIRED)
   ============================================================================ */

const INTEGRATION_PROVIDERS = new Set([
  "razorpay",
  "gemini",
  "shiprocket",
  "whatsapp"
]);

async function loadPrivateIntegrationDoc(env, docId) {
  if (!env?.DB) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = ? AND id = ?"
    )
      .bind(SHIPROCKET_COLLECTION, docId)
      .first();
    if (!row?.data) return null;
    const parsed = JSON.parse(row.data);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function loadGeneralSettingsDoc(env) {
  if (!env?.DB) return {};
  try {
    const row = await env.DB.prepare(
      "SELECT data FROM documents WHERE collection = 'settings' AND id = 'general'"
    ).first();
    if (!row?.data) return {};
    const parsed = JSON.parse(row.data);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function syncGeneralSettingFields(env, patch) {
  if (!env?.DB || !patch || typeof patch !== "object") return;
  const existing = await loadGeneralSettingsDoc(env);
  const now = new Date().toISOString();
  const next = {
    ...existing,
    ...patch,
    updatedAt: now
  };
  await env.DB.prepare(`
    INSERT INTO documents (collection, id, data, created_at, updated_at)
    VALUES ('settings', 'general', ?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at
  `)
    .bind(JSON.stringify(next), now, now)
    .run();
}

function maskSecretHint(secret) {
  const s = String(secret || "").trim();
  if (!s) return "";
  if (s.length <= 4) return "••••";
  return `••••${s.slice(-4)}`;
}

async function verifyAdminReauth(env, admin, body) {
  const rawAdminId = typeof body?.adminId === "string" ? body.adminId.trim() : "";
  const rawPassword = typeof body?.adminPassword === "string" ? body.adminPassword : "";

  if (!rawAdminId || !rawPassword) {
    return {
      ok: false,
      status: 400,
      error: "Please re-enter your Admin ID (email/username) and Password to confirm."
    };
  }

  const normalizedInput = rawAdminId.toLowerCase();
  const matchesCurrentAdmin =
    normalizedInput === String(admin.email || "").trim().toLowerCase() ||
    normalizedInput === String(admin.username || "").trim().toLowerCase() ||
    rawAdminId === String(admin.id || "").trim();

  if (!matchesCurrentAdmin) {
    return {
      ok: false,
      status: 403,
      error: "Admin ID does not match the currently signed-in administrator."
    };
  }

  // If server.ts verified against the remote Cloudflare Worker's /api/auth/login
  // and attached REAUTH_VERIFIED_ADMIN_ID to the internal Worker env binding:
  if (env?.REAUTH_VERIFIED_ADMIN_ID && env.REAUTH_VERIFIED_ADMIN_ID === admin.id) {
    return { ok: true };
  }

  const adminRow = await env.DB.prepare(
    "SELECT id, email, username, password_hash FROM admins WHERE id = ?"
  )
    .bind(admin.id)
    .first();

  if (!adminRow || !adminRow.password_hash || adminRow.password_hash === "remote-session-only") {
    return {
      ok: false,
      status: 401,
      error: "Unable to verify admin password in this session. Please sign in again."
    };
  }

  const valid = await passwordMatches(rawPassword, adminRow.password_hash);
  if (!valid) {
    return {
      ok: false,
      status: 401,
      error: "Incorrect admin password. Integration changes were not saved."
    };
  }

  return { ok: true };
}

function sanitizeIntegrationForClient(provider, raw, extras = {}) {
  const doc = raw && typeof raw === "object" ? raw : {};

  if (provider === "razorpay") {
    const keyId = String(doc.keyId || extras.fallbackRazorpayKeyId || "").trim();
    const enabled = doc.enabled !== undefined ? Boolean(doc.enabled) : Boolean(keyId);
    return {
      provider: "razorpay",
      enabled,
      keyId,
      configured: Boolean(keyId),
      updatedAt: String(doc.updatedAt || "")
    };
  }

  if (provider === "gemini") {
    const hasApiKey = Boolean(String(doc.apiKey || "").trim());
    const hasEnvKey = Boolean(extras.hasEnvGeminiKey);
    const enabled = doc.enabled !== undefined ? Boolean(doc.enabled) : Boolean(hasApiKey || hasEnvKey);
    return {
      provider: "gemini",
      enabled,
      hasApiKey,
      apiKeyMask: maskSecretHint(doc.apiKey),
      hasEnvKey,
      configured: Boolean(hasApiKey || hasEnvKey),
      updatedAt: String(doc.updatedAt || "")
    };
  }

  if (provider === "shiprocket") {
    const email = String(doc.email || "").trim();
    const hasPassword = Boolean(String(doc.password || "").trim());
    return {
      provider: "shiprocket",
      enabled: Boolean(doc.enabled),
      email,
      hasPassword,
      passwordMask: hasPassword ? "••••••••" : "",
      configured: Boolean(email && hasPassword),
      updatedAt: String(doc.updatedAt || "")
    };
  }

  if (provider === "whatsapp") {
    const phoneNumberId = String(doc.phoneNumberId || "").trim();
    const hasAccessToken = Boolean(String(doc.accessToken || "").trim());
    return {
      provider: "whatsapp",
      enabled: Boolean(doc.enabled),
      phoneNumberId,
      hasAccessToken,
      accessTokenMask: maskSecretHint(doc.accessToken),
      configured: Boolean(phoneNumberId && hasAccessToken),
      updatedAt: String(doc.updatedAt || "")
    };
  }

  return { provider, enabled: false, configured: false };
}

async function isCustomerAccountsEnabled(env) {
  const [general, whatsappCfg] = await Promise.all([
    loadGeneralSettingsDoc(env).catch(() => null),
    loadWhatsappConfig(env).catch(() => ({}))
  ]);
  return Boolean(
    general?.enableCustomerAccounts === true &&
    isWhatsappConnected(whatsappCfg)
  );
}

async function buildPublicIntegrationStatus(env) {
  const hasEnvGeminiKey = Boolean(
    (typeof env?.GEMINI_API_KEY === "string" && env.GEMINI_API_KEY.trim()) ||
    env?.HAS_ENV_GEMINI_KEY
  );

  const [
    general,
    razorpayRaw,
    geminiRaw,
    shiprocketCfg,
    whatsappCfg
  ] = await Promise.all([
    loadGeneralSettingsDoc(env).catch(() => null),
    loadPrivateIntegrationDoc(env, "razorpay").catch(() => null),
    loadPrivateIntegrationDoc(env, "gemini").catch(() => null),
    loadShiprocketConfig(env).catch(() => defaultShiprocketConfig(env)),
    loadWhatsappConfig(env).catch(() => ({}))
  ]);

  const shiprocket = Boolean(
    shiprocketCfg?.enabled &&
    String(shiprocketCfg?.email || "").trim() &&
    String(shiprocketCfg?.password || "").trim()
  );

  const razorpayKeyId = String(
    razorpayRaw
      ? (razorpayRaw.enabled !== false ? razorpayRaw.keyId || "" : "")
      : (general?.razorpayKeyId || "")
  ).trim();
  const razorpay = Boolean(razorpayKeyId);

  const geminiApiKey = String(geminiRaw?.apiKey || "").trim();
  const gemini = Boolean(
    geminiRaw
      ? (geminiRaw.enabled !== false && (geminiApiKey || hasEnvGeminiKey))
      : hasEnvGeminiKey
  );
  const geminiStorefrontChat = Boolean(gemini && geminiRaw?.enableStorefrontChat !== false);
  const geminiAdmin = Boolean(gemini && geminiRaw?.enableAdminCopywriter !== false);
  const whatsapp = Boolean(isWhatsappConnected(whatsappCfg));
  const customerAccounts = Boolean(whatsapp && general?.enableCustomerAccounts === true);

  return {
    shiprocket,
    razorpay,
    gemini,
    geminiStorefrontChat,
    geminiAdmin,
    whatsapp,
    customerAccounts
  };
}

async function handleIntegrationsApi(request, env, url) {
  if (!env?.DB) {
    return json({ error: "Database is not configured." }, 503);
  }

  const admin = await requireAdmin(request, env);
  if (!admin) {
    return json({ error: "Admin authentication required." }, 401);
  }

  if (request.method !== "GET" && !shiprocketOriginAllowed(request, url)) {
    return json({ error: "Cross-origin request blocked." }, 403);
  }

  const path = url.pathname;
  const hasEnvGeminiKey = Boolean(
    (typeof env.GEMINI_API_KEY === "string" && env.GEMINI_API_KEY.trim()) ||
    env.HAS_ENV_GEMINI_KEY
  );
  const hasEnvShiprocket = Boolean(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD);

  /* 1. GET /api/integrations — List all integration statuses & non-secret fields */
  if (path === "/api/integrations" && request.method === "GET") {
    const [
      general,
      razorpayRaw,
      geminiRaw,
      shiprocketCfg,
      whatsappRaw
    ] = await Promise.all([
      loadGeneralSettingsDoc(env),
      loadPrivateIntegrationDoc(env, "razorpay"),
      loadPrivateIntegrationDoc(env, "gemini"),
      loadShiprocketConfig(env),
      loadPrivateIntegrationDoc(env, "whatsapp")
    ]);

    const extras = {
      fallbackRazorpayKeyId: String(general?.razorpayKeyId || "").trim(),
      hasEnvGeminiKey
    };

    return json({
      admin: {
        id: admin.id,
        email: admin.email,
        username: admin.username,
        role: admin.role
      },
      envInfo: {
        hasEnvGeminiKey,
        hasEnvShiprocket
      },
      integrations: {
        razorpay: sanitizeIntegrationForClient("razorpay", razorpayRaw, extras),
        gemini: sanitizeIntegrationForClient("gemini", geminiRaw, extras),
        shiprocket: sanitizeIntegrationForClient("shiprocket", shiprocketCfg, extras),
        whatsapp: sanitizeIntegrationForClient("whatsapp", whatsappRaw, extras)
      }
    });
  }

  /* Match /api/integrations/:provider or /api/integrations/:provider/test */
  const testMatch = path.match(/^\/api\/integrations\/([a-z0-9-]+)\/test$/i);
  if (testMatch && request.method === "POST") {
    const provider = testMatch[1].toLowerCase();
    if (!INTEGRATION_PROVIDERS.has(provider)) {
      return json({ error: "Unknown integration provider." }, 404);
    }

    const body = await readBody(request);
    const existing =
      provider === "shiprocket"
        ? await loadShiprocketConfig(env)
        : (await loadPrivateIntegrationDoc(env, provider)) || {};

    if (provider === "razorpay") {
      const keyId = String(body.keyId ?? existing.keyId ?? "").trim();
      if (!keyId) {
        return json({ ok: false, error: "Razorpay Key ID is required." }, 400);
      }
      if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(keyId)) {
        return json({ ok: false, error: "Razorpay Key ID must start with rzp_live_ or rzp_test_." }, 400);
      }
      return json({ ok: true, connected: true, message: "Razorpay Key ID format verified!" });
    }

    if (provider === "gemini") {
      const apiKey =
        String(body.apiKey || "").trim() ||
        String(existing.apiKey || "").trim() ||
        (typeof env.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "");
      const model = String(existing.model || "gemini-4-hydrogen").trim() || "gemini-4-hydrogen";
      if (!apiKey) {
        return json({ ok: false, error: "Gemini API Key is required to test the connection." }, 400);
      }
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
            generationConfig: { maxOutputTokens: 16 }
          })
        }
      );
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        return json(
          { ok: false, error: data?.error?.message || `Gemini API rejected request (${resp.status}).` },
          400
        );
      }
      return json({ ok: true, connected: true, message: "Gemini API key verified successfully!" });
    }

    if (provider === "shiprocket") {
      const email = String(body.email ?? existing.email ?? "").trim();
      const password = String(body.password || "").trim() || String(existing.password || "").trim();
      if (!email || !password) {
        return json({ ok: false, error: "Shiprocket API User Email and Password are required." }, 400);
      }
      try {
        await loginShiprocket(email, password);
        return json({
          ok: true,
          connected: true,
          message: "Connected to Shiprocket API successfully!"
        });
      } catch (err) {
        return json({ ok: false, error: err?.message || "Shiprocket connection test failed." }, 400);
      }
    }

    if (provider === "whatsapp") {
      const phoneNumberId = String(body.phoneNumberId ?? existing.phoneNumberId ?? "").trim();
      const accessToken = String(body.accessToken || "").trim() || String(existing.accessToken || "").trim();
      if (!phoneNumberId || !accessToken) {
        return json(
          { ok: false, error: "WhatsApp Phone Number ID and Permanent Access Token are required." },
          400
        );
      }
      if (!/^\d{5,30}$/.test(phoneNumberId)) {
        return json({ ok: false, error: "Phone Number ID must be numeric." }, 400);
      }
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
        }
      );
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        return json(
          { ok: false, error: data?.error?.message || `WhatsApp Cloud API rejected credentials (${resp.status}).` },
          400
        );
      }
      const label = data?.verified_name || data?.display_phone_number || phoneNumberId;
      return json({ ok: true, connected: true, message: `Connected to WhatsApp Business (${label})!` });
    }
  }

  /* Save or Remove /api/integrations/:provider (REQUIRES ADMIN ID + PASSWORD RE-CONFIRMATION) */
  const providerMatch = path.match(/^\/api\/integrations\/([a-z0-9-]+)$/i);
  if (!providerMatch) {
    return json({ error: "Not found." }, 404);
  }

  const provider = providerMatch[1].toLowerCase();
  if (!INTEGRATION_PROVIDERS.has(provider)) {
    return json({ error: "Unknown integration provider." }, 404);
  }

  const body = await readBody(request);

  if (request.method === "POST") {
    const authCheck = await verifyAdminReauth(env, admin, body);
    if (!authCheck.ok) {
      return json({ error: authCheck.error }, authCheck.status);
    }

    const now = new Date().toISOString();
    const existing =
      provider === "shiprocket"
        ? await loadShiprocketConfig(env)
        : (await loadPrivateIntegrationDoc(env, provider)) || {};

    let nextConfig = null;
    let generalPatch = null;

    if (provider === "razorpay") {
      const keyId = String(body.keyId ?? "").trim().slice(0, 120);
      const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;

      if (!keyId) {
        return json({ error: "Razorpay Key ID is required." }, 400);
      }
      if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(keyId)) {
        return json({ error: "Razorpay Key ID must start with rzp_live_ or rzp_test_." }, 400);
      }

      nextConfig = {
        enabled,
        keyId,
        updatedAt: now,
        updatedBy: admin.id
      };
      generalPatch = { razorpayKeyId: enabled ? keyId : "" };
    } else if (provider === "gemini") {
      const incomingKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      const apiKey = body.clearApiKey ? "" : (incomingKey || String(existing.apiKey || ""));
      const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;

      if (!apiKey && !hasEnvGeminiKey) {
        return json({ error: "Gemini API Key is required." }, 400);
      }

      nextConfig = {
        enabled,
        apiKey,
        model: String(existing.model || "gemini-4-hydrogen").trim() || "gemini-4-hydrogen",
        enableAdminCopywriter: existing.enableAdminCopywriter !== false,
        enableStorefrontChat: existing.enableStorefrontChat !== false,
        updatedAt: now,
        updatedBy: admin.id
      };
    } else if (provider === "shiprocket") {
      const email = String(body.email ?? existing.email ?? "").trim();
      const incomingPassword = typeof body.password === "string" ? body.password.trim() : "";
      const password = body.clearPassword ? "" : (incomingPassword || String(existing.password || "").trim());
      const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({ error: "Valid Shiprocket API User Email is required." }, 400);
      }
      if (!password) {
        return json({ error: "Shiprocket API Password is required." }, 400);
      }

      let detectedPickup = null;
      if (enabled) {
        try {
          const token = await loginShiprocket(email, password);
          detectedPickup = await fetchShiprocketPrimaryPickup(token);
        } catch (err) {
          return json(
            {
              ok: false,
              stage: "provider_verification",
              error: err?.message || "Shiprocket rejected the API User Email or Password."
            },
            422
          );
        }
      }

      const resolvedPickupLocation =
        detectedPickup?.pickupLocation ||
        String(existing.pickupLocation || "Primary").trim() ||
        "Primary";
      const resolvedPickupPincode =
        detectedPickup?.pickupPincode ||
        String(existing.pickupPincode || "").trim();

      nextConfig = {
        enabled,
        autoSyncOrders: existing.autoSyncOrders !== false,
        email,
        password,
        pickupLocation: resolvedPickupLocation,
        pickupPincode: resolvedPickupPincode,
        pickupVerified: Boolean(detectedPickup?.pickupLocation),
        defaultWeight: Number(existing.defaultWeight ?? 0.5) || 0.5,
        defaultLength: Number(existing.defaultLength ?? 15) || 15,
        defaultBreadth: Number(existing.defaultBreadth ?? 12) || 12,
        defaultHeight: Number(existing.defaultHeight ?? 10) || 10,
        webhookSecret: String(existing.webhookSecret || "").trim(),
        updatedAt: now,
        updatedBy: admin.id
      };
      if (email !== existing.email || incomingPassword) {
        await clearShiprocketTokenCache(env);
      }
    } else if (provider === "whatsapp") {
      const phoneNumberId = String(body.phoneNumberId ?? "").trim().slice(0, 40);
      const incomingAccess = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
      const accessToken = body.clearAccessToken ? "" : (incomingAccess || String(existing.accessToken || ""));

      if (!phoneNumberId || !/^\d{5,30}$/.test(phoneNumberId)) {
        return json({ error: "Valid numeric WhatsApp Phone Number ID is required." }, 400);
      }
      if (!accessToken) {
        return json({ error: "WhatsApp Permanent Access Token is required." }, 400);
      }

      nextConfig = {
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
        phoneNumberId,
        accessToken,
        updatedAt: now,
        updatedBy: admin.id
      };
    }

    await savePrivateDoc(env, provider, nextConfig);
    if (generalPatch) {
      await syncGeneralSettingFields(env, generalPatch);
    }

    const general = await loadGeneralSettingsDoc(env);
    return json({
      ok: true,
      integration: sanitizeIntegrationForClient(provider, nextConfig, {
        fallbackRazorpayKeyId: String(general?.razorpayKeyId || "").trim(),
        hasEnvGeminiKey
      }),
      generalPatch
    });
  }

  if (request.method === "DELETE") {
    const authCheck = await verifyAdminReauth(env, admin, body);
    if (!authCheck.ok) {
      return json({ error: authCheck.error }, authCheck.status);
    }

    await env.DB.prepare("DELETE FROM documents WHERE collection = ? AND id = ?")
      .bind(SHIPROCKET_COLLECTION, provider)
      .run();

    if (provider === "shiprocket") {
      await clearShiprocketTokenCache(env);
    }
    if (provider === "razorpay") {
      await syncGeneralSettingFields(env, { razorpayKeyId: "" });
    }

    const emptyDefaults = provider === "shiprocket" ? defaultShiprocketConfig(env) : {};
    return json({
      ok: true,
      integration: sanitizeIntegrationForClient(provider, emptyDefaults, {
        hasEnvGeminiKey
      })
    });
  }

  return json({ error: "Method not allowed." }, 405);
}

/* ============================================================================
   CUSTOMER WHATSAPP OTP AUTHENTICATION, ACCOUNT, ORDERS & WISHLIST API
============================================================================ */

function maskPhoneNumber(canonicalPhone) {
  const digits = String(canonicalPhone || "").replace(/\D/g, "");
  if (digits.length <= 4) return digits;
  return `${"*".repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
}

function sanitizeWishlistArray(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of rawList) {
    const cleanId = String(entry || "").trim().slice(0, 120);
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);
    out.push(cleanId);
    if (out.length >= 100) break;
  }
  return out;
}

function sanitizeCustomerProfile(customer) {
  if (!customer || typeof customer !== "object") return null;
  const addr = customer.address && typeof customer.address === "object" ? customer.address : {};
  return {
    id: String(customer.id || ""),
    name: String(customer.name || "").trim(),
    phone: String(customer.phone || "").trim(),
    email: String(customer.email || "").trim(),
    address: {
      line1: String(addr.line1 || "").trim(),
      line2: String(addr.line2 || "").trim(),
      city: String(addr.city || "").trim(),
      state: String(addr.state || "").trim(),
      pincode: String(addr.pincode || "").trim()
    },
    wishlist: sanitizeWishlistArray(customer.wishlist),
    loginCount: Number(customer.loginCount || 0) || 0,
    createdAt: customer.createdAt || "",
    lastLoginAt: customer.lastLoginAt || ""
  };
}

function isOrderOwnedByCustomer(order, customer) {
  if (!order || !customer) return false;
  if (order.customerId && customer.id && String(order.customerId) === String(customer.id)) {
    return true;
  }
  const customerPhone = formatWhatsappRecipient(customer.phone);
  if (!customerPhone) return false;
  const orderPhone = formatWhatsappRecipient(
    order?.customer?.phone || order?.phone || ""
  );
  return Boolean(orderPhone && orderPhone === customerPhone);
}

function sanitizeOrderForCustomer(orderId, order) {
  const sr = order?.shiprocket && typeof order.shiprocket === "object"
    ? {
        awbCode: String(order.shiprocket.awbCode || ""),
        courierName: String(order.shiprocket.courierName || ""),
        trackingUrl: String(order.shiprocket.trackingUrl || ""),
        status: String(order.shiprocket.status || "")
      }
    : null;

  return {
    id: String(orderId || order?.id || ""),
    orderNumber: String(order?.orderNumber || orderId || ""),
    orderStatus: String(order?.orderStatus || order?.status || "placed"),
    createdAt: order?.createdAt || "",
    updatedAt: order?.updatedAt || "",
    shippedAt: order?.shippedAt || "",
    customer: {
      name: String(order?.customer?.name || ""),
      phone: String(order?.customer?.phone || ""),
      email: String(order?.customer?.email || ""),
      address: String(order?.customer?.address || order?.customer?.addressLine1 || ""),
      landmark: String(order?.customer?.landmark || order?.customer?.addressLine2 || ""),
      city: String(order?.customer?.city || ""),
      state: String(order?.customer?.state || ""),
      pincode: String(order?.customer?.pincode || "")
    },
    items: Array.isArray(order?.items) ? order.items : [],
    productId: order?.productId || null,
    productName: order?.productName || "",
    productImage: order?.productImage || "",
    quantity: Number(order?.quantity || 1) || 1,
    pricing: order?.pricing || null,
    finalAmount: Number(order?.pricing?.finalAmount ?? order?.finalAmount ?? order?.price ?? 0) || 0,
    payment: order?.payment || {
      mode: order?.paymentMode || "pending",
      status: order?.paymentStatus || "pending"
    },
    couponCode: String(order?.couponCode || order?.pricing?.couponCode || ""),
    notes: String(order?.notes || ""),
    shiprocket: sr
  };
}

async function getDynamicStoreName(env) {
  try {
    const [genRow, seoRow] = await Promise.all([
      env.DB.prepare("SELECT data FROM documents WHERE collection = 'settings' AND id = 'general'").first(),
      env.DB.prepare("SELECT data FROM documents WHERE collection = 'settings' AND id = 'seo'").first()
    ]);
    const gen = genRow?.data ? JSON.parse(genRow.data) : null;
    const seo = seoRow?.data ? JSON.parse(seoRow.data) : null;
    return String(gen?.companyName || seo?.siteName || "ShopCom Store").trim() || "ShopCom Store";
  } catch {
    return "ShopCom Store";
  }
}

async function handleCustomerApi(request, env, url) {
  if (!env.DB) {
    return json({ error: "D1 database is not configured." }, 503);
  }

  const pathname = url.pathname.replace(/\/+$/, "");
  const accountsEnabled = await isCustomerAccountsEnabled(env);

  /* Allow logout even if feature was turned off so stale cookies clear cleanly */
  if (pathname !== "/api/customer/logout" && pathname !== "/api/customer/me" && !accountsEnabled) {
    return json({
      error: "Customer accounts are currently disabled for this store."
    }, 403);
  }

  /* 1. SEND OTP */
  if (pathname === "/api/customer/otp/send" && request.method === "POST") {
    if (!hasValidCustomerOriginOrHeader(request)) {
      return json({ error: "Forbidden request origin." }, 403);
    }

    const body = await readBody(request);
    const canonicalPhone = formatWhatsappRecipient(body?.phone);
    if (!canonicalPhone) {
      return json({ error: "Please enter a valid mobile number." }, 400);
    }

    const pendingName = String(body?.name || "").trim().slice(0, 80);

    const waCfg = await loadWhatsappConfig(env);
    if (!isWhatsappConnected(waCfg)) {
      return json({
        error: "Sign in is currently unavailable. Please contact the store administrator."
      }, 503);
    }

    const otpDocId = `otp_${canonicalPhone}`;
    const existingRow = await env.DB.prepare(`
      SELECT data FROM documents
      WHERE collection = 'customerOtps' AND id = ?
    `)
      .bind(otpDocId)
      .first();

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let windowStart = nowMs;
    let windowCount = 0;

    if (existingRow?.data) {
      try {
        const prev = JSON.parse(existingRow.data);
        const lastSentMs = Number(prev?.lastSentAt || 0);
        if (lastSentMs && nowMs - lastSentMs < 45000) {
          const retryAfterSec = Math.ceil((45000 - (nowMs - lastSentMs)) / 1000);
          return json({
            error: `Please wait ${retryAfterSec}s before requesting another OTP.`,
            retryAfterSec
          }, 429);
        }
        const prevWindowStart = Number(prev?.windowStart || 0);
        const prevWindowCount = Number(prev?.windowCount || 0);
        if (prevWindowStart && nowMs - prevWindowStart < 15 * 60 * 1000) {
          if (prevWindowCount >= 5) {
            return json({
              error: "Too many OTP requests for this number. Please try again in 15 minutes."
            }, 429);
          }
          windowStart = prevWindowStart;
          windowCount = prevWindowCount;
        }
      } catch {
        // Ignore malformed old OTP record
      }
    }

    const randUint = crypto.getRandomValues(new Uint32Array(1))[0];
    const otpCode = String(100000 + (randUint % 900000));
    const salt = randomHex(16);
    const otpHash = await sha256Hex(`${salt}:${otpCode}`);
    const expiresAt = new Date(nowMs + 5 * 60 * 1000).toISOString();

    const storeName = await getDynamicStoreName(env);
    const greeting = pendingName ? `Hello ${pendingName},` : "Hello,";
    const waMessage =
      `${greeting}\n\n` +
      `Your login OTP for *${storeName}* is: *${otpCode}*\n\n` +
      `This code is valid for 5 minutes. Never share your OTP with anyone.`;

    const sendRes = await sendWhatsappTextMessage(env, canonicalPhone, waMessage);
    if (!sendRes?.sent) {
      return json({
        error: sendRes?.error || "Could not deliver WhatsApp OTP right now. Please check your WhatsApp number and try again."
      }, 502);
    }

    const otpRecord = {
      phone: canonicalPhone,
      pendingName,
      salt,
      otpHash,
      expiresAt,
      attempts: 0,
      lastSentAt: nowMs,
      windowStart,
      windowCount: windowCount + 1
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('customerOtps', ?, ?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `)
      .bind(otpDocId, JSON.stringify(otpRecord), nowIso, nowIso)
      .run();

    return json({
      ok: true,
      maskedPhone: maskPhoneNumber(canonicalPhone),
      expiresInSec: 300,
      resendAfterSec: 45
    });
  }

  /* 2. VERIFY WHATSAPP OTP & ISSUE SESSION COOKIE */
  if (pathname === "/api/customer/otp/verify" && request.method === "POST") {
    if (!hasValidCustomerOriginOrHeader(request)) {
      return json({ error: "Forbidden request origin." }, 403);
    }

    const body = await readBody(request);
    const canonicalPhone = formatWhatsappRecipient(body?.phone);
    const otpInput = String(body?.otp || "").replace(/\D/g, "").trim();

    if (!canonicalPhone) {
      return json({ error: "Please enter a valid WhatsApp mobile number." }, 400);
    }
    if (!/^\d{6}$/.test(otpInput)) {
      return json({ error: "Please enter the 6-digit OTP sent to your WhatsApp." }, 400);
    }

    const otpDocId = `otp_${canonicalPhone}`;
    const otpRow = await env.DB.prepare(`
      SELECT data FROM documents
      WHERE collection = 'customerOtps' AND id = ?
    `)
      .bind(otpDocId)
      .first();

    if (!otpRow?.data) {
      return json({ error: "OTP has expired or was not requested. Please request a new code." }, 400);
    }

    let otpRecord;
    try {
      otpRecord = JSON.parse(otpRow.data);
    } catch {
      return json({ error: "OTP record is invalid. Please request a new code." }, 400);
    }

    const expiresMs = Date.parse(String(otpRecord?.expiresAt || ""));
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      await env.DB.prepare("DELETE FROM documents WHERE collection = 'customerOtps' AND id = ?")
        .bind(otpDocId)
        .run();
      return json({ error: "OTP has expired. Please request a new code." }, 400);
    }

    const currentAttempts = Number(otpRecord?.attempts || 0);
    if (currentAttempts >= 5) {
      await env.DB.prepare("DELETE FROM documents WHERE collection = 'customerOtps' AND id = ?")
        .bind(otpDocId)
        .run();
      return json({ error: "Too many incorrect OTP attempts. Please request a new code." }, 429);
    }

    const candidateHash = await sha256Hex(`${otpRecord.salt || ""}:${otpInput}`);
    if (!timingSafeEqualStr(candidateHash, otpRecord.otpHash)) {
      const nextAttempts = currentAttempts + 1;
      if (nextAttempts >= 5) {
        await env.DB.prepare("DELETE FROM documents WHERE collection = 'customerOtps' AND id = ?")
          .bind(otpDocId)
          .run();
        return json({ error: "Too many incorrect OTP attempts. Please request a new code." }, 429);
      }
      otpRecord.attempts = nextAttempts;
      await env.DB.prepare(`
        UPDATE documents SET data = ?, updated_at = ?
        WHERE collection = 'customerOtps' AND id = ?
      `)
        .bind(JSON.stringify(otpRecord), new Date().toISOString(), otpDocId)
        .run();

      return json({
        error: `Incorrect OTP. ${5 - nextAttempts} attempt${5 - nextAttempts === 1 ? "" : "s"} remaining.`
      }, 400);
    }

    // Consume OTP (single-use)
    await env.DB.prepare("DELETE FROM documents WHERE collection = 'customerOtps' AND id = ?")
      .bind(otpDocId)
      .run();

    const nowIso = new Date().toISOString();
    const customerId = `cust_${canonicalPhone}`;
    const existingCustRow = await env.DB.prepare(`
      SELECT data FROM documents
      WHERE collection = 'customers' AND id = ?
    `)
      .bind(customerId)
      .first();

    let existingCust = null;
    if (existingCustRow?.data) {
      try {
        existingCust = JSON.parse(existingCustRow.data);
      } catch {
        existingCust = null;
      }
    }

    const suppliedName = String(body?.name || otpRecord?.pendingName || "").trim().slice(0, 80);
    const mergedWishlist = sanitizeWishlistArray([
      ...(Array.isArray(existingCust?.wishlist) ? existingCust.wishlist : []),
      ...(Array.isArray(body?.guestWishlist) ? body.guestWishlist : [])
    ]);

    const customerData = {
      name: suppliedName || String(existingCust?.name || "").trim(),
      phone: canonicalPhone,
      email: String(existingCust?.email || "").trim(),
      address: existingCust?.address && typeof existingCust.address === "object"
        ? existingCust.address
        : { line1: "", line2: "", city: "", state: "", pincode: "" },
      wishlist: mergedWishlist,
      loginCount: (Number(existingCust?.loginCount || 0) || 0) + 1,
      verifiedAt: existingCust?.verifiedAt || nowIso,
      createdAt: existingCust?.createdAt || nowIso,
      lastLoginAt: nowIso,
      updatedAt: nowIso
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('customers', ?, ?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `)
      .bind(customerId, JSON.stringify(customerData), customerData.createdAt, nowIso)
      .run();

    const sessionToken = `${crypto.randomUUID()}-${randomHex(16)}`;
    const maxAgeSec = 60 * 60 * 24 * 30;
    const sessionData = {
      customerId,
      phone: canonicalPhone,
      createdAt: nowIso,
      expiresAt: new Date(Date.now() + maxAgeSec * 1000).toISOString()
    };

    await env.DB.prepare(`
      INSERT INTO documents (collection, id, data, created_at, updated_at)
      VALUES ('customerAuthSessions', ?, ?, ?, ?)
    `)
      .bind(sessionToken, JSON.stringify(sessionData), nowIso, nowIso)
      .run();

    return new Response(
      JSON.stringify({
        ok: true,
        customer: sanitizeCustomerProfile({ id: customerId, ...customerData })
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "set-cookie": customerSessionCookie(sessionToken, maxAgeSec)
        }
      }
    );
  }

  /* 3. CURRENT AUTHENTICATED CUSTOMER */
  if (pathname === "/api/customer/me" && request.method === "GET") {
    if (!accountsEnabled) {
      return json({ authenticated: false, customer: null, enabled: false });
    }
    const auth = await requireCustomer(request, env);
    if (!auth) {
      return json({ authenticated: false, customer: null, enabled: true });
    }
    return json({
      authenticated: true,
      enabled: true,
      customer: sanitizeCustomerProfile(auth.customer)
    });
  }

  /* 4. UPDATE CUSTOMER PROFILE */
  if (pathname === "/api/customer/profile" && (request.method === "PATCH" || request.method === "PUT")) {
    if (!hasValidCustomerOriginOrHeader(request)) {
      return json({ error: "Forbidden request origin." }, 403);
    }
    const auth = await requireCustomer(request, env);
    if (!auth) {
      return json({ error: "Please log in to update your profile." }, 401);
    }

    const body = await readBody(request);
    const nextName =
      body?.name !== undefined
        ? String(body.name || "").trim().slice(0, 80)
        : String(auth.customer.name || "");

    const rawEmail =
      body?.email !== undefined
        ? String(body.email || "").trim().slice(0, 120)
        : String(auth.customer.email || "");
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return json({ error: "Please enter a valid email address." }, 400);
    }

    const prevAddr = auth.customer.address || {};
    const inAddr = body?.address && typeof body.address === "object" ? body.address : {};
    const nextAddress = {
      line1: inAddr.line1 !== undefined ? String(inAddr.line1 || "").trim().slice(0, 220) : String(prevAddr.line1 || ""),
      line2: inAddr.line2 !== undefined ? String(inAddr.line2 || "").trim().slice(0, 160) : String(prevAddr.line2 || ""),
      city: inAddr.city !== undefined ? String(inAddr.city || "").trim().slice(0, 80) : String(prevAddr.city || ""),
      state: inAddr.state !== undefined ? String(inAddr.state || "").trim().slice(0, 80) : String(prevAddr.state || ""),
      pincode: inAddr.pincode !== undefined ? String(inAddr.pincode || "").trim().slice(0, 16) : String(prevAddr.pincode || "")
    };

    const nowIso = new Date().toISOString();
    const updatedCustomer = {
      ...auth.customer,
      name: nextName,
      email: rawEmail,
      address: nextAddress,
      updatedAt: nowIso
    };
    const toStore = { ...updatedCustomer };
    delete toStore.id;

    await env.DB.prepare(`
      UPDATE documents SET data = ?, updated_at = ?
      WHERE collection = 'customers' AND id = ?
    `)
      .bind(JSON.stringify(toStore), nowIso, auth.customer.id)
      .run();

    return json({
      ok: true,
      customer: sanitizeCustomerProfile(updatedCustomer)
    });
  }

  /* 5. LOGOUT CUSTOMER */
  if (pathname === "/api/customer/logout" && request.method === "POST") {
    if (!hasValidCustomerOriginOrHeader(request)) {
      return json({ error: "Forbidden request origin." }, 403);
    }
    const token = cookie(request, "customer_session");
    if (token) {
      await env.DB.prepare(`
        DELETE FROM documents
        WHERE collection = 'customerAuthSessions' AND id = ?
      `)
        .bind(token)
        .run()
        .catch(() => {});
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "set-cookie": customerSessionCookie("", 0)
      }
    });
  }

  /* 6. CUSTOMER WISHLIST (SYNCED TO ACCOUNT) */
  if (pathname === "/api/customer/wishlist") {
    const auth = await requireCustomer(request, env);
    if (!auth) {
      return json({ error: "Authentication required." }, 401);
    }

    if (request.method === "GET") {
      return json({
        ok: true,
        wishlist: sanitizeWishlistArray(auth.customer.wishlist)
      });
    }

    if (request.method === "POST") {
      if (!hasValidCustomerOriginOrHeader(request)) {
        return json({ error: "Forbidden request origin." }, 403);
      }

      const body = await readBody(request);
      const action = String(body?.action || "toggle").toLowerCase();
      let list = sanitizeWishlistArray(auth.customer.wishlist);

      if (action === "sync" && Array.isArray(body?.productIds)) {
        list = sanitizeWishlistArray([...list, ...body.productIds]);
      } else {
        const productId = String(body?.productId || "").trim().slice(0, 120);
        if (!productId) {
          return json({ error: "productId is required." }, 400);
        }
        const exists = list.includes(productId);
        if (action === "add") {
          if (!exists) list = sanitizeWishlistArray([productId, ...list]);
        } else if (action === "remove") {
          list = list.filter((x) => x !== productId);
        } else {
          list = exists
            ? list.filter((x) => x !== productId)
            : sanitizeWishlistArray([productId, ...list]);
        }
      }

      const nowIso = new Date().toISOString();
      const toStore = {
        ...auth.customer,
        wishlist: list,
        updatedAt: nowIso
      };
      delete toStore.id;

      await env.DB.prepare(`
        UPDATE documents SET data = ?, updated_at = ?
        WHERE collection = 'customers' AND id = ?
      `)
        .bind(JSON.stringify(toStore), nowIso, auth.customer.id)
        .run();

      return json({
        ok: true,
        wishlist: list
      });
    }

    return json({ error: "Method not allowed." }, 405);
  }

  /* 7. CUSTOMER OWN ORDERS LIST (STRICTLY AUTHENTICATED & SCOPED) */
  if (pathname === "/api/customer/orders" && request.method === "GET") {
    const auth = await requireCustomer(request, env);
    if (!auth) {
      return json({ error: "Please log in with WhatsApp OTP to view your orders." }, 401);
    }

    const { results } = await env.DB.prepare(`
      SELECT id, data, created_at
      FROM documents
      WHERE collection = 'orders'
      ORDER BY created_at DESC
    `).all();

    const matched = [];
    for (const row of results || []) {
      try {
        const parsed = JSON.parse(row.data);
        if (isOrderOwnedByCustomer(parsed, auth.customer)) {
          matched.push(sanitizeOrderForCustomer(row.id, parsed));
        }
      } catch {
        // Ignore corrupted doc
      }
    }

    matched.sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""));

    return json({
      ok: true,
      orders: matched
    });
  }

  /* 8. CUSTOMER SINGLE ORDER DETAILS (STRICT OWNERSHIP VERIFICATION) */
  const orderDetailMatch = pathname.match(/^\/api\/customer\/orders\/([^/]+)$/);
  if (orderDetailMatch && request.method === "GET") {
    const auth = await requireCustomer(request, env);
    if (!auth) {
      return json({ error: "Please log in with WhatsApp OTP to view order details." }, 401);
    }

    let orderId = "";
    try {
      orderId = decodeURIComponent(orderDetailMatch[1]).trim();
    } catch {
      return json({ error: "Invalid order ID." }, 400);
    }

    const row = await env.DB.prepare(`
      SELECT id, data
      FROM documents
      WHERE collection = 'orders' AND id = ?
    `)
      .bind(orderId)
      .first();

    if (!row?.data) {
      return json({ error: "Order not found." }, 404);
    }

    let parsed;
    try {
      parsed = JSON.parse(row.data);
    } catch {
      return json({ error: "Order not found." }, 404);
    }

    if (!isOrderOwnedByCustomer(parsed, auth.customer)) {
      return json({ error: "Order not found." }, 404);
    }

    return json({
      ok: true,
      order: sanitizeOrderForCustomer(row.id, parsed)
    });
  }

  return json({ error: "Customer endpoint not found." }, 404);
}

export {
  loadWhatsappConfig,
  isWhatsappConnected,
  sendOrderConfirmationWhatsapp,
  sendOrderShipmentWhatsapp
};