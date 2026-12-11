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
  const pushBtn = document.getElementById("srPushBtn");
  const refreshBtn = document.getElementById("srRefreshBtn");
  if (!box) return;

  const sr = o.shiprocket || null;
  const isSynced = Boolean(sr?.orderId || sr?.shipmentId);

  if (pushBtn) {
    pushBtn.classList.toggle("hidden", isSynced);
  }
  if (refreshBtn) {
    refreshBtn.classList.toggle("hidden", !isSynced);
  }

  if (!isSynced) {
    box.innerHTML = `
      <div class="sr-empty-note">
        This order has not been pushed to Shiprocket yet. Click <b>Push to Shiprocket</b> to send customer &amp; item details to Shiprocket so you can enter box dimensions and select a courier.
        ${sr?.lastError ? `<div style="margin-top:8px;color:#fca5a5;">Last error: ${escapeHtml(sr.lastError)}</div>` : ""}
      </div>
    `;
    return;
  }

  const trackingHtml = sr.trackingUrl
    ? `<a href="${escapeHtml(sr.trackingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sr.awbCode || "Track Shipment")}</a>`
    : escapeHtml(sr.awbCode || "Pending courier selection in Shiprocket");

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
      <div class="sr-info-label">Last Checked</div>
      <div class="sr-info-value">${escapeHtml(formatDate(sr.lastCheckedAt || sr.syncedAt) || "Just now")}</div>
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
    .getElementById("srPushBtn")
    ?.addEventListener("click", pushOrderToShiprocket);

  document
    .getElementById("srRefreshBtn")
    ?.addEventListener("click", () => refreshOrderShiprocketStatus({ silent: false }));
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