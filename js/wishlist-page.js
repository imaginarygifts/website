/* ============================================================================
   CUSTOMER WISHLIST PAGE CONTROLLER
   Gated by Admin Setting & compulsory login; renders compact horizontal cards
============================================================================ */

import { db, collection, getDocs } from "./cloudflare-api.js";
import { buildProductUrl } from "./seo-utils.js";
import { addToCart, openCart } from "./cart.js";
import {
  getCustomerSession,
  getCachedCustomer,
  isCustomerAccountsEnabled,
  onCustomerAuthChange,
  openCustomerLoginModal,
  requireCustomerLogin
} from "./customer-auth.js";
import { getWishlistIds, toggleWishlist } from "./wishlist.js";

const containerEl = document.getElementById("wishlistContainer");
const subtitleEl = document.getElementById("wishlistSubtitle");
const navTabsEl = document.querySelector(".ca-nav-tabs");

let allProductsMap = new Map();
let productsLoaded = false;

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

function getProductPrimaryImage(product) {
  if (Array.isArray(product?.images) && product.images.length) {
    const first = product.images[0];
    if (typeof first === "string") return safeMediaUrl(first);
    return safeMediaUrl(first?.url || first?.src || "");
  }
  return safeMediaUrl(product?.image || product?.imageUrl || product?.thumbnail || "");
}

function getPricing(product) {
  const rawPrice = Number(product?.price ?? product?.pricing?.price ?? 0) || 0;
  const rawSale = Number(product?.salePrice ?? product?.pricing?.salePrice ?? 0) || 0;
  const rawMrp = Number(product?.mrp ?? product?.originalPrice ?? rawPrice) || rawPrice;
  const sale = rawSale > 0 ? rawSale : rawPrice;
  const mrp = rawMrp > sale ? rawMrp : sale;
  const discountPct = mrp > sale && mrp > 0 ? Math.round(((mrp - sale) / mrp) * 100) : 0;
  return { sale, mrp, discountPct };
}

async function ensureProductsLoaded() {
  if (productsLoaded) return;
  const snap = await getDocs(collection(db, "products"));
  allProductsMap = new Map();
  snap.docs.forEach((d) => {
    const data = d.data();
    if (data && data.published !== false && data.active !== false) {
      allProductsMap.set(d.id, { id: d.id, ...data });
    }
  });
  productsLoaded = true;
}

function renderDisabledState() {
  if (navTabsEl) navTabsEl.style.display = "none";
  if (subtitleEl) subtitleEl.textContent = "Wishlist is currently turned off for this store.";
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-store"></i>
      <h2>Wishlist Disabled</h2>
      <p>Customer login and wishlist are currently turned off for this store.</p>
      <a href="/shop" class="ca-btn ca-btn-primary">
        <i class="fa-solid fa-bag-shopping"></i> Continue Shopping
      </a>
    </div>
  `;
}

function renderLoginGate() {
  if (navTabsEl) navTabsEl.style.display = "";
  if (subtitleEl) subtitleEl.textContent = "Sign in to view and manage your saved products.";
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div class="ca-empty-state">
      <i class="fa-solid fa-heart"></i>
      <h2>Sign In to View Your Wishlist</h2>
      <p>Please sign in to save your favorite products and access your wishlist anytime.</p>
      <button type="button" id="wishlistLoginGateBtn" class="ca-btn ca-btn-primary">
        <i class="fa-solid fa-right-to-bracket"></i> Sign In
      </button>
    </div>
  `;
  document.getElementById("wishlistLoginGateBtn")?.addEventListener("click", () => {
    openCustomerLoginModal({
      subtitle: "Please sign in to view your saved wishlist."
    });
  });
}

async function renderWishlist() {
  if (!containerEl) return;

  const enabled = await isCustomerAccountsEnabled();
  if (!enabled) {
    renderDisabledState();
    return;
  }

  const customer = getCachedCustomer();
  if (!customer) {
    renderLoginGate();
    return;
  }

  if (navTabsEl) navTabsEl.style.display = "";
  const ids = getWishlistIds();
  const products = ids.map((id) => allProductsMap.get(id)).filter(Boolean);

  if (subtitleEl) {
    subtitleEl.textContent = products.length
      ? `You have ${products.length} saved product${products.length === 1 ? "" : "s"} in your wishlist.`
      : "Save products you love so you can easily find and order them later.";
  }

  if (!products.length) {
    containerEl.innerHTML = `
      <div class="ca-empty-state">
        <i class="fa-regular fa-heart"></i>
        <h2>Your Wishlist is Empty</h2>
        <p>Tap the heart icon on any product while browsing to save it here.</p>
        <a href="/shop" class="ca-btn ca-btn-primary"><i class="fa-solid fa-bag-shopping"></i> Explore Products</a>
      </div>
    `;
    return;
  }

  containerEl.innerHTML = `<div class="wishlist-list">${products
    .map((product) => {
      const img = getProductPrimaryImage(product);
      const name = String(product.name || product.title || "Product");
      const url = buildProductUrl(product);
      const { sale, mrp, discountPct } = getPricing(product);

      return `
        <article class="wishlist-card" data-product-id="${escapeHtml(product.id)}">
          <a href="${escapeHtml(url)}" class="wishlist-card-thumb" aria-label="${escapeHtml(name)}">
            ${
              img
                ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(name)}" loading="lazy">`
                : `<i class="fa-solid fa-image" style="font-size:20px;"></i>`
            }
          </a>

          <div class="wishlist-card-info">
            <a href="${escapeHtml(url)}" class="wishlist-card-title">${escapeHtml(name)}</a>
            <div class="wishlist-card-price">
              <span class="sale">₹${sale.toLocaleString("en-IN")}</span>
              ${mrp > sale ? `<span class="mrp">₹${mrp.toLocaleString("en-IN")}</span>` : ""}
              ${discountPct > 0 ? `<span class="off">${discountPct}% off</span>` : ""}
            </div>
          </div>

          <div class="wishlist-card-actions">
            <button type="button" class="ca-btn ca-btn-primary" data-add-cart="${escapeHtml(product.id)}">
              <i class="fa-solid fa-cart-plus"></i> Add
            </button>
            <button
              type="button"
              class="wishlist-remove-btn"
              data-remove-wishlist="${escapeHtml(product.id)}"
              aria-label="Remove from wishlist"
              title="Remove from wishlist"
            >
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </article>
      `;
    })
    .join("")}</div>`;

  containerEl.querySelectorAll("[data-remove-wishlist]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pid = btn.getAttribute("data-remove-wishlist");
      if (!pid) return;
      await toggleWishlist(pid);
      renderWishlist();
    });
  });

  containerEl.querySelectorAll("[data-add-cart]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.getAttribute("data-add-cart");
      const product = allProductsMap.get(pid);
      if (!product) return;
      const auth = await requireCustomerLogin({
        subtitle: "Please sign in to add items to your cart."
      });
      if (!auth.allowed) return;
      const { sale, mrp } = getPricing(product);
      addToCart({
        id: product.id,
        name: String(product.name || product.title || "Product"),
        image: getProductPrimaryImage(product),
        price: sale,
        mrp,
        quantity: 1,
        deliveryCharge: Number(product.deliveryCharge || 0) || 0
      });
      if (typeof openCart === "function") openCart();
    });
  });
}

onCustomerAuthChange(() => {
  if (productsLoaded) renderWishlist();
});

window.addEventListener("shopcomWishlistChanged", () => {
  if (productsLoaded) renderWishlist();
});

(async () => {
  const enabled = await isCustomerAccountsEnabled(true);
  if (!enabled) {
    renderDisabledState();
    return;
  }
  await Promise.all([
    getCustomerSession(true),
    ensureProductsLoaded()
  ]);
  await renderWishlist();
})();
