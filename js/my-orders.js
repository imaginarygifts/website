/* ============================================================================
   CUSTOMER MY ORDERS PAGE
   Strictly gated to logged-in customer; shows order cards, details modal & reorder
============================================================================ */

import {
  getCustomerSession,
  isCustomerAccountsEnabled,
  onCustomerAuthChange,
  openCustomerLoginModal
} from "./customer-auth.js";
import { addToCart } from "./cart.js";
import { db, doc, getDoc } from "./cloudflare-api.js";

const containerEl = document.getElementById("myOrdersContainer");
const noticeEl = document.getElementById("myOrdersNotice");
const navTabsEl = document.querySelector(".ca-nav-tabs");
const detailBackdrop = document.getElementById("orderDetailBackdrop");
const detailTitle = document.getElementById("orderDetailTitle");
const detailSub = document.getElementById("orderDetailSub");
const detailBody = document.getElementById("orderDetailBody");
const closeDetailBtn = document.getElementById("closeOrderDetailBtn");

let ordersCache = [];

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeMediaUrl(raw) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/^https?:\/\//i.test(val) || val.startsWith("/")) return val;
  return "";
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function showNotice(msg, type = "success") {
  if (!noticeEl) return;
  if (!msg) {
    noticeEl.className = "otp-status-banner";
    noticeEl.textContent = "";
    return;
  }
  noticeEl.className = `otp-status-banner show ${type}`;
  noticeEl.textContent = msg;
}

function extractOrderItems(order) {
  if (Array.isArray(order?.items) && order.items.length) {
    return order.items;
  }
  if (order?.productName || order?.productId) {
    return [
      {
        productId: order.productId || "",
        productName: order.productName || "Product",
        productImage: order.productImage || "",
        quantity: Number(order.quantity || 1) || 1,
        unitPrice: Number(order.finalAmount || 0) || 0
      }
    ];
  }
  return [];
}

function renderDisabledState() {
  if (navTabsEl) navTabsEl.style.display = "none";
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-store"></i>
      <h2>My Orders Disabled</h2>
      <p>
        Customer login and order history are currently turned off for this store.
      </p>
      <a href="/shop" class="ca-btn ca-btn-primary">
        <i class="fa-solid fa-bag-shopping"></i> Continue Shopping
      </a>
    </div>
  `;
}

function renderLoginGate() {
  if (navTabsEl) navTabsEl.style.display = "";
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-lock"></i>
      <h2>Sign In to View Your Orders</h2>
      <p>
        For your privacy and security, please sign in to view your personal order history and reorder items.
      </p>
      <button type="button" id="ordersLoginGateBtn" class="ca-btn ca-btn-primary">
        <i class="fa-solid fa-right-to-bracket"></i> Sign In
      </button>
    </div>
  `;
  document.getElementById("ordersLoginGateBtn")?.addEventListener("click", () => {
    openCustomerLoginModal({
      subtitle: "Please sign in to securely view your orders."
    });
  });
}

function renderOrdersList(orders) {
  if (navTabsEl) navTabsEl.style.display = "";
  if (!containerEl) return;

  if (!orders.length) {
    containerEl.innerHTML = `
      <div class="ca-empty-state">
        <i class="fa-solid fa-box-open"></i>
        <h2>No Orders Yet</h2>
        <p>You haven't placed any orders yet. Explore our store to place your first order!</p>
        <a href="/shop" class="ca-btn ca-btn-primary"><i class="fa-solid fa-bag-shopping"></i> Browse Products</a>
      </div>
    `;
    return;
  }

  containerEl.innerHTML = `<div class="orders-list">${orders
    .map((order) => {
      const items = extractOrderItems(order);
      const totalQty = items.reduce((sum, it) => sum + Math.max(1, Number(it.quantity ?? it.qty ?? 1) || 1), 0);
      const firstTitle = String(items[0]?.productName || items[0]?.name || "Order Item");
      const extraCount = items.length > 1 ? ` + ${items.length - 1} more item${items.length > 2 ? "s" : ""}` : "";
      const thumbUrl = safeMediaUrl(items[0]?.productImage || items[0]?.image || "");
      const statusSlug = String(order.orderStatus || "placed").toLowerCase().replace(/[^a-z]/g, "");
      const payMode = String(order?.payment?.mode || "pending").toUpperCase();
      const payStatus = String(order?.payment?.status || "pending").toUpperCase();

      return `
        <article class="order-card" data-order-id="${escapeHtml(order.id)}" tabindex="0" role="button" aria-label="View details for order ${escapeHtml(order.orderNumber)}">
          <div class="order-card-top">
            <div>
              <div class="order-num">${escapeHtml(order.orderNumber || order.id)}</div>
              <div class="order-date">${escapeHtml(formatDate(order.createdAt))}</div>
            </div>
            <span class="order-status-badge ${escapeHtml(statusSlug)}">${escapeHtml(order.orderStatus || "Placed")}</span>
          </div>

          <div class="order-card-body">
            <div class="order-thumbs">
              ${
                thumbUrl
                  ? `<img class="order-thumb" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(firstTitle)}" loading="lazy">`
                  : `<div class="order-thumb" style="display:flex;align-items:center;justify-content:center;color:var(--ca-muted);"><i class="fa-solid fa-box"></i></div>`
              }
              <div class="order-items-summary">
                <div class="order-items-title">${escapeHtml(firstTitle)}${escapeHtml(extraCount)}</div>
                <div class="order-items-meta">
                  ${totalQty} item${totalQty === 1 ? "" : "s"} &bull; ${escapeHtml(payMode)} (${escapeHtml(payStatus)})
                </div>
              </div>
            </div>

            <div class="order-card-right">
              <div class="order-total">₹${Number(order.finalAmount || 0).toLocaleString("en-IN")}</div>
              <button type="button" class="ca-btn" data-reorder-id="${escapeHtml(order.id)}" style="padding:8px 13px; font-size:12.5px;">
                <i class="fa-solid fa-rotate-right"></i> Reorder
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("")}</div>`;

  containerEl.querySelectorAll(".order-card").forEach((card) => {
    const id = card.getAttribute("data-order-id");
    card.addEventListener("click", (e) => {
      const reorderBtn = e.target.closest("[data-reorder-id]");
      if (reorderBtn) {
        e.stopPropagation();
        const orderObj = ordersCache.find((o) => o.id === id);
        if (orderObj) handleReorder(orderObj, reorderBtn);
        return;
      }
      if (id) openOrderDetails(id);
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (id) openOrderDetails(id);
      }
    });
  });
}

async function handleReorder(order, triggerBtn) {
  const items = extractOrderItems(order);
  if (!items.length) {
    showNotice("No items were found in this order to reorder.", "error");
    return;
  }

  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Adding...';
  }

  let addedCount = 0;
  const checkoutItems = [];

  for (const item of items) {
    const pid = String(item.productId || item.id || "").trim();
    let liveProduct = null;

    if (pid) {
      try {
        const snap = await getDoc(doc(db, "products", pid));
        if (snap.exists()) {
          liveProduct = { id: snap.id, ...snap.data() };
        }
      } catch {
        liveProduct = null;
      }
    }

    const liveImage =
      (Array.isArray(liveProduct?.images) && liveProduct.images[0]
        ? typeof liveProduct.images[0] === "string"
          ? liveProduct.images[0]
          : liveProduct.images[0]?.url || ""
        : "") ||
      liveProduct?.image ||
      item.productImage ||
      item.image ||
      "";

    const price = Number(
      item.unitPrice ??
        item.price ??
        liveProduct?.salePrice ??
        liveProduct?.price ??
        0
    ) || 0;

    const mrp = Number(
      item.mrp ??
        item.originalPrice ??
        liveProduct?.mrp ??
        liveProduct?.price ??
        price
    ) || price;

    const qty = Math.max(1, Number(item.quantity ?? item.qty ?? 1) || 1);
    const productName = String(liveProduct?.name || item.productName || item.name || "Product");
    const size = item.size || item.selectedSize || "";
    const color = item.color || item.selectedColor || "";
    const customOptions = item.customOptions || item.options || {};
    const deliveryCharge = Number(item.deliveryCharge ?? liveProduct?.deliveryCharge ?? 0) || 0;

    addToCart({
      id: pid || `reorder_${Date.now()}_${addedCount}`,
      name: productName,
      image: liveImage,
      price,
      mrp,
      quantity: qty,
      size,
      color,
      customOptions,
      deliveryCharge
    });

    checkoutItems.push({
      id: pid || `reorder_${Date.now()}_${addedCount}`,
      productId: pid || "",
      name: productName,
      productName,
      image: liveImage,
      price,
      unitPrice: price,
      basePrice: mrp,
      salePrice: price,
      quantity: qty,
      qty,
      size,
      color,
      selectedSize: size,
      selectedColor: color,
      customOptions,
      shippingCharge: deliveryCharge,
      deliveryCharge
    });

    addedCount += 1;
  }

  if (addedCount > 0) {
    try {
      localStorage.setItem(
        "checkoutData",
        JSON.stringify({
          source: "reorder",
          fromCart: true,
          items: checkoutItems
        })
      );
    } catch {
      // Ignore storage quota issues
    }
    window.location.href = "/order.html";
  } else if (triggerBtn) {
    triggerBtn.disabled = false;
    triggerBtn.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Reorder';
  }
}

function closeOrderDetails() {
  if (!detailBackdrop) return;
  detailBackdrop.classList.remove("open");
  detailBackdrop.setAttribute("aria-hidden", "true");
}

closeDetailBtn?.addEventListener("click", closeOrderDetails);
detailBackdrop?.addEventListener("click", (e) => {
  if (e.target === detailBackdrop) closeOrderDetails();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && detailBackdrop?.classList.contains("open")) {
    closeOrderDetails();
  }
});

async function openOrderDetails(orderId) {
  if (!detailBackdrop || !detailBody) return;

  detailTitle.textContent = "Loading order...";
  detailSub.textContent = "";
  detailBody.innerHTML = `<div style="text-align:center; padding:24px;"><i class="fa-solid fa-spinner fa-spin"></i></div>`;
  detailBackdrop.classList.add("open");
  detailBackdrop.setAttribute("aria-hidden", "false");

  try {
    const res = await fetch(`/api/customer/orders/${encodeURIComponent(orderId)}`, {
      method: "GET",
      credentials: "include",
      headers: { "x-requested-with": "XMLHttpRequest" }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.order) {
      detailTitle.textContent = "Order Unavailable";
      detailBody.innerHTML = `<p style="color:var(--ca-muted);">${escapeHtml(data?.error || "Could not load this order.")}</p>`;
      return;
    }

    const order = data.order;
    const items = extractOrderItems(order);
    const pricing = order.pricing || {};
    const cust = order.customer || {};
    const statusSlug = String(order.orderStatus || "placed").toLowerCase().replace(/[^a-z]/g, "");
    const trackingUrl = safeMediaUrl(order?.shiprocket?.trackingUrl || "");

    detailTitle.textContent = `Order ${order.orderNumber || order.id}`;
    detailSub.textContent = `Placed on ${formatDate(order.createdAt)}`;

    const itemsHtml = items
      .map((it) => {
        const img = safeMediaUrl(it.productImage || it.image || "");
        const qty = Math.max(1, Number(it.quantity ?? it.qty ?? 1) || 1);
        const unit = Number(it.unitPrice ?? it.price ?? 0) || 0;
        const lineTotal = Number(it.lineTotal ?? it.total ?? unit * qty) || 0;
        const variantBits = [
          it.size || it.selectedSize ? `Size: ${it.size || it.selectedSize}` : "",
          it.color || it.selectedColor ? `Color: ${it.color || it.selectedColor}` : ""
        ].filter(Boolean);

        return `
          <div class="order-detail-item">
            ${
              img
                ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(it.productName || it.name || "Item")}">`
                : `<div style="width:64px;height:64px;border-radius:10px;background:var(--ca-surface);display:flex;align-items:center;justify-content:center;color:var(--ca-muted);flex-shrink:0;"><i class="fa-solid fa-box"></i></div>`
            }
            <div style="flex:1; min-width:0;">
              <div style="font-weight:700; font-size:14.5px;">${escapeHtml(it.productName || it.name || "Product")}</div>
              ${variantBits.length ? `<div style="font-size:12px; color:var(--ca-muted); margin-top:3px;">${escapeHtml(variantBits.join(" • "))}</div>` : ""}
              <div style="font-size:12.5px; color:var(--ca-muted); margin-top:4px;">Qty: ${qty} &times; ₹${unit.toLocaleString("en-IN")}</div>
            </div>
            <div style="font-weight:800; font-size:14.5px; white-space:nowrap;">₹${lineTotal.toLocaleString("en-IN")}</div>
          </div>
        `;
      })
      .join("");

    const addressLines = [
      cust.address,
      cust.landmark,
      [cust.city, cust.state, cust.pincode].filter(Boolean).join(", ")
    ].filter(Boolean);

    detailBody.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:16px;">
        <span class="order-status-badge ${escapeHtml(statusSlug)}">${escapeHtml(order.orderStatus || "Placed")}</span>
        <span style="font-size:13px; color:var(--ca-muted);">
          Payment: <strong style="color:var(--ca-text);">${escapeHtml(String(order?.payment?.mode || "PENDING").toUpperCase())}</strong>
          (${escapeHtml(String(order?.payment?.status || "PENDING").toUpperCase())})
        </span>
      </div>

      ${
        order?.shiprocket?.awbCode || trackingUrl
          ? `
        <div style="padding:12px 14px; border-radius:12px; background:rgba(37,211,102,0.1); border:1px solid rgba(37,211,102,0.3); margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div style="font-size:13px;">
            <strong><i class="fa-solid fa-truck-fast"></i> Shipped via ${escapeHtml(order.shiprocket.courierName || "Courier")}</strong><br>
            <span style="color:var(--ca-muted);">AWB: ${escapeHtml(order.shiprocket.awbCode || "Assigned")}</span>
          </div>
          ${
            trackingUrl
              ? `<a href="${escapeHtml(trackingUrl)}" target="_blank" rel="noopener noreferrer" class="ca-btn ca-btn-wa" style="padding:8px 14px; font-size:12.5px;">Track Package</a>`
              : ""
          }
        </div>
      `
          : ""
      }

      <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:16px;">
        ${itemsHtml}
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-bottom:18px;">
        <div style="padding:14px; border-radius:12px; background:var(--ca-surface-2); border:1px solid var(--ca-border);">
          <div style="font-size:12px; font-weight:700; color:var(--ca-muted); text-transform:uppercase; margin-bottom:6px;">Delivery Address</div>
          <div style="font-size:13.5px; line-height:1.5;">
            <strong>${escapeHtml(cust.name || "Customer")}</strong><br>
            ${escapeHtml(cust.phone || "")}<br>
            ${addressLines.map((l) => escapeHtml(l)).join("<br>")}
          </div>
        </div>

        <div style="padding:14px; border-radius:12px; background:var(--ca-surface-2); border:1px solid var(--ca-border);">
          <div style="font-size:12px; font-weight:700; color:var(--ca-muted); text-transform:uppercase; margin-bottom:6px;">Price Summary</div>
          <div style="display:flex; flex-direction:column; gap:6px; font-size:13.5px;">
            ${
              pricing.subtotal !== undefined
                ? `<div style="display:flex; justify-content:space-between;"><span>Subtotal</span><span>₹${Number(pricing.subtotal || 0).toLocaleString("en-IN")}</span></div>`
                : ""
            }
            ${
              Number(pricing.discount || 0) > 0
                ? `<div style="display:flex; justify-content:space-between; color:#22c55e;"><span>Discount ${order.couponCode ? `(${escapeHtml(order.couponCode)})` : ""}</span><span>-₹${Number(pricing.discount || 0).toLocaleString("en-IN")}</span></div>`
                : ""
            }
            ${
              pricing.shippingCharge !== undefined || pricing.deliveryCharge !== undefined
                ? `<div style="display:flex; justify-content:space-between;"><span>Delivery</span><span>₹${Number(pricing.shippingCharge ?? pricing.deliveryCharge ?? 0).toLocaleString("en-IN")}</span></div>`
                : ""
            }
            <div style="display:flex; justify-content:space-between; font-weight:800; font-size:15.5px; padding-top:6px; border-top:1px solid var(--ca-border);">
              <span>Total Paid / Payable</span>
              <span>₹${Number(order.finalAmount || 0).toLocaleString("en-IN")}</span>
            </div>
          </div>
        </div>
      </div>

      <div style="display:flex; gap:10px; flex-wrap:wrap; justify-content:flex-end;">
        <button type="button" id="modalCloseOrdersBtn" class="ca-btn">Close</button>
        <button type="button" id="modalReorderBtn" class="ca-btn ca-btn-primary">
          <i class="fa-solid fa-rotate-right"></i> Reorder All Items
        </button>
      </div>
    `;

    document.getElementById("modalCloseOrdersBtn")?.addEventListener("click", closeOrderDetails);
    document.getElementById("modalReorderBtn")?.addEventListener("click", (e) => {
      handleReorder(order, e.currentTarget);
    });
  } catch {
    detailTitle.textContent = "Error";
    detailBody.innerHTML = `<p style="color:var(--ca-muted);">Unable to load order details right now.</p>`;
  }
}

async function loadMyOrders(customer) {
  showNotice("");
  const enabled = await isCustomerAccountsEnabled();
  if (!enabled) {
    ordersCache = [];
    renderDisabledState();
    return;
  }
  if (!customer) {
    ordersCache = [];
    renderLoginGate();
    return;
  }

  try {
    const res = await fetch("/api/customer/orders", {
      method: "GET",
      credentials: "include",
      headers: { "x-requested-with": "XMLHttpRequest" }
    });
    if (res.status === 401) {
      ordersCache = [];
      renderLoginGate();
      return;
    }
    if (res.status === 403) {
      ordersCache = [];
      renderDisabledState();
      return;
    }
    const data = await res.json().catch(() => ({}));
    ordersCache = Array.isArray(data?.orders) ? data.orders : [];
    renderOrdersList(ordersCache);

    const requestedOrderId = new URLSearchParams(window.location.search).get("order");
    if (requestedOrderId && ordersCache.some((o) => o.id === requestedOrderId)) {
      openOrderDetails(requestedOrderId);
    }
  } catch {
    showNotice("Could not load your orders. Please refresh the page.", "error");
  }
}

onCustomerAuthChange((customer) => {
  loadMyOrders(customer);
});

(async () => {
  const enabled = await isCustomerAccountsEnabled(true);
  if (!enabled) {
    renderDisabledState();
    return;
  }
  const customer = await getCustomerSession(true);
  await loadMyOrders(customer);
})();
