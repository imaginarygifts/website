import { db, collection, getDocs } from "./cloudflare-api.js";

const kpiBox = document.getElementById("analyticsKpis");
const tableBody = document.getElementById("analyticsTableBody");
const noticeBox = document.getElementById("analyticsNotice");
const searchInput = document.getElementById("analyticsSearch");
const categorySelect = document.getElementById("analyticsCategory");
const metricTabs = document.getElementById("metricTabs");
const refreshBtn = document.getElementById("refreshAnalyticsBtn");

let mergedRows = [];
let activeMetric = "clicks";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSec === 0) return "0s";
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function showNotice(message) {
  if (!noticeBox) return;
  if (!message) {
    noticeBox.classList.add("hidden");
    noticeBox.textContent = "";
    return;
  }
  noticeBox.textContent = message;
  noticeBox.classList.remove("hidden");
}

function aggregateOrderBuys(orders) {
  const byId = new Map();
  const byName = new Map();

  for (const o of orders) {
    const status = String(o.orderStatus || "").toLowerCase();
    if (status === "cancelled" || status === "canceled") continue;

    const items = Array.isArray(o.items) && o.items.length
      ? o.items
      : o.productId || o.productName
        ? [{ productId: o.productId, name: o.productName, quantity: o.quantity || 1 }]
        : [];

    for (const item of items) {
      const qty = Math.max(1, Number(item.quantity || item.qty || 1) || 1);
      const pid = String(item.productId || item.id || "").trim();
      const pname = String(item.name || item.productName || "").trim().toLowerCase();

      if (pid) {
        byId.set(pid, (byId.get(pid) || 0) + qty);
      } else if (pname) {
        byName.set(pname, (byName.get(pname) || 0) + qty);
      }
    }
  }

  return { byId, byName };
}

async function loadAnalytics() {
  showNotice("");
  if (tableBody) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">Loading analytics...</td></tr>`;
  }

  let analyticsFetchError = false;

  const [productsSnap, catsSnap, ordersSnap, analyticsSnap] = await Promise.all([
    getDocs(collection(db, "products")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "categories")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "orders")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "productAnalytics")).catch(() => {
      analyticsFetchError = true;
      return { docs: [] };
    })
  ]);

  if (analyticsFetchError) {
    showNotice(
      "Live click/time/share collection is not active on the remote Worker yet. Showing historical purchase counts from orders — redeploy src/worker.js to Cloudflare to enable real-time click, share, and visit-time tracking."
    );
  }

  const catMap = new Map();
  (catsSnap.docs || []).forEach((d) => {
    const data = d.data() || {};
    const name = data.name || data.title || d.id;
    catMap.set(d.id, name);
    catMap.set(String(name).toLowerCase(), name);
  });

  if (categorySelect) {
    const current = categorySelect.value;
    const uniqueCats = [...new Set([...catMap.values()])].sort((a, b) => a.localeCompare(b));
    categorySelect.innerHTML =
      `<option value="">All Categories</option>` +
      uniqueCats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    categorySelect.value = current;
  }

  const orders = (ordersSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const { byId: orderBuysById, byName: orderBuysByName } = aggregateOrderBuys(orders);

  const analyticsMap = new Map();
  (analyticsSnap.docs || []).forEach((d) => {
    analyticsMap.set(d.id, d.data() || {});
  });

  mergedRows = (productsSnap.docs || []).map((d) => {
    const p = d.data() || {};
    const stats = analyticsMap.get(d.id) || {};
    const name = String(p.name || p.title || "Untitled Product");
    const rawCat = p.categoryName || catMap.get(p.categoryId) || catMap.get(String(p.category || "").toLowerCase()) || p.category || "Uncategorized";
    const image = Array.isArray(p.images) ? p.images[0] || "" : p.image || "";

    const clicks = Number(stats.clicks || 0) || 0;
    const analyticsBuys = Number(stats.buys || 0) || 0;
    const orderBuys = orderBuysById.get(d.id) || orderBuysByName.get(name.toLowerCase()) || 0;
    const buys = Math.max(analyticsBuys, orderBuys);
    const totalTimeMs = Number(stats.totalTimeMs || 0) || 0;
    const shares = Number(stats.shares || 0) || 0;
    const conversion = clicks > 0 ? Math.min(100, (buys / clicks) * 100) : 0;

    return {
      id: d.id,
      name,
      category: String(rawCat),
      image,
      price: Number(p.salePrice ?? p.price ?? 0) || 0,
      clicks,
      buys,
      totalTimeMs,
      shares,
      conversion
    };
  });

  renderKpis();
  renderTable();
}

function renderKpis() {
  if (!kpiBox) return;
  const totalClicks = mergedRows.reduce((s, r) => s + r.clicks, 0);
  const totalBuys = mergedRows.reduce((s, r) => s + r.buys, 0);
  const totalTimeMs = mergedRows.reduce((s, r) => s + r.totalTimeMs, 0);
  const totalShares = mergedRows.reduce((s, r) => s + r.shares, 0);
  const avgConv = totalClicks > 0 ? ((totalBuys / totalClicks) * 100).toFixed(1) + "%" : "0.0%";

  kpiBox.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Total Product Clicks</span>
      <span class="kpi-value sky">${totalClicks.toLocaleString("en-IN")}</span>
      <span class="kpi-meta">Ranks Shop page automatically</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total Units Bought</span>
      <span class="kpi-value emerald">${totalBuys.toLocaleString("en-IN")}</span>
      <span class="kpi-meta">Avg click-to-buy: ${avgConv}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total Visit Time</span>
      <span class="kpi-value">${formatDuration(totalTimeMs)}</span>
      <span class="kpi-meta">Active time on product pages</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total Product Shares</span>
      <span class="kpi-value amber">${totalShares.toLocaleString("en-IN")}</span>
      <span class="kpi-meta">Across ${mergedRows.length} catalog products</span>
    </div>
  `;
}

function getMetricValue(row, metric) {
  switch (metric) {
    case "buys":
      return row.buys;
    case "time":
      return row.totalTimeMs;
    case "shares":
      return row.shares;
    default:
      return row.clicks;
  }
}

function renderTable() {
  if (!tableBody) return;

  const query = String(searchInput?.value || "").trim().toLowerCase();
  const catFilter = String(categorySelect?.value || "").trim().toLowerCase();

  const filtered = mergedRows.filter((row) => {
    if (query && !row.name.toLowerCase().includes(query) && !row.category.toLowerCase().includes(query)) {
      return false;
    }
    if (catFilter && row.category.toLowerCase() !== catFilter) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const diff = getMetricValue(b, activeMetric) - getMetricValue(a, activeMetric);
    if (diff !== 0) return diff;
    return b.clicks - a.clicks || b.buys - a.buys;
  });

  if (!filtered.length) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No products match your filter.</td></tr>`;
    return;
  }

  const maxVal = Math.max(getMetricValue(filtered[0], activeMetric), 1);
  const barClass =
    activeMetric === "clicks" ? "sky" : activeMetric === "shares" ? "amber" : "";

  tableBody.innerHTML = filtered
    .map((row, index) => {
      const currentMetricVal = getMetricValue(row, activeMetric);
      const pct = currentMetricVal > 0 ? Math.max(4, Math.round((currentMetricVal / maxVal) * 100)) : 0;
      const thumbHtml = row.image
        ? `<img class="entity-thumb" src="${escapeHtml(row.image)}" alt="" loading="lazy">`
        : `<div class="entity-thumb"></div>`;

      return `
        <tr>
          <td class="rank-num ${index < 3 ? "top" : ""}">#${index + 1}</td>
          <td>
            <div class="entity-cell">
              ${thumbHtml}
              <div class="entity-info">
                <span class="entity-name">${escapeHtml(row.name)}</span>
                <span class="entity-meta">${escapeHtml(row.category)}${row.price > 0 ? " · ₹" + Math.round(row.price).toLocaleString("en-IN") : ""}</span>
                <div class="bar-track"><div class="bar-fill ${barClass}" style="width:${pct}%"></div></div>
              </div>
            </div>
          </td>
          <td class="num-col">${row.clicks.toLocaleString("en-IN")}</td>
          <td class="num-col">${row.buys.toLocaleString("en-IN")}</td>
          <td class="num-col">${escapeHtml(formatDuration(row.totalTimeMs))}</td>
          <td class="num-col">${row.shares.toLocaleString("en-IN")}</td>
          <td class="num-col">${row.conversion.toFixed(1)}%</td>
          <td class="num-col">
            <a class="btn btn-sm" href="../product.html?id=${encodeURIComponent(row.id)}" target="_blank" rel="noopener">View</a>
            <a class="btn btn-sm" href="edit-product.html?id=${encodeURIComponent(row.id)}">Edit</a>
          </td>
        </tr>
      `;
    })
    .join("");
}

if (metricTabs) {
  metricTabs.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-metric]");
    if (!btn) return;
    activeMetric = btn.dataset.metric;
    metricTabs.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    renderTable();
  });
}

if (searchInput) searchInput.addEventListener("input", renderTable);
if (categorySelect) categorySelect.addEventListener("change", renderTable);
if (refreshBtn) refreshBtn.addEventListener("click", loadAnalytics);

document.addEventListener("DOMContentLoaded", () => {
  loadAnalytics().catch((err) => console.error("Analytics load error:", err));
});
