import {
  db,
  storage,
  collection,
  getDocs,
  ref,
  listAll,
  listAllRecursive,
  getMetadata,
  deleteObject,
  getDownloadURL
} from "./cloudflare-api.js";

/* ================= DOM ================= */
const statsBox = document.getElementById("stats");
const cleanupList = document.getElementById("cleanupList");
const revenueChartBox = document.getElementById("revenueChartBox");
const weekRevenueTotal = document.getElementById("weekRevenueTotal");
const weekOrderCount = document.getElementById("weekOrderCount");
const chartHoverReadout = document.getElementById("chartHoverReadout");
const recentOrdersBody = document.getElementById("recentOrdersBody");
const topProductsList = document.getElementById("topProductsList");
const customerSignalsList = document.getElementById("customerSignalsList");
const dashboardDateSubtitle = document.getElementById("dashboardDateSubtitle");

let cleanupFiles = [];
let allSelected = false;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatINR(value) {
  const num = Math.round(Number(value) || 0);
  return "₹" + num.toLocaleString("en-IN");
}

function normalizeTimestamp(ts) {
  if (!ts) return 0;
  if (typeof ts?.toMillis === "function") return ts.toMillis();
  if (typeof ts?.toDate === "function") {
    const ms = ts.toDate().getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof ts === "object" && typeof ts.seconds === "number") {
    return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  }
  if (typeof ts === "number" && ts < 1000000000000) return ts * 1000;
  if (typeof ts === "number") return ts;
  if (typeof ts === "string") {
    const trimmed = ts.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return num < 1000000000000 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function getOrderAmount(o) {
  return (
    Number(o.finalAmount ?? o.pricing?.finalAmount ?? o.price ?? 0) || 0
  );
}

function getCreatedAt(o) {
  return normalizeTimestamp(o.createdAt || o.created_at || o.date);
}

function formatRelativeTime(ms) {
  if (!ms) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function getStatusDotClass(status) {
  const s = String(status || "pending").toLowerCase();
  if (s === "delivered" || s === "completed" || s === "paid") return "emerald";
  if (s === "shipped" || s === "processing" || s === "confirmed") return "sky";
  if (s === "cancelled" || s === "canceled" || s === "failed") return "rose";
  return "amber";
}

/* ================= LOAD DASHBOARD ================= */
async function loadDashboard() {
  if (dashboardDateSubtitle) {
    dashboardDateSubtitle.textContent = new Date().toLocaleDateString("en-IN", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  }

  const [productsSnap, catsSnap, ordersSnap, analyticsSnap, sessionsSnap] =
    await Promise.all([
      getDocs(collection(db, "products")).catch(() => ({ size: 0, docs: [] })),
      getDocs(collection(db, "categories")).catch(() => ({ size: 0, docs: [] })),
      getDocs(collection(db, "orders")).catch(() => ({ size: 0, docs: [] })),
      getDocs(collection(db, "productAnalytics")).catch(() => ({ size: 0, docs: [] })),
      getDocs(collection(db, "customerSessions")).catch(() => ({ size: 0, docs: [] }))
    ]);

  const products = (productsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const orders = (ordersSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const analyticsRows = (analyticsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const sessions = (sessionsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));

  /* ---- ORDER METRICS ---- */
  let pendingOrders = 0;
  let todayOrders = 0;
  let todaySale = 0;
  let totalBalance = 0;
  let totalRevenue = 0;

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayTs = todayStart.getTime();

  // Build 7-day buckets
  const dayBuckets = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(todayTs - i * 86400000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    dayBuckets.push({
      key,
      label: d.toLocaleDateString("en-IN", { weekday: "short" }),
      fullDate: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      revenue: 0,
      orders: 0
    });
  }
  const bucketMap = new Map(dayBuckets.map((b) => [b.key, b]));

  orders.forEach((o) => {
    const createdAt = getCreatedAt(o);
    const amount = getOrderAmount(o);
    totalRevenue += amount;

    if (String(o.orderStatus || "pending").trim().toLowerCase() === "pending") {
      pendingOrders++;
    }

    if (createdAt >= todayTs) {
      todayOrders++;
      todaySale += amount;
    }

    const paid =
      Number(o.payment?.paidAmount || 0) ||
      (o.payment?.status === "paid" ? amount : 0);
    totalBalance += Math.max(amount - paid, 0);

    if (createdAt > 0) {
      const d = new Date(createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const bucket = bucketMap.get(key);
      if (bucket) {
        bucket.revenue += amount;
        bucket.orders += 1;
      }
    }
  });

  /* ---- CUSTOMER & PUSH SIGNALS ---- */
  let abandonedCount = 0;
  let abandonedValue = 0;
  let engaged5MinCount = 0;
  let pushSubscribers = 0;

  sessions.forEach((s) => {
    const cartItems = Array.isArray(s.cartItems) ? s.cartItems : [];
    const hasCart = cartItems.length > 0;
    const isAbandoned = Boolean(s.abandonedCart) || (hasCart && Number(s.ordersCount || 0) === 0);
    if (isAbandoned) {
      abandonedCount++;
      abandonedValue += Number(s.cartValue || 0) || 0;
    }
    if (Number(s.totalTimeSec || 0) >= 300) {
      engaged5MinCount++;
    }
    if (s.pushEnabled || s.pushPermission === "granted") {
      pushSubscribers++;
    }
  });

  const uniqueBuyers = new Set(
    orders
      .map((o) => String(o.customer?.phone || o.customer?.name || o.id || "").trim().toLowerCase())
      .filter(Boolean)
  ).size;

  /* ---- RENDER KPI STRIP ---- */
  if (statsBox) {
    statsBox.innerHTML = `
      <a class="kpi-card" href="orders.html?range=today&paymentStatus=paid">
        <div class="kpi-head">
          <span class="kpi-label">Today's Sales</span>
        </div>
        <div class="kpi-value emerald">${formatINR(todaySale)}</div>
        <div class="kpi-meta">${todayOrders} order${todayOrders === 1 ? "" : "s"} today · ${formatINR(totalRevenue)} total</div>
      </a>

      <a class="kpi-card" href="orders.html?status=pending">
        <div class="kpi-head">
          <span class="kpi-label">Pending Orders</span>
        </div>
        <div class="kpi-value ${pendingOrders > 0 ? "amber" : ""}">${pendingOrders}</div>
        <div class="kpi-meta">${orders.length} total store orders</div>
      </a>

      <a class="kpi-card" href="orders.html?balance=due">
        <div class="kpi-head">
          <span class="kpi-label">Balance Due</span>
        </div>
        <div class="kpi-value ${totalBalance > 0 ? "rose" : ""}">${formatINR(totalBalance)}</div>
        <div class="kpi-meta">Unpaid receivable across orders</div>
      </a>

      <a class="kpi-card" href="products.html">
        <div class="kpi-head">
          <span class="kpi-label">Catalog</span>
        </div>
        <div class="kpi-value">${products.length}</div>
        <div class="kpi-meta">${catsSnap.size || 0} categories live</div>
      </a>

      <a class="kpi-card" href="customers.html?segment=abandoned">
        <div class="kpi-head">
          <span class="kpi-label">Abandoned Carts</span>
        </div>
        <div class="kpi-value ${abandonedCount > 0 ? "amber" : ""}">${abandonedCount}</div>
        <div class="kpi-meta">${formatINR(abandonedValue)} potential recovery</div>
      </a>

      <a class="kpi-card" href="notifications.html">
        <div class="kpi-head">
          <span class="kpi-label">Push Subscribers</span>
        </div>
        <div class="kpi-value sky">${pushSubscribers}</div>
        <div class="kpi-meta">${engaged5MinCount} visited 5+ min</div>
      </a>
    `;
  }

  /* ---- RENDER 7-DAY REVENUE SVG CHART ---- */
  renderRevenueChart(dayBuckets);

  /* ---- RENDER RECENT ORDERS ---- */
  renderRecentOrders(orders);

  /* ---- RENDER TOP CLICKED PRODUCTS ---- */
  renderTopProducts(products, analyticsRows);

  /* ---- RENDER CUSTOMER SIGNALS ---- */
  if (customerSignalsList) {
    customerSignalsList.innerHTML = `
      <a class="signal-row" href="customers.html?segment=abandoned">
        <div class="signal-left">
          <span class="signal-title">Abandoned Cart Shoppers</span>
          <span class="signal-sub">Added products to cart and left · ${formatINR(abandonedValue)}</span>
        </div>
        <span class="signal-right" style="color: var(--accent-amber)">${abandonedCount}</span>
      </a>
      <a class="signal-row" href="customers.html?segment=engaged">
        <div class="signal-left">
          <span class="signal-title">5+ Min Engaged Visitors</span>
          <span class="signal-sub">High-interest visitors browsing over 5 minutes</span>
        </div>
        <span class="signal-right" style="color: var(--accent-sky)">${engaged5MinCount}</span>
      </a>
      <a class="signal-row" href="customers.html?segment=buyers">
        <div class="signal-left">
          <span class="signal-title">Verified Buyers</span>
          <span class="signal-sub">Customers who completed at least one order</span>
        </div>
        <span class="signal-right" style="color: var(--accent-emerald)">${uniqueBuyers}</span>
      </a>
      <a class="signal-row" href="notifications.html">
        <div class="signal-left">
          <span class="signal-title">Web Push Opt-Ins</span>
          <span class="signal-sub">Ready to receive instant browser notifications</span>
        </div>
        <span class="signal-right">${pushSubscribers}</span>
      </a>
    `;
  }
}

function renderRevenueChart(dayBuckets) {
  if (!revenueChartBox) return;

  const total7dRev = dayBuckets.reduce((sum, b) => sum + b.revenue, 0);
  const total7dOrders = dayBuckets.reduce((sum, b) => sum + b.orders, 0);

  if (weekRevenueTotal) weekRevenueTotal.textContent = formatINR(total7dRev);
  if (weekOrderCount) {
    weekOrderCount.textContent = `${total7dOrders} order${total7dOrders === 1 ? "" : "s"} in 7d`;
  }

  const maxRev = Math.max(...dayBuckets.map((b) => b.revenue), 100);
  const width = 640;
  const height = 210;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 30;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const slotW = chartW / dayBuckets.length;
  const barW = Math.min(44, slotW * 0.56);

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = padTop + chartH * (1 - ratio);
      const val = Math.round(maxRev * ratio);
      const label = val >= 1000 ? `₹${(val / 1000).toFixed(1)}k` : `₹${val}`;
      return `
        <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" class="chart-grid-line" />
        <text x="${padLeft - 8}" y="${y + 4}" text-anchor="end" class="chart-axis-text">${escapeHtml(label)}</text>
      `;
    })
    .join("");

  const bars = dayBuckets
    .map((b, idx) => {
      const h = b.revenue > 0 ? Math.max(4, (b.revenue / maxRev) * chartH) : 2;
      const x = padLeft + idx * slotW + (slotW - barW) / 2;
      const y = padTop + chartH - h;
      const labelX = padLeft + idx * slotW + slotW / 2;
      return `
        <g data-day-index="${idx}">
          <rect
            class="chart-bar"
            x="${x.toFixed(1)}"
            y="${y.toFixed(1)}"
            width="${barW.toFixed(1)}"
            height="${h.toFixed(1)}"
            rx="4"
            data-label="${escapeHtml(b.fullDate)}"
            data-rev="${escapeHtml(formatINR(b.revenue))}"
            data-orders="${b.orders}"
          />
          <text x="${labelX.toFixed(1)}" y="${height - 8}" text-anchor="middle" class="chart-axis-text">${escapeHtml(b.label)}</text>
        </g>
      `;
    })
    .join("");

  revenueChartBox.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="7 day revenue bar chart">
      ${gridLines}
      ${bars}
    </svg>
  `;

  revenueChartBox.querySelectorAll(".chart-bar").forEach((bar) => {
    const show = () => {
      if (chartHoverReadout) {
        const ordersCount = Number(bar.dataset.orders || 0);
        chartHoverReadout.textContent = `${bar.dataset.label}: ${bar.dataset.rev} (${ordersCount} order${ordersCount === 1 ? "" : "s"})`;
      }
    };
    bar.addEventListener("mouseenter", show);
    bar.addEventListener("click", show);
  });
}

function renderRecentOrders(orders) {
  if (!recentOrdersBody) return;

  const sorted = [...orders]
    .sort((a, b) => getCreatedAt(b) - getCreatedAt(a))
    .slice(0, 7);

  if (!sorted.length) {
    recentOrdersBody.innerHTML = `<tr><td colspan="4" class="empty-state">No orders yet.</td></tr>`;
    return;
  }

  recentOrdersBody.innerHTML = sorted
    .map((o) => {
      const orderNum = o.orderNumber || o.id.slice(0, 8);
      const custName = o.customer?.name || "Customer";
      const custPhone = o.customer?.phone || "";
      const status = String(o.orderStatus || "pending");
      const dotClass = getStatusDotClass(status);
      const amount = formatINR(getOrderAmount(o));
      const when = formatRelativeTime(getCreatedAt(o));

      return `
        <tr class="clickable-row" data-order-id="${escapeHtml(o.id)}">
          <td>
            <div class="entity-name mono">#${escapeHtml(orderNum)}</div>
            <div class="entity-meta">${escapeHtml(when)}</div>
          </td>
          <td>
            <div class="entity-name">${escapeHtml(custName)}</div>
            <div class="entity-meta mono">${escapeHtml(custPhone || "—")}</div>
          </td>
          <td>
            <span class="status-text">
              <span class="status-dot ${dotClass}"></span>
              ${escapeHtml(status.charAt(0).toUpperCase() + status.slice(1))}
            </span>
          </td>
          <td class="num-col">${escapeHtml(amount)}</td>
        </tr>
      `;
    })
    .join("");

  recentOrdersBody.querySelectorAll("tr[data-order-id]").forEach((row) => {
    row.addEventListener("click", () => {
      window.location.href = "order-view.html?id=" + encodeURIComponent(row.dataset.orderId);
    });
  });
}

function renderTopProducts(products, analyticsRows) {
  if (!topProductsList) return;

  const statsMap = new Map(analyticsRows.map((a) => [a.id, a]));
  const ranked = products
    .map((p) => {
      const st = statsMap.get(p.id) || {};
      return {
        id: p.id,
        name: p.name || "Untitled Product",
        image: Array.isArray(p.images) ? p.images[0] || "" : p.image || "",
        clicks: Number(st.clicks || 0) || 0,
        buys: Number(st.buys || 0) || 0,
        shares: Number(st.shares || 0) || 0
      };
    })
    .sort((a, b) => b.clicks - a.clicks || b.buys - a.buys)
    .slice(0, 5);

  if (!ranked.length) {
    topProductsList.innerHTML = `<div class="empty-state">No products found yet.</div>`;
    return;
  }

  const maxClicks = Math.max(ranked[0]?.clicks || 0, 1);

  topProductsList.innerHTML = `
    <div class="signal-list">
      ${ranked
        .map((item, idx) => {
          const pct = Math.max(4, Math.round((item.clicks / maxClicks) * 100));
          const thumbHtml = item.image
            ? `<img class="entity-thumb" src="${escapeHtml(item.image)}" alt="" loading="lazy">`
            : `<div class="entity-thumb"></div>`;
          return `
            <a class="signal-row" href="edit-product.html?id=${encodeURIComponent(item.id)}">
              <div class="entity-cell" style="min-width: 0; flex: 1;">
                <span class="rank-num ${idx < 3 ? "top" : ""}" style="width: 24px;">#${idx + 1}</span>
                ${thumbHtml}
                <div class="entity-info">
                  <span class="entity-name">${escapeHtml(item.name)}</span>
                  <span class="entity-meta">${item.clicks} clicks · ${item.buys} bought · ${item.shares} shares</span>
                  <div class="bar-track"><div class="bar-fill" style="width:${item.clicks > 0 ? pct : 0}%"></div></div>
                </div>
              </div>
              <span class="signal-right">${item.clicks}</span>
            </a>
          `;
        })
        .join("")}
    </div>
  `;
}

/* ================= STORAGE CLEANUP ================= */

function formatStorageBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 KB";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function setCleanupStatus(message, type = "info") {
  const statusEl = document.getElementById("cleanupStatus");
  if (!statusEl) return;
  if (!message) {
    statusEl.classList.add("hidden");
    statusEl.textContent = "";
    return;
  }
  statusEl.textContent = message;
  statusEl.className = `cleanup-status${type === "error" ? " is-error" : type === "success" ? " is-success" : ""}`;
}

function updateCleanupStats() {
  const statsEl = document.getElementById("cleanupStats");
  if (!statsEl) return;
  const totalBytes = cleanupFiles.reduce((sum, f) => sum + Number(f.size || 0), 0);
  const olderCount = cleanupFiles.filter((f) => f.ageDays > 7).length;
  statsEl.textContent = `${cleanupFiles.length} file${cleanupFiles.length === 1 ? "" : "s"} · ${formatStorageBytes(totalBytes)} used · ${olderCount} older than 7 days`;
}

async function loadCustomImages() {
  if (!cleanupList) return;
  allSelected = false;
  const selectAllBtn = document.getElementById("selectAllBtn");
  if (selectAllBtn) selectAllBtn.innerText = "Select All";

  cleanupList.innerHTML = `<div class="cleanup-empty">Loading stored customer uploads...</div>`;
  try {
    const folderRef = ref(storage, "custom-images/");
    const items = await listAllRecursive(folderRef);
    cleanupFiles = [];
    for (const item of items) {
      if (item.name === ".keep") continue;
      const url = await getDownloadURL(item);
      const createdMs = normalizeTimestamp(item.timeCreated);
      const ageDays = createdMs > 0
        ? Math.max(0, Math.floor((Date.now() - createdMs) / (1000 * 60 * 60 * 24)))
        : 0;
      cleanupFiles.push({
        ref: item,
        url,
        ageDays,
        size: Number(item.size || 0),
        name: item.name || item.fullPath || ""
      });
    }
    cleanupFiles.sort((a, b) => b.ageDays - a.ageDays);
    updateCleanupStats();
    renderCleanupList();
  } catch (err) {
    console.error("Load images error:", err);
    cleanupList.innerHTML = `<div class="cleanup-empty">Failed to load files: ${escapeHtml(err?.message || "Unknown error")}</div>`;
    setCleanupStatus(err?.message || "Could not load storage files.", "error");
  }
}

window.refreshCleanupImages = function () {
  setCleanupStatus("");
  loadCustomImages();
};

function renderCleanupList() {
  if (!cleanupList) return;
  cleanupList.innerHTML = "";

  if (!cleanupFiles.length) {
    cleanupList.innerHTML = `<div class="cleanup-empty">No customer uploaded files found. Storage is clean!</div>`;
    return;
  }

  cleanupFiles.forEach((f) => {
    const card = document.createElement("div");
    card.className = "cleanup-card";
    const path = f.ref.fullPath || f.ref.path || "";
    const ageLabel = f.ageDays === 0 ? "Today" : `${f.ageDays} day${f.ageDays === 1 ? "" : "s"} old`;
    card.innerHTML = `
      <input type="checkbox" class="cleanup-check" data-path="${escapeHtml(path)}">
      <a href="${escapeHtml(f.url)}" target="_blank" rel="noopener">
        <img src="${escapeHtml(f.url)}" alt="${escapeHtml(f.name)}" loading="lazy">
      </a>
      <small>${escapeHtml(ageLabel)} · ${escapeHtml(formatStorageBytes(f.size))}</small>
    `;
    cleanupList.appendChild(card);
  });
}

window.deleteSelectedImages = async function () {
  const checks = Array.from(document.querySelectorAll(".cleanup-check:checked"));
  if (!checks.length) {
    setCleanupStatus("Select one or more files first.", "info");
    return;
  }

  const btn = document.getElementById("deleteSelectedBtn");
  if (btn) btn.disabled = true;
  setCleanupStatus(`Deleting ${checks.length} selected file(s)...`, "info");

  let deleted = 0;
  let failed = 0;
  try {
    for (const c of checks) {
      const targetPath = c.dataset.path;
      if (!targetPath) continue;
      try {
        await deleteObject(ref(storage, targetPath));
        deleted++;
      } catch (err) {
        console.error("Delete cleanup file error:", targetPath, err);
        failed++;
      }
    }
    if (failed > 0) {
      setCleanupStatus(`Deleted ${deleted} file(s), ${failed} failed.`, "error");
    } else {
      setCleanupStatus(`Deleted ${deleted} file${deleted === 1 ? "" : "s"} successfully.`, "success");
    }
  } finally {
    if (btn) btn.disabled = false;
    await loadCustomImages();
  }
};

window.deleteOlderThan7Days = async function () {
  const oldFiles = cleanupFiles.filter((f) => f.ageDays > 7);
  if (!oldFiles.length) {
    setCleanupStatus("No files older than 7 days found.", "info");
    return;
  }

  const btn = document.getElementById("deleteOldBtn");
  if (btn) btn.disabled = true;
  setCleanupStatus(`Deleting ${oldFiles.length} file(s) older than 7 days...`, "info");

  let deleted = 0;
  let failed = 0;
  try {
    for (const f of oldFiles) {
      try {
        await deleteObject(f.ref);
        deleted++;
      } catch (err) {
        console.error("Delete old file error:", f.ref?.fullPath, err);
        failed++;
      }
    }
    if (failed > 0) {
      setCleanupStatus(`Deleted ${deleted} old file(s), ${failed} failed.`, "error");
    } else {
      setCleanupStatus(`Cleaned up ${deleted} file${deleted === 1 ? "" : "s"} older than 7 days.`, "success");
    }
  } finally {
    if (btn) btn.disabled = false;
    await loadCustomImages();
  }
};

window.toggleSelectAll = function () {
  const checks = document.querySelectorAll(".cleanup-check");
  allSelected = !allSelected;
  checks.forEach((c) => (c.checked = allSelected));
  const btn = document.getElementById("selectAllBtn");
  if (btn) btn.innerText = allSelected ? "Deselect All" : "Select All";
};

window.goOrders = function () {
  location.href = "orders.html";
};

document.addEventListener("DOMContentLoaded", () => {
  if (statsBox) {
    loadDashboard().catch((err) => {
      console.error("Dashboard load error:", err);
    });
  }
  if (cleanupList) {
    loadCustomImages();
  }
});
