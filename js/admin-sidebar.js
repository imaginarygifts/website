import { auth, onAuthStateChanged, signOut } from "./cloudflare-api.js";

const NAV_ITEMS = [
  {
    href: "dashboard.html",
    match: ["dashboard"],
    label: "Dashboard",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>`
  },
  {
    href: "analytics.html",
    match: ["analytics"],
    label: "Analytics",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`
  },
  {
    href: "customers.html",
    match: ["customers"],
    label: "Customers",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
  },
  {
    href: "notifications.html",
    match: ["notifications"],
    label: "Notifications",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`
  },
  {
    href: "seo.html",
    match: ["seo"],
    label: "SEO Settings",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><path d="M11 7a4 4 0 0 1 4 4"/></svg>`
  },
  {
    href: "homepage-builder.html",
    match: ["homepage-builder"],
    label: "Page Builder",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`
  },
  {
    href: "orders.html",
    match: ["orders", "order-view"],
    label: "Orders",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`
  },
  {
    href: "products.html",
    match: ["products", "edit-product"],
    label: "Products",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`
  },
  {
    href: "add-product.html",
    match: ["add-product"],
    label: "Add Product",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`
  },
  {
    href: "gallery.html",
    match: ["gallery"],
    label: "Image Gallery",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`
  },
  {
    href: "categories.html",
    match: ["categories"],
    label: "Categories",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
  },
  {
    href: "tags.html",
    match: ["tags"],
    label: "Tags",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`
  },
  {
    href: "catalogue-manager.html",
    match: ["catalogue-manager"],
    label: "Catalogue Manager",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`
  },
  {
    href: "review.html",
    match: ["review", "reviews"],
    label: "Reviews",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
  },
  {
    href: "blogs.html",
    match: ["blogs", "blog"],
    label: "Blogs",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/><line x1="8" y1="15" x2="13" y2="15"/></svg>`
  },
  {
    href: "coupons.html",
    match: ["coupons"],
    label: "Coupons",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><line x1="9" y1="15" x2="15" y2="9"/><circle cx="9.5" cy="9.5" r="0.5"/><circle cx="14.5" cy="14.5" r="0.5"/></svg>`
  },
  {
    href: "excel.html",
    match: ["excel"],
    label: "Bulk Excel",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>`
  },
  {
    href: "api-integrations.html",
    match: ["api-integrations"],
    label: "API Integrations",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v6"/><path d="M12 16v6"/><path d="M4.93 4.93l4.24 4.24"/><path d="M14.83 14.83l4.24 4.24"/><path d="M2 12h6"/><path d="M16 12h6"/><path d="M4.93 19.07l4.24-4.24"/><path d="M14.83 9.17l4.24-4.24"/></svg>`
  },
  {
    href: "cleanup.html",
    match: ["cleanup"],
    label: "Storage Cleanup",
    icon: `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`
  }
];

const SETTINGS_ICON = `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

const LOGOUT_ICON = `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

const CLOSE_ICON = `<svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

function getCurrentSlug() {
  const path = window.location.pathname.replace(/\/+$/, "");
  const last = path.split("/").pop() || "dashboard";
  return last.replace(/\.html$/i, "").toLowerCase();
}

function getSidebarElements() {
  return {
    sidebar: document.getElementById("adminNavSidebar"),
    overlay: document.getElementById("adminNavOverlay")
  };
}

function openAdminSidebar() {
  const { sidebar, overlay } = getSidebarElements();
  if (!sidebar || !overlay) return;
  sidebar.classList.add("open");
  overlay.classList.add("open");
  sidebar.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeAdminSidebar() {
  const { sidebar, overlay } = getSidebarElements();
  if (!sidebar || !overlay) return;
  sidebar.classList.remove("open");
  overlay.classList.remove("open");
  sidebar.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

function toggleAdminSidebar() {
  const { sidebar } = getSidebarElements();
  if (!sidebar) return;
  if (sidebar.classList.contains("open")) {
    closeAdminSidebar();
  } else {
    openAdminSidebar();
  }
}

async function handleAdminLogout() {
  try {
    await signOut(auth);
  } catch (err) {
    console.error("Logout failed:", err);
  }
  window.location.href = "login.html";
}

function mountAdminSidebar() {
  if (document.getElementById("adminNavSidebar")) return;

  const currentSlug = getCurrentSlug();

  const overlay = document.createElement("div");
  overlay.id = "adminNavOverlay";
  overlay.className = "admin-nav-overlay";
  overlay.addEventListener("click", closeAdminSidebar);

  const sidebar = document.createElement("aside");
  sidebar.id = "adminNavSidebar";
  sidebar.className = "admin-nav-sidebar";
  sidebar.setAttribute("aria-label", "Admin Navigation");
  sidebar.setAttribute("aria-hidden", "true");

  const linksHtml = NAV_ITEMS.map((item) => {
    const isActive = item.match.includes(currentSlug);
    return `<a href="${item.href}" class="admin-nav-link${isActive ? " active" : ""}">${item.icon}<span>${item.label}</span></a>`;
  }).join("");

  const isSettingsActive = currentSlug === "settings";

  sidebar.innerHTML = `
    <div class="admin-nav-header">
      <div class="admin-nav-brand-wrap">
        <div class="admin-nav-brand">IG Admin Panel</div>
        <div class="admin-nav-email" id="adminNavEmail">Admin</div>
      </div>
      <button type="button" class="admin-nav-close" id="adminNavCloseBtn" aria-label="Close menu">${CLOSE_ICON}</button>
    </div>
    <nav class="admin-nav-menu">
      <div class="admin-nav-section-label">Manage Store</div>
      ${linksHtml}
    </nav>
    <div class="admin-nav-footer">
      <a href="settings.html" class="admin-nav-link${isSettingsActive ? " active" : ""}">${SETTINGS_ICON}<span>Settings</span></a>
      <button type="button" class="admin-nav-logout" id="adminNavLogoutBtn">${LOGOUT_ICON}<span>Logout</span></button>
    </div>
  `;

  document.body.appendChild(overlay);
  document.body.appendChild(sidebar);

  const closeBtn = document.getElementById("adminNavCloseBtn");
  if (closeBtn) closeBtn.addEventListener("click", closeAdminSidebar);

  const logoutBtn = document.getElementById("adminNavLogoutBtn");
  if (logoutBtn) logoutBtn.addEventListener("click", handleAdminLogout);

  sidebar.querySelectorAll("a.admin-nav-link").forEach((link) => {
    link.addEventListener("click", closeAdminSidebar);
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-admin-menu-toggle]");
    if (trigger) {
      event.preventDefault();
      toggleAdminSidebar();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAdminSidebar();
    }
  });

  onAuthStateChanged(auth, (user) => {
    const label = user?.email || "Admin";
    const navEmail = document.getElementById("adminNavEmail");
    if (navEmail) navEmail.textContent = label;
    const legacyEmail = document.getElementById("adminEmail");
    if (legacyEmail) legacyEmail.textContent = label;
  });
}

window.openAdminSidebar = openAdminSidebar;
window.closeAdminSidebar = closeAdminSidebar;
window.toggleSidebar = toggleAdminSidebar;
window.goSettings = () => {
  window.location.href = "settings.html";
};
if (!window.logout) {
  window.logout = handleAdminLogout;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountAdminSidebar);
} else {
  mountAdminSidebar();
}
