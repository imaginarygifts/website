/* ============================================================================
   STOREFRONT ANALYTICS, CUSTOMER ENGAGEMENT & WEB PUSH NOTIFICATIONS
   Automatically loaded via site-settings.js on all storefront pages.
============================================================================ */

const VISITOR_STORAGE_KEY = "ig_visitor_id";
const SEEN_NOTIFS_KEY = "ig_seen_notifs";
const LAST_POLL_KEY = "ig_notif_last_poll";
const DISMISS_KEY = "ig_notif_dismissed_at";
const SUB_SYNCED_KEY = "ig_notif_sub_synced";
const RECENT_CLICK_PREFIX = "ig_recent_click_";

const HEARTBEAT_INTERVAL_MS = 20000;
const NOTIF_POLL_INTERVAL_MS = 30000;
const POPUP_DELAY_MS = 2200;
const DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function isAdminPath() {
  const path = String(window.location.pathname || "").toLowerCase();
  return path.startsWith("/admin") || path.includes("/admin/");
}

function generateVisitorId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return "v_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  }
  return (
    "v_" +
    Date.now().toString(36) +
    "_" +
    Math.random().toString(36).slice(2, 12)
  );
}

function getVisitorId() {
  try {
    let id = localStorage.getItem(VISITOR_STORAGE_KEY);
    if (!id || id.length < 6) {
      id = generateVisitorId();
      localStorage.setItem(VISITOR_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return generateVisitorId();
  }
}

function getDeviceType() {
  const w = window.innerWidth || 0;
  if (w > 0 && w < 768) return "mobile";
  if (w >= 768 && w < 1024) return "tablet";
  return "desktop";
}

function getProductIdFromUrl(href) {
  try {
    const parsed = new URL(href, window.location.origin);
    if (!parsed.pathname.toLowerCase().includes("product")) return "";
    const queryId = String(parsed.searchParams.get("id") || "").trim();
    if (queryId) return queryId;
    if (
      href === window.location.href &&
      typeof window.__activeProductId === "string" &&
      window.__activeProductId.trim()
    ) {
      return window.__activeProductId.trim();
    }
    return "";
  } catch {
    return "";
  }
}

function getCurrentProductId() {
  if (typeof window.__activeProductId === "string" && window.__activeProductId.trim()) {
    return window.__activeProductId.trim();
  }
  return getProductIdFromUrl(window.location.href);
}

function readCartSnapshot() {
  try {
    const raw = localStorage.getItem("storeCart");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, 25)
      .map((item) => {
        const qty = Math.max(1, Math.min(999, Number(item?.quantity || item?.qty || 1) || 1));
        const price = Math.max(
          0,
          Number(item?.price ?? item?.salePrice ?? item?.unitPrice ?? item?.mrp ?? 0) || 0
        );
        return {
          productId: String(item?.productId || item?.id || "").trim().slice(0, 120),
          name: String(item?.name || item?.title || "Product").trim().slice(0, 160),
          image: String(item?.image || item?.images?.[0] || "").trim().slice(0, 300),
          price,
          quantity: qty
        };
      })
      .filter((item) => item.productId || item.name);
  } catch {
    return [];
  }
}

function sendAnalyticsEvent(payload, useBeacon = false) {
  const body = JSON.stringify({
    visitorId: getVisitorId(),
    deviceType: getDeviceType(),
    page: (window.location.pathname + window.location.search).slice(0, 200),
    ...payload
  });

  if (useBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    try {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon("/api/analytics/event", blob)) {
        return;
      }
    } catch {}
  }

  fetch("/api/analytics/event", {
    method: "POST",
    credentials: "same-origin",
    keepalive: useBeacon,
    headers: {
      "Content-Type": "application/json"
    },
    body
  }).catch(() => {});
}

function wasRecentlyClicked(productId) {
  try {
    const key = RECENT_CLICK_PREFIX + productId;
    const prev = Number(sessionStorage.getItem(key) || 0);
    return prev > 0 && Date.now() - prev < 12000;
  } catch {
    return false;
  }
}

function markRecentlyClicked(productId) {
  try {
    sessionStorage.setItem(RECENT_CLICK_PREFIX + productId, String(Date.now()));
  } catch {}
}

function trackProductClick(productId, productName = "", useBeacon = false) {
  const id = String(productId || "").trim();
  if (!id || wasRecentlyClicked(id)) return;
  markRecentlyClicked(id);
  sendAnalyticsEvent(
    {
      eventType: "product_click",
      productId: id,
      productName: String(productName || "").trim().slice(0, 160)
    },
    useBeacon
  );
}

function trackProductShare(productId = "") {
  const id = String(productId || getCurrentProductId() || "").trim();
  if (!id) return;
  const heading =
    document.querySelector("h1, .product-title, #productName")?.textContent?.trim() || "";
  sendAnalyticsEvent({
    eventType: "product_share",
    productId: id,
    productName: heading.slice(0, 160)
  });
}

/* ============================================================================
   WEB PUSH / BROWSER NOTIFICATIONS
============================================================================ */

let swRegistrationPromise = null;
let pollTimer = null;

function sanitizeNavUrl(rawUrl) {
  const value = String(rawUrl || "/").trim();
  if (!value) return "/";
  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }
  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {}
  return "/";
}

async function ensurePushServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register("/push-sw.js")
      .catch(() => null);
  }
  return swRegistrationPromise;
}

async function syncPushSubscription(permission) {
  const visitorId = getVisitorId();
  let pushSubscription = null;

  if (permission === "granted") {
    try {
      const reg = await ensurePushServiceWorker();
      if (reg && reg.pushManager) {
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          pushSubscription = existing.toJSON ? existing.toJSON() : existing;
        }
      }
    } catch {}
  }

  try {
    await fetch("/api/notifications/subscribe", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        visitorId,
        permission,
        pushEnabled: permission === "granted",
        subscription: pushSubscription,
        deviceType: getDeviceType()
      })
    });
    sessionStorage.setItem(SUB_SYNCED_KEY, permission);
  } catch {}
}

function getSeenNotifIds() {
  try {
    const raw = localStorage.getItem(SEEN_NOTIFS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function markNotifSeen(id) {
  try {
    const current = getSeenNotifIds();
    if (!current.includes(id)) {
      current.push(id);
      localStorage.setItem(SEEN_NOTIFS_KEY, JSON.stringify(current.slice(-100)));
    }
  } catch {}
}

async function showBrowserNotification(notif) {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  const title = String(notif.title || "Imaginary Gifts").slice(0, 120);
  const body = String(notif.message || notif.body || "").slice(0, 400);
  const url = sanitizeNavUrl(notif.url || "/");
  const icon =
    document.querySelector("#siteLogo, [data-site-logo]")?.getAttribute("src") ||
    "/favicon.ico";

  const options = {
    body,
    icon,
    tag: notif.id ? `ig-notif-${notif.id}` : undefined,
    data: { url }
  };

  if (notif.imageUrl) {
    options.image = notif.imageUrl;
  }

  try {
    const reg = await ensurePushServiceWorker();
    if (reg && typeof reg.showNotification === "function") {
      await reg.showNotification(title, options);
      return;
    }
  } catch {}

  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      window.location.href = url;
      n.close();
    };
  } catch {}
}

async function pollNotifications() {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  const visitorId = getVisitorId();
  let since = "";
  try {
    since = localStorage.getItem(LAST_POLL_KEY) || "";
  } catch {}

  const params = new URLSearchParams({ visitorId });
  if (since) params.set("since", since);

  try {
    const response = await fetch("/api/notifications/poll?" + params.toString(), {
      credentials: "same-origin"
    });
    if (!response.ok) return;
    const data = await response.json();
    const list = Array.isArray(data?.notifications) ? data.notifications : [];
    const seen = new Set(getSeenNotifIds());

    for (const item of list) {
      if (!item?.id || seen.has(item.id)) continue;
      markNotifSeen(item.id);
      await showBrowserNotification(item);
    }

    if (data?.serverTime) {
      try {
        localStorage.setItem(LAST_POLL_KEY, String(Number(data.serverTime) || Date.now()));
      } catch {}
    } else if (list.length > 0) {
      try {
        const latest = Math.max(...list.map((n) => Number(n.createdAt) || 0), Date.now());
        localStorage.setItem(LAST_POLL_KEY, String(latest));
      } catch {}
    }
  } catch {}
}

function startNotificationPolling() {
  if (pollTimer) return;
  pollNotifications();
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") {
      pollNotifications();
    }
  }, NOTIF_POLL_INTERVAL_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      pollNotifications();
    }
  });
}

function injectPushPopupStyles() {
  if (document.getElementById("igPushPopupStyles")) return;
  const style = document.createElement("style");
  style.id = "igPushPopupStyles";
  style.textContent = `
    .ig-push-popup {
      position: fixed;
      right: 20px;
      bottom: 20px;
      width: min(360px, calc(100vw - 28px));
      background: #131822;
      color: #f3f6fb;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 14px;
      padding: 16px;
      box-shadow: 0 20px 44px rgba(0, 0, 0, 0.42);
      z-index: 9998;
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      transform: translateY(18px);
      opacity: 0;
      transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease;
    }
    html[data-theme="light"] .ig-push-popup {
      background: #ffffff;
      color: #111827;
      border-color: rgba(17, 24, 39, 0.12);
      box-shadow: 0 20px 44px rgba(15, 23, 42, 0.16);
    }
    .ig-push-popup.visible {
      transform: translateY(0);
      opacity: 1;
    }
    .ig-push-head {
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }
    .ig-push-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: rgba(16, 185, 129, 0.14);
      color: #10b981;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .ig-push-title {
      font-size: 14px;
      font-weight: 700;
      line-height: 1.3;
      margin: 0 0 4px;
    }
    .ig-push-desc {
      font-size: 12.5px;
      line-height: 1.45;
      color: #9ca3af;
      margin: 0;
    }
    html[data-theme="light"] .ig-push-desc {
      color: #4b5563;
    }
    .ig-push-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 14px;
    }
    .ig-push-btn {
      border-radius: 8px;
      font-size: 12.5px;
      font-weight: 600;
      padding: 8px 13px;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background 0.15s ease, opacity 0.15s ease;
    }
    .ig-push-btn-dismiss {
      background: transparent;
      border-color: rgba(255, 255, 255, 0.14);
      color: #cbd5e1;
    }
    html[data-theme="light"] .ig-push-btn-dismiss {
      border-color: rgba(17, 24, 39, 0.16);
      color: #374151;
    }
    .ig-push-btn-dismiss:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .ig-push-btn-allow {
      background: #10b981;
      color: #052e22;
    }
    .ig-push-btn-allow:hover {
      background: #34d399;
    }
    @media (max-width: 640px) {
      .ig-push-popup {
        right: 14px;
        left: 14px;
        bottom: 76px;
        width: auto;
      }
    }
  `;
  document.head.appendChild(style);
}

function shouldShowPushPopup() {
  if (!("Notification" in window)) return false;
  if (Notification.permission !== "default") return false;
  try {
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0);
    if (dismissedAt && Date.now() - dismissedAt < DISMISS_COOLDOWN_MS) {
      return false;
    }
  } catch {}
  return true;
}

function mountPushPermissionPopup() {
  if (!shouldShowPushPopup()) return;
  if (document.getElementById("igPushPopup")) return;

  injectPushPopupStyles();

  const companyName =
    document.documentElement.getAttribute("data-company") || "Imaginary Gifts";

  const popup = document.createElement("aside");
  popup.id = "igPushPopup";
  popup.className = "ig-push-popup";
  popup.setAttribute("role", "dialog");
  popup.setAttribute("aria-label", "Enable store notifications");

  const head = document.createElement("div");
  head.className = "ig-push-head";

  const iconWrap = document.createElement("div");
  iconWrap.className = "ig-push-icon";
  iconWrap.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;

  const copy = document.createElement("div");
  const titleEl = document.createElement("p");
  titleEl.className = "ig-push-title";
  titleEl.textContent = `Get updates from ${companyName}`;

  const descEl = document.createElement("p");
  descEl.className = "ig-push-desc";
  descEl.textContent =
    "Allow web notifications for exclusive offers, cart reminders, and new arrivals.";

  copy.appendChild(titleEl);
  copy.appendChild(descEl);
  head.appendChild(iconWrap);
  head.appendChild(copy);

  const actions = document.createElement("div");
  actions.className = "ig-push-actions";

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "ig-push-btn ig-push-btn-dismiss";
  dismissBtn.textContent = "Not Now";

  const allowBtn = document.createElement("button");
  allowBtn.type = "button";
  allowBtn.className = "ig-push-btn ig-push-btn-allow";
  allowBtn.textContent = "Allow";

  actions.appendChild(dismissBtn);
  actions.appendChild(allowBtn);

  popup.appendChild(head);
  popup.appendChild(actions);
  document.body.appendChild(popup);

  requestAnimationFrame(() => {
    popup.classList.add("visible");
  });

  const closePopup = () => {
    popup.classList.remove("visible");
    setTimeout(() => popup.remove(), 260);
  };

  dismissBtn.addEventListener("click", () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    closePopup();
  });

  allowBtn.addEventListener("click", async () => {
    allowBtn.disabled = true;
    allowBtn.textContent = "Enabling...";
    try {
      const result = await Notification.requestPermission();
      await syncPushSubscription(result);
      if (result === "granted") {
        await showBrowserNotification({
          id: "welcome-" + Date.now(),
          title: `${companyName} Notifications Enabled`,
          message: "You will now receive instant updates and special offers here.",
          url: "/shop.html"
        });
        startNotificationPolling();
      }
    } catch {
      // Ignore permission errors gracefully
    } finally {
      closePopup();
    }
  });
}

/* ============================================================================
   INIT TRACKING & NOTIFICATIONS
============================================================================ */

function initStorefrontTracker() {
  if (isAdminPath()) return;

  // Expose helpers for share.js and checkout
  window.__getVisitorId = getVisitorId;
  window.__trackProductShare = trackProductShare;
  window.__trackProductClick = trackProductClick;

  // 1. Track clicks on product links across homepage, shop, catalogue, related items
  document.addEventListener("click", (event) => {
    const link = event.target?.closest?.('a[href*="product.html"], a[href*="/product/"]');
    if (!link) return;
    const productId =
      String(link.dataset?.productId || "").trim() ||
      getProductIdFromUrl(link.getAttribute("href") || "");
    if (!productId) return;
    const cardTitle =
      link.querySelector(".product-name, .product-title, h3, h4")?.textContent?.trim() ||
      link.getAttribute("title") ||
      "";
    trackProductClick(productId, cardTitle, true);
  });

  // 2. If currently on a product page, record product click (deduped) + active dwell time
  let activeProductId = getCurrentProductId();
  if (activeProductId) {
    trackProductClick(activeProductId, "", false);
  }

  window.addEventListener("igProductResolved", (event) => {
    const resolvedId = String(event?.detail?.id || window.__activeProductId || "").trim();
    if (!resolvedId) return;
    activeProductId = resolvedId;
    trackProductClick(resolvedId, String(event?.detail?.name || ""), false);
  });

  // 3. Active visible time tracker (pauses when tab is hidden)
  let lastTick = Date.now();
  let pendingSiteMs = 0;
  let pendingProductMs = 0;

  function accumulateVisibleTime() {
    const now = Date.now();
    if (document.visibilityState === "visible") {
      const delta = Math.max(0, Math.min(60000, now - lastTick));
      pendingSiteMs += delta;
      if (activeProductId) {
        pendingProductMs += delta;
      }
    }
    lastTick = now;
  }

  function flushTimeMetrics(useBeacon = false) {
    accumulateVisibleTime();
    const siteSec = Math.floor(pendingSiteMs / 1000);
    if (siteSec >= 2) {
      pendingSiteMs -= siteSec * 1000;
      sendAnalyticsEvent(
        {
          eventType: "session_heartbeat",
          durationSec: siteSec,
          cartItems: readCartSnapshot()
        },
        useBeacon
      );
    }

    if (activeProductId && pendingProductMs >= 2000) {
      const productMs = Math.floor(pendingProductMs);
      pendingProductMs = 0;
      sendAnalyticsEvent(
        {
          eventType: "product_time",
          productId: activeProductId,
          durationMs: productMs
        },
        useBeacon
      );
    }
  }

  // Initial session heartbeat shortly after page load so visitor & cart are registered
  window.setTimeout(() => {
    sendAnalyticsEvent({
      eventType: "session_heartbeat",
      durationSec: 1,
      cartItems: readCartSnapshot()
    });
  }, 1500);

  window.setInterval(() => {
    if (document.visibilityState === "visible") {
      flushTimeMetrics(false);
    }
  }, HEARTBEAT_INTERVAL_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushTimeMetrics(true);
    } else {
      lastTick = Date.now();
    }
  });

  window.addEventListener("pagehide", () => {
    flushTimeMetrics(true);
  });

  // 4. Sync cart changes immediately for abandoned-cart detection
  const syncCartNow = () => {
    sendAnalyticsEvent({
      eventType: "cart_update",
      cartItems: readCartSnapshot()
    });
  };

  window.addEventListener("cartUpdated", syncCartNow);
  window.addEventListener("storage", (event) => {
    if (event.key === "storeCart") {
      syncCartNow();
    }
  });

  // 5. Web Push Notification popup & polling
  if ("Notification" in window) {
    if (Notification.permission === "granted") {
      ensurePushServiceWorker();
      if (sessionStorage.getItem(SUB_SYNCED_KEY) !== "granted") {
        syncPushSubscription("granted");
      }
      startNotificationPolling();
    } else if (Notification.permission === "default") {
      window.setTimeout(mountPushPermissionPopup, POPUP_DELAY_MS);
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initStorefrontTracker, { once: true });
} else {
  initStorefrontTracker();
}

export { getVisitorId, trackProductClick, trackProductShare };
