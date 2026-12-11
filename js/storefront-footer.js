/* ============================================================================
   STOREFRONT FOOTER MODULE
   Dynamically syncs logo, company name, about/description, WhatsApp, email,
   policy links, and copyright + shopcom.in attribution from Site Settings.
   ============================================================================ */

const FOOTER_CSS_HREF = "/css/storefront-footer.css";

function isAdminPath() {
  const path = String(window.location.pathname || "").toLowerCase();
  return path.startsWith("/admin");
}

function ensureFooterStylesheet() {
  if (document.querySelector('link[href*="storefront-footer.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = FOOTER_CSS_HREF;
  document.head.appendChild(link);
}

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text, maxLen = 220) {
  const clean = String(text || "").trim();
  if (!clean || clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trimEnd() + "…";
}

function formatPhoneDisplay(digits) {
  const d = String(digits || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.length === 12 && d.startsWith("91")) {
    return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  }
  if (d.length === 10) {
    return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  }
  return `+${d}`;
}

function isSafeImageSrc(src) {
  const s = String(src || "").trim();
  if (!s) return false;
  if (s.startsWith("/") && !s.startsWith("//")) return true;
  try {
    const parsed = new URL(s);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function pickFooterDescription(settings) {
  const seo = settings?.seo || {};
  const aboutClean = stripHtml(settings?.aboutUs || "");
  const metaDesc = stripHtml(seo.homeDescription || settings?.metaDescription || "");

  // Prefer meaningful About Us prose (> 25 chars), else fall back to website meta description
  if (aboutClean && aboutClean.length >= 25) {
    return truncateText(aboutClean, 220);
  }
  if (metaDesc) {
    return truncateText(metaDesc, 220);
  }
  if (aboutClean) {
    return truncateText(aboutClean, 220);
  }
  const name = settings?.companyName || seo.siteName || "our store";
  return `Shop curated and personalized products crafted to order from ${name}.`;
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function buildLinkColumn(title, links) {
  const col = createEl("div", "sf-col");
  col.appendChild(createEl("h3", "sf-col-title", title));

  const ul = createEl("ul", "sf-link-list");
  for (const item of links) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = item.href;
    a.textContent = item.label;
    li.appendChild(a);
    ul.appendChild(li);
  }
  col.appendChild(ul);
  return col;
}

function ensureFooterElement() {
  let footer = document.getElementById("siteFooter");
  if (footer) return footer;

  footer = document.createElement("footer");
  footer.id = "siteFooter";
  footer.className = "site-footer";
  footer.setAttribute("aria-label", "Site Footer");

  // Insert before floating/modal elements if present, else append to body
  const anchorBefore =
    document.getElementById("reviewPopup") ||
    document.querySelector(".share-button") ||
    document.querySelector(".igc-root");

  if (anchorBefore && anchorBefore.parentNode === document.body) {
    document.body.insertBefore(footer, anchorBefore);
  } else {
    document.body.appendChild(footer);
  }
  return footer;
}

export function renderStorefrontFooter(settings = {}) {
  if (isAdminPath()) return;

  ensureFooterStylesheet();
  const footer = ensureFooterElement();

  const seo = settings?.seo || {};
  const companyName = String(
    settings?.companyName || seo.siteName || "Imaginary Gifts"
  ).trim();
  const logoUrl = String(settings?.logoUrl || "").trim();
  const description = pickFooterDescription(settings);
  const whatsappDigits = String(settings?.whatsapp || "").replace(/\D/g, "");
  const email = String(settings?.email || "").trim();
  const contactSnippet = stripHtml(settings?.contactUs || "");
  const noteText = stripHtml(settings?.homepageNote || settings?.checkoutNote || "");
  const year = new Date().getFullYear();

  const inner = createEl("div", "site-footer-inner");
  const grid = createEl("div", "site-footer-grid");

  // 1. Brand Column
  const brandCol = createEl("div", "sf-brand");
  const logoLink = createEl("a", "sf-logo-link");
  logoLink.href = "/";
  logoLink.setAttribute("aria-label", companyName);

  if (isSafeImageSrc(logoUrl)) {
    const img = createEl("img", "sf-logo-img");
    img.src = logoUrl;
    img.alt = companyName;
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => {
      img.style.display = "none";
    });
    logoLink.appendChild(img);
  } else {
    logoLink.appendChild(createEl("span", "sf-brand-name", companyName));
  }
  brandCol.appendChild(logoLink);

  if (isSafeImageSrc(logoUrl)) {
    brandCol.appendChild(createEl("div", "sf-brand-name", companyName));
  }

  brandCol.appendChild(createEl("p", "sf-brand-desc", description));

  if (noteText) {
    brandCol.appendChild(createEl("p", "sf-brand-note", truncateText(noteText, 140)));
  }

  grid.appendChild(brandCol);

  // 2. Explore Column
  grid.appendChild(
    buildLinkColumn("Explore", [
      { label: "Home", href: "/" },
      { label: "Shop All", href: "/shop" },
      { label: "Catalogue", href: "/catalogue.html" },
      { label: "Blog", href: "/blog" }
    ])
  );

  // 3. Policies & Info Column
  grid.appendChild(
    buildLinkColumn("Customer Care", [
      { label: "About Us", href: "/aboutus" },
      { label: "Contact Us", href: "/contact-us" },
      { label: "Shipping Policy", href: "/shipping" },
      { label: "Refund Policy", href: "/refund" },
      { label: "Privacy Policy", href: "/privacy-policy" },
      { label: "Terms & Conditions", href: "/t&c" }
    ])
  );

  // 4. Contact Column (Synced from Site Settings)
  const contactCol = createEl("div", "sf-col");
  contactCol.appendChild(createEl("h3", "sf-col-title", "Get in Touch"));

  const contactList = createEl("ul", "sf-contact-list");

  if (whatsappDigits) {
    const li = createEl("li", "sf-contact-item");
    li.appendChild(createEl("span", "sf-contact-label", "WhatsApp"));
    const a = createEl("a", "sf-contact-value", formatPhoneDisplay(whatsappDigits));
    a.href = `https://wa.me/${whatsappDigits}`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    li.appendChild(a);
    contactList.appendChild(li);
  }

  if (email) {
    const li = createEl("li", "sf-contact-item");
    li.appendChild(createEl("span", "sf-contact-label", "Email"));
    const a = createEl("a", "sf-contact-value", email);
    a.href = `mailto:${email}`;
    li.appendChild(a);
    contactList.appendChild(li);
  }

  if (!whatsappDigits && !email) {
    const li = createEl("li", "sf-contact-item");
    const a = createEl("a", "sf-contact-value", "Contact Support");
    a.href = "/contact-us";
    li.appendChild(a);
    contactList.appendChild(li);
  } else if (contactSnippet && contactSnippet.length >= 16) {
    const li = createEl("li", "sf-contact-item");
    li.appendChild(createEl("span", "sf-contact-label", "Support"));
    li.appendChild(createEl("span", "sf-contact-value", truncateText(contactSnippet, 90)));
    contactList.appendChild(li);
  }

  contactCol.appendChild(contactList);
  grid.appendChild(contactCol);

  inner.appendChild(grid);

  // Bottom Copyright Bar
  const bottom = createEl("div", "site-footer-bottom");
  bottom.appendChild(
    createEl("p", "sf-copyright", `© ${year} ${companyName}. All rights reserved.`)
  );

  const credit = createEl("p", "sf-credit");
  credit.appendChild(document.createTextNode("Designed by "));
  const creditLink = document.createElement("a");
  creditLink.href = "https://shopcom.in";
  creditLink.target = "_blank";
  creditLink.rel = "noopener noreferrer";
  creditLink.textContent = "shopcom.in";
  credit.appendChild(creditLink);
  bottom.appendChild(credit);

  inner.appendChild(bottom);

  footer.textContent = "";
  footer.appendChild(inner);
}
