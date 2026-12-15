import { db } from "./cloudflare-api.js";
import {
  doc,
  getDoc,
  updateDoc
} from "./cloudflare-api.js";

/* ================= INIT ================= */
document.addEventListener("DOMContentLoaded", init);

let orderId = null;
let orderData = null;
let orderItemProducts = {};
let autoRefreshedOnce = false;
let shiprocketConfigured = false;

async function checkShiprocketIntegration() {
  try {
    const resp = await fetch("/api/integrations/public", {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    const data = await resp.json().catch(() => null);
    shiprocketConfigured = Boolean(resp.ok && data?.shiprocket);
  } catch {
    shiprocketConfigured = false;
  }
  return shiprocketConfigured;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHttpUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

function cleanPhoneDigits(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

function getOrderTotalQty(order) {
  if (Array.isArray(order?.items) && order.items.length) {
    return order.items.reduce(
      (sum, item) => sum + Math.max(1, Math.round(Number(item?.quantity ?? item?.qty ?? 1) || 1)),
      0
    );
  }
  return Math.max(1, Math.round(Number(order?.quantity || 1) || 1));
}

function showNotice(text, type = "info") {
  const el = document.getElementById("orderViewNotice");
  if (!el) return;
  if (!text) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = text;
  el.className = `ov-notice${type === "success" ? " is-success" : type === "error" ? " is-error" : ""}`;
}

function init() {
  const params = new URLSearchParams(window.location.search);
  orderId = params.get("id");

  if (!orderId) {
    showNotice("Order ID is missing from the URL.", "error");
    return;
  }

  bindEvents();
  loadOrder();
}

/* ================= LOAD ORDER ================= */
async function loadOrder() {
  try {
    const ref = doc(db, "orders", orderId);
    const snap = await getDoc(ref);

    if (!snap.exists()) {
      showNotice("Order not found.", "error");
      return;
    }

    orderData = snap.data();
    await Promise.all([
      loadOrderProductsLookup(orderData),
      checkShiprocketIntegration()
    ]);
    renderOrder(orderData);

    // Auto-check Shiprocket status once on open if Shiprocket is configured and order is synced and not yet delivered/cancelled
    const status = String(orderData.orderStatus || "").toLowerCase();
    if (
      shiprocketConfigured &&
      !autoRefreshedOnce &&
      (orderData.shiprocket?.orderId || orderData.shiprocket?.shipmentId) &&
      status !== "delivered" &&
      status !== "cancelled" &&
      status !== "returned"
    ) {
      autoRefreshedOnce = true;
      refreshOrderShiprocketStatus({ silent: true });
    }
  } catch (err) {
    showNotice(err?.message || "Failed to load order details.", "error");
  }
}

/* ================= PAYMENT HELPERS ================= */
function getPaymentMode(o) {
  return String(
    o.payment?.mode ||
    o.paymentMode ||
    "cod"
  ).toLowerCase();
}

function getPaymentStatus(o) {
  return String(
    o.payment?.status ||
    o.paymentStatus ||
    "pending"
  ).toLowerCase();
}

/* ================= RENDER ================= */
function renderOrder(o) {
  const safeOrderStatus = String(o.orderStatus || "pending").toLowerCase();

  // META
  document.getElementById("orderMeta").innerHTML = `
    <div><b>Order No:</b> ${escapeHtml(o.orderNumber || orderId)}</div>
    <div><b>Date:</b> ${escapeHtml(formatDate(o.createdAt))}</div>
    <div><b>Status:</b> ${escapeHtml(safeOrderStatus)}</div>
    ${o.source === "admin" ? `<div><b>Source:</b> Placed by Admin</div>` : ""}
    ${o.notes ? `<div><b>Notes:</b> ${escapeHtml(o.notes)}</div>` : ""}
  `;

  // PRODUCTS
  const items = Array.isArray(o.items) && o.items.length
    ? o.items
    : [{
        productName: o.productName || "Order Item",
        productImage: o.productImage || "../img/no-image.png",
        quantity: o.quantity || 1,
        price: o.pricing?.finalAmount ?? o.finalAmount ?? o.price ?? 0,
        variants: o.variants,
        customOptions: o.customOptions
      }];

  document.getElementById("productBox").innerHTML = `
    <div class="order-items-stack">
      ${items.map(item => `
        <div class="product-row">
          <img class="product-img" src="${escapeHtml(item.productImage || o.productImage || "../img/no-image.png")}" alt="">
          <div class="product-info">
            <b>${escapeHtml(item.productName || item.name || "Item")}</b>
            <div class="muted">Qty: ${escapeHtml(item.quantity || 1)} &bull; ₹${escapeHtml(item.price ?? 0)}</div>
            <div class="muted">${renderVariants(item.variants ? item : o)}</div>
            <div class="muted">${renderOptions(item.customOptions ? item : o)}</div>
          </div>
        </div>
      `).join("")}
    </div>
  `;

  // CUSTOMER
  const cityStatePin = [o.customer?.city, o.customer?.state, o.customer?.pincode]
    .filter(Boolean)
    .join(", ");

  document.getElementById("customerBox").innerHTML = `
    <div><b>${escapeHtml(o.customer?.name || "")}</b></div>
    <div>${escapeHtml(o.customer?.phone || "")}${o.customer?.email ? ` &bull; ${escapeHtml(o.customer.email)}` : ""}</div>
    <div class="muted">${escapeHtml(o.customer?.address || "")}</div>
    <div class="muted">${escapeHtml(cityStatePin)}</div>
  `;

  // PAYMENT
  const paymentMode = getPaymentMode(o);
  const paymentStatus = getPaymentStatus(o);
  const total = Number(
    o.pricing?.finalAmount ??
    o.finalAmount ??
    o.price ??
    0
  ) || 0;

  let paid = Number(o.payment?.paidAmount ?? 0) || 0;
  if (paymentStatus === "paid" && paid === 0 && total > 0) {
    paid = total;
  }

  const modeSel = document.getElementById("paymentMode");
  if ([...modeSel.options].some(opt => opt.value === paymentMode)) {
    modeSel.value = paymentMode;
  }

  const payStatusSel = document.getElementById("paymentStatus");
  if ([...payStatusSel.options].some(opt => opt.value === paymentStatus)) {
    payStatusSel.value = paymentStatus;
  }

  document.getElementById("totalAmount").value = total;
  document.getElementById("paidAmount").value = paid;

  const orderStatusSel = document.getElementById("orderStatus");
  if ([...orderStatusSel.options].some(opt => opt.value === safeOrderStatus)) {
    orderStatusSel.value = safeOrderStatus;
  }

  calcBalance(false);
  renderShiprocketSection(o);
}

function renderShiprocketSection(o) {
  const card = document.getElementById("shiprocketViewCard") || document.querySelector(".shiprocket-view-card");
  const box = document.getElementById("shiprocketBox");
  const shipBtn = document.getElementById("srShipBtn");
  const waTrackBtn = document.getElementById("srWaTrackBtn");
  const pushBtn = document.getElementById("srPushBtn");
  const refreshBtn = document.getElementById("srRefreshBtn");
  if (!box) return;

  const sr = o.shiprocket || null;
  const orderStatus = String(o.orderStatus || "").toLowerCase();
  const isTerminal = orderStatus === "delivered" || orderStatus === "cancelled" || orderStatus === "returned";
  const isSynced = Boolean(sr?.orderId || sr?.shipmentId);
  const safeTrackingUrl = safeHttpUrl(sr?.trackingUrl);
  const safeLabelUrl = safeHttpUrl(sr?.labelUrl);
  const hasPhone = Boolean(cleanPhoneDigits(o.customer?.phone));
  const hasDims = hasOrderEnteredDimensions(o);
  const hasHistoricalSr = Boolean(sr?.orderId || sr?.shipmentId || sr?.awbCode || safeTrackingUrl || safeLabelUrl);

  if (card) {
    card.classList.toggle("hidden", !(shiprocketConfigured || hasHistoricalSr));
  }
  if (!shiprocketConfigured && !hasHistoricalSr) {
    return;
  }

  if (shipBtn) {
    shipBtn.classList.toggle("hidden", !shiprocketConfigured || isTerminal || Boolean(sr?.awbCode));
    shipBtn.textContent = hasDims ? "Ship Now" : "Enter Dimension";
    shipBtn.classList.toggle("is-needs-dims", !hasDims);
  }
  if (waTrackBtn) {
    waTrackBtn.classList.toggle("hidden", !(hasPhone && (sr?.awbCode || safeTrackingUrl)));
  }
  if (pushBtn) {
    pushBtn.classList.toggle("hidden", !shiprocketConfigured || isSynced || isTerminal);
  }
  if (refreshBtn) {
    refreshBtn.classList.toggle("hidden", !shiprocketConfigured || !isSynced);
  }

  if (!isSynced) {
    const actionLabel = hasDims ? "Ship Now" : "Enter Dimension";
    const actionDesc = hasDims
      ? "to confirm package dimensions, pick a courier, and generate AWB directly"
      : "to enter package weight &amp; dimensions, pick a courier, and generate AWB directly";
    box.innerHTML = `
      <div class="sr-empty-note">
        This order has not been shipped yet. Click <b>${actionLabel}</b> ${actionDesc} — or click <b>Push to Shiprocket</b> to sync as draft.
        ${sr?.lastError ? `<div style="margin-top:8px;color:#fca5a5;">Last error: ${escapeHtml(sr.lastError)}</div>` : ""}
      </div>
    `;
    return;
  }

  const trackingHtml = safeTrackingUrl
    ? `<a href="${escapeHtml(safeTrackingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sr.awbCode || "Track Shipment")}</a>`
    : escapeHtml(sr.awbCode || "Pending courier selection");

  const labelHtml = safeLabelUrl
    ? `<a href="${escapeHtml(safeLabelUrl)}" target="_blank" rel="noopener noreferrer">Download Shipping Label ↗</a>`
    : "Not generated yet";

  const dims = isCompletePackageDims(o.packageDimensions)
    ? o.packageDimensions
    : (hasDims ? resolveEnteredSummaryDims(o) : null);
  const dimsText = dims
    ? `${dims.weight} kg (${dims.length} × ${dims.breadth} × ${dims.height} cm)`
    : "Not entered";

  box.innerHTML = `
    <div class="sr-info-item">
      <div class="sr-info-label">Shiprocket Order ID</div>
      <div class="sr-info-value">${escapeHtml(sr.orderId || "—")}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Shipment ID</div>
      <div class="sr-info-value">${escapeHtml(sr.shipmentId || "—")}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">AWB / Tracking</div>
      <div class="sr-info-value">${trackingHtml}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Courier</div>
      <div class="sr-info-value">${escapeHtml(sr.courierName || "Not assigned yet")}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Shiprocket Status</div>
      <div class="sr-info-value">${escapeHtml(sr.status || "NEW")}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Shipping Label</div>
      <div class="sr-info-value">${labelHtml}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Package Weight &amp; Dimensions</div>
      <div class="sr-info-value">${escapeHtml(dimsText)}</div>
    </div>
    <div class="sr-info-item">
      <div class="sr-info-label">Pickup &amp; Last Checked</div>
      <div class="sr-info-value">${sr.pickupScheduled ? "Pickup Scheduled" : "Pending"} &bull; ${escapeHtml(formatDate(sr.lastCheckedAt || sr.syncedAt) || "Just now")}</div>
    </div>
  `;
}

/* ================= HELPERS ================= */
function formatDate(ts) {
  if (!ts) return "";
  let ms = 0;
  if (typeof ts === "number") {
    ms = ts < 1e12 ? ts * 1000 : ts;
  } else if (typeof ts?.toMillis === "function") {
    ms = ts.toMillis();
  } else if (typeof ts === "object" && typeof ts.seconds === "number") {
    ms = ts.seconds * 1000;
  } else {
    ms = Date.parse(String(ts));
  }
  if (!ms || Number.isNaN(ms)) return "";
  const d = new Date(ms);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function renderVariants(o) {
  const v = [];
  if (o.variants?.color?.name) v.push(`Color: ${escapeHtml(o.variants.color.name)}`);
  if (o.variants?.size?.name) v.push(`Size: ${escapeHtml(o.variants.size.name)}`);
  return v.length ? v.join(" • ") : "No variants";
}

function renderOptions(o) {
  if (!Array.isArray(o.customOptions) || !o.customOptions.length) return "No custom options";

  return o.customOptions.map(opt => {
    let html = `
      <div class="option-row">
        <b>${escapeHtml(opt.label)}:</b> ${escapeHtml(opt.value || "Selected")}
      </div>
    `;

    if (opt.image) {
      const safeImg = escapeHtml(opt.image);
      html += `
        <div class="option-image">
          <a href="${safeImg}" target="_blank" rel="noopener noreferrer">
            <img src="${safeImg}" alt="${escapeHtml(opt.label)}">
          </a>
          <div class="option-link">
            <a href="${safeImg}" target="_blank" rel="noopener noreferrer">View uploaded image</a>
          </div>
        </div>
      `;
    }

    return html;
  }).join("");
}

/* ================= EVENTS ================= */
function bindEvents() {
  document
    .getElementById("paidAmount")
    ?.addEventListener("input", () => calcBalance(true));

  document
    .getElementById("paymentStatus")
    ?.addEventListener("change", handlePaymentStatusChange);

  document
    .getElementById("updateOrderBtn")
    ?.addEventListener("click", updateOrder);

  document
    .getElementById("srShipBtn")
    ?.addEventListener("click", openShipModal);

  document
    .getElementById("srWaTrackBtn")
    ?.addEventListener("click", openManualTrackingWhatsapp);

  document
    .getElementById("srPushBtn")
    ?.addEventListener("click", pushOrderToShiprocket);

  document
    .getElementById("srRefreshBtn")
    ?.addEventListener("click", () => refreshOrderShiprocketStatus({ silent: false }));

  document
    .getElementById("ovCloseShipModalBtn")
    ?.addEventListener("click", closeShipModal);

  document
    .getElementById("ovCancelShipModalBtn")
    ?.addEventListener("click", closeShipModal);

  document
    .getElementById("ovShipModal")
    ?.addEventListener("click", e => {
      if (e.target?.id === "ovShipModal") closeShipModal();
    });

  document
    .getElementById("ovFetchCouriersBtn")
    ?.addEventListener("click", loadOrderCouriers);

  document
    .getElementById("ovShipForm")
    ?.addEventListener("submit", submitOrderShipment);
}

/* ================= SMART LOGIC ================= */
function handlePaymentStatusChange() {
  const status = document.getElementById("paymentStatus").value;
  const total = Number(document.getElementById("totalAmount").value || 0);
  const paidInput = document.getElementById("paidAmount");

  if (status === "paid") {
    paidInput.value = total;
  } else if (status === "unpaid") {
    paidInput.value = 0;
  } else if (status === "refund") {
    document.getElementById("orderStatus").value = "cancelled";
    paidInput.value = 0;
  }

  calcBalance(false);
}

function calcBalance(syncStatusFromAmount = true) {
  const total = Number(document.getElementById("totalAmount").value || 0);
  const paid = Math.max(0, Number(document.getElementById("paidAmount").value || 0));
  const balance = Math.max(total - paid, 0);

  const balanceBox = document.getElementById("balanceBox");
  if (balanceBox) {
    balanceBox.innerText = "₹" + balance;
    balanceBox.classList.toggle("balance-zero", balance === 0);
    balanceBox.classList.toggle("balance-due", balance > 0);
  }

  if (!syncStatusFromAmount) return;

  const statusEl = document.getElementById("paymentStatus");
  if (!statusEl) return;

  if (balance === 0 && total > 0) {
    statusEl.value = "paid";
  } else if (paid > 0 && balance > 0) {
    statusEl.value = "partial";
  } else if (paid === 0 && statusEl.value === "paid") {
    statusEl.value = "unpaid";
  }
}

/* ================= SHIPROCKET ACTIONS ================= */
async function pushOrderToShiprocket() {
  const btn = document.getElementById("srPushBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Pushing...";
  }
  showNotice("Sending order details to Shiprocket...", "info");

  try {
    const resp = await fetch("/api/shiprocket/orders/sync", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({ orderId })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || "Could not push order to Shiprocket.");
    }
    showNotice(
      `Order pushed to Shiprocket (#${data.shiprocket?.orderId || ""}). Open Shiprocket to enter box dimensions and select a courier.`,
      "success"
    );
    await loadOrder();
  } catch (err) {
    showNotice(err?.message || "Shiprocket push failed.", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Push to Shiprocket";
    }
  }
}

async function refreshOrderShiprocketStatus({ silent = false } = {}) {
  const btn = document.getElementById("srRefreshBtn");
  if (btn && !silent) {
    btn.disabled = true;
    btn.textContent = "Checking...";
  }

  try {
    const resp = await fetch("/api/shiprocket/orders/refresh", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({ orderId })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data) {
      if (!silent) showNotice(data?.error || "Failed to check Shiprocket status.", "error");
      return;
    }

    if (data.updated > 0) {
      const updatedItem = data.results?.[0];
      await loadOrder();
      showNotice(
        `Shiprocket status updated automatically to "${updatedItem?.orderStatus || "shipped"}".`,
        "success"
      );
    } else if (!silent) {
      showNotice("Shiprocket shipment checked — status is already up to date.", "info");
    }
  } catch (err) {
    if (!silent) {
      showNotice(err?.message || "Could not reach Shiprocket right now.", "error");
    }
  } finally {
    if (btn && !silent) {
      btn.disabled = false;
      btn.textContent = "Check Shipment Status";
    }
  }
}

/* ================= DIRECT SHIP & 1-CLICK WHATSAPP TRACKING ================= */
function openManualTrackingWhatsapp() {
  if (!orderData) return;
  const phone = cleanPhoneDigits(orderData.customer?.phone);
  if (!phone) {
    showNotice("Customer phone number is missing for WhatsApp.", "error");
    return;
  }
  const sr = orderData.shiprocket || {};
  const awb = String(sr.awbCode || "").trim();
  const courier = String(sr.courierName || "Courier").trim();
  const trackUrl =
    safeHttpUrl(sr.trackingUrl) ||
    (awb ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : "");
  const name = orderData.customer?.name || "Customer";
  const orderNo = orderData.orderNumber || orderId;

  const storeName = String(orderData?.companyName || "ShopCom Store").trim();
  const lines = [
    `Hello ${name},`,
    "",
    `Your order ${orderNo} from *${storeName}* has been shipped!`
  ];
  if (courier) lines.push(`Courier: ${courier}`);
  if (awb) lines.push(`AWB / Tracking No: *${awb}*`);
  if (trackUrl) lines.push(`Track your shipment: ${trackUrl}`);
  lines.push("", "Thank you for shopping with us!");

  const url = `https://wa.me/91${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}

function showShipModalError(msg) {
  const errEl = document.getElementById("ovShipError");
  if (!errEl) return;
  if (!msg) {
    errEl.classList.add("hidden");
    errEl.textContent = "";
    return;
  }
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
}

function closeShipModal() {
  document.getElementById("ovShipModal")?.classList.add("hidden");
}

function normalizePositiveDim(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

function normalizeDimsCandidate(raw) {
  if (!raw || typeof raw !== "object") return null;
  const weight = normalizePositiveDim(raw.weight ?? raw.packageWeight);
  const length = normalizePositiveDim(raw.length ?? raw.packageLength);
  const breadth = normalizePositiveDim(raw.breadth ?? raw.packageBreadth);
  const height = normalizePositiveDim(raw.height ?? raw.packageHeight);
  if (!weight && !length && !breadth && !height) return null;
  return { weight, length, breadth, height };
}

function isCompletePackageDims(d) {
  if (!d || typeof d !== "object") return false;
  return (
    Number(d.weight) > 0 &&
    Number(d.length) > 0 &&
    Number(d.breadth) > 0 &&
    Number(d.height) > 0
  );
}

function matchSizeVariant(prod, sizeRef) {
  const sizes = Array.isArray(prod?.variants?.sizes) ? prod.variants.sizes : [];
  if (!sizes.length || !sizeRef) return null;
  const targetName = typeof sizeRef === "object"
    ? String(sizeRef.name || sizeRef.label || "").trim().toLowerCase()
    : String(sizeRef).trim().toLowerCase();
  if (!targetName) return null;
  return sizes.find(s => String(s?.name || s?.label || "").trim().toLowerCase() === targetName) || null;
}

function resolveItemEnteredDims(item, prodFallback) {
  const itemDims = normalizeDimsCandidate(item?.packageDimensions) ||
    normalizeDimsCandidate({
      weight: item?.packageWeight,
      length: item?.packageLength,
      breadth: item?.packageBreadth,
      height: item?.packageHeight
    });
  const sizeObj = item?.variants?.size || item?.size || null;
  const matchedCatalogSize = matchSizeVariant(prodFallback, sizeObj);
  const sizeDims =
    normalizeDimsCandidate(sizeObj && typeof sizeObj === "object" ? (sizeObj.packageDimensions || sizeObj) : null) ||
    normalizeDimsCandidate(matchedCatalogSize && typeof matchedCatalogSize === "object" ? (matchedCatalogSize.packageDimensions || matchedCatalogSize) : null);
  const prodDims = normalizeDimsCandidate(prodFallback?.packageDimensions) ||
    normalizeDimsCandidate({
      weight: prodFallback?.packageWeight,
      length: prodFallback?.packageLength,
      breadth: prodFallback?.packageBreadth,
      height: prodFallback?.packageHeight
    });

  const weight = itemDims?.weight || sizeDims?.weight || prodDims?.weight || 0;
  const length = itemDims?.length || sizeDims?.length || prodDims?.length || 0;
  const breadth = itemDims?.breadth || sizeDims?.breadth || prodDims?.breadth || 0;
  const height = itemDims?.height || sizeDims?.height || prodDims?.height || 0;
  if (!weight && !length && !breadth && !height) return null;
  return { weight, length, breadth, height };
}

async function loadOrderProductsLookup(o) {
  orderItemProducts = {};
  if (isCompletePackageDims(o?.packageDimensions)) return;
  const ids = new Set();
  if (o?.productId) ids.add(String(o.productId).trim());
  if (Array.isArray(o?.items)) {
    o.items.forEach(it => {
      if (it?.productId) ids.add(String(it.productId).trim());
    });
  }
  await Promise.all([...ids].map(async pid => {
    if (!pid || pid.startsWith("custom-")) return;
    try {
      const ps = await getDoc(doc(db, "products", pid));
      if (ps.exists()) {
        orderItemProducts[pid] = ps.data() || {};
      }
    } catch {
      // non-fatal
    }
  }));
}

function hasOrderEnteredDimensions(o) {
  if (isCompletePackageDims(o?.packageDimensions)) return true;
  const items = Array.isArray(o?.items) && o.items.length
    ? o.items
    : [{
        productId: o?.productId,
        variants: o?.variants,
        size: o?.size,
        packageDimensions: o?.packageDimensions,
        packageWeight: o?.packageWeight,
        packageLength: o?.packageLength,
        packageBreadth: o?.packageBreadth,
        packageHeight: o?.packageHeight
      }];
  return items.length > 0 && items.every(it =>
    isCompletePackageDims(resolveItemEnteredDims(it, orderItemProducts[it?.productId]))
  );
}

function resolveEnteredSummaryDims(o) {
  if (isCompletePackageDims(o?.packageDimensions)) {
    return o.packageDimensions;
  }
  const items = Array.isArray(o?.items) && o.items.length
    ? o.items
    : [{
        productId: o?.productId,
        quantity: o?.quantity || 1,
        variants: o?.variants,
        size: o?.size,
        packageDimensions: o?.packageDimensions
      }];
  let weightTotal = 0;
  let maxLen = 0;
  let maxBreadth = 0;
  let sumHeight = 0;
  items.forEach(it => {
    const qty = Math.max(1, Math.round(Number(it?.quantity ?? it?.qty ?? 1) || 1));
    const d = resolveItemEnteredDims(it, orderItemProducts[it?.productId]);
    if (!d) return;
    weightTotal += Number(d.weight || 0) * qty;
    maxLen = Math.max(maxLen, Number(d.length || 0));
    maxBreadth = Math.max(maxBreadth, Number(d.breadth || 0));
    sumHeight += Number(d.height || 0) * qty;
  });
  return {
    weight: Math.round(weightTotal * 100) / 100,
    length: Math.round(maxLen * 100) / 100,
    breadth: Math.round(maxBreadth * 100) / 100,
    height: Math.round(sumHeight * 100) / 100
  };
}

async function resolveDefaultDimsForView(o) {
  if (isCompletePackageDims(o?.packageDimensions)) {
    return {
      weight: Number(o.packageDimensions.weight),
      length: Number(o.packageDimensions.length),
      breadth: Number(o.packageDimensions.breadth),
      height: Number(o.packageDimensions.height)
    };
  }
  const items = Array.isArray(o?.items) && o.items.length
    ? o.items
    : [{
        productId: o?.productId,
        quantity: o?.quantity || 1,
        variants: o?.variants,
        size: o?.size,
        packageDimensions: o?.packageDimensions,
        packageWeight: o?.packageWeight,
        packageLength: o?.packageLength,
        packageBreadth: o?.packageBreadth,
        packageHeight: o?.packageHeight
      }];

  let weightTotal = 0;
  let hasWeight = false;
  let maxLen = 0;
  let maxBreadth = 0;
  let sumHeight = 0;
  let hasDims = false;

  for (const it of items) {
    const qty = Math.max(1, Math.round(Number(it?.quantity ?? it?.qty ?? 1) || 1));
    const pid = String(it?.productId || "").trim();
    if (pid && !pid.startsWith("custom-") && !orderItemProducts[pid]) {
      try {
        const ps = await getDoc(doc(db, "products", pid));
        if (ps.exists()) {
          orderItemProducts[pid] = ps.data() || {};
        }
      } catch {
        // non-fatal
      }
    }
    const resolved = resolveItemEnteredDims(it, orderItemProducts[pid]);
    const w = Number(resolved?.weight || 0);
    const l = Number(resolved?.length || 0);
    const b = Number(resolved?.breadth || 0);
    const h = Number(resolved?.height || 0);
    if (w > 0) {
      weightTotal += w * qty;
      hasWeight = true;
    }
    if (l > 0 && b > 0 && h > 0) {
      maxLen = Math.max(maxLen, l);
      maxBreadth = Math.max(maxBreadth, b);
      sumHeight += h * qty;
      hasDims = true;
    }
  }

  return {
    weight: hasWeight ? Math.round(weightTotal * 100) / 100 : 0.5,
    length: hasDims ? Math.round(maxLen * 100) / 100 : 15,
    breadth: hasDims ? Math.round(maxBreadth * 100) / 100 : 12,
    height: hasDims ? Math.round(sumHeight * 100) / 100 : 10
  };
}

async function openShipModal() {
  if (!orderData) return;
  showShipModalError("");
  const modal = document.getElementById("ovShipModal");
  if (!modal) return;

  const totalQty = getOrderTotalQty(orderData);
  const isMulti = totalQty > 1;
  const dims = await resolveDefaultDimsForView(orderData);
  const hasDims = hasOrderEnteredDimensions(orderData);
  const mustEnterFresh = isMulti || !hasDims;

  const titleEl = document.getElementById("ovShipModalTitle");
  const subtitleEl = document.getElementById("ovShipModalSubtitle");
  const wEl = document.getElementById("ovShipWeight");
  const lEl = document.getElementById("ovShipLength");
  const bEl = document.getElementById("ovShipBreadth");
  const hEl = document.getElementById("ovShipHeight");
  const warnEl = document.getElementById("ovMultiQtyWarning");
  const confirmWrap = document.getElementById("ovShipConfirmWrap");
  const confirmCb = document.getElementById("ovShipConfirmMulti");
  const confirmText = document.getElementById("ovShipConfirmText");
  const courierSel = document.getElementById("ovShipCourierSelect");
  const courierStatus = document.getElementById("ovCourierStatus");

  if (titleEl) {
    titleEl.textContent = hasDims ? "Ship Order via Shiprocket" : "Enter Package Dimensions & Ship";
  }
  if (subtitleEl) {
    subtitleEl.textContent = hasDims
      ? "Verify final package weight & box dimensions before generating AWB."
      : "Package dimensions were not entered on this product. Enter weight & box dimensions below to ship.";
  }

  if (wEl) { wEl.value = mustEnterFresh ? "" : String(dims.weight); wEl.placeholder = `e.g. ${dims.weight}`; }
  if (lEl) { lEl.value = mustEnterFresh ? "" : String(dims.length); lEl.placeholder = `e.g. ${dims.length}`; }
  if (bEl) { bEl.value = mustEnterFresh ? "" : String(dims.breadth); bEl.placeholder = `e.g. ${dims.breadth}`; }
  if (hEl) { hEl.value = mustEnterFresh ? "" : String(dims.height); hEl.placeholder = `e.g. ${dims.height}`; }

  if (warnEl) {
    warnEl.classList.toggle("hidden", !mustEnterFresh);
    if (isMulti) {
      warnEl.innerHTML = `<strong>Multiple quantity (${totalQty} items):</strong> Weigh and measure the combined packed box, re-enter final dimensions below, and confirm before shipping.`;
    } else if (!hasDims) {
      warnEl.innerHTML = `<strong>Package dimensions not entered:</strong> Weight and box dimensions were not set on this product. Please enter dimensions below to ship.`;
    } else {
      warnEl.innerHTML = "";
    }
  }
  if (confirmWrap) confirmWrap.classList.toggle("hidden", !isMulti);
  if (confirmCb) confirmCb.checked = !isMulti;
  if (confirmText) confirmText.textContent = `I re-entered and confirmed final packed weight & box dimensions for all ${totalQty} items`;

  if (courierSel) courierSel.innerHTML = `<option value="">Auto-select Best / Recommended Courier</option>`;
  if (courierStatus) courierStatus.textContent = "Click 'Load Couriers' to preview available couriers and rates.";

  modal.classList.remove("hidden");
}

async function loadOrderCouriers() {
  const btn = document.getElementById("ovFetchCouriersBtn");
  const courierSel = document.getElementById("ovShipCourierSelect");
  const courierStatus = document.getElementById("ovCourierStatus");
  const weight = Number(document.getElementById("ovShipWeight")?.value || 0);
  const length = Number(document.getElementById("ovShipLength")?.value || 0);
  const breadth = Number(document.getElementById("ovShipBreadth")?.value || 0);
  const height = Number(document.getElementById("ovShipHeight")?.value || 0);

  if (!weight || !length || !breadth || !height) {
    showShipModalError("Enter Weight, Length, Breadth, and Height before checking couriers.");
    return;
  }

  showShipModalError("");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Loading...";
  }
  if (courierStatus) courierStatus.textContent = "Fetching live Shiprocket courier options...";

  try {
    const resp = await fetch("/api/shiprocket/orders/couriers", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({ orderId, weight, length, breadth, height })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || "Could not load couriers.");
    }

    const couriers = Array.isArray(data.couriers) ? data.couriers : [];
    if (courierSel) {
      courierSel.innerHTML = `<option value="">Auto-select Best / Recommended Courier</option>`;
      couriers.forEach(c => {
        const opt = document.createElement("option");
        opt.value = String(c.courierId);
        const rec = c.isRecommended ? " ★ Recommended" : "";
        const eta = c.days ? ` • ${c.days}d` : (c.etd ? ` • ETA ${c.etd}` : "");
        opt.textContent = `${c.name} — ₹${c.rate}${eta}${rec}`;
        courierSel.appendChild(opt);
      });
    }
    if (courierStatus) {
      courierStatus.textContent = couriers.length
        ? `Loaded ${couriers.length} serviceable courier option(s).`
        : "No serviceable couriers found for these dimensions/pincode.";
    }
  } catch (err) {
    showShipModalError(err?.message || "Failed to load couriers.");
    if (courierStatus) courierStatus.textContent = "";
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Load Couriers";
    }
  }
}

async function submitOrderShipment(e) {
  e.preventDefault();
  showShipModalError("");

  const totalQty = getOrderTotalQty(orderData);
  const weight = Number(document.getElementById("ovShipWeight")?.value || 0);
  const length = Number(document.getElementById("ovShipLength")?.value || 0);
  const breadth = Number(document.getElementById("ovShipBreadth")?.value || 0);
  const height = Number(document.getElementById("ovShipHeight")?.value || 0);
  const confirmCb = document.getElementById("ovShipConfirmMulti");
  const courierId = Number(document.getElementById("ovShipCourierSelect")?.value || 0) || undefined;
  const submitBtn = document.getElementById("ovSubmitShipBtn");

  if (
    !Number.isFinite(weight) || weight < 0.05 ||
    !Number.isFinite(length) || length < 1 ||
    !Number.isFinite(breadth) || breadth < 1 ||
    !Number.isFinite(height) || height < 1
  ) {
    return showShipModalError("Please enter valid positive package weight (kg) and box dimensions (L × B × H cm).");
  }

  if (totalQty > 1 && (!confirmCb || !confirmCb.checked)) {
    return showShipModalError(`Please re-enter and confirm final packed weight & box dimensions for all ${totalQty} items.`);
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Shipping...";
  }

  try {
    const resp = await fetch("/api/shiprocket/orders/ship", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({
        orderId,
        weight,
        length,
        breadth,
        height,
        courierId,
        dimensionsConfirmed: totalQty <= 1 ? true : Boolean(confirmCb?.checked)
      })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || "Could not ship order.");
    }

    closeShipModal();
    await loadOrder();
    const waNote = data.whatsappAutoSent ? " Automatic tracking WhatsApp sent to customer." : "";
    showNotice(
      `Order shipped! AWB: ${data.shiprocket?.awbCode || "Assigned"}${data.shiprocket?.courierName ? ` (${data.shiprocket.courierName})` : ""}.${waNote}`,
      "success"
    );
  } catch (err) {
    showShipModalError(err?.message || "Failed to ship order.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Confirm & Ship";
    }
  }
}

/* ================= UPDATE ORDER ================= */
async function updateOrder() {
  const btn = document.getElementById("updateOrderBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Updating...";
  }

  try {
    const ref = doc(db, "orders", orderId);
    const paymentMode = document.getElementById("paymentMode").value || getPaymentMode(orderData);
    const paymentStatus = document.getElementById("paymentStatus").value;
    const total = Number(document.getElementById("totalAmount").value || 0);
    const paidAmount = Math.max(0, Number(document.getElementById("paidAmount").value || 0));
    const balanceAmount = Math.max(0, total - paidAmount);
    const orderStatus = document.getElementById("orderStatus").value;

    await updateDoc(ref, {
      orderStatus,
      payment: {
        ...(orderData?.payment || {}),
        mode: paymentMode,
        status: paymentStatus,
        paidAmount,
        balanceAmount
      },
      updatedAt: new Date().toISOString()
    });

    showNotice("Order updated successfully.", "success");
    await loadOrder();
  } catch (err) {
    showNotice(err?.message || "Could not update order.", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Update Order";
    }
  }
}