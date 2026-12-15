/* ============================================================================
   FRONTEND WISHLIST SYSTEM
   Gated by Admin Setting (enableCustomerAccounts) & compulsory customer login
============================================================================ */

import {
  getCachedCustomer,
  isCustomerAccountsEnabled,
  requireCustomerLogin,
  onCustomerAuthChange
} from "./customer-auth.js";

function sanitizeIds(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || "").trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 100) break;
  }
  return out;
}

export function getWishlistIds() {
  const customer = getCachedCustomer();
  if (customer && Array.isArray(customer.wishlist)) {
    return sanitizeIds(customer.wishlist);
  }
  return [];
}

function emitWishlistChanged(ids) {
  window.dispatchEvent(
    new CustomEvent("shopcomWishlistChanged", {
      detail: { wishlist: ids }
    })
  );
  syncAllWishlistButtons(ids);
}

export function isWishlisted(productId) {
  const id = String(productId || "").trim();
  if (!id) return false;
  return getWishlistIds().includes(id);
}

export function updateWishlistButtonVisual(button, active) {
  if (!button) return;
  button.classList.toggle("active", Boolean(active));
  button.setAttribute("aria-pressed", active ? "true" : "false");
  button.setAttribute(
    "aria-label",
    active ? "Remove from wishlist" : "Add to wishlist"
  );

  const icon = button.querySelector("i");
  if (icon) {
    icon.className = active ? "fa-solid fa-heart" : "fa-regular fa-heart";
  } else if (button.classList.contains("product-wishlist")) {
    button.textContent = active ? "♥" : "♡";
  }

  const labelSpan = button.querySelector("[data-wishlist-label]");
  if (labelSpan) {
    labelSpan.textContent = active ? "Saved in Wishlist" : "Add to Wishlist";
  }
}

export function syncAllWishlistButtons(ids = getWishlistIds()) {
  const idSet = new Set(ids);
  document.querySelectorAll("[data-wishlist-product-id]").forEach((btn) => {
    const pid = String(btn.getAttribute("data-wishlist-product-id") || "").trim();
    updateWishlistButtonVisual(btn, idSet.has(pid));
  });
}

export async function toggleWishlist(productId) {
  const id = String(productId || "").trim();
  if (!id) return { wishlisted: false, wishlist: getWishlistIds() };

  const enabled = await isCustomerAccountsEnabled();
  if (!enabled) {
    return { wishlisted: false, wishlist: [] };
  }

  const auth = await requireCustomerLogin({
    subtitle: "Please sign in to save items to your wishlist."
  });
  if (!auth.allowed || !auth.customer) {
    return { wishlisted: false, wishlist: getWishlistIds() };
  }

  const customer = auth.customer;
  const current = sanitizeIds(customer.wishlist);
  const exists = current.includes(id);
  const next = exists ? current.filter((x) => x !== id) : [id, ...current];

  customer.wishlist = next;
  emitWishlistChanged(next);

  try {
    const res = await fetch("/api/customer/wishlist", {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        "x-requested-with": "XMLHttpRequest"
      },
      body: JSON.stringify({
        action: exists ? "remove" : "add",
        productId: id
      })
    });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data?.wishlist)) {
      const synced = sanitizeIds(data.wishlist);
      customer.wishlist = synced;
      emitWishlistChanged(synced);
      return { wishlisted: synced.includes(id), wishlist: synced };
    }
  } catch {
    // Keep optimistic state on transient network hiccup
  }

  return { wishlisted: !exists, wishlist: next };
}

onCustomerAuthChange((customer) => {
  if (customer && Array.isArray(customer.wishlist)) {
    emitWishlistChanged(sanitizeIds(customer.wishlist));
  } else {
    emitWishlistChanged([]);
  }
});

// Sync feature visibility class on every page using wishlist
isCustomerAccountsEnabled().catch(() => false);

window.toggleShopcomWishlist = toggleWishlist;
window.syncShopcomWishlistButtons = syncAllWishlistButtons;
