import { db, collection, getDocs } from "./cloudflare-api.js";

const kpiBox = document.getElementById("customersKpis");
const tableBody = document.getElementById("customersTableBody");
const noticeBox = document.getElementById("customersNotice");
const segmentTabs = document.getElementById("segmentTabs");
const sortSelect = document.getElementById("customerSort");
const searchInput = document.getElementById("customerSearch");
const refreshBtn = document.getElementById("refreshCustomersBtn");
const exportCsvBtn = document.getElementById("exportCustomersCsvBtn");
const selectAllCheckbox = document.getElementById("selectAllCustomers");
const bulkBar = document.getElementById("bulkNotifyBar");
const selectedCountLabel = document.getElementById("selectedCountLabel");
const notifySelectedBtn = document.getElementById("notifySelectedBtn");
const clearSelectionBtn = document.getElementById("clearSelectionBtn");
const notifySegmentBtn = document.getElementById("notifySegmentBtn");

const detailBackdrop = document.getElementById("customerDetailBackdrop");
const detailNameEl = document.getElementById("customerDetailName");
const detailSubEl = document.getElementById("customerDetailSub");
const detailBodyEl = document.getElementById("customerDetailBody");
const closeDetailBtn = document.getElementById("closeCustomerDetailBtn");

let allCustomers = [];
let productsById = new Map();
let activeSegment = "all";
let activeSort = "lastActive";
const selectedIds = new Set();

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizePhoneKey(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits;
}

function formatPhoneDisplay(raw) {
  const digits = normalizePhoneKey(raw);
  if (!digits) return "";
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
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
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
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

function buildCustomerDirectory(registeredAccounts, sessions, orders) {
  const byId = new Map();
  const byPhone = new Map();

  // 1. Seed from Registered WhatsApp OTP Customer Accounts first (highest fidelity)
  for (const acc of registeredAccounts) {
    const phoneKey = normalizePhoneKey(acc.phone);
    const createdMs = Date.parse(String(acc.createdAt || acc.verifiedAt || "")) || 0;
    const lastActiveMs =
      Date.parse(String(acc.lastLoginAt || acc.updatedAt || acc.createdAt || "")) || createdMs;

    const record = {
      id: acc.id,
      accountId: acc.id,
      visitorId: "",
      isRegistered: true,
      name: String(acc.name || "").trim(),
      phone: phoneKey || String(acc.phone || "").trim(),
      email: String(acc.email || "").trim(),
      address: acc.address && typeof acc.address === "object" ? acc.address : null,
      wishlist: Array.isArray(acc.wishlist) ? acc.wishlist.filter(Boolean) : [],
      loginCount: Number(acc.loginCount || 0) || 0,
      deviceType: "account",
      totalTimeSec: 0,
      visits: Math.max(1, Number(acc.loginCount || 1) || 1),
      cartItems: [],
      cartValue: 0,
      abandonedCart: false,
      ordersCount: 0,
      totalSpent: 0,
      pushEnabled: false,
      pushPermission: "unknown",
      lastPage: "/account.html",
      createdAtMs: createdMs,
      lastActiveMs,
      orders: [],
      orderNumbers: []
    };

    byId.set(record.id, record);
    if (phoneKey) byPhone.set(phoneKey, record);
  }

  // 2. Merge live visitor sessions (abandoned carts, 5+ min visitors, push subs)
  for (const s of sessions) {
    const phoneKey = normalizePhoneKey(s.phone);
    const cartItems = Array.isArray(s.cartItems) ? s.cartItems : [];
    const cartValue =
      Number(s.cartValue || 0) ||
      cartItems.reduce((sum, i) => sum + (Number(i.price) || 0) * Math.max(1, Number(i.quantity) || 1), 0);
    const totalTimeSec = Number(s.totalTimeSec || 0) || 0;
    const ordersCount = Number(s.ordersCount || 0) || 0;
    const totalSpent = Number(s.totalSpent || 0) || 0;
    const pushEnabled = Boolean(s.pushEnabled || s.pushPermission === "granted");
    const lastActiveMs = Date.parse(String(s.lastSeenAt || s.updatedAt || "")) || 0;

    let target = (phoneKey && byPhone.get(phoneKey)) || byId.get(s.id) || null;

    if (!target) {
      target = {
        id: s.id,
        accountId: "",
        visitorId: s.id,
        isRegistered: false,
        name: String(s.name || "").trim(),
        phone: phoneKey || String(s.phone || "").trim(),
        email: String(s.email || "").trim(),
        address: null,
        wishlist: [],
        loginCount: 0,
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
        createdAtMs: Date.parse(String(s.createdAt || "")) || lastActiveMs,
        lastActiveMs,
        orders: [],
        orderNumbers: []
      };
      byId.set(target.id, target);
      if (phoneKey) byPhone.set(phoneKey, target);
    } else {
      target.visitorId = target.visitorId || s.id;
      if (!target.name && s.name) target.name = String(s.name).trim();
      if (!target.email && s.email) target.email = String(s.email).trim();
      target.totalTimeSec = Math.max(target.totalTimeSec, totalTimeSec);
      target.visits = Math.max(target.visits, Number(s.visits || 1) || 1);
      if (cartItems.length) {
        target.cartItems = cartItems;
        target.cartValue = cartValue;
        target.abandonedCart = Boolean(s.abandonedCart) || (cartItems.length > 0 && target.ordersCount === 0);
      }
      if (pushEnabled) {
        target.pushEnabled = true;
        target.pushPermission = "granted";
      }
      if (lastActiveMs > target.lastActiveMs) target.lastActiveMs = lastActiveMs;
      if (s.lastPage) target.lastPage = String(s.lastPage);
      byId.set(s.id, target);
    }
  }

  // 3. Merge all orders so full order history & total spend are exact
  for (const o of orders) {
    const status = String(o.orderStatus || o.status || "").toLowerCase();
    const isCancelled = status === "cancelled" || status === "canceled";

    const amount = Number(o.finalAmount ?? o.pricing?.finalAmount ?? o.price ?? 0) || 0;
    const custName = String(o.customer?.name || "").trim();
    const custPhoneRaw = String(o.customer?.phone || "").trim();
    const phoneKey = normalizePhoneKey(custPhoneRaw);
    const custEmail = String(o.customer?.email || "").trim();
    const customerId = String(o.customerId || "").trim();
    const visitorId = String(o.visitorId || "").trim();
    const orderTs = Date.parse(String(o.createdAt || o.created_at || "")) || 0;

    let target =
      (customerId && byId.get(customerId)) ||
      (phoneKey && byPhone.get(phoneKey)) ||
      (visitorId && byId.get(visitorId)) ||
      null;

    if (!target) {
      const syntheticId = customerId || (phoneKey ? `buyer_${phoneKey}` : visitorId || `order_${o.id}`);
      target = {
        id: syntheticId,
        accountId: customerId || "",
        visitorId: visitorId || "",
        isRegistered: false,
        name: custName || "Store Buyer",
        phone: phoneKey || custPhoneRaw,
        email: custEmail,
        address: o.customer?.address
          ? {
              line1: String(o.customer.address || ""),
              line2: String(o.customer.landmark || ""),
              city: String(o.customer.city || ""),
              state: String(o.customer.state || ""),
              pincode: String(o.customer.pincode || "")
            }
          : null,
        wishlist: [],
        loginCount: 0,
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
        createdAtMs: orderTs,
        lastActiveMs: orderTs,
        orders: [],
        orderNumbers: []
      };
      byId.set(syntheticId, target);
      if (phoneKey) byPhone.set(phoneKey, target);
    }

    if (!target.name && custName) target.name = custName;
    if (!target.phone && (phoneKey || custPhoneRaw)) target.phone = phoneKey || custPhoneRaw;
    if (!target.email && custEmail) target.email = custEmail;
    if (!target.address?.line1 && o.customer?.address) {
      target.address = {
        line1: String(o.customer.address || ""),
        line2: String(o.customer.landmark || ""),
        city: String(o.customer.city || ""),
        state: String(o.customer.state || ""),
        pincode: String(o.customer.pincode || "")
      };
    }

    target.orders.push({
      id: o.id,
      orderNumber: String(o.orderNumber || o.id),
      status: String(o.orderStatus || o.status || "placed"),
      amount,
      createdAt: o.createdAt || o.created_at || "",
      createdMs: orderTs,
      itemsCount: Array.isArray(o.items) ? o.items.length : 1
    });

    if (!isCancelled) {
      target._orderCountFromOrders = (target._orderCountFromOrders || 0) + 1;
      target._spentFromOrders = (target._spentFromOrders || 0) + amount;
      target.ordersCount = Math.max(target.ordersCount, target._orderCountFromOrders);
      target.totalSpent = Math.max(target.totalSpent, target._spentFromOrders);
      if (o.orderNumber) target.orderNumbers.push(o.orderNumber);
    }
    if (orderTs > target.lastActiveMs) target.lastActiveMs = orderTs;
  }

  // Deduplicate map values (since visitorId aliases may point to same record)
  const unique = [...new Set(byId.values())];
  unique.forEach((rec) => {
    rec.orders.sort((a, b) => b.createdMs - a.createdMs);
  });
  return unique;
}

function matchesSegment(c, segment) {
  switch (segment) {
    case "registered":
      return c.isRegistered;
    case "buyers":
      return c.ordersCount > 0;
    case "wishlist":
      return Array.isArray(c.wishlist) && c.wishlist.length > 0;
    case "abandoned":
      return c.abandonedCart || (c.cartItems.length > 0 && c.ordersCount === 0);
    case "engaged":
      return c.totalTimeSec >= 300;
    case "push":
      return c.pushEnabled;
    default:
      return true;
  }
}

function sortCustomers(list, sortBy) {
  const copy = [...list];
  switch (sortBy) {
    case "highestSpent":
      return copy.sort((a, b) => b.totalSpent - a.totalSpent || b.ordersCount - a.ordersCount);
    case "mostOrders":
      return copy.sort((a, b) => b.ordersCount - a.ordersCount || b.totalSpent - a.totalSpent);
    case "newestJoined":
      return copy.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    case "mostWishlist":
      return copy.sort((a, b) => (b.wishlist?.length || 0) - (a.wishlist?.length || 0) || b.lastActiveMs - a.lastActiveMs);
    case "nameAsc":
      return copy.sort((a, b) => (a.name || "zzz").localeCompare(b.name || "zzz"));
    case "lastActive":
    default:
      return copy.sort((a, b) => b.lastActiveMs - a.lastActiveMs);
  }
}

async function loadCustomers() {
  showNotice("");
  if (tableBody) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">Loading customer directory...</td></tr>`;
  }

  const [registeredSnap, sessionsSnap, ordersSnap, productsSnap] = await Promise.all([
    getDocs(collection(db, "customers")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "customerSessions")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "orders")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "products")).catch(() => ({ docs: [] }))
  ]);

  productsById = new Map();
  (productsSnap.docs || []).forEach((d) => {
    productsById.set(d.id, { id: d.id, ...(d.data() || {}) });
  });

  const registeredAccounts = (registeredSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const sessions = (sessionsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const orders = (ordersSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));

  allCustomers = buildCustomerDirectory(registeredAccounts, sessions, orders);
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
  setText("cntRegistered", allCustomers.filter((c) => matchesSegment(c, "registered")).length);
  setText("cntBuyers", allCustomers.filter((c) => matchesSegment(c, "buyers")).length);
  setText("cntWishlist", allCustomers.filter((c) => matchesSegment(c, "wishlist")).length);
  setText("cntAbandoned", allCustomers.filter((c) => matchesSegment(c, "abandoned")).length);
  setText("cntEngaged", allCustomers.filter((c) => matchesSegment(c, "engaged")).length);
  setText("cntPush", allCustomers.filter((c) => matchesSegment(c, "push")).length);
}

function renderKpis() {
  if (!kpiBox) return;
  const registered = allCustomers.filter((c) => matchesSegment(c, "registered"));
  const buyers = allCustomers.filter((c) => matchesSegment(c, "buyers"));
  const buyersVal = buyers.reduce((sum, c) => sum + c.totalSpent, 0);
  const abandoned = allCustomers.filter((c) => matchesSegment(c, "abandoned"));
  const abandonedVal = abandoned.reduce((sum, c) => sum + c.cartValue, 0);
  const wishlistUsers = allCustomers.filter((c) => matchesSegment(c, "wishlist"));
  const totalWishlistItems = wishlistUsers.reduce((sum, c) => sum + (c.wishlist?.length || 0), 0);

  kpiBox.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Total Customers</span>
      <span class="kpi-value">${allCustomers.length}</span>
      <span class="kpi-meta">Unified accounts, buyers &amp; visitors</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">WhatsApp OTP Accounts</span>
      <span class="kpi-value emerald">${registered.length}</span>
      <span class="kpi-meta">Verified mobile logins</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Total Buyers</span>
      <span class="kpi-value sky">${buyers.length}</span>
      <span class="kpi-meta">${formatINR(buyersVal)} total sales</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Active Wishlists</span>
      <span class="kpi-value">${wishlistUsers.length}</span>
      <span class="kpi-meta">${totalWishlistItems} saved product${totalWishlistItems === 1 ? "" : "s"}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Abandoned Carts</span>
      <span class="kpi-value amber">${abandoned.length}</span>
      <span class="kpi-meta">${formatINR(abandonedVal)} pending in carts</span>
    </div>
  `;
}

function getVisibleCustomers() {
  const q = String(searchInput?.value || "").trim().toLowerCase();
  const filtered = allCustomers.filter((c) => {
    if (!matchesSegment(c, activeSegment)) return false;
    if (!q) return true;
    const cartText = c.cartItems.map((i) => i.name || "").join(" ").toLowerCase();
    const orderText = c.orderNumbers.join(" ").toLowerCase();
    const addrText = c.address
      ? [c.address.line1, c.address.city, c.address.state, c.address.pincode].join(" ").toLowerCase()
      : "";
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      orderText.includes(q) ||
      addrText.includes(q) ||
      cartText.includes(q)
    );
  });
  return sortCustomers(filtered, activeSort);
}

function renderTable() {
  if (!tableBody) return;
  const visible = getVisibleCustomers();

  if (!visible.length) {
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No customers match this filter yet.</td></tr>`;
    if (selectAllCheckbox) selectAllCheckbox.checked = false;
    return;
  }

  tableBody.innerHTML = visible
    .map((c) => {
      const displayName =
        c.name ||
        (c.phone ? formatPhoneDisplay(c.phone) : `Visitor ${c.id.slice(-6).toUpperCase()}`);
      const subline = [
        c.phone ? formatPhoneDisplay(c.phone) : "",
        c.email || "",
        c.address?.city || ""
      ]
        .filter(Boolean)
        .join(" · ");

      const signals = [];
      if (c.isRegistered) signals.push({ label: "OTP Verified", dot: "emerald" });
      if (c.abandonedCart) signals.push({ label: "Abandoned Cart", dot: "amber" });
      if (c.wishlist?.length > 0) signals.push({ label: `${c.wishlist.length} Wishlist`, dot: "sky" });
      if (c.totalTimeSec >= 300) signals.push({ label: "5+ Min", dot: "sky" });
      if (c.pushEnabled) signals.push({ label: "Push", dot: "emerald" });
      if (!signals.length) signals.push({ label: c.ordersCount > 0 ? "Buyer" : "Visitor", dot: "muted" });

      const signalHtml = signals
        .map(
          (sig) =>
            `<span class="status-text" style="margin-right:9px; white-space:nowrap;"><span class="status-dot ${sig.dot}"></span>${escapeHtml(sig.label)}</span>`
        )
        .join("");

      const detailParts = [];
      if (c.orderNumbers.length > 0) {
        detailParts.push(`Orders: ${c.orderNumbers.slice(0, 2).join(", ")}${c.orderNumbers.length > 2 ? ` +${c.orderNumbers.length - 2}` : ""}`);
      }
      if (c.wishlist?.length > 0) {
        detailParts.push(`${c.wishlist.length} saved item${c.wishlist.length === 1 ? "" : "s"}`);
      }
      if (c.cartItems.length > 0) {
        detailParts.push(`Cart: ${c.cartItems.length} item (${formatINR(c.cartValue)})`);
      }
      const detailLine = detailParts.length ? detailParts.join(" · ") : (c.lastPage ? `Last page: ${c.lastPage}` : "—");

      const canTarget = Boolean(c.visitorId);
      const checked = selectedIds.has(c.visitorId) ? "checked" : "";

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
              <button type="button" class="entity-name view-cust-btn" data-customer-id="${escapeHtml(c.id)}" style="background:none;border:none;padding:0;color:inherit;text-align:left;cursor:pointer;font-weight:700;">
                ${escapeHtml(displayName)}
              </button>
              <span class="entity-meta">${escapeHtml(subline || c.deviceType)}</span>
            </div>
          </td>
          <td>${signalHtml}</td>
          <td>
            <span class="entity-meta" style="color:var(--text-secondary); display:block; max-width:260px;">${escapeHtml(detailLine)}</span>
          </td>
          <td class="num-col">${c.ordersCount > 0 ? c.ordersCount : "0"}</td>
          <td class="num-col">${c.totalSpent > 0 ? escapeHtml(formatINR(c.totalSpent)) : "—"}</td>
          <td class="num-col">${escapeHtml(formatRelative(c.lastActiveMs))}</td>
          <td class="num-col" style="white-space:nowrap;">
            <button type="button" class="btn btn-sm view-cust-btn" data-customer-id="${escapeHtml(c.id)}">Details</button>
            ${
              canTarget
                ? `<button type="button" class="btn btn-sm notify-one-btn" data-visitor-id="${escapeHtml(c.visitorId)}" style="margin-left:4px;">Notify</button>`
                : ""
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

  tableBody.querySelectorAll(".view-cust-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.dataset.customerId;
      const rec = allCustomers.find((x) => x.id === cid);
      if (rec) openCustomerDetail(rec);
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

function closeCustomerDetail() {
  if (!detailBackdrop) return;
  detailBackdrop.classList.remove("open");
  detailBackdrop.setAttribute("aria-hidden", "true");
}

closeDetailBtn?.addEventListener("click", closeCustomerDetail);
detailBackdrop?.addEventListener("click", (e) => {
  if (e.target === detailBackdrop) closeCustomerDetail();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && detailBackdrop?.classList.contains("open")) {
    closeCustomerDetail();
  }
});

function openCustomerDetail(c) {
  if (!detailBackdrop || !detailBodyEl) return;

  const displayName = c.name || (c.phone ? formatPhoneDisplay(c.phone) : `Visitor ${c.id.slice(-6).toUpperCase()}`);
  const waDigits = normalizePhoneKey(c.phone);

  detailNameEl.textContent = displayName;
  detailSubEl.innerHTML = `
    ${c.isRegistered ? `<span class="cust-tag-chip">WhatsApp OTP Account</span> ` : ""}
    <span>${escapeHtml(c.phone ? formatPhoneDisplay(c.phone) : "No phone")}</span>
    ${c.email ? ` · <span>${escapeHtml(c.email)}</span>` : ""}
  `;

  const addr = c.address;
  const addrLines = addr
    ? [addr.line1, addr.line2, [addr.city, addr.state, addr.pincode].filter(Boolean).join(", ")].filter(Boolean)
    : [];

  const ordersHtml = c.orders.length
    ? c.orders
        .map(
          (o) => `
          <a href="order-view.html?id=${encodeURIComponent(o.id)}" class="cust-order-row">
            <div>
              <strong>${escapeHtml(o.orderNumber)}</strong>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(formatRelative(o.createdMs))} · ${o.itemsCount} item${o.itemsCount === 1 ? "" : "s"}</div>
            </div>
            <div style="text-align:right;">
              <strong>${escapeHtml(formatINR(o.amount))}</strong>
              <div style="font-size:11.5px; color:var(--text-muted); text-transform:capitalize;">${escapeHtml(o.status)}</div>
            </div>
          </a>
        `
        )
        .join("")
    : `<div style="font-size:13px; color:var(--text-muted);">No orders placed yet.</div>`;

  const wishlistHtml = c.wishlist?.length
    ? c.wishlist
        .map((pid) => {
          const prod = productsById.get(pid);
          const title = prod?.name || prod?.title || pid;
          return `<span class="cust-wishlist-pill">${escapeHtml(title)}</span>`;
        })
        .join("")
    : `<div style="font-size:13px; color:var(--text-muted);">No wishlist items saved.</div>`;

  const cartHtml = c.cartItems?.length
    ? c.cartItems
        .map(
          (it) =>
            `<div style="font-size:13px; margin-bottom:4px;">• ${escapeHtml(it.name || "Item")} × ${Number(it.quantity || 1)} (${formatINR(it.price || 0)})</div>`
        )
        .join("")
    : `<div style="font-size:13px; color:var(--text-muted);">Cart is empty.</div>`;

  detailBodyEl.innerHTML = `
    <div class="cust-detail-grid">
      <div class="cust-detail-box">
        <div class="cust-detail-label">Account &amp; Spend</div>
        <div style="font-size:13.5px; line-height:1.6;">
          <div><strong>Orders:</strong> ${c.ordersCount}</div>
          <div><strong>Total Spent:</strong> ${escapeHtml(formatINR(c.totalSpent))}</div>
          <div><strong>Logins / Visits:</strong> ${c.loginCount || c.visits}</div>
          <div><strong>Time on Site:</strong> ${escapeHtml(formatDurationSec(c.totalTimeSec))}</div>
          <div><strong>Last Active:</strong> ${escapeHtml(formatRelative(c.lastActiveMs))}</div>
        </div>
      </div>

      <div class="cust-detail-box">
        <div class="cust-detail-label">Contact &amp; Saved Address</div>
        <div style="font-size:13.5px; line-height:1.6;">
          <div><strong>Phone:</strong> ${escapeHtml(c.phone ? formatPhoneDisplay(c.phone) : "—")}</div>
          <div><strong>Email:</strong> ${escapeHtml(c.email || "—")}</div>
          <div><strong>Address:</strong> ${addrLines.length ? addrLines.map((l) => escapeHtml(l)).join(", ") : "—"}</div>
        </div>
        ${
          waDigits
            ? `<div style="margin-top:10px;"><a href="https://wa.me/${encodeURIComponent(waDigits)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">Chat on WhatsApp</a></div>`
            : ""
        }
      </div>
    </div>

    <div class="cust-detail-box" style="margin-bottom:12px;">
      <div class="cust-detail-label">Order History (${c.orders.length})</div>
      ${ordersHtml}
    </div>

    <div class="cust-detail-grid">
      <div class="cust-detail-box">
        <div class="cust-detail-label">Wishlist (${c.wishlist?.length || 0})</div>
        <div>${wishlistHtml}</div>
      </div>
      <div class="cust-detail-box">
        <div class="cust-detail-label">Active / Abandoned Cart (${c.cartItems?.length || 0})</div>
        <div>${cartHtml}</div>
      </div>
    </div>
  `;

  detailBackdrop.classList.add("open");
  detailBackdrop.setAttribute("aria-hidden", "false");
}

function csvSafeCell(val) {
  let str = String(val ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function exportVisibleCsv() {
  const visible = getVisibleCustomers();
  const headers = [
    "Name",
    "WhatsApp / Phone",
    "Email",
    "OTP Account",
    "Orders Count",
    "Total Spent (INR)",
    "Wishlist Items",
    "Abandoned Cart Value (INR)",
    "City",
    "State",
    "Pincode",
    "Last Active"
  ];

  const rows = visible.map((c) => [
    c.name || "Visitor",
    c.phone ? formatPhoneDisplay(c.phone) : "",
    c.email || "",
    c.isRegistered ? "Yes" : "No",
    c.ordersCount,
    Math.round(c.totalSpent || 0),
    c.wishlist?.length || 0,
    Math.round(c.cartValue || 0),
    c.address?.city || "",
    c.address?.state || "",
    c.address?.pincode || "",
    c.lastActiveMs ? new Date(c.lastActiveMs).toISOString() : ""
  ]);

  const csvContent = [headers, ...rows]
    .map((line) => line.map(csvSafeCell).join(","))
    .join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `customers-${activeSegment}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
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

if (sortSelect) {
  sortSelect.addEventListener("change", () => {
    activeSort = sortSelect.value || "lastActive";
    renderTable();
  });
}

if (exportCsvBtn) {
  exportCsvBtn.addEventListener("click", exportVisibleCsv);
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
      registered: "all",
      abandoned: "abandoned_cart",
      buyers: "buyers",
      wishlist: "all",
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
  if (urlSeg && ["all", "registered", "buyers", "wishlist", "abandoned", "engaged", "push"].includes(urlSeg)) {
    activeSegment = urlSeg;
    segmentTabs?.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.segment === activeSegment);
    });
  }
  loadCustomers().catch((err) => console.error("Customers load error:", err));
});
