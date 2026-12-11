import { db, collection, getDocs } from "./cloudflare-api.js";

const kpiBox = document.getElementById("customersKpis");
const tableBody = document.getElementById("customersTableBody");
const noticeBox = document.getElementById("customersNotice");
const segmentTabs = document.getElementById("segmentTabs");
const searchInput = document.getElementById("customerSearch");
const refreshBtn = document.getElementById("refreshCustomersBtn");
const selectAllCheckbox = document.getElementById("selectAllCustomers");
const bulkBar = document.getElementById("bulkNotifyBar");
const selectedCountLabel = document.getElementById("selectedCountLabel");
const notifySelectedBtn = document.getElementById("notifySelectedBtn");
const clearSelectionBtn = document.getElementById("clearSelectionBtn");
const notifySegmentBtn = document.getElementById("notifySegmentBtn");

let allCustomers = [];
let activeSegment = "all";
const selectedIds = new Set();

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatINR(value) {
  return "₹" + Math.round(Number(value) || 0).toLocaleString("en-IN");
}

function formatDurationSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s === 0) return "—";
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

function formatRelative(ts) {
  if (!ts) return "—";
  const ms = typeof ts === "number" ? ts : Date.parse(String(ts));
  if (Number.isNaN(ms) || !ms) return "—";
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function showNotice(msg) {
  if (!noticeBox) return;
  if (!msg) {
    noticeBox.classList.add("hidden");
    noticeBox.textContent = "";
    return;
  }
  noticeBox.textContent = msg;
  noticeBox.classList.remove("hidden");
}

function buildCustomerDirectory(sessions, orders) {
  const byId = new Map();
  const byPhone = new Map();

  for (const s of sessions) {
    const cartItems = Array.isArray(s.cartItems) ? s.cartItems : [];
    const cartValue =
      Number(s.cartValue || 0) ||
      cartItems.reduce((sum, i) => sum + (Number(i.price) || 0) * Math.max(1, Number(i.quantity) || 1), 0);
    const totalTimeSec = Number(s.totalTimeSec || 0) || 0;
    const ordersCount = Number(s.ordersCount || 0) || 0;
    const totalSpent = Number(s.totalSpent || 0) || 0;
    const pushEnabled = Boolean(s.pushEnabled || s.pushPermission === "granted");
    const lastActiveMs = Date.parse(String(s.lastSeenAt || s.updatedAt || "")) || 0;

    const record = {
      id: s.id,
      visitorId: s.id,
      name: String(s.name || "").trim(),
      phone: String(s.phone || "").trim(),
      email: String(s.email || "").trim(),
      deviceType: String(s.deviceType || "desktop"),
      totalTimeSec,
      visits: Number(s.visits || 1) || 1,
      cartItems,
      cartValue,
      abandonedCart: Boolean(s.abandonedCart) || (cartItems.length > 0 && ordersCount === 0),
      ordersCount,
      totalSpent,
      pushEnabled,
      pushPermission: String(s.pushPermission || (pushEnabled ? "granted" : "default")),
      lastPage: String(s.lastPage || "/"),
      lastActiveMs,
      orderNumbers: []
    };

    byId.set(record.id, record);
    if (record.phone) {
      byPhone.set(record.phone.replace(/\D/g, ""), record);
    }
  }

  // Merge orders so historical & new buyers are always visible
  for (const o of orders) {
    const status = String(o.orderStatus || "").toLowerCase();
    if (status === "cancelled" || status === "canceled") continue;

    const amount = Number(o.finalAmount ?? o.pricing?.finalAmount ?? o.price ?? 0) || 0;
    const custName = String(o.customer?.name || "").trim();
    const custPhone = String(o.customer?.phone || "").trim();
    const cleanPhone = custPhone.replace(/\D/g, "");
    const custEmail = String(o.customer?.email || "").trim();
    const visitorId = String(o.visitorId || "").trim();
    const orderTs = Date.parse(String(o.createdAt || o.created_at || "")) || 0;

    let target = (visitorId && byId.get(visitorId)) || (cleanPhone && byPhone.get(cleanPhone)) || null;

    if (!target) {
      const syntheticId = visitorId || (cleanPhone ? `buyer_${cleanPhone}` : `order_${o.id}`);
      target = {
        id: syntheticId,
        visitorId: visitorId || "",
        name: custName || "Store Buyer",
        phone: custPhone,
        email: custEmail,
        deviceType: "checkout",
        totalTimeSec: 0,
        visits: 1,
        cartItems: [],
        cartValue: 0,
        abandonedCart: false,
        ordersCount: 0,
        totalSpent: 0,
        pushEnabled: false,
        pushPermission: "unknown",
        lastPage: "/order.html",
        lastActiveMs: orderTs,
        orderNumbers: []
      };
      byId.set(syntheticId, target);
      if (cleanPhone) byPhone.set(cleanPhone, target);
    }

    if (!target.name && custName) target.name = custName;
    if (!target.phone && custPhone) target.phone = custPhone;
    if (!target.email && custEmail) target.email = custEmail;

    // Avoid double-counting if order was already tracked on the session
    target._orderCountFromOrders = (target._orderCountFromOrders || 0) + 1;
    target._spentFromOrders = (target._spentFromOrders || 0) + amount;
    target.ordersCount = Math.max(target.ordersCount, target._orderCountFromOrders);
    target.totalSpent = Math.max(target.totalSpent, target._spentFromOrders);
    if (orderTs > target.lastActiveMs) target.lastActiveMs = orderTs;
    if (o.orderNumber) target.orderNumbers.push(o.orderNumber);
  }

  return [...byId.values()].sort((a, b) => b.lastActiveMs - a.lastActiveMs);
}

function matchesSegment(c, segment) {
  switch (segment) {
    case "abandoned":
      return c.abandonedCart || (c.cartItems.length > 0 && c.ordersCount === 0);
    case "buyers":
      return c.ordersCount > 0;
    case "engaged":
      return c.totalTimeSec >= 300;
    case "push":
      return c.pushEnabled;
    default:
      return true;
  }
}

async function loadCustomers() {
  showNotice("");
  if (tableBody) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">Loading customer intelligence...</td></tr>`;
  }

  let sessionFetchError = false;
  const [sessionsSnap, ordersSnap] = await Promise.all([
    getDocs(collection(db, "customerSessions")).catch(() => {
      sessionFetchError = true;
      return { docs: [] };
    }),
    getDocs(collection(db, "orders")).catch(() => ({ docs: [] }))
  ]);

  if (sessionFetchError) {
    showNotice(
      "Live visitor sessions collection is not active on the remote Worker yet. Showing buyers from Orders — redeploy src/worker.js to Cloudflare to track abandoned carts, 5+ min visitors, and web push subscribers."
    );
  }

  const sessions = (sessionsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const orders = (ordersSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));

  allCustomers = buildCustomerDirectory(sessions, orders);
  selectedIds.clear();
  updateSegmentCounts();
  renderKpis();
  renderTable();
  updateBulkBar();
}

function updateSegmentCounts() {
  const setText = (id, count) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(count);
  };
  setText("cntAll", allCustomers.length);
  setText("cntAbandoned", allCustomers.filter((c) => matchesSegment(c, "abandoned")).length);
  setText("cntBuyers", allCustomers.filter((c) => matchesSegment(c, "buyers")).length);
  setText("cntEngaged", allCustomers.filter((c) => matchesSegment(c, "engaged")).length);
  setText("cntPush", allCustomers.filter((c) => matchesSegment(c, "push")).length);
}

function renderKpis() {
  if (!kpiBox) return;
  const abandoned = allCustomers.filter((c) => matchesSegment(c, "abandoned"));
  const abandonedVal = abandoned.reduce((sum, c) => sum + c.cartValue, 0);
  const buyers = allCustomers.filter((c) => matchesSegment(c, "buyers"));
  const buyersVal = buyers.reduce((sum, c) => sum + c.totalSpent, 0);
  const engaged = allCustomers.filter((c) => matchesSegment(c, "engaged"));
  const pushSubs = allCustomers.filter((c) => matchesSegment(c, "push"));

  kpiBox.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Total Tracked</span>
      <span class="kpi-value">${allCustomers.length}</span>
      <span class="kpi-meta">Visitors &amp; verified buyers</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Abandoned Carts</span>
      <span class="kpi-value amber">${abandoned.length}</span>
      <span class="kpi-meta">${formatINR(abandonedVal)} left in carts</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Buyers</span>
      <span class="kpi-value emerald">${buyers.length}</span>
      <span class="kpi-meta">${formatINR(buyersVal)} total purchases</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">5+ Min Visitors</span>
      <span class="kpi-value sky">${engaged.length}</span>
      <span class="kpi-meta">High-intent browsing sessions</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Push Subscribers</span>
      <span class="kpi-value">${pushSubs.length}</span>
      <span class="kpi-meta">Enabled web notifications</span>
    </div>
  `;
}

function getVisibleCustomers() {
  const q = String(searchInput?.value || "").trim().toLowerCase();
  return allCustomers.filter((c) => {
    if (!matchesSegment(c, activeSegment)) return false;
    if (!q) return true;
    const cartText = c.cartItems.map((i) => i.name || "").join(" ").toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      cartText.includes(q)
    );
  });
}

function renderTable() {
  if (!tableBody) return;
  const visible = getVisibleCustomers();

  if (!visible.length) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No customers or visitors in this segment yet.</td></tr>`;
    if (selectAllCheckbox) selectAllCheckbox.checked = false;
    return;
  }

  tableBody.innerHTML = visible
    .map((c) => {
      const displayName = c.name || `Visitor ${c.id.slice(-6).toUpperCase()}`;
      const subline = [c.phone || c.email || c.deviceType, formatRelative(c.lastActiveMs)]
        .filter(Boolean)
        .join(" · ");

      const signals = [];
      if (c.abandonedCart) signals.push({ label: "Abandoned Cart", dot: "amber" });
      if (c.ordersCount > 0) signals.push({ label: `${c.ordersCount} Order${c.ordersCount === 1 ? "" : "s"}`, dot: "emerald" });
      if (c.totalTimeSec >= 300) signals.push({ label: "5+ Min", dot: "sky" });
      if (!signals.length) signals.push({ label: "Browsing", dot: "muted" });

      const signalHtml = signals
        .map(
          (sig) =>
            `<span class="status-text" style="margin-right:10px;"><span class="status-dot ${sig.dot}"></span>${escapeHtml(sig.label)}</span>`
        )
        .join("");

      let detailLine = "—";
      if (c.cartItems.length > 0) {
        const preview = c.cartItems
          .slice(0, 2)
          .map((i) => `${i.name} ×${i.quantity || 1}`)
          .join(", ");
        const extra = c.cartItems.length > 2 ? ` +${c.cartItems.length - 2} more` : "";
        detailLine = `${preview}${extra} (${formatINR(c.cartValue)})`;
      } else if (c.orderNumbers.length > 0) {
        detailLine = `Orders: #${c.orderNumbers.slice(0, 2).join(", #")}`;
      } else if (c.lastPage) {
        detailLine = `Last page: ${c.lastPage}`;
      }

      const canTarget = Boolean(c.visitorId);
      const checked = selectedIds.has(c.visitorId) ? "checked" : "";

      const pushStatusHtml = c.pushEnabled
        ? `<span class="status-text"><span class="status-dot emerald"></span>Allowed</span>`
        : `<span class="status-text" style="color:var(--text-muted)"><span class="status-dot muted"></span>${escapeHtml(c.pushPermission === "denied" ? "Blocked" : "Not allowed")}</span>`;

      return `
        <tr>
          <td class="checkbox-cell">
            <input
              type="checkbox"
              class="suite-check row-check"
              data-visitor-id="${escapeHtml(c.visitorId)}"
              ${canTarget ? "" : "disabled"}
              ${checked}
              aria-label="Select ${escapeHtml(displayName)}"
            >
          </td>
          <td>
            <div class="entity-info">
              <span class="entity-name">${escapeHtml(displayName)}</span>
              <span class="entity-meta">${escapeHtml(subline)}</span>
            </div>
          </td>
          <td>${signalHtml}</td>
          <td>
            <span class="entity-meta" style="color:var(--text-secondary); display:block; max-width:260px;">${escapeHtml(detailLine)}</span>
          </td>
          <td class="num-col">${escapeHtml(formatDurationSec(c.totalTimeSec))}</td>
          <td class="num-col">${c.totalSpent > 0 ? escapeHtml(formatINR(c.totalSpent)) : "—"}</td>
          <td>${pushStatusHtml}</td>
          <td class="num-col">
            ${
              canTarget
                ? `<button type="button" class="btn btn-sm notify-one-btn" data-visitor-id="${escapeHtml(c.visitorId)}">Notify</button>`
                : `<span class="entity-meta">No web session</span>`
            }
          </td>
        </tr>
      `;
    })
    .join("");

  tableBody.querySelectorAll(".row-check").forEach((cb) => {
    cb.addEventListener("change", () => {
      const vid = cb.dataset.visitorId;
      if (!vid) return;
      if (cb.checked) selectedIds.add(vid);
      else selectedIds.delete(vid);
      updateBulkBar();
    });
  });

  tableBody.querySelectorAll(".notify-one-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vid = btn.dataset.visitorId;
      if (!vid) return;
      goToNotificationsWithVisitors([vid]);
    });
  });
}

function updateBulkBar() {
  if (!bulkBar || !selectedCountLabel) return;
  const count = selectedIds.size;
  if (count === 0) {
    bulkBar.classList.add("hidden");
  } else {
    bulkBar.classList.remove("hidden");
    selectedCountLabel.textContent = `${count} customer${count === 1 ? "" : "s"} selected`;
  }
}

function goToNotificationsWithVisitors(visitorIds) {
  const unique = [...new Set(visitorIds.filter(Boolean))];
  if (!unique.length) return;
  try {
    sessionStorage.setItem("ig_notif_selected_visitors", JSON.stringify(unique));
  } catch {}
  const params = new URLSearchParams({
    audience: "selected",
    visitors: unique.slice(0, 40).join(",")
  });
  window.location.href = "notifications.html?" + params.toString();
}

if (segmentTabs) {
  segmentTabs.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-segment]");
    if (!btn) return;
    activeSegment = btn.dataset.segment;
    segmentTabs.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderTable();
  });
}

if (selectAllCheckbox) {
  selectAllCheckbox.addEventListener("change", () => {
    const visible = getVisibleCustomers();
    visible.forEach((c) => {
      if (!c.visitorId) return;
      if (selectAllCheckbox.checked) selectedIds.add(c.visitorId);
      else selectedIds.delete(c.visitorId);
    });
    renderTable();
    updateBulkBar();
  });
}

if (clearSelectionBtn) {
  clearSelectionBtn.addEventListener("click", () => {
    selectedIds.clear();
    if (selectAllCheckbox) selectAllCheckbox.checked = false;
    renderTable();
    updateBulkBar();
  });
}

if (notifySelectedBtn) {
  notifySelectedBtn.addEventListener("click", () => {
    goToNotificationsWithVisitors([...selectedIds]);
  });
}

if (notifySegmentBtn) {
  notifySegmentBtn.addEventListener("click", () => {
    const segmentToAudience = {
      all: "all",
      abandoned: "abandoned_cart",
      buyers: "buyers",
      engaged: "engaged_5m",
      push: "all"
    };
    const audience = segmentToAudience[activeSegment] || "all";
    window.location.href = "notifications.html?audience=" + encodeURIComponent(audience);
  });
}

if (searchInput) searchInput.addEventListener("input", renderTable);
if (refreshBtn) refreshBtn.addEventListener("click", loadCustomers);

document.addEventListener("DOMContentLoaded", () => {
  const urlSeg = new URLSearchParams(window.location.search).get("segment");
  if (urlSeg && ["all", "abandoned", "buyers", "engaged", "push"].includes(urlSeg)) {
    activeSegment = urlSeg;
    segmentTabs?.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.segment === activeSegment);
    });
  }
  loadCustomers().catch((err) => console.error("Customers load error:", err));
});
