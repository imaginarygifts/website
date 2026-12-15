/* ============================================================================
   CUSTOMER ACCOUNT PAGE CONTROLLER
   Handles feature gating, sign-in prompt, profile editing, address book & links
============================================================================ */

import {
  getCustomerSession,
  isCustomerAccountsEnabled,
  onCustomerAuthChange,
  openCustomerLoginModal,
  updateCustomerProfile,
  logoutCustomer,
  formatDisplayPhone
} from "./customer-auth.js";
import { getWishlistIds } from "./wishlist.js";

const contentEl = document.getElementById("accountContent");
const logoutBtn = document.getElementById("accountLogoutBtn");
const navTabsEl = document.querySelector(".ca-nav-tabs");

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function fetchMyOrdersCount() {
  try {
    const res = await fetch("/api/customer/orders", {
      method: "GET",
      credentials: "include",
      headers: { "x-requested-with": "XMLHttpRequest" }
    });
    if (!res.ok) return { count: 0, recent: [] };
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data?.orders) ? data.orders : [];
    return { count: list.length, recent: list.slice(0, 3) };
  } catch {
    return { count: 0, recent: [] };
  }
}

function renderDisabledState() {
  if (logoutBtn) logoutBtn.style.display = "none";
  if (navTabsEl) navTabsEl.style.display = "none";
  if (!contentEl) return;

  contentEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-store"></i>
      <h2>Customer Accounts Disabled</h2>
      <p>
        Customer sign-in, wishlist, and order history are currently turned off for this store.
        You can browse and place orders directly from our shop.
      </p>
      <a href="/shop" class="ca-btn ca-btn-primary">
        <i class="fa-solid fa-bag-shopping"></i> Continue Shopping
      </a>
    </div>
  `;
}

function renderGuestState() {
  if (logoutBtn) logoutBtn.style.display = "none";
  if (navTabsEl) navTabsEl.style.display = "";
  if (!contentEl) return;

  contentEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-circle-user"></i>
      <h2>Sign In to Your Account</h2>
      <p>
        Sign in to manage your profile, view your order history, reorder favorite items, and access your saved wishlist.
      </p>
      <div style="display:flex; flex-wrap:wrap; justify-content:center; gap:10px;">
        <button type="button" id="accountGuestLoginBtn" class="ca-btn ca-btn-primary">
          <i class="fa-solid fa-right-to-bracket"></i> Sign In
        </button>
      </div>
    </div>
  `;

  document.getElementById("accountGuestLoginBtn")?.addEventListener("click", () => {
    openCustomerLoginModal();
  });
}

async function renderLoggedInState(customer) {
  if (logoutBtn) logoutBtn.style.display = "inline-flex";
  if (navTabsEl) navTabsEl.style.display = "";
  if (!contentEl) return;

  const displayName = String(customer.name || "").trim() || formatDisplayPhone(customer.phone) || "Customer";
  const initial = displayName.replace(/[^a-zA-Z0-9]/g, "").charAt(0).toUpperCase() || "U";
  const addr = customer.address || {};
  const wishlistCount = getWishlistIds().length;
  const { count: ordersCount, recent } = await fetchMyOrdersCount();

  const recentOrdersHtml = recent.length
    ? recent
        .map((ord) => {
          const dt = ord.createdAt
            ? new Date(ord.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : "";
          const status = String(ord.orderStatus || "placed").toLowerCase();
          return `
            <a href="/my-orders.html?order=${encodeURIComponent(ord.id)}" class="order-card" style="display:block; text-decoration:none;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                <div>
                  <div class="order-num">${escapeHtml(ord.orderNumber || ord.id)}</div>
                  <div class="order-date">${escapeHtml(dt)}</div>
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                  <span class="order-status-badge ${escapeHtml(status)}">${escapeHtml(ord.orderStatus || "Placed")}</span>
                  <strong style="color:var(--ca-text);">₹${Number(ord.finalAmount || 0).toLocaleString("en-IN")}</strong>
                </div>
              </div>
            </a>
          `;
        })
        .join("")
    : `<p style="color:var(--ca-muted); font-size:13.5px; margin:6px 0 0;">No orders placed yet. Start shopping and your orders will appear here.</p>`;

  contentEl.innerHTML = `
    <div class="ca-stats-row">
      <a href="/my-orders.html" class="ca-stat-card">
        <span class="ca-stat-label"><i class="fa-solid fa-box"></i> Total Orders</span>
        <span class="ca-stat-value">${ordersCount}</span>
      </a>
      <a href="/wishlist.html" class="ca-stat-card">
        <span class="ca-stat-label"><i class="fa-solid fa-heart" style="color:#f43f5e;"></i> Wishlist Items</span>
        <span class="ca-stat-value">${wishlistCount}</span>
      </a>
      <div class="ca-stat-card">
        <span class="ca-stat-label"><i class="fa-solid fa-phone" style="color:#38bdf8;"></i> Mobile Number</span>
        <span class="ca-stat-value" style="font-size:16px; margin-top:4px;">${escapeHtml(formatDisplayPhone(customer.phone))}</span>
      </div>
    </div>

    <div class="ca-grid-2">
      <section class="ca-card">
        <div class="ca-profile-header">
          <span class="ca-avatar-lg">${escapeHtml(initial)}</span>
          <div>
            <h2 style="margin:0 0 6px; font-size:19px;">${escapeHtml(displayName)}</h2>
            <span class="ca-verified-chip">
              <i class="fa-solid fa-circle-check"></i> Verified Account
            </span>
          </div>
        </div>

        <div id="profileSaveNotice" class="otp-status-banner"></div>

        <form id="customerProfileForm" class="ca-form-grid" novalidate>
          <div>
            <label for="profName" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">Full Name</label>
            <input type="text" id="profName" class="otp-input" maxlength="80" placeholder="Enter your name" value="${escapeHtml(customer.name || "")}">
          </div>
          <div>
            <label for="profEmail" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">Email (Optional)</label>
            <input type="email" id="profEmail" class="otp-input" maxlength="120" placeholder="you@example.com" value="${escapeHtml(customer.email || "")}">
          </div>
          <div class="full">
            <label for="profLine1" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">Address Line 1</label>
            <input type="text" id="profLine1" class="otp-input" maxlength="220" placeholder="House / Flat / Street" value="${escapeHtml(addr.line1 || "")}">
          </div>
          <div class="full">
            <label for="profLine2" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">Landmark / Area</label>
            <input type="text" id="profLine2" class="otp-input" maxlength="160" placeholder="Landmark (Optional)" value="${escapeHtml(addr.line2 || "")}">
          </div>
          <div>
            <label for="profCity" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">City</label>
            <input type="text" id="profCity" class="otp-input" maxlength="80" placeholder="City" value="${escapeHtml(addr.city || "")}">
          </div>
          <div>
            <label for="profState" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">State</label>
            <input type="text" id="profState" class="otp-input" maxlength="80" placeholder="State" value="${escapeHtml(addr.state || "")}">
          </div>
          <div class="full">
            <label for="profPincode" style="display:block; font-size:12.5px; font-weight:700; margin-bottom:6px;">Pincode</label>
            <input type="text" id="profPincode" class="otp-input" maxlength="16" placeholder="6-digit Pincode" value="${escapeHtml(addr.pincode || "")}">
          </div>
          <div class="full" style="margin-top:4px;">
            <button type="submit" id="saveProfileBtn" class="ca-btn ca-btn-primary" style="width:100%;">
              <i class="fa-solid fa-floppy-disk"></i> Save Profile Details
            </button>
          </div>
        </form>
      </section>

      <section class="ca-card" style="display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <h2 style="margin:0; font-size:18px;">Recent Orders</h2>
          <a href="/my-orders.html" class="ca-btn" style="padding:7px 12px; font-size:12.5px;">View All</a>
        </div>
        <div class="orders-list">${recentOrdersHtml}</div>
        <div style="margin-top:auto; padding-top:12px; border-top:1px solid var(--ca-border); display:flex; gap:10px; flex-wrap:wrap;">
          <a href="/my-orders.html" class="ca-btn" style="flex:1;"><i class="fa-solid fa-box"></i> My Orders</a>
          <a href="/wishlist.html" class="ca-btn" style="flex:1;"><i class="fa-solid fa-heart" style="color:#f43f5e;"></i> Wishlist</a>
        </div>
      </section>
    </div>
  `;

  const form = document.getElementById("customerProfileForm");
  const notice = document.getElementById("profileSaveNotice");
  const saveBtn = document.getElementById("saveProfileBtn");

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (notice) {
      notice.className = "otp-status-banner";
      notice.textContent = "";
    }
    if (saveBtn) saveBtn.disabled = true;

    try {
      await updateCustomerProfile({
        name: document.getElementById("profName")?.value || "",
        email: document.getElementById("profEmail")?.value || "",
        address: {
          line1: document.getElementById("profLine1")?.value || "",
          line2: document.getElementById("profLine2")?.value || "",
          city: document.getElementById("profCity")?.value || "",
          state: document.getElementById("profState")?.value || "",
          pincode: document.getElementById("profPincode")?.value || ""
        }
      });
      if (notice) {
        notice.className = "otp-status-banner show success";
        notice.textContent = "Profile saved! Your details will auto-fill during checkout.";
      }
    } catch (err) {
      if (notice) {
        notice.className = "otp-status-banner show error";
        notice.textContent = err?.message || "Could not save profile.";
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });
}

async function renderPage(customer) {
  const enabled = await isCustomerAccountsEnabled();
  if (!enabled) {
    renderDisabledState();
    return;
  }
  if (!customer) {
    renderGuestState();
  } else {
    await renderLoggedInState(customer);
  }
}

logoutBtn?.addEventListener("click", async () => {
  logoutBtn.disabled = true;
  await logoutCustomer();
  logoutBtn.disabled = false;
  renderGuestState();
});

onCustomerAuthChange((customer) => {
  renderPage(customer);
});

(async () => {
  const enabled = await isCustomerAccountsEnabled(true);
  if (!enabled) {
    renderDisabledState();
    return;
  }
  const customer = await getCustomerSession(true);
  await renderPage(customer);
})();
