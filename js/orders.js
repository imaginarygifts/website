import { db } from "./cloudflare-api.js";
import {
  collection,
  getDocs,
  getDoc,
  query,
  orderBy,
  doc,
  updateDoc
} from "./cloudflare-api.js";

/* ================= STATE ================= */
let allOrders = [];
let filteredOrders = [];
let categoryMap = {};
let tagMap = {};
let productById = {};
let activeRange = "today";
let currentPage = 1;
let shiprocketConfigured = false;
const PAGE_SIZE = 25;

async function checkShiprocketConfigured() {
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

  const syncBtn = document.getElementById("syncShiprocketBtn");
  if (syncBtn) syncBtn.classList.toggle("hidden", !shiprocketConfigured);

  const poRow = document.getElementById("poSyncShiprocketRow");
  if (poRow) poRow.classList.toggle("hidden", !shiprocketConfigured);

  const poCheckbox = document.getElementById("poSyncShiprocket");
  if (poCheckbox) poCheckbox.checked = shiprocketConfigured;

  return shiprocketConfigured;
}

const params = new URLSearchParams(window.location.search);

const urlStatus = params.get("status");
const urlRange = params.get("range");
const urlPaymentStatus = params.get("paymentStatus");
const urlBalance = params.get("balance");

/* ================= DOM ================= */
const listEl = document.getElementById("ordersList");
const pageNoEl = document.getElementById("pageNo");
const searchInput = document.getElementById("searchInput");

const productFilter = document.getElementById("productFilter");
const categoryFilter = document.getElementById("categoryFilter");
const paymentFilter = document.getElementById("paymentFilter");
const tagFilter = document.getElementById("tagFilter");
const statusFilter = document.getElementById("statusFilter");
const paymentStatusFilter = document.getElementById("paymentStatusFilter");

const bulkType = document.getElementById("bulkActionType");
const bulkValue = document.getElementById("bulkActionValue");
const selectAllCheckbox = document.getElementById("selectAllOrders");
const bulkShipBtn = document.getElementById("bulkShipBtn");
const whatsappBtn = document.getElementById("whatsappBtn");

if (
  typeof Notification !== "undefined" &&
  Notification.permission === "default"
) {
  Notification.requestPermission().catch(() => {});
}

/* ================= BULK ACTION OPTIONS ================= */
bulkType.addEventListener("change", () => {
  bulkValue.innerHTML = `<option value="">Select Value</option>`;

  if (bulkType.value === "orderStatus") {
    ["pending", "ready", "shipped", "in-transit", "delivered", "cancelled", "returned"]
      .forEach(v => {
        const label = v === "in-transit" ? "In Transit" : v.charAt(0).toUpperCase() + v.slice(1);
        bulkValue.innerHTML += `<option value="${v}">${label}</option>`;
      });
  }

  if (bulkType.value === "paymentStatus") {
    [
      { value: "paid", label: "Paid" },
      { value: "partial", label: "Partially Paid" },
      { value: "unpaid", label: "Unpaid" },
      { value: "pending", label: "Pending" },
      { value: "failed", label: "Failed" },
      { value: "refund", label: "Refund" }
    ].forEach(item => {
      bulkValue.innerHTML += `<option value="${item.value}">${item.label}</option>`;
    });
  }

  if (bulkType.value === "paymentMode") {
    ["online", "cod", "whatsapp", "advance", "cash"]
      .forEach(v => {
        const label = v === "cod" ? "COD" : v.charAt(0).toUpperCase() + v.slice(1);
        bulkValue.innerHTML += `<option value="${v}">${label}</option>`;
      });
  }
});

/* ================= HELPERS ================= */
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeTimestamp(ts) {
  if (!ts) return 0;

  if (typeof ts === "number") {
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    return ts < 1e12 ? ts * 1000 : ts;
  }

  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }

  if (typeof ts?.toMillis === "function") {
    const ms = ts.toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }

  if (typeof ts?.toDate === "function") {
    const ms = ts.toDate().getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }

  if (typeof ts === "object" && typeof ts.seconds === "number") {
    return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  }

  if (typeof ts === "string") {
    const trimmed = ts.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  return 0;
}

function getOrderTimestamp(o) {
  return normalizeTimestamp(
    o?.createdAt || o?.created_at || o?.date || o?.updatedAt
  );
}

function formatDateTime(ts) {
  const ms = normalizeTimestamp(ts);
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/* ===== NORMALIZED ORDER STATUS ===== */
function normalizeStatus(status) {
  return String(status || "pending")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function getOrderStatus(o) {
  return normalizeStatus(o?.orderStatus || o?.status || "pending");
}

/* ===== NORMALIZED PAYMENT MODE ===== */
function getPaymentMode(o) {
  return String(
    o.payment?.mode ||
    o.paymentMode ||
    "cod"
  ).trim().toLowerCase();
}

/* ===== NORMALIZED PAYMENT STATUS ===== */
function getPaymentStatus(o) {
  return String(
    o.payment?.status ||
    o.paymentStatus ||
    (getPaymentMode(o) === "cod" ? "pending" : "paid")
  ).trim().toLowerCase();
}

/* ===== ORDER AMOUNT & BALANCE ===== */
function getOrderTotal(o) {
  return Number(
    o.pricing?.finalAmount ??
    o.finalAmount ??
    o.price ??
    0
  ) || 0;
}

function getOrderBalance(o) {
  const total = getOrderTotal(o);
  const status = getPaymentStatus(o);
  const paid = Number(
    o.payment?.paidAmount ??
    (status === "paid" ? total : 0)
  ) || 0;
  return Math.max(total - paid, 0);
}

/* ===== PRODUCT, CATEGORY & TAG EXTRACTION ===== */
function getOrderProducts(o) {
  const entries = [];
  const seen = new Set();

  const addEntry = (rawName) => {
    const label = String(rawName || "").trim();
    const key = label.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    entries.push({ key, label });
  };

  addEntry(o.productName || o.product?.name);

  if (Array.isArray(o.items)) {
    o.items.forEach(item => {
      addEntry(item?.productName || item?.name || item?.product?.name);
    });
  }

  return entries;
}

function getOrderCategoryIds(o) {
  const ids = new Set();

  const addId = (val) => {
    const s = String(val || "").trim();
    if (s) ids.add(s);
  };

  addId(o.categoryId);
  if (o.productId && productById[o.productId]?.categoryId) {
    addId(productById[o.productId].categoryId);
  }

  if (Array.isArray(o.items)) {
    o.items.forEach(item => {
      addId(item?.categoryId || item?.product?.categoryId);
      if (item?.productId && productById[item.productId]?.categoryId) {
        addId(productById[item.productId].categoryId);
      }
    });
  }

  return [...ids];
}

function getOrderTags(o) {
  const tags = [];
  const seen = new Set();

  const addTag = (raw) => {
    if (!raw) return;
    const rawValue = raw && typeof raw === "object"
      ? (raw.name || raw.label || raw.id || "")
      : String(raw);
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const label = tagMap[trimmed] || trimmed;
    const key = label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    tags.push({ key, label });
  };

  if (Array.isArray(o.tags)) {
    o.tags.forEach(addTag);
  }
  if (o.productId && Array.isArray(productById[o.productId]?.tags)) {
    productById[o.productId].tags.forEach(addTag);
  }
  if (Array.isArray(o.items)) {
    o.items.forEach(item => {
      if (Array.isArray(item?.tags)) item.tags.forEach(addTag);
      if (Array.isArray(item?.product?.tags)) item.product.tags.forEach(addTag);
      if (item?.productId && Array.isArray(productById[item.productId]?.tags)) {
        productById[item.productId].tags.forEach(addTag);
      }
    });
  }

  return tags;
}

/* ================= SYNC URL PARAMS ================= */
function syncRangeButtons() {
  document.querySelectorAll(".range-btn").forEach(btn => {
    const btnRange = btn.dataset.range;
    btn.classList.toggle("active", btnRange === activeRange);
  });
}

function applyInitialUrlParams() {
  const validRanges = new Set(["today", "7", "15", "30", "365", "all"]);

  if (urlRange && validRanges.has(urlRange.toLowerCase())) {
    activeRange = urlRange.toLowerCase();
  } else if (urlStatus || urlPaymentStatus || urlBalance) {
    activeRange = "all";
  } else {
    activeRange = "today";
  }

  syncRangeButtons();

  if (urlStatus) {
    const normalized = normalizeStatus(urlStatus);
    if ([...statusFilter.options].some(opt => opt.value === normalized)) {
      statusFilter.value = normalized;
    }
  }

  if (urlPaymentStatus) {
    const normalized = urlPaymentStatus.trim().toLowerCase();
    if ([...paymentStatusFilter.options].some(opt => opt.value === normalized)) {
      paymentStatusFilter.value = normalized;
    }
  } else if (urlBalance === "due") {
    paymentStatusFilter.value = "due";
  }
}

/* ================= LOAD LOOKUPS ================= */
async function loadLookups() {
  const [catsSnap, tagsSnap, productsSnap] = await Promise.all([
    getDocs(collection(db, "categories")).catch(() => null),
    getDocs(collection(db, "tags")).catch(() => null),
    getDocs(collection(db, "products")).catch(() => null)
  ]);

  if (catsSnap) {
    catsSnap.forEach(d => {
      categoryMap[d.id] = d.data()?.name || d.id;
    });
  }

  if (tagsSnap) {
    tagsSnap.forEach(d => {
      const data = d.data();
      if (data?.name) tagMap[d.id] = data.name;
    });
  }

  if (productsSnap) {
    productsSnap.forEach(d => {
      productById[d.id] = d.data() || {};
    });
  }
}

/* ================= LOAD ORDERS ================= */
async function loadOrders() {
  const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
  const snap = await getDocs(q);

  allOrders = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));

  populateFilters();
  applyFilters();
}

applyInitialUrlParams();

/* ================= DATE RANGE ================= */
window.setRange = function (range, btn) {
  activeRange = String(range || "all").toLowerCase();
  currentPage = 1;

  if (btn) {
    document.querySelectorAll(".range-btn")
      .forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
  } else {
    syncRangeButtons();
  }

  applyFilters();
};

function isInRange(order) {
  if (activeRange === "all") return true;

  const ms = getOrderTimestamp(order);
  if (!ms) return false;

  if (activeRange === "today") {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    return ms >= todayStart.getTime();
  }

  const days = Number(activeRange);
  if (!Number.isFinite(days) || days <= 0) return true;

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  return ms >= start.getTime();
}

/* ================= FILTER LOGIC ================= */
function applyFilters() {
  const search = searchInput.value.trim().toLowerCase();
  const selectedProduct = productFilter.value;
  const selectedCategory = categoryFilter.value;
  const selectedStatus = statusFilter.value;
  const selectedPayment = paymentFilter.value;
  const selectedPaymentStatus = paymentStatusFilter.value;
  const selectedTag = tagFilter.value;

  filteredOrders = allOrders.filter(o => {
    if (!isInRange(o)) return false;

    if (selectedProduct) {
      const products = getOrderProducts(o);
      if (!products.some(p => p.key === selectedProduct)) return false;
    }

    if (selectedCategory) {
      const catIds = getOrderCategoryIds(o);
      if (!catIds.includes(selectedCategory)) return false;
    }

    if (selectedStatus && getOrderStatus(o) !== selectedStatus) return false;
    if (selectedPayment && getPaymentMode(o) !== selectedPayment) return false;

    if (selectedPaymentStatus) {
      if (selectedPaymentStatus === "due") {
        if (getOrderBalance(o) <= 0) return false;
      } else if (getPaymentStatus(o) !== selectedPaymentStatus) {
        return false;
      }
    }

    if (selectedTag) {
      const tags = getOrderTags(o);
      if (!tags.some(t => t.key === selectedTag)) return false;
    }

    if (search) {
      const itemNames = getOrderProducts(o).map(p => p.label).join(" ");
      const searchable = [
        o.orderNumber || "",
        o.id || "",
        itemNames,
        o.customer?.name || "",
        o.customer?.phone || "",
        o.customer?.email || "",
        getOrderStatus(o),
        getPaymentMode(o),
        getPaymentStatus(o)
      ].join(" ").toLowerCase();

      if (!searchable.includes(search)) return false;
    }

    return true;
  });

  currentPage = 1;
  renderOrders();
}

/* ================= POPULATE FILTERS ================= */
function populateFilters() {
  const prevProduct = productFilter.value;
  const prevCategory = categoryFilter.value;
  const prevTag = tagFilter.value;

  productFilter.innerHTML = `<option value="">All Products</option>`;
  categoryFilter.innerHTML = `<option value="">All Categories</option>`;
  tagFilter.innerHTML = `<option value="">All Tags</option>`;

  /* PRODUCTS */
  const productMap = new Map();
  allOrders.forEach(o => {
    getOrderProducts(o).forEach(({ key, label }) => {
      if (!productMap.has(key)) productMap.set(key, label);
    });
  });
  [...productMap.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([key, label]) => {
      productFilter.innerHTML += `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`;
    });

  /* CATEGORIES */
  const categorySet = new Set();
  allOrders.forEach(o => {
    getOrderCategoryIds(o).forEach(id => categorySet.add(id));
  });
  [...categorySet]
    .sort((a, b) => (categoryMap[a] || a).localeCompare(categoryMap[b] || b))
    .forEach(id => {
      categoryFilter.innerHTML += `
        <option value="${escapeHtml(id)}">
          ${escapeHtml(categoryMap[id] || "Unknown Category")}
        </option>`;
    });

  /* TAGS */
  const tagsMapLocal = new Map();
  allOrders.forEach(o => {
    getOrderTags(o).forEach(({ key, label }) => {
      if (!tagsMapLocal.has(key)) tagsMapLocal.set(key, label);
    });
  });
  [...tagsMapLocal.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([key, label]) => {
      tagFilter.innerHTML += `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`;
    });

  if (prevProduct && [...productFilter.options].some(opt => opt.value === prevProduct)) {
    productFilter.value = prevProduct;
  }
  if (prevCategory && [...categoryFilter.options].some(opt => opt.value === prevCategory)) {
    categoryFilter.value = prevCategory;
  }
  if (prevTag && [...tagFilter.options].some(opt => opt.value === prevTag)) {
    tagFilter.value = prevTag;
  }
}

/* ================= PAGINATION ================= */
function getTotalPages() {
  return Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
}

window.prevPage = function () {
  if (currentPage > 1) {
    currentPage--;
    renderOrders();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
};

window.nextPage = function () {
  if (currentPage < getTotalPages()) {
    currentPage++;
    renderOrders();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
};

/* ================= RENDER ================= */
function renderOrders() {
  listEl.innerHTML = "";
  if (selectAllCheckbox) selectAllCheckbox.checked = false;
  toggleWhatsappBtn();

  const totalPages = getTotalPages();
  if (currentPage > totalPages) currentPage = totalPages;

  if (!filteredOrders.length) {
    listEl.innerHTML = `<p style="opacity:.6;text-align:center">No orders found</p>`;
    pageNoEl.innerText = "Page 1 of 1";
    return;
  }

  const start = (currentPage - 1) * PAGE_SIZE;
  const pageOrders = filteredOrders.slice(start, start + PAGE_SIZE);

  pageOrders.forEach(o => {
    const card = document.createElement("div");
    card.className = "order-card";

    const status = getOrderStatus(o);
    const paymentMode = getPaymentMode(o);
    const paymentStatus = getPaymentStatus(o);
    const products = getOrderProducts(o);
    const productTitle = products.length > 1
      ? `${products[0].label} +${products.length - 1} more`
      : (products[0]?.label || o.productName || "");
    const thumb = o.productImage || o.items?.[0]?.productImage || "../img/no-image.png";

    const totalAmt = getOrderTotal(o);
    const balanceAmt = getOrderBalance(o);
    const paidAmt = Math.max(0, totalAmt - balanceAmt);
    const paymentStatusLabel =
      paymentStatus === "partial"
        ? "Partially Paid"
        : paymentStatus === "unpaid"
          ? "Unpaid"
          : paymentStatus;

    const sr = o.shiprocket || null;
    const isTerminal = status === "delivered" || status === "cancelled" || status === "returned";
    const safeTrackingUrl = safeHttpUrl(sr?.trackingUrl);
    const safeLabelUrl = safeHttpUrl(sr?.labelUrl);
    const hasDims = hasOrderEnteredDimensions(o);
    const resolvedDims = (shiprocketConfigured && hasDims) ? resolveOrderPrefillDims(o) : null;
    const dimsHtml = shiprocketConfigured
      ? (resolvedDims
        ? `<span class="order-dims-pill">${escapeHtml(resolvedDims.weight)} kg · ${escapeHtml(resolvedDims.length)}×${escapeHtml(resolvedDims.breadth)}×${escapeHtml(resolvedDims.height)} cm</span>`
        : (!isTerminal && !sr?.awbCode
          ? `<span class="order-dims-pill is-missing">Dimensions not entered</span>`
          : ""))
      : "";

    const srButtons = [];
    if (shiprocketConfigured && !isTerminal && !sr?.awbCode) {
      srButtons.push(`<button type="button" class="order-sr-ship-btn${hasDims ? "" : " is-needs-dims"}" data-sr-ship="${escapeHtml(o.id)}">${hasDims ? "Ship Now" : "Enter Dimension"}</button>`);
    }
    if (shiprocketConfigured && !isTerminal && !(sr?.orderId || sr?.shipmentId)) {
      srButtons.push(`<button type="button" class="order-sr-push-btn" data-sr-push="${escapeHtml(o.id)}">Push to Shiprocket</button>`);
    }
    if (safeTrackingUrl) {
      srButtons.push(`<a href="${escapeHtml(safeTrackingUrl)}" target="_blank" rel="noopener noreferrer" class="order-sr-link" data-stop-card>Track ↗</a>`);
    }
    if (safeLabelUrl) {
      srButtons.push(`<a href="${escapeHtml(safeLabelUrl)}" target="_blank" rel="noopener noreferrer" class="order-sr-link" data-stop-card>Label ↗</a>`);
    }
    if ((sr?.awbCode || safeTrackingUrl) && cleanPhoneDigits(o.customer?.phone)) {
      srButtons.push(`<button type="button" class="order-wa-track-btn" data-wa-track="${escapeHtml(o.id)}">WhatsApp Tracking</button>`);
    }

    let srChipHtml = "";
    if (sr?.orderId || sr?.shipmentId || sr?.awbCode) {
      const srChipClass = sr.awbCode || status === "shipped" || status === "in-transit" || status === "delivered"
        ? "order-sr-chip is-shipped"
        : "order-sr-chip";
      const srText = sr.awbCode
        ? `AWB: ${sr.awbCode}${sr.courierName ? ` (${sr.courierName})` : ""}`
        : `Shiprocket #${sr.orderId || sr.shipmentId}${sr.status ? ` · ${sr.status}` : " · Ready to ship"}`;
      srChipHtml = `<span class="${srChipClass}">${escapeHtml(srText)}</span>`;
    } else if (shiprocketConfigured && sr?.lastError) {
      srChipHtml = `<span class="order-sr-chip is-error" title="${escapeHtml(sr.lastError)}">Sync Error</span>`;
    }

    const srRowHtml = (srChipHtml || srButtons.length || dimsHtml)
      ? `<div class="order-sr-row">${srChipHtml}${dimsHtml}${srButtons.join("")}</div>`
      : "";

    card.innerHTML = `
      <input type="checkbox" class="order-check" data-id="${escapeHtml(o.id)}">
      <div class="order-left">
        <img src="${escapeHtml(thumb)}" class="order-thumb">
      </div>

      <div class="order-middle">
        <div class="order-id">${escapeHtml(o.orderNumber || "—")}</div>
        <div class="order-product">${escapeHtml(productTitle)}</div>
        <div class="order-customer">${escapeHtml(o.customer?.name || "")} • ${escapeHtml(o.customer?.phone || "")}</div>
        <div class="order-date muted">${escapeHtml(formatDateTime(getOrderTimestamp(o)))}</div>
        ${srRowHtml}
      </div>

      <div class="order-right">
        <div class="status ${escapeHtml(status)}">${escapeHtml(status)}</div>
        <div class="payment ${escapeHtml(paymentMode)}">${escapeHtml(paymentMode)}</div>
        <div class="payment-status ${escapeHtml(paymentStatus)}">${escapeHtml(paymentStatusLabel)}</div>
        <div class="order-price">₹${totalAmt}</div>
        ${paymentStatus === "partial" || (balanceAmt > 0 && paidAmt > 0)
          ? `<div class="order-balance-note">Paid ₹${paidAmt} · Due ₹${balanceAmt}</div>`
          : ""}
      </div>
    `;

    const checkbox = card.querySelector(".order-check");
    checkbox.addEventListener("click", e => e.stopPropagation());
    checkbox.addEventListener("change", toggleWhatsappBtn);

    card.querySelectorAll("[data-stop-card]").forEach(el => {
      el.addEventListener("click", e => e.stopPropagation());
    });

    const shipBtn = card.querySelector("[data-sr-ship]");
    if (shipBtn) {
      shipBtn.addEventListener("click", e => {
        e.stopPropagation();
        openShipModal([o.id]);
      });
    }

    const pushBtn = card.querySelector("[data-sr-push]");
    if (pushBtn) {
      pushBtn.addEventListener("click", async e => {
        e.stopPropagation();
        await pushSingleOrderToShiprocket(o.id, pushBtn);
      });
    }

    const waTrackBtn = card.querySelector("[data-wa-track]");
    if (waTrackBtn) {
      waTrackBtn.addEventListener("click", e => {
        e.stopPropagation();
        openManualTrackingWhatsapp(o);
      });
    }

    card.onclick = () => location.href = `order-view.html?id=${encodeURIComponent(o.id)}`;

    listEl.appendChild(card);
  });

  pageNoEl.innerText = `Page ${currentPage} of ${totalPages}`;
}

/* ================= BULK APPLY ================= */
window.applyBulkAction = async function () {
  const type = bulkType.value;
  const value = bulkValue.value;
  if (!type || !value) return;

  const ids = [...document.querySelectorAll(".order-check:checked")]
    .map(c => c.dataset.id);

  if (!ids.length) return;

  for (const id of ids) {
    const ref = doc(db, "orders", id);
    const order = allOrders.find(o => o.id === id);

    if (type === "orderStatus") {
      await updateDoc(ref, { orderStatus: value });
    }

    if (type === "paymentMode") {
      await updateDoc(ref, {
        payment: {
          ...(order?.payment || {}),
          mode: value,
          status: getPaymentStatus(order)
        }
      });
    }

    if (type === "paymentStatus") {
      const total = getOrderTotal(order);

      if (value === "paid") {
        await updateDoc(ref, {
          payment: {
            ...(order?.payment || {}),
            mode: getPaymentMode(order),
            status: "paid",
            paidAmount: total
          }
        });
      } else if (value === "refund") {
        await updateDoc(ref, {
          orderStatus: "cancelled",
          payment: {
            ...(order?.payment || {}),
            mode: getPaymentMode(order),
            status: "refund",
            paidAmount: 0
          }
        });
      } else {
        await updateDoc(ref, {
          payment: {
            ...(order?.payment || {}),
            mode: getPaymentMode(order),
            status: value,
            paidAmount: order?.payment?.paidAmount || 0
          }
        });
      }
    }
  }

  await loadOrders();
};

/* ================= SELECT ALL ================= */
selectAllCheckbox.addEventListener("change", () => {
  document.querySelectorAll(".order-check")
    .forEach(c => (c.checked = selectAllCheckbox.checked));

  toggleWhatsappBtn();
});

function toggleWhatsappBtn() {
  const checked = document.querySelectorAll(".order-check:checked");

  if (checked.length) {
    whatsappBtn.classList.remove("hidden");
    if (bulkShipBtn) {
      bulkShipBtn.classList.toggle("hidden", !shiprocketConfigured);
      if (shiprocketConfigured) {
        bulkShipBtn.textContent = `Ship Selected (${checked.length})`;
      }
    }
  } else {
    whatsappBtn.classList.add("hidden");
    if (bulkShipBtn) {
      bulkShipBtn.classList.add("hidden");
    }
  }
}

/* ================= WHATSAPP BUTTON DROPDOWN ================= */
whatsappBtn.addEventListener("click", () => {
  let menu = document.getElementById("waMenu");

  if (menu) {
    menu.remove();
    return;
  }

  menu = document.createElement("div");
  menu.id = "waMenu";

  menu.innerHTML = `
    <div class="wa-item" data-type="confirm">✅ Confirm Order</div>
    <div class="wa-item" data-type="tracking">🚚 Send Tracking Details</div>
    <div class="wa-item" data-type="payment">💰 Payment Reminder</div>
    <div class="wa-item" data-type="status">📦 Order Status</div>
    <div class="wa-item" data-type="paymentStatus">💳 Payment Status</div>
    <div class="wa-item" data-type="custom">✏️ Custom Message</div>
  `;

  document.body.appendChild(menu);

  const rect = whatsappBtn.getBoundingClientRect();

  menu.style.top = rect.bottom + window.scrollY + "px";
  menu.style.left = rect.left + "px";

  menu.querySelectorAll(".wa-item").forEach(item => {
    item.onclick = () => {
      const type = item.dataset.type;
      sendWhatsappMessage(type);
      menu.remove();
    };
  });
});

/* ================= WHATSAPP MESSAGE ================= */
window.closeWhatsAppPopup = function () {
  document.getElementById("whatsappPopup")?.classList.add("hidden");
};

window.sendWhatsappMessage = function (type) {
  const checked = [...document.querySelectorAll(".order-check:checked")];

  if (!checked.length) return;

  checked.forEach(cb => {
    const id = cb.dataset.id;
    const order = allOrders.find(o => o.id === id);
    const phone = order?.customer?.phone;

    if (!phone) return;

    const name = order?.customer?.name || "";
    const orderId = order?.orderNumber || "";
    const amount = getOrderTotal(order);
    const storeName = String(order?.companyName || "ShopCom Store").trim();
    const productLink = `${window.location.origin}/product.html?id=${encodeURIComponent(order.productId || "")}`;

    let message = "";

    if (type === "payment") {
      message =
`Hello ${name} 👋

Your payment for order ${orderId} from *${storeName}* is pending.

Amount: ₹${amount}

Product:
${productLink}

Please complete the payment.

Thank you.`;
    }

    if (type === "status") {
      message =
`Hello ${name} 👋

Your order ${orderId} from *${storeName}* is currently *${getOrderStatus(order)}*.

We will update you once its Ready.

Product:
${productLink}

Thank you for shopping with us.`;
    }

    if (type === "confirm") {
      message =
`Hello ${name} 👋

Your order ${orderId} from *${storeName}* has been confirmed.

Product:
${productLink}

We will start preparing your order shortly.

Thank you for choosing us.`;
    }

    if (type === "paymentStatus") {
      message =
`Hello ${name} 👋

Payment status for order ${orderId} from *${storeName}*:

Status: *${getPaymentStatus(order)}*

Amount: ₹${amount}

Product:
${productLink}

Thank you.`;
    }

    if (type === "tracking") {
      openManualTrackingWhatsapp(order);
      return;
    }

    if (type === "custom") {
      message = prompt("Enter message");
      if (!message) return;
    }

    const cleanPhone = cleanPhoneDigits(phone);
    if (!cleanPhone) return;
    const url = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`;
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
  });
};

window.sendWhatsApp = window.sendWhatsappMessage;

/* ================= EVENT LISTENERS ================= */
[
  productFilter,
  categoryFilter,
  paymentFilter,
  statusFilter,
  paymentStatusFilter,
  tagFilter
].forEach(el => el.addEventListener("change", applyFilters));

searchInput.addEventListener("input", applyFilters);

/* ============================================================================
   SHIPROCKET ORDER PUSH & AUTO-DETECT SHIPMENT STATUS
============================================================================ */

const shiprocketNoticeBar = document.getElementById("shiprocketNoticeBar");
const syncShiprocketBtn = document.getElementById("syncShiprocketBtn");

function showShiprocketNotice(text, type = "info") {
  if (!shiprocketNoticeBar) return;
  if (!text) {
    shiprocketNoticeBar.classList.add("hidden");
    shiprocketNoticeBar.textContent = "";
    return;
  }
  shiprocketNoticeBar.textContent = text;
  shiprocketNoticeBar.className = `shiprocket-notice-bar${type === "success" ? " is-success" : type === "error" ? " is-error" : ""}`;
}

async function pushSingleOrderToShiprocket(orderId, btnEl) {
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Syncing...";
  }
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
      throw new Error(data?.error || "Could not sync order to Shiprocket.");
    }
    showShiprocketNotice(
      `Order synced to Shiprocket (ID #${data.shiprocket?.orderId || data.order?.shiprocket?.orderId || ""}). Open Shiprocket to enter box dimensions and select courier.`,
      "success"
    );
    await loadOrders();
  } catch (err) {
    showShiprocketNotice(err?.message || "Shiprocket sync failed.", "error");
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = "Push to Shiprocket";
    }
  }
}

async function refreshShiprocketStatuses({ manual = false } = {}) {
  const hasSyncedOpenOrders = allOrders.some(o => {
    const st = getOrderStatus(o);
    return (o.shiprocket?.orderId || o.shiprocket?.shipmentId) &&
      st !== "delivered" && st !== "cancelled" && st !== "returned";
  });

  if (!manual && !hasSyncedOpenOrders) return;

  if (!manual) {
    const lastCheck = Number(sessionStorage.getItem("sr_last_auto_refresh") || 0);
    if (Date.now() - lastCheck < 90 * 1000) return;
    sessionStorage.setItem("sr_last_auto_refresh", String(Date.now()));
  }

  if (syncShiprocketBtn && manual) {
    syncShiprocketBtn.disabled = true;
    syncShiprocketBtn.textContent = "Checking...";
  }

  try {
    const resp = await fetch("/api/shiprocket/orders/refresh", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({})
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data) {
      if (manual) showShiprocketNotice(data?.error || "Failed to check Shiprocket shipment statuses.", "error");
      return;
    }

    if (data.configured === false) {
      if (manual) {
        showShiprocketNotice("Connect your Shiprocket account in Admin Settings first to sync shipment statuses.", "info");
      }
      return;
    }

    if (data.updated > 0) {
      await loadOrders();
      showShiprocketNotice(
        `Shiprocket auto-updated ${data.updated} order${data.updated === 1 ? "" : "s"} with latest shipping status.`,
        "success"
      );
    } else if (manual) {
      showShiprocketNotice(
        data.checked > 0
          ? `Checked ${data.checked} Shiprocket shipment${data.checked === 1 ? "" : "s"} — all order statuses are up to date.`
          : "No active Shiprocket shipments found to refresh.",
        "info"
      );
    }
  } catch (err) {
    if (manual) {
      showShiprocketNotice(err?.message || "Could not reach Shiprocket right now.", "error");
    }
  } finally {
    if (syncShiprocketBtn && manual) {
      syncShiprocketBtn.disabled = false;
      syncShiprocketBtn.textContent = "Sync Shiprocket";
    }
  }
}

syncShiprocketBtn?.addEventListener("click", () => {
  refreshShiprocketStatuses({ manual: true });
});

// Auto-detect shipped orders from Shiprocket in background after orders load
if (shiprocketConfigured) {
  refreshShiprocketStatuses({ manual: false });
}

/* ============================================================================
   DIRECT & BULK SHIPPING MODAL + 1-CLICK WHATSAPP TRACKING
============================================================================ */

function safeHttpUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

function cleanPhoneDigits(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return "";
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

function hasOrderEnteredDimensions(order) {
  if (isCompletePackageDims(order?.packageDimensions)) {
    return true;
  }
  const items = Array.isArray(order?.items) && order.items.length
    ? order.items
    : [{
        productId: order?.productId,
        variants: order?.variants,
        size: order?.size,
        packageDimensions: order?.packageDimensions,
        packageWeight: order?.packageWeight,
        packageLength: order?.packageLength,
        packageBreadth: order?.packageBreadth,
        packageHeight: order?.packageHeight
      }];
  return items.length > 0 && items.every(it =>
    isCompletePackageDims(resolveItemEnteredDims(it, productById[it?.productId]))
  );
}

function resolveOrderPrefillDims(order) {
  if (isCompletePackageDims(order?.packageDimensions)) {
    return {
      weight: Number(order.packageDimensions.weight),
      length: Number(order.packageDimensions.length),
      breadth: Number(order.packageDimensions.breadth),
      height: Number(order.packageDimensions.height)
    };
  }

  const items = Array.isArray(order?.items) && order.items.length
    ? order.items
    : [{
        productId: order?.productId,
        quantity: order?.quantity || 1,
        variants: order?.variants,
        size: order?.size,
        packageDimensions: order?.packageDimensions,
        packageWeight: order?.packageWeight,
        packageLength: order?.packageLength,
        packageBreadth: order?.packageBreadth,
        packageHeight: order?.packageHeight
      }];

  let weightTotal = 0;
  let hasWeight = false;
  let maxLen = 0;
  let maxBreadth = 0;
  let sumHeight = 0;
  let hasDims = false;

  items.forEach(item => {
    const qty = Math.max(1, Math.round(Number(item?.quantity ?? item?.qty ?? 1) || 1));
    const resolved = resolveItemEnteredDims(item, productById[item?.productId]);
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
  });

  return {
    weight: hasWeight ? Math.round(weightTotal * 100) / 100 : 0.5,
    length: hasDims ? Math.round(maxLen * 100) / 100 : 15,
    breadth: hasDims ? Math.round(maxBreadth * 100) / 100 : 12,
    height: hasDims ? Math.round(sumHeight * 100) / 100 : 10
  };
}

function buildTrackingWhatsappUrl(order) {
  const phone = cleanPhoneDigits(order?.customer?.phone);
  if (!phone) return "";
  const sr = order?.shiprocket || {};
  const awb = String(sr.awbCode || "").trim();
  const courier = String(sr.courierName || "Courier").trim();
  const trackUrl =
    safeHttpUrl(sr.trackingUrl) ||
    (awb ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : "");
  const name = order?.customer?.name || "Customer";
  const orderNo = order?.orderNumber || order?.id || "";

  const storeName = String(order?.companyName || "ShopCom Store").trim();
  const lines = [
    `Hello ${name},`,
    "",
    `Your order ${orderNo} from *${storeName}* has been shipped!`
  ];
  if (courier) lines.push(`Courier: ${courier}`);
  if (awb) lines.push(`AWB / Tracking No: *${awb}*`);
  if (trackUrl) lines.push(`Track your shipment: ${trackUrl}`);
  lines.push("", "Thank you for shopping with us!");

  return `https://wa.me/91${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

function openManualTrackingWhatsapp(order) {
  const url = buildTrackingWhatsappUrl(order);
  if (!url) {
    showShiprocketNotice("Customer phone number or tracking details are missing for WhatsApp.", "error");
    return;
  }
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}

const shipModal = document.getElementById("shipModal");
const shipModalTitle = document.getElementById("shipModalTitle");
const shipModalSubtitle = document.getElementById("shipModalSubtitle");
const closeShipModalBtn = document.getElementById("closeShipModalBtn");
const cancelShipModalBtn = document.getElementById("cancelShipModalBtn");
const shipForm = document.getElementById("shipForm");
const shipOrdersContainer = document.getElementById("shipOrdersContainer");
const shipCourierSection = document.getElementById("shipCourierSection");
const shipFetchCouriersBtn = document.getElementById("shipFetchCouriersBtn");
const shipCourierSelect = document.getElementById("shipCourierSelect");
const shipCourierStatus = document.getElementById("shipCourierStatus");
const shipErrorMsg = document.getElementById("shipErrorMsg");
const submitShipBtn = document.getElementById("submitShipBtn");

function showShipModalError(msg) {
  if (!shipErrorMsg) return;
  if (!msg) {
    shipErrorMsg.classList.add("hidden");
    shipErrorMsg.textContent = "";
    return;
  }
  shipErrorMsg.textContent = msg;
  shipErrorMsg.classList.remove("hidden");
}

function closeShipModal() {
  shipModal?.classList.add("hidden");
}

function openShipModal(orderIds) {
  const candidates = (orderIds || [])
    .map(id => allOrders.find(o => o.id === id))
    .filter(Boolean)
    .filter(o => {
      const st = getOrderStatus(o);
      return st !== "delivered" && st !== "cancelled" && st !== "returned" && !o.shiprocket?.awbCode;
    });

  if (!candidates.length) {
    showShiprocketNotice("Selected orders are already shipped or cannot be shipped.", "info");
    return;
  }

  if (candidates.length > 50) {
    showShiprocketNotice("Please select at most 50 orders per bulk shipment batch.", "error");
    return;
  }

  showShipModalError("");

  const isSingle = candidates.length === 1;
  const singleNeedsDims = isSingle && !hasOrderEnteredDimensions(candidates[0]);
  if (shipModalTitle) {
    shipModalTitle.textContent = isSingle
      ? `${singleNeedsDims ? "Enter Dimensions & Ship" : "Ship Order"} ${candidates[0].orderNumber || ""}`
      : `Bulk Ship ${candidates.length} Orders`;
  }
  if (shipModalSubtitle) {
    shipModalSubtitle.textContent = isSingle
      ? (singleNeedsDims
        ? "Package dimensions were not entered on this product. Fill weight & box dimensions below to ship."
        : "Enter or confirm final packed weight & box dimensions, optionally choose a courier, and generate AWB directly.")
      : "Verify final packed weight & dimensions for each order. Orders missing dimensions or with multiple items must be entered below.";
  }
  if (submitShipBtn) {
    submitShipBtn.textContent = isSingle ? "Ship Order Now" : `Ship ${candidates.length} Orders Now`;
  }

  if (shipCourierSection) {
    shipCourierSection.classList.toggle("hidden", !isSingle);
  }
  if (shipCourierSelect) {
    shipCourierSelect.innerHTML = `<option value="">Auto-select Best / Recommended Courier</option>`;
  }
  if (shipCourierStatus) {
    shipCourierStatus.textContent = "Click 'Check Available Couriers' to preview rates and ETD for your dimensions.";
  }

  if (shipOrdersContainer) {
    shipOrdersContainer.innerHTML = candidates.map(order => {
      const totalQty = getOrderTotalQty(order);
      const isMulti = totalQty > 1;
      const cardHasDims = hasOrderEnteredDimensions(order);
      const mustEnterFresh = isMulti || !cardHasDims;
      const dims = resolveOrderPrefillDims(order);
      const itemsText = getOrderProducts(order).map(p => p.label).join(", ") || order.productName || "Item";
      const pincode = order.customer?.pincode || "No pincode";

      return `
        <div class="ship-order-item-card" data-ship-order-id="${escapeHtml(order.id)}" data-total-qty="${totalQty}">
          <div class="ship-order-item-head">
            <div>
              <div class="ship-order-title">${escapeHtml(order.orderNumber || order.id)} &bull; ${escapeHtml(order.customer?.name || "Customer")}</div>
              <div class="ship-order-meta">${escapeHtml(itemsText)} &bull; Pincode: ${escapeHtml(pincode)}</div>
            </div>
            <span class="ship-qty-badge${isMulti ? " is-multi" : ""}">Total Qty: ${totalQty}</span>
          </div>

          ${isMulti ? `
            <div class="ship-multi-warning">
              <strong>Multiple quantity (${totalQty} items):</strong> Please weigh and measure the combined packed box, re-enter final dimensions below, and confirm before shipping.
            </div>
          ` : (!cardHasDims ? `
            <div class="ship-multi-warning">
              <strong>Package dimensions not entered:</strong> Weight and box dimensions were not set on this product. Please enter dimensions below to ship.
            </div>
          ` : "")}

          <div class="ship-dims-grid">
            <div class="om-field">
              <label>Weight (kg) *</label>
              <input type="number" class="ship-weight" min="0.05" max="100" step="0.01" value="${escapeHtml(mustEnterFresh ? "" : dims.weight)}" placeholder="e.g. ${escapeHtml(dims.weight)}" required />
            </div>
            <div class="om-field">
              <label>Length (cm) *</label>
              <input type="number" class="ship-length" min="1" max="300" step="0.1" value="${escapeHtml(mustEnterFresh ? "" : dims.length)}" placeholder="e.g. ${escapeHtml(dims.length)}" required />
            </div>
            <div class="om-field">
              <label>Breadth (cm) *</label>
              <input type="number" class="ship-breadth" min="1" max="300" step="0.1" value="${escapeHtml(mustEnterFresh ? "" : dims.breadth)}" placeholder="e.g. ${escapeHtml(dims.breadth)}" required />
            </div>
            <div class="om-field">
              <label>Height (cm) *</label>
              <input type="number" class="ship-height" min="1" max="300" step="0.1" value="${escapeHtml(mustEnterFresh ? "" : dims.height)}" placeholder="e.g. ${escapeHtml(dims.height)}" required />
            </div>
          </div>

          ${isMulti ? `
            <label class="om-checkbox-row">
              <input type="checkbox" class="ship-confirm-multi" />
              <span>I re-entered and confirmed final packed weight &amp; box dimensions for all ${totalQty} items</span>
            </label>
          ` : ""}
        </div>
      `;
    }).join("");
  }

  shipModal?.classList.remove("hidden");
}

bulkShipBtn?.addEventListener("click", () => {
  const checkedIds = [...document.querySelectorAll(".order-check:checked")].map(cb => cb.dataset.id);
  openShipModal(checkedIds);
});

closeShipModalBtn?.addEventListener("click", closeShipModal);
cancelShipModalBtn?.addEventListener("click", closeShipModal);
shipModal?.addEventListener("click", e => {
  if (e.target === shipModal) closeShipModal();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && shipModal && !shipModal.classList.contains("hidden")) {
    closeShipModal();
  }
});

shipFetchCouriersBtn?.addEventListener("click", async () => {
  const firstCard = shipOrdersContainer?.querySelector(".ship-order-item-card");
  if (!firstCard) return;
  const orderId = firstCard.dataset.shipOrderId;
  const weight = Number(firstCard.querySelector(".ship-weight")?.value || 0);
  const length = Number(firstCard.querySelector(".ship-length")?.value || 0);
  const breadth = Number(firstCard.querySelector(".ship-breadth")?.value || 0);
  const height = Number(firstCard.querySelector(".ship-height")?.value || 0);

  if (!weight || !length || !breadth || !height) {
    showShipModalError("Enter Weight, Length, Breadth, and Height before checking available couriers.");
    return;
  }

  showShipModalError("");
  shipFetchCouriersBtn.disabled = true;
  shipFetchCouriersBtn.textContent = "Loading...";
  if (shipCourierStatus) shipCourierStatus.textContent = "Fetching live Shiprocket courier rates...";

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
      throw new Error(data?.error || "Could not fetch serviceable couriers.");
    }

    const couriers = Array.isArray(data.couriers) ? data.couriers : [];
    if (shipCourierSelect) {
      shipCourierSelect.innerHTML = `<option value="">Auto-select Best / Recommended Courier</option>`;
      couriers.forEach(c => {
        const opt = document.createElement("option");
        opt.value = String(c.courierId);
        const rec = c.isRecommended ? " ★ Recommended" : "";
        const eta = c.days ? ` • ${c.days}d` : (c.etd ? ` • ETA ${c.etd}` : "");
        opt.textContent = `${c.name} — ₹${c.rate}${eta}${rec}`;
        shipCourierSelect.appendChild(opt);
      });
    }
    if (shipCourierStatus) {
      shipCourierStatus.textContent = couriers.length
        ? `Found ${couriers.length} serviceable courier option(s).`
        : "No serviceable couriers found for these dimensions/pincode.";
    }
  } catch (err) {
    showShipModalError(err?.message || "Failed to load couriers.");
    if (shipCourierStatus) shipCourierStatus.textContent = "";
  } finally {
    shipFetchCouriersBtn.disabled = false;
    shipFetchCouriersBtn.textContent = "Check Available Couriers";
  }
});

shipForm?.addEventListener("submit", async e => {
  e.preventDefault();
  showShipModalError("");

  const cards = [...(shipOrdersContainer?.querySelectorAll(".ship-order-item-card") || [])];
  if (!cards.length) return;

  const isSingle = cards.length === 1;
  const selectedCourierId = isSingle ? Number(shipCourierSelect?.value || 0) || undefined : undefined;
  const payloadOrders = [];

  for (const card of cards) {
    const orderId = card.dataset.shipOrderId;
    const totalQty = Number(card.dataset.totalQty || 1);
    const weight = Number(card.querySelector(".ship-weight")?.value || 0);
    const length = Number(card.querySelector(".ship-length")?.value || 0);
    const breadth = Number(card.querySelector(".ship-breadth")?.value || 0);
    const height = Number(card.querySelector(".ship-height")?.value || 0);
    const confirmMulti = card.querySelector(".ship-confirm-multi");

    if (
      !Number.isFinite(weight) || weight < 0.05 ||
      !Number.isFinite(length) || length < 1 ||
      !Number.isFinite(breadth) || breadth < 1 ||
      !Number.isFinite(height) || height < 1
    ) {
      return showShipModalError("All orders must have valid positive weight (kg) and box dimensions (L × B × H cm).");
    }

    if (totalQty > 1 && (!confirmMulti || !confirmMulti.checked)) {
      return showShipModalError(`Please confirm final packed weight & box dimensions for the multi-quantity order (${totalQty} items).`);
    }

    payloadOrders.push({
      orderId,
      weight,
      length,
      breadth,
      height,
      courierId: selectedCourierId,
      dimensionsConfirmed: totalQty <= 1 ? true : Boolean(confirmMulti?.checked)
    });
  }

  if (submitShipBtn) {
    submitShipBtn.disabled = true;
    submitShipBtn.textContent = "Shipping...";
  }

  try {
    const resp = await fetch("/api/shiprocket/orders/ship", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify(isSingle ? payloadOrders[0] : { orders: payloadOrders })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || (!data?.ok && !(data?.shippedCount > 0))) {
      throw new Error(data?.error || "Failed to ship selected order(s).");
    }

    const shippedCount = isSingle ? 1 : Number(data.shippedCount || 0);
    const failedCount = isSingle ? 0 : Number(data.failedCount || 0);
    const waSentCount = isSingle ? (data.whatsappAutoSent ? 1 : 0) : Number(data.whatsappSentCount || 0);

    let msg = isSingle
      ? `Order shipped! AWB: ${data.shiprocket?.awbCode || "Assigned"}${data.shiprocket?.courierName ? ` via ${data.shiprocket.courierName}` : ""}.`
      : `Shipped ${shippedCount} order(s)${failedCount ? `, ${failedCount} failed` : ""}.`;
    if (waSentCount > 0) {
      msg += ` Automatic WhatsApp tracking sent (${waSentCount}).`;
    }

    closeShipModal();
    await loadOrders();
    showShiprocketNotice(msg, failedCount > 0 ? "info" : "success");
  } catch (err) {
    showShipModalError(err?.message || "Could not complete shipment.");
  } finally {
    if (submitShipBtn) {
      submitShipBtn.disabled = false;
      submitShipBtn.textContent = isSingle ? "Ship Order Now" : `Ship ${cards.length} Orders Now`;
    }
  }
});

/* ============================================================================
   ADMIN "PLACE ORDER" MODAL (ON BEHALF OF CUSTOMER)
============================================================================ */

const openPlaceOrderBtn = document.getElementById("openPlaceOrderBtn");
const closePlaceOrderBtn = document.getElementById("closePlaceOrderBtn");
const cancelPlaceOrderBtn = document.getElementById("cancelPlaceOrderBtn");
const placeOrderModal = document.getElementById("placeOrderModal");
const placeOrderForm = document.getElementById("placeOrderForm");
const poItemsContainer = document.getElementById("poItemsContainer");
const poAddItemBtn = document.getElementById("poAddItemBtn");
const poShippingCharge = document.getElementById("poShippingCharge");
const poDiscountAmount = document.getElementById("poDiscountAmount");
const poFinalTotalDisplay = document.getElementById("poFinalTotalDisplay");
const poPaymentStatus = document.getElementById("poPaymentStatus");
const poPaymentMode = document.getElementById("poPaymentMode");
const poPartialWrap = document.getElementById("poPartialWrap");
const poPaidAmount = document.getElementById("poPaidAmount");
const poBalanceDisplay = document.getElementById("poBalanceDisplay");
const poSyncShiprocket = document.getElementById("poSyncShiprocket");
const poErrorMsg = document.getElementById("poErrorMsg");
const submitPlaceOrderBtn = document.getElementById("submitPlaceOrderBtn");

let cachedOrderPrefix = "IG";

async function loadOrderPrefix() {
  try {
    const snap = await getDoc(doc(db, "settings", "general"));
    if (snap.exists() && snap.data()?.orderPrefix) {
      cachedOrderPrefix = String(snap.data().orderPrefix).trim() || "IG";
    }
  } catch {
    // default IG
  }
}
loadOrderPrefix();

function getProductListSorted() {
  return Object.entries(productById)
    .map(([id, data]) => {
      const price = Number(data?.salePrice || data?.basePrice || data?.price || 0) || 0;
      const image = data?.image || (Array.isArray(data?.images) ? data.images[0] : "") || "";
      const normDims = normalizeDimsCandidate(data?.packageDimensions);
      return {
        id,
        name: String(data?.name || "Unnamed Product").trim(),
        price,
        image,
        categoryId: data?.categoryId || "",
        tags: Array.isArray(data?.tags) ? data.tags : [],
        packageDimensions: isCompletePackageDims(normDims) ? normDims : null
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function showPlaceOrderError(msg) {
  if (!poErrorMsg) return;
  if (!msg) {
    poErrorMsg.classList.add("hidden");
    poErrorMsg.textContent = "";
    return;
  }
  poErrorMsg.textContent = msg;
  poErrorMsg.classList.remove("hidden");
}

function computePlaceOrderTotals() {
  const rows = [...(poItemsContainer?.querySelectorAll(".om-item-row") || [])];
  let subtotal = 0;
  rows.forEach(row => {
    const price = Math.max(0, Number(row.querySelector(".po-item-price")?.value || 0) || 0);
    const qty = Math.max(1, Number(row.querySelector(".po-item-qty")?.value || 1) || 1);
    subtotal += price * qty;
  });

  const shipping = Math.max(0, Number(poShippingCharge?.value || 0) || 0);
  const discount = Math.max(0, Number(poDiscountAmount?.value || 0) || 0);
  const finalTotal = Math.max(0, Math.round((subtotal + shipping - discount) * 100) / 100);

  if (poFinalTotalDisplay) poFinalTotalDisplay.textContent = `₹${finalTotal}`;

  const status = poPaymentStatus?.value || "paid";
  if (poPartialWrap) {
    poPartialWrap.classList.toggle("hidden", status !== "partial");
  }

  let paid = 0;
  if (status === "paid") {
    paid = finalTotal;
  } else if (status === "partial") {
    paid = Math.max(0, Math.min(finalTotal, Number(poPaidAmount?.value || 0) || 0));
  } else {
    paid = 0;
  }

  const balance = Math.max(0, Math.round((finalTotal - paid) * 100) / 100);
  if (poBalanceDisplay) poBalanceDisplay.textContent = `₹${balance}`;

  return { subtotal, shipping, discount, finalTotal, paid, balance };
}

function addPlaceOrderItemRow() {
  if (!poItemsContainer) return;
  const products = getProductListSorted();
  const row = document.createElement("div");
  row.className = "om-item-row";

  const select = document.createElement("select");
  select.className = "po-item-product";
  const customOpt = document.createElement("option");
  customOpt.value = "";
  customOpt.textContent = "Custom Item / Select Product";
  select.appendChild(customOpt);

  products.forEach(p => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = `${p.name} (₹${p.price})`;
    select.appendChild(opt);
  });

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "po-item-name";
  nameInput.placeholder = "Item name *";
  nameInput.required = true;

  const priceInput = document.createElement("input");
  priceInput.type = "number";
  priceInput.className = "po-item-price";
  priceInput.placeholder = "Price ₹";
  priceInput.min = "1";
  priceInput.step = "1";
  priceInput.required = true;

  const qtyInput = document.createElement("input");
  qtyInput.type = "number";
  qtyInput.className = "po-item-qty";
  qtyInput.min = "1";
  qtyInput.step = "1";
  qtyInput.value = "1";
  qtyInput.required = true;

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "om-remove-item-btn";
  removeBtn.title = "Remove item";
  removeBtn.textContent = "×";

  select.addEventListener("change", () => {
    const picked = products.find(p => p.id === select.value);
    if (picked) {
      nameInput.value = picked.name;
      priceInput.value = String(picked.price || 1);
      row.dataset.image = picked.image || "";
      row.dataset.categoryId = picked.categoryId || "";
      row.dataset.tags = JSON.stringify(picked.tags || []);
      row.dataset.packageDimensions = picked.packageDimensions ? JSON.stringify(picked.packageDimensions) : "";
    } else {
      row.dataset.image = "";
      row.dataset.categoryId = "";
      row.dataset.tags = "[]";
      row.dataset.packageDimensions = "";
    }
    computePlaceOrderTotals();
  });

  priceInput.addEventListener("input", computePlaceOrderTotals);
  qtyInput.addEventListener("input", computePlaceOrderTotals);
  removeBtn.addEventListener("click", () => {
    if (poItemsContainer.querySelectorAll(".om-item-row").length <= 1) return;
    row.remove();
    computePlaceOrderTotals();
  });

  row.append(select, nameInput, priceInput, qtyInput, removeBtn);
  poItemsContainer.appendChild(row);
  computePlaceOrderTotals();
}

function openPlaceOrderModal() {
  if (!placeOrderModal) return;
  placeOrderForm?.reset();
  showPlaceOrderError("");
  if (poItemsContainer) {
    poItemsContainer.innerHTML = "";
    addPlaceOrderItemRow();
  }
  if (poPaymentStatus) poPaymentStatus.value = "paid";
  if (poSyncShiprocket) poSyncShiprocket.checked = true;
  computePlaceOrderTotals();
  placeOrderModal.classList.remove("hidden");
  document.getElementById("poCustomerName")?.focus();
}

function closePlaceOrderModal() {
  placeOrderModal?.classList.add("hidden");
}

openPlaceOrderBtn?.addEventListener("click", openPlaceOrderModal);
closePlaceOrderBtn?.addEventListener("click", closePlaceOrderModal);
cancelPlaceOrderBtn?.addEventListener("click", closePlaceOrderModal);
placeOrderModal?.addEventListener("click", e => {
  if (e.target === placeOrderModal) closePlaceOrderModal();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && placeOrderModal && !placeOrderModal.classList.contains("hidden")) {
    closePlaceOrderModal();
  }
});

poAddItemBtn?.addEventListener("click", addPlaceOrderItemRow);
poShippingCharge?.addEventListener("input", computePlaceOrderTotals);
poDiscountAmount?.addEventListener("input", computePlaceOrderTotals);
poPaymentStatus?.addEventListener("change", () => {
  if (poPaymentStatus.value === "unpaid" && poPaymentMode && poPaymentMode.value === "online") {
    poPaymentMode.value = "cod";
  }
  computePlaceOrderTotals();
});
poPaidAmount?.addEventListener("input", computePlaceOrderTotals);

placeOrderForm?.addEventListener("submit", async e => {
  e.preventDefault();
  showPlaceOrderError("");

  const customerName = (document.getElementById("poCustomerName")?.value || "").trim();
  const customerPhone = (document.getElementById("poCustomerPhone")?.value || "").replace(/\D/g, "");
  const customerEmail = (document.getElementById("poCustomerEmail")?.value || "").trim();
  const customerAddress = (document.getElementById("poCustomerAddress")?.value || "").trim();
  const customerCity = (document.getElementById("poCustomerCity")?.value || "").trim();
  const customerState = (document.getElementById("poCustomerState")?.value || "").trim();
  const customerPincode = (document.getElementById("poCustomerPincode")?.value || "").replace(/\D/g, "");
  const orderNotes = (document.getElementById("poOrderNotes")?.value || "").trim();

  if (!customerName) return showPlaceOrderError("Please enter the customer's full name.");
  if (customerPhone.length < 10) return showPlaceOrderError("Please enter a valid 10-digit customer phone number.");
  if (!/^\d{6}$/.test(customerPincode)) return showPlaceOrderError("Please enter a valid 6-digit delivery pincode.");
  if (!customerAddress || !customerCity || !customerState) {
    return showPlaceOrderError("Please fill in the customer's full address, city, and state.");
  }

  const rows = [...(poItemsContainer?.querySelectorAll(".om-item-row") || [])];
  const items = [];
  for (const row of rows) {
    const productId = row.querySelector(".po-item-product")?.value || "";
    const productName = (row.querySelector(".po-item-name")?.value || "").trim();
    const price = Number(row.querySelector(".po-item-price")?.value || 0);
    const quantity = Math.max(1, Math.round(Number(row.querySelector(".po-item-qty")?.value || 1) || 1));
    if (!productName || !Number.isFinite(price) || price <= 0) {
      return showPlaceOrderError("Each order item must have a name and a valid price greater than 0.");
    }
    let parsedTags = [];
    try {
      parsedTags = JSON.parse(row.dataset.tags || "[]");
    } catch {
      parsedTags = [];
    }
    let parsedDims = null;
    try {
      parsedDims = row.dataset.packageDimensions ? JSON.parse(row.dataset.packageDimensions) : null;
    } catch {
      parsedDims = null;
    }
    items.push({
      productId: productId || `custom-${items.length + 1}`,
      productName,
      productImage: row.dataset.image || "",
      categoryId: row.dataset.categoryId || "",
      tags: parsedTags,
      ...(parsedDims ? { packageDimensions: parsedDims } : {}),
      price,
      quantity
    });
  }

  if (!items.length) return showPlaceOrderError("Please add at least one product item.");

  const totals = computePlaceOrderTotals();
  if (totals.finalTotal <= 0) {
    return showPlaceOrderError("Final order total must be greater than ₹0.");
  }

  const paymentStatus = poPaymentStatus?.value || "paid";
  const paymentMode = poPaymentMode?.value || "online";
  let paidAmount = totals.finalTotal;

  if (paymentStatus === "unpaid") {
    paidAmount = 0;
  } else if (paymentStatus === "partial") {
    const entered = Number(poPaidAmount?.value);
    if (!Number.isFinite(entered) || entered <= 0 || entered >= totals.finalTotal) {
      return showPlaceOrderError(
        `For a partially paid order, enter a paid amount greater than ₹0 and less than ₹${totals.finalTotal}.`
      );
    }
    paidAmount = Math.round(entered * 100) / 100;
  }

  const balanceAmount = Math.max(0, Math.round((totals.finalTotal - paidAmount) * 100) / 100);
  const firstItem = items[0];
  const wantShiprocketSync = Boolean(shiprocketConfigured && poSyncShiprocket?.checked);

  if (submitPlaceOrderBtn) {
    submitPlaceOrderBtn.disabled = true;
    submitPlaceOrderBtn.textContent = "Placing Order...";
  }

  try {
    const resp = await fetch("/api/orders/create", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({
        orderPrefix: cachedOrderPrefix,
        source: "admin",
        orderStatus: "pending",
        productId: firstItem.productId,
        productName: firstItem.productName,
        productImage: firstItem.productImage,
        categoryId: firstItem.categoryId,
        tags: firstItem.tags,
        items,
        customer: {
          name: customerName,
          phone: customerPhone.slice(-10),
          email: customerEmail,
          address: customerAddress,
          city: customerCity,
          state: customerState,
          pincode: customerPincode
        },
        pricing: {
          subtotal: totals.subtotal,
          shipping: totals.shipping,
          discount: totals.discount,
          finalAmount: totals.finalTotal
        },
        finalAmount: totals.finalTotal,
        payment: {
          mode: paymentMode,
          status: paymentStatus,
          paidAmount,
          balanceAmount
        },
        notes: orderNotes,
        syncShiprocket: wantShiprocketSync
      })
    });

    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.id) {
      throw new Error(data?.error || "Failed to place order.");
    }

    let srSummary = "";
    // If Shiprocket sync was requested and the order wasn't already synced during createOrder (e.g., remote Worker not yet redeployed), trigger sync now
    if (wantShiprocketSync && !data.order?.shiprocket?.orderId) {
      try {
        const srResp = await fetch("/api/shiprocket/orders/sync", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest"
          },
          body: JSON.stringify({ orderId: data.id })
        });
        const srData = await srResp.json().catch(() => null);
        if (srResp.ok && srData?.ok) {
          srSummary = ` Synced to Shiprocket (#${srData.shiprocket?.orderId || srData.order?.shiprocket?.orderId || ""}).`;
        } else if (srData?.error) {
          srSummary = ` (Shiprocket: ${srData.error})`;
        }
      } catch {
        // non-fatal
      }
    } else if (data.order?.shiprocket?.orderId) {
      srSummary = ` Synced to Shiprocket (#${data.order.shiprocket.orderId}).`;
    }

    closePlaceOrderModal();
    activeRange = "today";
    syncRangeButtons();
    await loadOrders();
    showShiprocketNotice(
      `Order ${data.orderNumber} placed successfully for ${customerName}!${srSummary}`,
      "success"
    );
  } catch (err) {
    showPlaceOrderError(err?.message || "Could not place order. Please try again.");
  } finally {
    if (submitPlaceOrderBtn) {
      submitPlaceOrderBtn.disabled = false;
      submitPlaceOrderBtn.textContent = "Place Order";
    }
  }
});

(async function initOrdersPage() {
  try {
    await Promise.all([loadLookups(), checkShiprocketConfigured()]);
    await loadOrders();
  } catch (err) {
    console.error("Failed to initialize orders page:", err);
  }
})();