import {
  db,
  storage,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  ref,
  uploadBytes,
  getDownloadURL
} from "./cloudflare-api.js";
import { slugify, toAbsoluteUrl, truncateSeoText } from "./seo-utils.js";

const noticeBox = document.getElementById("seoNotice");
const kpiBox = document.getElementById("seoKpis");
const form = document.getElementById("seoForm");
const saveTopBtn = document.getElementById("saveSeoTopBtn");
const saveBtn = document.getElementById("saveSeoBtn");

const siteNameInput = document.getElementById("seoSiteName");
const canonicalBaseInput = document.getElementById("seoCanonicalBase");
const defaultOgImageInput = document.getElementById("seoDefaultOgImage");
const defaultOgUpload = document.getElementById("seoDefaultOgUpload");
const globalKeywordsInput = document.getElementById("seoGlobalKeywords");
const showPriceCheckbox = document.getElementById("seoShowPriceInShare");
const autoTagCatCheckbox = document.getElementById("seoAutoTagCategoryKeywords");

const homeTitleInput = document.getElementById("seoHomeTitle");
const homeDescInput = document.getElementById("seoHomeDescription");
const homeKeywordsInput = document.getElementById("seoHomeKeywords");
const homeOgImageInput = document.getElementById("seoHomeOgImage");
const homeOgUpload = document.getElementById("seoHomeOgUpload");

const shopTitleInput = document.getElementById("seoShopTitle");
const shopDescInput = document.getElementById("seoShopDescription");
const shopKeywordsInput = document.getElementById("seoShopKeywords");
const shopOgImageInput = document.getElementById("seoShopOgImage");
const shopOgUpload = document.getElementById("seoShopOgUpload");

const previewTabs = document.getElementById("previewTabs");
const waPreviewImg = document.getElementById("waPreviewImg");
const waPreviewTitle = document.getElementById("waPreviewTitle");
const waPreviewDesc = document.getElementById("waPreviewDesc");
const waPreviewDomain = document.getElementById("waPreviewDomain");
const waPreviewUrl = document.getElementById("waPreviewUrl");
const googlePreviewUrl = document.getElementById("googlePreviewUrl");
const googlePreviewTitle = document.getElementById("googlePreviewTitle");
const googlePreviewDesc = document.getElementById("googlePreviewDesc");

const productSlugStatus = document.getElementById("productSlugStatus");
const categorySlugStatus = document.getElementById("categorySlugStatus");
const syncSlugsBtn = document.getElementById("syncSlugsBtn");
const slugSyncHint = document.getElementById("slugSyncHint");

let generalSettings = {};
let productsList = [];
let categoriesList = [];
let activePreviewMode = "home";

function showNotice(msg, type = "warn") {
  if (!noticeBox) return;
  if (!msg) {
    noticeBox.classList.add("hidden");
    noticeBox.classList.remove("success", "error");
    noticeBox.textContent = "";
    return;
  }
  noticeBox.textContent = msg;
  noticeBox.classList.remove("hidden", "success", "error");
  if (type === "success") noticeBox.classList.add("success");
  if (type === "error") noticeBox.classList.add("error");
}

function updateCharCounters() {
  const setCount = (elId, val, ideal) => {
    const el = document.getElementById(elId);
    if (!el) return;
    const len = String(val || "").trim().length;
    el.textContent = `${len} / ${ideal}`;
  };
  setCount("homeTitleCount", homeTitleInput?.value, 60);
  setCount("homeDescCount", homeDescInput?.value, 160);
  setCount("shopTitleCount", shopTitleInput?.value, 60);
  setCount("shopDescCount", shopDescInput?.value, 160);
}

function getPreviewOrigin() {
  const raw = String(canonicalBaseInput?.value || "").trim().replace(/\/+$/, "");
  if (raw && /^https?:\/\//i.test(raw)) return raw;
  return window.location.origin;
}

function updateLivePreview() {
  updateCharCounters();

  const origin = getPreviewOrigin();
  let domain = origin.replace(/^https?:\/\//i, "");
  try {
    domain = new URL(origin).host;
  } catch {}

  const siteName =
    String(siteNameInput?.value || generalSettings.companyName || "Imaginary Gifts").trim();
  const fallbackLogo =
    String(defaultOgImageInput?.value || generalSettings.logoUrl || "").trim();

  let title = "";
  let desc = "";
  let img = "";
  let url = origin + "/";
  let isLogoStyle = true;

  if (activePreviewMode === "home") {
    title =
      String(homeTitleInput?.value || "").trim() ||
      generalSettings.siteTitle ||
      `${siteName} — Customized Gifts`;
    desc =
      String(homeDescInput?.value || "").trim() ||
      generalSettings.metaDescription ||
      `Shop customized and personalized gifts from ${siteName}.`;
    img = String(homeOgImageInput?.value || "").trim() || fallbackLogo;
    url = `${origin}/`;
  } else if (activePreviewMode === "shop") {
    title =
      String(shopTitleInput?.value || "").trim() || `Shop All Products | ${siteName}`;
    desc =
      String(shopDescInput?.value || "").trim() ||
      `Explore our full range of personalized gifts at ${siteName}.`;
    img = String(shopOgImageInput?.value || "").trim() || fallbackLogo;
    url = `${origin}/shop`;
  } else {
    const sample = productsList[0] || {
      name: "Custom LED Heart Photo Frame",
      description: "Personalized engraved acrylic LED photo lamp with warm glow and fast shipping.",
      basePrice: 899,
      salePrice: 599,
      images: []
    };
    const pName = String(sample.name || "Custom Product").trim();
    const baseP = Number(sample.basePrice || sample.price || 0) || 0;
    const saleP = Number(sample.salePrice || baseP || 0) || 0;
    const displayP = saleP > 0 ? saleP : baseP;
    const disc = baseP > saleP && saleP > 0 ? Math.round(((baseP - saleP) / baseP) * 100) : 0;
    const priceSuffix =
      showPriceCheckbox?.checked !== false && displayP > 0
        ? disc >= 5
          ? ` — ₹${Math.round(displayP).toLocaleString("en-IN")} (${disc}% OFF)`
          : ` — ₹${Math.round(displayP).toLocaleString("en-IN")}`
        : "";

    title = `${pName}${priceSuffix}`;
    desc = `In Stock · ${truncateSeoText(sample.description || `Buy ${pName} from ${siteName}.`, 140)}`;
    img = (Array.isArray(sample.images) && sample.images[0]) || fallbackLogo;
    const pSlug = slugify(sample.slug || pName) || "sample-product";
    url = `${origin}/product/${pSlug}`;
    isLogoStyle = !(Array.isArray(sample.images) && sample.images[0]);
  }

  const absImg = toAbsoluteUrl(img, origin);

  if (waPreviewTitle) waPreviewTitle.textContent = title;
  if (waPreviewDesc) waPreviewDesc.textContent = desc;
  if (waPreviewDomain) waPreviewDomain.textContent = domain;
  if (waPreviewUrl) waPreviewUrl.textContent = url;

  if (googlePreviewUrl) googlePreviewUrl.textContent = url;
  if (googlePreviewTitle) googlePreviewTitle.textContent = title;
  if (googlePreviewDesc) googlePreviewDesc.textContent = truncateSeoText(desc, 160);

  if (waPreviewImg) {
    if (absImg) {
      waPreviewImg.src = absImg;
      waPreviewImg.style.display = "block";
      waPreviewImg.classList.toggle("contain", isLogoStyle);
    } else {
      waPreviewImg.style.display = "none";
      waPreviewImg.removeAttribute("src");
    }
  }
}

function renderKpis() {
  const productsWithSlug = productsList.filter((p) => Boolean(slugify(p.slug || ""))).length;
  const productsWithKeywords = productsList.filter((p) => {
    if (Array.isArray(p.seoKeywords)) return p.seoKeywords.length > 0;
    return Boolean(String(p.seoKeywords || p.metaKeywords || "").trim());
  }).length;
  const catsWithSlug = categoriesList.filter((c) => Boolean(slugify(c.slug || ""))).length;
  const hasShareLogo = Boolean(
    String(defaultOgImageInput?.value || generalSettings.logoUrl || "").trim()
  );

  if (productSlugStatus) {
    productSlugStatus.textContent = `${productsWithSlug}/${productsList.length}`;
  }
  if (categorySlugStatus) {
    categorySlugStatus.textContent = `${catsWithSlug}/${categoriesList.length}`;
  }

  if (kpiBox) {
    kpiBox.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Product Slugs</span>
        <span class="kpi-value emerald">${productsWithSlug} / ${productsList.length}</span>
        <span class="kpi-meta">Clean /product/name URLs</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Category Slugs</span>
        <span class="kpi-value sky">${catsWithSlug} / ${categoriesList.length}</span>
        <span class="kpi-meta">Clean /category/name URLs</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Custom Product Keywords</span>
        <span class="kpi-value">${productsWithKeywords}</span>
        <span class="kpi-meta">+ tags &amp; categories auto-synced</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">WhatsApp Share Card</span>
        <span class="kpi-value ${hasShareLogo ? "emerald" : "amber"}">${hasShareLogo ? "Ready" : "Add Logo"}</span>
        <span class="kpi-meta">Server-rendered OpenGraph tags</span>
      </div>
    `;
  }
}

async function handleImageUpload(fileInput, targetTextInput) {
  const file = fileInput?.files?.[0];
  if (!file) return;
  showNotice("Uploading share image...", "warn");
  try {
    const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
    const imgRef = ref(storage, `settings/seo/${Date.now()}-${cleanName}`);
    await uploadBytes(imgRef, file);
    const url = await getDownloadURL(imgRef);
    if (targetTextInput) {
      targetTextInput.value = url;
    }
    updateLivePreview();
    renderKpis();
    showNotice("Image uploaded! Click Save SEO Settings to apply.", "success");
  } catch (err) {
    showNotice(err?.message || "Image upload failed.", "error");
  } finally {
    fileInput.value = "";
  }
}

async function loadSeoSettings() {
  showNotice("");
  const [generalSnap, seoSnap, productsSnap, categoriesSnap] = await Promise.all([
    getDoc(doc(db, "settings", "general")).catch(() => ({ exists: () => false, data: () => ({}) })),
    getDoc(doc(db, "settings", "seo")).catch(() => ({ exists: () => false, data: () => ({}) })),
    getDocs(collection(db, "products")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "categories")).catch(() => ({ docs: [] }))
  ]);

  generalSettings = generalSnap.exists() ? generalSnap.data() || {} : {};
  const seo = seoSnap.exists() ? seoSnap.data() || {} : {};

  productsList = (productsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  categoriesList = (categoriesSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));

  if (siteNameInput) siteNameInput.value = seo.siteName || generalSettings.companyName || "";
  if (canonicalBaseInput) canonicalBaseInput.value = seo.canonicalBaseUrl || "";
  if (defaultOgImageInput) defaultOgImageInput.value = seo.defaultOgImage || generalSettings.logoUrl || "";
  if (globalKeywordsInput) globalKeywordsInput.value = seo.globalKeywords || generalSettings.metaKeywords || "";
  if (showPriceCheckbox) showPriceCheckbox.checked = seo.showPriceInShare !== false;
  if (autoTagCatCheckbox) autoTagCatCheckbox.checked = seo.autoTagCategoryKeywords !== false;

  if (homeTitleInput) homeTitleInput.value = seo.homeTitle || generalSettings.siteTitle || "";
  if (homeDescInput) homeDescInput.value = seo.homeDescription || generalSettings.metaDescription || "";
  if (homeKeywordsInput) homeKeywordsInput.value = seo.homeKeywords || "";
  if (homeOgImageInput) homeOgImageInput.value = seo.homeOgImage || "";

  if (shopTitleInput) shopTitleInput.value = seo.shopTitle || "";
  if (shopDescInput) shopDescInput.value = seo.shopDescription || "";
  if (shopKeywordsInput) shopKeywordsInput.value = seo.shopKeywords || "";
  if (shopOgImageInput) shopOgImageInput.value = seo.shopOgImage || "";

  renderKpis();
  updateLivePreview();
}

async function saveSeoSettings(event) {
  if (event) event.preventDefault();
  showNotice("");

  const payload = {
    siteName: String(siteNameInput?.value || "").trim(),
    canonicalBaseUrl: String(canonicalBaseInput?.value || "").trim().replace(/\/+$/, ""),
    defaultOgImage: String(defaultOgImageInput?.value || "").trim(),
    globalKeywords: String(globalKeywordsInput?.value || "").trim(),
    showPriceInShare: showPriceCheckbox ? showPriceCheckbox.checked : true,
    autoTagCategoryKeywords: autoTagCatCheckbox ? autoTagCatCheckbox.checked : true,

    homeTitle: String(homeTitleInput?.value || "").trim(),
    homeDescription: String(homeDescInput?.value || "").trim(),
    homeKeywords: String(homeKeywordsInput?.value || "").trim(),
    homeOgImage: String(homeOgImageInput?.value || "").trim(),

    shopTitle: String(shopTitleInput?.value || "").trim(),
    shopDescription: String(shopDescInput?.value || "").trim(),
    shopKeywords: String(shopKeywordsInput?.value || "").trim(),
    shopOgImage: String(shopOgImageInput?.value || "").trim(),

    updatedAt: Date.now()
  };

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
  }
  if (saveTopBtn) {
    saveTopBtn.disabled = true;
    saveTopBtn.textContent = "Saving...";
  }

  try {
    await setDoc(doc(db, "settings", "seo"), payload, { merge: true });

    // Also keep settings/general title & metaDescription synced if homepage values were set
    const generalPatch = {};
    if (payload.homeTitle) generalPatch.siteTitle = payload.homeTitle;
    if (payload.homeDescription) generalPatch.metaDescription = payload.homeDescription;
    if (payload.globalKeywords) generalPatch.metaKeywords = payload.globalKeywords;
    if (Object.keys(generalPatch).length > 0) {
      await setDoc(doc(db, "settings", "general"), generalPatch, { merge: true }).catch(() => {});
    }

    showNotice("SEO settings saved! Homepage, Shop, Category, and Product share previews are now updated.", "success");
    renderKpis();
    updateLivePreview();
  } catch (err) {
    showNotice(err?.message || "Failed to save SEO settings.", "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save SEO Settings";
    }
    if (saveTopBtn) {
      saveTopBtn.disabled = false;
      saveTopBtn.textContent = "Save SEO Settings";
    }
  }
}

async function generateMissingSlugs() {
  if (!syncSlugsBtn) return;
  syncSlugsBtn.disabled = true;
  syncSlugsBtn.textContent = "Generating slugs...";
  showNotice("");

  try {
    let updatedProducts = 0;
    let updatedCategories = 0;

    // Ensure unique product slugs
    const usedProductSlugs = new Set();
    for (const p of productsList) {
      const existing = slugify(p.slug || "");
      if (existing) usedProductSlugs.add(existing);
    }

    for (const p of productsList) {
      if (slugify(p.slug || "")) continue;
      const base = slugify(p.name || p.title || "") || p.id.toLowerCase();
      let candidate = base;
      let counter = 2;
      while (usedProductSlugs.has(candidate)) {
        candidate = `${base}-${counter++}`;
      }
      usedProductSlugs.add(candidate);
      await updateDoc(doc(db, "products", p.id), { slug: candidate });
      p.slug = candidate;
      updatedProducts++;
    }

    // Ensure unique category slugs per parent
    const usedCatSlugs = new Set();
    for (const c of categoriesList) {
      const existing = slugify(c.slug || "");
      if (existing) usedCatSlugs.add(`${c.parentId || "root"}:${existing}`);
    }

    for (const c of categoriesList) {
      if (slugify(c.slug || "")) continue;
      const base = slugify(c.name || "") || c.id.toLowerCase();
      const scope = c.parentId || "root";
      let candidate = base;
      let counter = 2;
      while (usedCatSlugs.has(`${scope}:${candidate}`)) {
        candidate = `${base}-${counter++}`;
      }
      usedCatSlugs.add(`${scope}:${candidate}`);
      await updateDoc(doc(db, "categories", c.id), { slug: candidate });
      c.slug = candidate;
      updatedCategories++;
    }

    renderKpis();
    if (updatedProducts === 0 && updatedCategories === 0) {
      showNotice("All products and categories already have clean URL slugs.", "success");
    } else {
      showNotice(
        `Generated clean slugs for ${updatedProducts} product(s) and ${updatedCategories} category(ies).`,
        "success"
      );
    }
    if (slugSyncHint) {
      slugSyncHint.textContent = "All product and category slugs are up to date.";
    }
  } catch (err) {
    showNotice(err?.message || "Failed to generate slugs.", "error");
  } finally {
    syncSlugsBtn.disabled = false;
    syncSlugsBtn.textContent = "Generate Missing Slugs for All Products & Categories";
  }
}

if (form) form.addEventListener("submit", saveSeoSettings);
if (saveTopBtn) saveTopBtn.addEventListener("click", saveSeoSettings);
if (syncSlugsBtn) syncSlugsBtn.addEventListener("click", generateMissingSlugs);

if (defaultOgUpload) {
  defaultOgUpload.addEventListener("change", () =>
    handleImageUpload(defaultOgUpload, defaultOgImageInput)
  );
}
if (homeOgUpload) {
  homeOgUpload.addEventListener("change", () =>
    handleImageUpload(homeOgUpload, homeOgImageInput)
  );
}
if (shopOgUpload) {
  shopOgUpload.addEventListener("change", () =>
    handleImageUpload(shopOgUpload, shopOgImageInput)
  );
}

if (previewTabs) {
  previewTabs.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-preview]");
    if (!btn) return;
    activePreviewMode = btn.dataset.preview;
    previewTabs.querySelectorAll(".seg-btn").forEach((b) =>
      b.classList.toggle("active", b === btn)
    );
    updateLivePreview();
  });
}

[
  siteNameInput,
  canonicalBaseInput,
  defaultOgImageInput,
  globalKeywordsInput,
  showPriceCheckbox,
  autoTagCatCheckbox,
  homeTitleInput,
  homeDescInput,
  homeKeywordsInput,
  homeOgImageInput,
  shopTitleInput,
  shopDescInput,
  shopKeywordsInput,
  shopOgImageInput
].forEach((el) => {
  if (!el) return;
  el.addEventListener("input", updateLivePreview);
  el.addEventListener("change", updateLivePreview);
});

document.addEventListener("DOMContentLoaded", () => {
  loadSeoSettings().catch((err) => console.error("SEO load error:", err));
});
