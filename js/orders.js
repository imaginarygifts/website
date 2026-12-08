import { db } from "./cloudflare-api.js";
import {
  collection,
  getDocs,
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
const PAGE_SIZE = 25;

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
    ["pending", "paid", "failed", "refund"]
      .forEach(v => {
        const label = v.charAt(0).toUpperCase() + v.slice(1);
        bulkValue.innerHTML += `<option value="${v}">${label}</option>`;
      });
  }

  if (bulkType.value === "paymentMode") {
    ["online", "cod", "whatsapp", "advance"]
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
    const rawValue = typeof raw === "object"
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
await loadLookups();
await loadOrders();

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
      </div>

      <div class="order-right">
        <div class="status ${escapeHtml(status)}">${escapeHtml(status)}</div>
        <div class="payment ${escapeHtml(paymentMode)}">${escapeHtml(paymentMode)}</div>
        <div class="payment-status ${escapeHtml(paymentStatus)}">${escapeHtml(paymentStatus)}</div>
        <div class="order-price">₹${getOrderTotal(o)}</div>
      </div>
    `;

    const checkbox = card.querySelector(".order-check");
    checkbox.addEventListener("click", e => e.stopPropagation());
    checkbox.addEventListener("change", toggleWhatsappBtn);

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
  } else {
    whatsappBtn.classList.add("hidden");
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

    let message = "";

    if (type === "payment") {
      message =
`Hello ${name} 👋

Your payment for order ${orderId} from *Imaginary Gifts* is pending.

Amount: ₹${amount}

Product:
https://imaginarygifts.shopcom.in/product.html?id=${order.productId}

Please complete the payment.

Thank you.`;
    }

    if (type === "status") {
      message =
`Hello ${name} 👋

Your order ${orderId} from *Imaginary Gifts* is currently *${getOrderStatus(order)}*.

We will update you once its Ready.

Product:
https://imaginarygifts.shopcom.in/product.html?id=${order.productId}

Thank you for shopping with us.`;
    }

    if (type === "confirm") {
      message =
`Hello ${name} 👋

Your order ${orderId} from *Imaginary Gifts* has been confirmed.

Product:
https://imaginarygifts.shopcom.in/product.html?id=${order.productId}

We will start preparing your order shortly.

Thank you for choosing us.`;
    }

    if (type === "paymentStatus") {
      message =
`Hello ${name} 👋

Payment status for order ${orderId} from *Imaginary Gifts*:

Status: *${getPaymentStatus(order)}*

Amount: ₹${amount}

Product:
https://imaginarygifts.shopcom.in/product.html?id=${order.productId}

Thank you.`;
    }

    if (type === "custom") {
      message = prompt("Enter message");
      if (!message) return;
    }

    const url = `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`;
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