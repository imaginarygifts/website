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
let autoRefreshedOnce = false;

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
    renderOrder(orderData);

    // Auto-check Shiprocket status once on open if order is synced and not yet delivered/cancelled
    const status = String(orderData.orderStatus || "").toLowerCase();
    if (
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

  if (shipBtn) {
    shipBtn.classList.toggle("hidden", isTerminal || Boolean(sr?.awbCode));
  }
  if (waTrackBtn) {
    waTrackBtn.classList.toggle("hidden", !(hasPhone && (sr?.awbCode || safeTrackingUrl)));
  }
  if (pushBtn) {
    pushBtn.classList.toggle("hidden", isSynced || isTerminal);
  }
  if (refreshBtn) {
    refreshBtn.classList.toggle("hidden", !isSynced);
  }

  if (!isSynced) {
    box.innerHTML = `
      <div class="sr-empty-note">
        This order has not been shipped yet. Click <b>Ship Now</b> to confirm package dimensions, pick a courier, and generate AWB directly — or click <b>Push to Shiprocket</b> to sync as draft.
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

  const dims = o.packageDimensions;
  const dimsText = dims?.weight
    ? `${dims.weight} kg (${dims.length || 15} × ${dims.breadth || 12} × ${dims.height || 10} cm)`
    : "Not set";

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

  const lines = [
    `Hello ${name},`,
    "",
    `Your order ${orderNo} from *Imaginary Gifts* has been shipped!`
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

async function resolveDefaultDimsForView(o) {
  if (o?.packageDimensions?.weight) {
    return {
      weight: Number(o.packageDimensions.weight) || 0.5,
      length: Number(o.packageDimensions.length) || 15,
      breadth: Number(o.packageDimensions.breadth) || 12,
      height: Number(o.packageDimensions.height) || 10
    };
  }
  const items = Array.isArray(o?.items) && o.items.length
    ? o.items
    : [{ productId: o?.productId, quantity: o?.quantity || 1 }];

  let weightTotal = 0;
  let hasWeight = false;
  let maxLen = 0;
  let maxBreadth = 0;
  let sumHeight = 0;
  let hasDims = false;

  for (const it of items) {
    const qty = Math.max(1, Math.round(Number(it?.quantity ?? it?.qty ?? 1) || 1));
    let dims = it?.packageDimensions || null;
    if (!dims && it?.productId) {
      try {
        const ps = await getDoc(doc(db, "products", it.productId));
        if (ps.exists()) {
          dims = ps.data()?.packageDimensions || null;
        }
      } catch {
        // non-fatal
      }
    }
    const w = Number(dims?.weight ?? it?.packageWeight ?? 0);
    const l = Number(dims?.length ?? it?.packageLength ?? 0);
    const b = Number(dims?.breadth ?? it?.packageBreadth ?? 0);
    const h = Number(dims?.height ?? it?.packageHeight ?? 0);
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

  if (wEl) { wEl.value = isMulti ? "" : String(dims.weight); wEl.placeholder = `e.g. ${dims.weight}`; }
  if (lEl) { lEl.value = isMulti ? "" : String(dims.length); lEl.placeholder = `e.g. ${dims.length}`; }
  if (bEl) { bEl.value = isMulti ? "" : String(dims.breadth); bEl.placeholder = `e.g. ${dims.breadth}`; }
  if (hEl) { hEl.value = isMulti ? "" : String(dims.height); hEl.placeholder = `e.g. ${dims.height}`; }

  if (warnEl) {
    warnEl.classList.toggle("hidden", !isMulti);
    warnEl.innerHTML = isMulti
      ? `<strong>Multiple quantity (${totalQty} items):</strong> Weigh and measure the combined packed box, re-enter final dimensions below, and confirm before shipping.`
      : "";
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