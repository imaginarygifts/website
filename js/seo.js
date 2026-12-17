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
import {
  slugify,
  toAbsoluteUrl,
  truncateSeoText,
  extractFilenameKeywords,
  buildProductUrl,
  buildProductSeoFileName
} from "./seo-utils.js";

const noticeBox = document.getElementById("seoNotice");
const kpiBox = document.getElementById("seoKpis");
const form = document.getElementById("seoForm");
const saveTopBtn = document.getElementById("saveSeoTopBtn");
const saveBtn = document.getElementById("saveSeoBtn");

/* Global / Home / Shop SEO inputs */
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

/* Live Preview & Slug Sync */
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

/* Audit & Endpoint URL elements */
const seoAuditList = document.getElementById("seoAuditList");
const robotsTxtUrlEl = document.getElementById("robotsTxtUrl");
const sitemapXmlUrlEl = document.getElementById("sitemapXmlUrl");
const llmsTxtUrlEl = document.getElementById("llmsTxtUrl");
const metaCatalogFeedUrlEl = document.getElementById("metaCatalogFeedUrl");
const googleShoppingFeedUrlEl = document.getElementById("googleShoppingFeedUrl");

/* Meta Ads Manager & Campaign Runner elements */
const metaConnectionBadge = document.getElementById("metaConnectionBadge");
const metaPixelIdInput = document.getElementById("metaPixelId");
const metaAdAccountIdInput = document.getElementById("metaAdAccountId");
const metaAccessTokenInput = document.getElementById("metaAccessToken");
const metaTokenStatusHint = document.getElementById("metaTokenStatusHint");
const clearMetaTokenBtn = document.getElementById("clearMetaTokenBtn");
const metaDomainVerificationInput = document.getElementById("metaDomainVerification");
const metaCapiEnabledCheckbox = document.getElementById("metaCapiEnabled");
const testMetaAdsBtn = document.getElementById("testMetaAdsBtn");
const saveMetaAdsBtn = document.getElementById("saveMetaAdsBtn");

const campaignProductSearch = document.getElementById("campaignProductSearch");
const campaignProductSelect = document.getElementById("campaignProductSelect");
const campaignProductPreview = document.getElementById("campaignProductPreview");
const campaignProductPreviewImg = document.getElementById("campaignProductPreviewImg");
const campaignProductPreviewTitle = document.getElementById("campaignProductPreviewTitle");
const campaignProductPreviewUrl = document.getElementById("campaignProductPreviewUrl");
const campaignNameInput = document.getElementById("campaignName");
const campaignObjectiveSelect = document.getElementById("campaignObjective");
const campaignDailyBudgetInput = document.getElementById("campaignDailyBudget");
const campaignCtaSelect = document.getElementById("campaignCtaType");
const campaignHeadlineInput = document.getElementById("campaignHeadline");
const campaignInitialStatusSelect = document.getElementById("campaignInitialStatus");
const campaignPrimaryTextInput = document.getElementById("campaignPrimaryText");
const campaignDestinationUrlInput = document.getElementById("campaignDestinationUrl");
const campaignImageUrlInput = document.getElementById("campaignImageUrl");
const syncMetaCampaignsBtn = document.getElementById("syncMetaCampaignsBtn");
const createCampaignBtn = document.getElementById("createCampaignBtn");
const campaignsListEl = document.getElementById("campaignsList");

/* Google AdSense elements */
const adsenseStatusBadge = document.getElementById("adsenseStatusBadge");
const adsensePublisherIdInput = document.getElementById("adsensePublisherId");
const adsenseSiteVerificationInput = document.getElementById("adsenseSiteVerification");
const adsenseEnabledCheckbox = document.getElementById("adsenseEnabled");
const adsenseAutoAdsCheckbox = document.getElementById("adsenseAutoAds");
const adsensePlaceHomeCheckbox = document.getElementById("adsensePlaceHome");
const adsensePlaceShopCheckbox = document.getElementById("adsensePlaceShop");
const adsensePlaceProductCheckbox = document.getElementById("adsensePlaceProduct");
const adsensePlaceBlogCheckbox = document.getElementById("adsensePlaceBlog");
const adsenseSlotHomeInput = document.getElementById("adsenseSlotHome");
const adsenseSlotShopInput = document.getElementById("adsenseSlotShop");
const adsenseSlotProductInput = document.getElementById("adsenseSlotProduct");
const adsenseSlotBlogInput = document.getElementById("adsenseSlotBlog");
const adsTxtPreviewEl = document.getElementById("adsTxtPreview");
const saveAdsenseBtn = document.getElementById("saveAdsenseBtn");

/* Google Shopping elements */
const shoppingStatusBadge = document.getElementById("shoppingStatusBadge");
const googleMerchantIdInput = document.getElementById("googleMerchantId");
const shoppingSiteVerificationInput = document.getElementById("shoppingSiteVerification");
const googleShoppingCountryInput = document.getElementById("googleShoppingCountry");
const googleShoppingCurrencyInput = document.getElementById("googleShoppingCurrency");
const googleShoppingBrandInput = document.getElementById("googleShoppingBrand");
const googleShoppingShippingInput = document.getElementById("googleShoppingShipping");
const googleShoppingCategoryInput = document.getElementById("googleShoppingCategory");
const shoppingReadinessBox = document.getElementById("shoppingReadinessBox");
const saveShoppingBtn = document.getElementById("saveShoppingBtn");

let generalSettings = {};
let productsList = [];
let categoriesList = [];
let activePreviewMode = "home";
let metaAdsState = {};
let adsenseState = {};
let shoppingState = {};
let campaignsState = [];
let auditState = null;
let pendingDeleteCampaignId = "";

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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function seoApiRequest(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error || `Request failed (${response.status}).`);
  }
  return body;
}

function getPreviewOrigin() {
  const raw = String(canonicalBaseInput?.value || "").trim().replace(/\/+$/, "");
  if (raw && /^https?:\/\//i.test(raw)) return raw;
  return window.location.origin;
}

function updateEndpointUrls() {
  const origin = getPreviewOrigin();
  if (robotsTxtUrlEl) robotsTxtUrlEl.textContent = `${origin}/robots.txt`;
  if (sitemapXmlUrlEl) sitemapXmlUrlEl.textContent = `${origin}/sitemap.xml`;
  if (llmsTxtUrlEl) llmsTxtUrlEl.textContent = `${origin}/llms.txt`;
  if (metaCatalogFeedUrlEl) metaCatalogFeedUrlEl.textContent = `${origin}/feeds/meta-catalog.xml`;
  if (googleShoppingFeedUrlEl) googleShoppingFeedUrlEl.textContent = `${origin}/feeds/google-shopping.xml`;
}

function updateAdsTxtPreview() {
  if (!adsTxtPreviewEl) return;
  const rawPub = String(adsensePublisherIdInput?.value || "").trim().toLowerCase();
  const normalizedPub = /^ca-pub-\d{10,20}$/.test(rawPub)
    ? rawPub.slice(3)
    : /^pub-\d{10,20}$/.test(rawPub)
      ? rawPub
      : "";
  if (!normalizedPub) {
    adsTxtPreviewEl.textContent = "# Enter your AdSense Publisher ID (ca-pub-...) above to generate ads.txt";
    return;
  }
  adsTxtPreviewEl.textContent = `google.com, ${normalizedPub}, DIRECT, f08c47fec0942fa0`;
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

function updateLivePreview() {
  updateCharCounters();
  updateEndpointUrls();
  updateAdsTxtPreview();

  const origin = getPreviewOrigin();
  let domain = origin.replace(/^https?:\/\//i, "");
  try {
    domain = new URL(origin).host;
  } catch {}

  const siteName =
    String(siteNameInput?.value || generalSettings.companyName || "ShopCom Store").trim();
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
      `${siteName} — Online Store`;
    desc =
      String(homeDescInput?.value || "").trim() ||
      generalSettings.metaDescription ||
      `Shop quality products online from ${siteName}.`;
    img = String(homeOgImageInput?.value || "").trim() || fallbackLogo;
    url = `${origin}/`;
  } else if (activePreviewMode === "shop") {
    title =
      String(shopTitleInput?.value || "").trim() || `Shop All Products | ${siteName}`;
    desc =
      String(shopDescInput?.value || "").trim() ||
      `Explore our full product catalog at ${siteName}.`;
    img = String(shopOgImageInput?.value || "").trim() || fallbackLogo;
    url = `${origin}/shop`;
  } else {
    const sample = productsList[0] || {
      name: "Featured Store Product",
      description: "High-quality product crafted with care and delivered safely to your doorstep.",
      basePrice: 899,
      salePrice: 599,
      images: []
    };
    const pName = String(sample.name || "Featured Product").trim();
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

function renderAuditChecklist() {
  if (!seoAuditList) return;
  const activeProducts = productsList.filter((p) => p.active !== false && p.hidden !== true);
  const withSlug = productsList.filter((p) => Boolean(slugify(p.slug || ""))).length;
  const catWithSlug = categoriesList.filter((c) => Boolean(slugify(c.slug || ""))).length;
  const missingDesc = activeProducts.filter((p) => {
    const d = Array.isArray(p.description) ? p.description.join(" ") : String(p.description || "");
    return d.replace(/<[^>]*>/g, " ").trim().length < 20;
  }).length;
  const missingImg = activeProducts.filter((p) => !(Array.isArray(p.images) && p.images[0])).length;
  const missingTagsOrCat = activeProducts.filter(
    (p) => !p.categoryId || !(Array.isArray(p.tags) && p.tags.length > 0)
  ).length;
  const feedReady = activeProducts.filter(
    (p) => p.name && Array.isArray(p.images) && p.images[0] && Number(p.salePrice || p.basePrice || p.price || 0) > 0
  ).length;

  const hasHomeSeo = Boolean(
    String(homeTitleInput?.value || generalSettings.siteTitle || "").trim() &&
    String(homeDescInput?.value || generalSettings.metaDescription || "").trim()
  );
  const hasShopSeo = Boolean(
    String(shopTitleInput?.value || "").trim() &&
    String(shopDescInput?.value || "").trim()
  );
  const hasShareLogo = Boolean(
    String(defaultOgImageInput?.value || generalSettings.logoUrl || "").trim()
  );

  const badge = (ok, okLabel = "Ready", warnLabel = "Needs Attention") =>
    `<span class="status-pill ${ok ? "ok" : "warn"}">${escapeHtml(ok ? okLabel : warnLabel)}</span>`;

  const rows = [
    {
      title: "Homepage & Shop Meta Tags",
      sub: "Canonical URLs, OpenGraph cards, robots index directives",
      status: badge(hasHomeSeo && hasShopSeo, "Configured", hasHomeSeo ? "Set Shop SEO" : "Set Home SEO")
    },
    {
      title: "Website Share Image / Logo",
      sub: "Used across Google Schema, WhatsApp, and social link previews",
      status: badge(hasShareLogo, "Configured", "Upload Logo")
    },
    {
      title: "Clean URL Slugs",
      sub: `${withSlug}/${productsList.length} products · ${catWithSlug}/${categoriesList.length} categories`,
      status: badge(withSlug === productsList.length && catWithSlug === categoriesList.length, "100% Clean", "Sync Slugs")
    },
    {
      title: "Product Descriptions & Keywords",
      sub: "Titles, descriptions, tags, categories, and image filename keywords",
      status: badge(missingDesc === 0 && missingTagsOrCat === 0, "Optimized", `${missingDesc} short desc · ${missingTagsOrCat} missing tags/cat`)
    },
    {
      title: "Product Photos & Shopping Feed",
      sub: `${feedReady}/${activeProducts.length} active products eligible for Google Shopping & Meta Catalog`,
      status: badge(missingImg === 0, "All Have Photos", `${missingImg} missing image`)
    },
    {
      title: "AI Search & Crawler Indexing",
      sub: "GPTBot, OAI-SearchBot, Google-Extended, ClaudeBot, PerplexityBot + /llms.txt",
      status: `<span class="status-pill info">Active</span>`
    }
  ];

  seoAuditList.innerHTML = rows
    .map(
      (r) => `
      <div class="signal-row">
        <div class="signal-left">
          <span class="signal-title">${escapeHtml(r.title)}</span>
          <span class="signal-sub">${escapeHtml(r.sub)}</span>
        </div>
        <div class="signal-right">${r.status}</div>
      </div>`
    )
    .join("");

  if (shoppingReadinessBox) {
    shoppingReadinessBox.innerHTML = `
      <strong>${feedReady} / ${activeProducts.length}</strong> active product(s) ready for Google Shopping XML &amp; Meta Catalog feeds.
      ${missingImg > 0 ? `<span style="color:#fcd34d;">(${missingImg} missing product photo)</span>` : ""}
      Add the XML feed URL in Google Merchant Center → Products → Feeds → Scheduled fetch.
    `;
  }
}

function renderKpis() {
  const productsWithSlug = productsList.filter((p) => Boolean(slugify(p.slug || ""))).length;
  const activeProducts = productsList.filter((p) => p.active !== false && p.hidden !== true);
  const feedReady = activeProducts.filter(
    (p) => p.name && Array.isArray(p.images) && p.images[0] && Number(p.salePrice || p.basePrice || p.price || 0) > 0
  ).length;
  const catsWithSlug = categoriesList.filter((c) => Boolean(slugify(c.slug || ""))).length;
  const hasShareLogo = Boolean(
    String(defaultOgImageInput?.value || generalSettings.logoUrl || "").trim()
  );

  const metaReady = Boolean(metaAdsState?.connected || metaAdsState?.pixelId);
  const adsenseReady = Boolean(adsenseState?.enabled && adsenseState?.publisherId);
  const shoppingReady = Boolean(shoppingState?.merchantId);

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
        <span class="kpi-meta">${catsWithSlug}/${categoriesList.length} category slugs</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Shopping Feed</span>
        <span class="kpi-value sky">${feedReady} / ${activeProducts.length}</span>
        <span class="kpi-meta">${shoppingReady ? `Merchant ${escapeHtml(shoppingState.merchantId)}` : "Add Merchant ID below"}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Meta Ads</span>
        <span class="kpi-value ${metaAdsState?.connected ? "emerald" : metaReady ? "sky" : "amber"}">${
          metaAdsState?.connected ? "Connected" : metaAdsState?.pixelId ? "Pixel Only" : "Setup"
        }</span>
        <span class="kpi-meta">${campaignsState.length} saved campaign(s)</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Google AdSense</span>
        <span class="kpi-value ${adsenseReady ? "emerald" : "amber"}">${adsenseReady ? "Active" : "Setup"}</span>
        <span class="kpi-meta">${adsenseReady ? escapeHtml(adsenseState.publisherId) : "Connect Publisher ID"}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">AI Search Ready</span>
        <span class="kpi-value emerald">Active</span>
        <span class="kpi-meta">llms.txt + JSON-LD + Bots</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Share Preview</span>
        <span class="kpi-value ${hasShareLogo ? "emerald" : "amber"}">${hasShareLogo ? "Ready" : "Add Logo"}</span>
        <span class="kpi-meta">OpenGraph &amp; WhatsApp</span>
      </div>
    `;
  }

  renderAuditChecklist();
}

function hydrateIntegrationsUi(payload = {}) {
  if (payload.metaAds) metaAdsState = payload.metaAds;
  if (payload.googleAdsense) adsenseState = payload.googleAdsense;
  if (payload.googleShopping) shoppingState = payload.googleShopping;
  if (Array.isArray(payload.campaigns)) campaignsState = payload.campaigns;
  if (payload.audit) auditState = payload.audit;

  /* Meta Ads */
  if (payload.metaAds) {
    if (metaPixelIdInput) metaPixelIdInput.value = metaAdsState.pixelId || "";
    if (metaAdAccountIdInput) metaAdAccountIdInput.value = metaAdsState.adAccountId || "";
    if (metaAccessTokenInput) {
      metaAccessTokenInput.value = "";
      metaAccessTokenInput.placeholder = metaAdsState.hasAccessToken
        ? `Saved (${metaAdsState.accessTokenMask || "••••••••"}) — leave blank to keep`
        : "Paste Meta System User Token (stored securely server-side)";
    }
    if (metaTokenStatusHint) {
      metaTokenStatusHint.textContent = metaAdsState.hasAccessToken ? "Token saved" : "Not saved";
    }
    if (clearMetaTokenBtn) {
      clearMetaTokenBtn.classList.toggle("hidden", !metaAdsState.hasAccessToken);
    }
    if (metaDomainVerificationInput) {
      metaDomainVerificationInput.value = metaAdsState.domainVerification || "";
    }
    if (metaCapiEnabledCheckbox) {
      metaCapiEnabledCheckbox.checked = Boolean(metaAdsState.capiEnabled);
    }
    if (metaConnectionBadge) {
      metaConnectionBadge.className = `status-pill ${
        metaAdsState.connected ? "ok" : metaAdsState.pixelId ? "info" : "warn"
      }`;
      metaConnectionBadge.textContent = metaAdsState.connected
        ? metaAdsState.accountName || "Connected"
        : metaAdsState.pixelId
          ? "Pixel Connected"
          : "Not Connected";
    }
  }

  /* Google AdSense */
  if (payload.googleAdsense) {
    if (adsensePublisherIdInput) adsensePublisherIdInput.value = adsenseState.publisherId || "";
    if (adsenseSiteVerificationInput) {
      adsenseSiteVerificationInput.value = adsenseState.siteVerification || "";
    }
    if (adsenseEnabledCheckbox) adsenseEnabledCheckbox.checked = adsenseState.enabled !== false;
    if (adsenseAutoAdsCheckbox) adsenseAutoAdsCheckbox.checked = adsenseState.autoAds !== false;
    if (adsensePlaceHomeCheckbox) adsensePlaceHomeCheckbox.checked = adsenseState.placements?.home !== false;
    if (adsensePlaceShopCheckbox) adsensePlaceShopCheckbox.checked = adsenseState.placements?.shop !== false;
    if (adsensePlaceProductCheckbox) adsensePlaceProductCheckbox.checked = adsenseState.placements?.product !== false;
    if (adsensePlaceBlogCheckbox) adsensePlaceBlogCheckbox.checked = adsenseState.placements?.blog !== false;
    if (adsenseSlotHomeInput) adsenseSlotHomeInput.value = adsenseState.slots?.home || "";
    if (adsenseSlotShopInput) adsenseSlotShopInput.value = adsenseState.slots?.shop || "";
    if (adsenseSlotProductInput) adsenseSlotProductInput.value = adsenseState.slots?.product || "";
    if (adsenseSlotBlogInput) adsenseSlotBlogInput.value = adsenseState.slots?.blog || "";
    if (adsenseStatusBadge) {
      const active = Boolean(adsenseState.enabled && adsenseState.publisherId);
      adsenseStatusBadge.className = `status-pill ${active ? "ok" : "warn"}`;
      adsenseStatusBadge.textContent = active ? `Active (${adsenseState.publisherId})` : "Not Connected";
    }
    updateAdsTxtPreview();
  }

  /* Google Shopping */
  if (payload.googleShopping) {
    if (googleMerchantIdInput) googleMerchantIdInput.value = shoppingState.merchantId || "";
    if (shoppingSiteVerificationInput) {
      shoppingSiteVerificationInput.value = shoppingState.siteVerification || "";
    }
    if (googleShoppingCountryInput) googleShoppingCountryInput.value = shoppingState.country || "IN";
    if (googleShoppingCurrencyInput) googleShoppingCurrencyInput.value = shoppingState.currency || "INR";
    if (googleShoppingBrandInput) googleShoppingBrandInput.value = shoppingState.brand || "";
    if (googleShoppingShippingInput) googleShoppingShippingInput.value = shoppingState.shippingCost || "";
    if (googleShoppingCategoryInput) googleShoppingCategoryInput.value = shoppingState.defaultCategory || "Home & Garden";
    if (shoppingStatusBadge) {
      const configured = Boolean(shoppingState.merchantId);
      shoppingStatusBadge.className = `status-pill ${configured ? "ok" : "info"}`;
      shoppingStatusBadge.textContent = configured ? `Merchant ${shoppingState.merchantId}` : "Feed Ready";
    }
  }

  renderCampaignsList();
  renderKpis();
}

function populateCampaignProductDropdown() {
  if (!campaignProductSelect) return;
  const queryText = String(campaignProductSearch?.value || "").trim().toLowerCase();
  const activeProducts = productsList
    .filter((p) => p.active !== false && p.hidden !== true)
    .filter((p) => !queryText || String(p.name || p.title || "").toLowerCase().includes(queryText))
    .slice(0, 120);

  const prevVal = campaignProductSelect.value;
  campaignProductSelect.innerHTML = `<option value="">-- Optional: Select a product to auto-fill ad --</option>`;
  activeProducts.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.id;
    const price = Number(p.salePrice || p.basePrice || p.price || 0);
    opt.textContent = price > 0 ? `${p.name || p.title} — ₹${price}` : `${p.name || p.title || p.id}`;
    campaignProductSelect.appendChild(opt);
  });
  if (prevVal && activeProducts.some((p) => p.id === prevVal)) {
    campaignProductSelect.value = prevVal;
  }
}

function applySelectedProductToCampaign() {
  const pid = campaignProductSelect?.value || "";
  const product = productsList.find((p) => p.id === pid);
  if (!product) {
    if (campaignProductPreview) campaignProductPreview.classList.add("hidden");
    return;
  }

  const origin = getPreviewOrigin();
  const productName = String(product.name || product.title || "Product").trim();
  const productPath = buildProductUrl(product);
  const absProductUrl = `${origin}/${productPath.replace(/^\/+/, "")}`;
  const firstImg = Array.isArray(product.images) && product.images[0] ? toAbsoluteUrl(product.images[0], origin) : "";
  const salePrice = Number(product.salePrice || product.basePrice || product.price || 0) || 0;
  const basePrice = Number(product.basePrice || product.price || salePrice || 0) || 0;
  const disc = basePrice > salePrice && salePrice > 0 ? Math.round(((basePrice - salePrice) / basePrice) * 100) : 0;
  const brand = String(siteNameInput?.value || generalSettings.companyName || "our store").trim();

  const imgKeywords = extractFilenameKeywords(firstImg).slice(0, 4);
  const rawDesc = Array.isArray(product.description) ? product.description.join(" ") : String(product.description || "");
  const cleanDesc = truncateSeoText(rawDesc, 220);

  if (campaignNameInput) {
    campaignNameInput.value = `${productName} — Sales Campaign`;
  }
  if (campaignHeadlineInput) {
    campaignHeadlineInput.value = truncateSeoText(
      salePrice > 0
        ? `${productName} at ₹${Math.round(salePrice)}${disc >= 5 ? ` (${disc}% OFF)` : ""}`
        : productName,
      115
    );
  }
  if (campaignPrimaryTextInput) {
    const tagLine = Array.isArray(product.tags) && product.tags.length
      ? product.tags.slice(0, 4).join(" · ")
      : imgKeywords.join(" · ");
    campaignPrimaryTextInput.value = truncateSeoText(
      `${cleanDesc || `Shop ${productName} online from ${brand}.`}${tagLine ? `\n${tagLine}` : ""}\nFast delivery across India.`,
      480
    );
  }
  if (campaignDestinationUrlInput) campaignDestinationUrlInput.value = absProductUrl;
  if (campaignImageUrlInput) campaignImageUrlInput.value = firstImg;

  if (campaignProductPreview) {
    campaignProductPreview.classList.remove("hidden");
    if (campaignProductPreviewImg) {
      if (firstImg) {
        campaignProductPreviewImg.src = firstImg;
        campaignProductPreviewImg.style.display = "block";
      } else {
        campaignProductPreviewImg.style.display = "none";
      }
    }
    if (campaignProductPreviewTitle) campaignProductPreviewTitle.textContent = productName;
    if (campaignProductPreviewUrl) campaignProductPreviewUrl.textContent = absProductUrl;
  }
}

function renderCampaignsList() {
  if (!campaignsListEl) return;
  if (!campaignsState.length) {
    campaignsListEl.innerHTML = `<div class="form-hint">No Meta Ad campaigns created yet. Select a product above to launch your first campaign.</div>`;
    return;
  }

  campaignsListEl.innerHTML = campaignsState
    .map((c) => {
      const status = String(c.status || "DRAFT").toUpperCase();
      const pillClass = status === "ACTIVE" ? "ok" : status === "PAUSED" ? "warn" : "info";
      const nextStatus = status === "ACTIVE" ? "PAUSED" : "ACTIVE";
      const isConfirmingDelete = pendingDeleteCampaignId === c.id;
      return `
        <div class="campaign-item" data-campaign-id="${escapeHtml(c.id)}">
          <div class="campaign-item-top">
            <div>
              <div style="font-weight:700; font-size:13.5px;">${escapeHtml(c.campaignName || "Campaign")}</div>
              <div class="campaign-item-meta" style="margin-top:4px;">
                <span>Objective: <strong>${escapeHtml(c.objective || "OUTCOME_SALES")}</strong></span>
                <span>Budget: <strong class="mono">₹${escapeHtml(String(c.dailyBudgetInr || 300))}/day</strong></span>
                ${c.productName ? `<span>Product: <strong>${escapeHtml(c.productName)}</strong></span>` : ""}
                ${c.metaCampaignId ? `<span class="mono">Meta ID: ${escapeHtml(c.metaCampaignId)}</span>` : ""}
              </div>
            </div>
            <span class="status-pill ${pillClass}">${escapeHtml(status)}</span>
          </div>
          ${c.metaApiMessage ? `<div class="form-hint" style="margin:0;">${escapeHtml(c.metaApiMessage)}</div>` : ""}
          <div class="campaign-item-actions">
            <button type="button" class="btn btn-sm" data-toggle-campaign="${escapeHtml(c.id)}" data-next-status="${nextStatus}">
              ${status === "ACTIVE" ? "Pause Campaign" : "Activate Campaign"}
            </button>
            ${
              c.destinationUrl
                ? `<a href="${escapeHtml(c.destinationUrl)}" target="_blank" rel="noopener" class="btn btn-sm">Open Landing Page</a>`
                : ""
            }
            ${
              isConfirmingDelete
                ? `
                  <button type="button" class="btn btn-sm btn-danger" data-confirm-delete-campaign="${escapeHtml(c.id)}">Confirm Delete</button>
                  <button type="button" class="btn btn-sm" data-cancel-delete-campaign>Cancel</button>
                `
                : `<button type="button" class="btn btn-sm btn-danger" data-delete-campaign="${escapeHtml(c.id)}">Delete</button>`
            }
          </div>
        </div>
      `;
    })
    .join("");
}

async function handleImageUpload(fileInput, targetTextInput) {
  const file = fileInput?.files?.[0];
  if (!file) return;
  showNotice("Uploading share image...", "warn");
  try {
    const seoName = buildProductSeoFileName(siteNameInput?.value || "store-share", file.name);
    const imgRef = ref(storage, `settings/seo/${seoName}`);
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
  const [generalSnap, seoSnap, productsSnap, categoriesSnap, integrationsRes] = await Promise.all([
    getDoc(doc(db, "settings", "general")).catch(() => ({ exists: () => false, data: () => ({}) })),
    getDoc(doc(db, "settings", "seo")).catch(() => ({ exists: () => false, data: () => ({}) })),
    getDocs(collection(db, "products")).catch(() => ({ docs: [] })),
    getDocs(collection(db, "categories")).catch(() => ({ docs: [] })),
    seoApiRequest("/api/seo/integrations", { method: "GET" }).catch(() => null)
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

  populateCampaignProductDropdown();
  if (integrationsRes) {
    hydrateIntegrationsUi(integrationsRes);
  } else {
    renderKpis();
  }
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

    const generalPatch = {};
    if (payload.homeTitle) generalPatch.siteTitle = payload.homeTitle;
    if (payload.homeDescription) generalPatch.metaDescription = payload.homeDescription;
    if (payload.globalKeywords) generalPatch.metaKeywords = payload.globalKeywords;
    if (Object.keys(generalPatch).length > 0) {
      await setDoc(doc(db, "settings", "general"), generalPatch, { merge: true }).catch(() => {});
    }

    showNotice("SEO settings saved! Homepage, Shop, Category, and Product metadata are updated.", "success");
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

async function testMetaAdsConnection() {
  if (!testMetaAdsBtn) return;
  testMetaAdsBtn.disabled = true;
  testMetaAdsBtn.textContent = "Testing...";
  showNotice("");
  try {
    const res = await seoApiRequest("/api/seo/integrations/meta-ads/test", {
      method: "POST",
      body: JSON.stringify({
        pixelId: metaPixelIdInput?.value || "",
        adAccountId: metaAdAccountIdInput?.value || "",
        accessToken: metaAccessTokenInput?.value || ""
      })
    });
    showNotice(res?.message || "Meta Ads credentials verified!", "success");
  } catch (err) {
    showNotice(err?.message || "Meta Ads verification failed.", "error");
  } finally {
    testMetaAdsBtn.disabled = false;
    testMetaAdsBtn.textContent = "Test Meta Connection";
  }
}

async function saveMetaAdsSettings(clearToken = false) {
  if (!saveMetaAdsBtn) return;
  saveMetaAdsBtn.disabled = true;
  saveMetaAdsBtn.textContent = "Saving...";
  showNotice("");
  try {
    const res = await seoApiRequest("/api/seo/integrations/meta-ads", {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        pixelId: String(metaPixelIdInput?.value || "").trim(),
        adAccountId: String(metaAdAccountIdInput?.value || "").trim(),
        accessToken: clearToken ? "" : String(metaAccessTokenInput?.value || "").trim(),
        clearAccessToken: Boolean(clearToken),
        domainVerification: String(metaDomainVerificationInput?.value || "").trim(),
        capiEnabled: Boolean(metaCapiEnabledCheckbox?.checked),
        verifyOnSave: true
      })
    });
    hydrateIntegrationsUi({ metaAds: res.metaAds });
    showNotice(
      clearToken ? "Saved Meta Access Token cleared." : "Meta Ads Manager settings saved and synced to storefront!",
      "success"
    );
  } catch (err) {
    showNotice(err?.message || "Failed to save Meta Ads settings.", "error");
  } finally {
    saveMetaAdsBtn.disabled = false;
    saveMetaAdsBtn.textContent = "Save Meta Ads Connection";
  }
}

async function refreshCampaigns(syncLive = true) {
  if (syncMetaCampaignsBtn) {
    syncMetaCampaignsBtn.disabled = true;
    syncMetaCampaignsBtn.textContent = "Refreshing...";
  }
  try {
    const res = await seoApiRequest(`/api/seo/meta-ads/campaigns${syncLive ? "?sync=1" : ""}`, {
      method: "GET"
    });
    campaignsState = Array.isArray(res?.campaigns) ? res.campaigns : [];
    renderCampaignsList();
    renderKpis();
  } catch (err) {
    showNotice(err?.message || "Could not refresh campaigns.", "error");
  } finally {
    if (syncMetaCampaignsBtn) {
      syncMetaCampaignsBtn.disabled = false;
      syncMetaCampaignsBtn.textContent = "Refresh Campaigns";
    }
  }
}

async function createMetaCampaign() {
  if (!createCampaignBtn) return;
  const campaignName = String(campaignNameInput?.value || "").trim();
  if (campaignName.length < 3) {
    showNotice("Enter a campaign name (at least 3 characters).", "error");
    return;
  }

  const selectedProduct = productsList.find((p) => p.id === (campaignProductSelect?.value || ""));
  createCampaignBtn.disabled = true;
  createCampaignBtn.textContent = "Launching...";
  showNotice("");

  try {
    const res = await seoApiRequest("/api/seo/meta-ads/campaigns", {
      method: "POST",
      body: JSON.stringify({
        campaignName,
        objective: campaignObjectiveSelect?.value || "OUTCOME_SALES",
        dailyBudgetInr: Number(campaignDailyBudgetInput?.value || 300),
        ctaType: campaignCtaSelect?.value || "SHOP_NOW",
        status: campaignInitialStatusSelect?.value || "PAUSED",
        headline: String(campaignHeadlineInput?.value || "").trim(),
        primaryText: String(campaignPrimaryTextInput?.value || "").trim(),
        destinationUrl: String(campaignDestinationUrlInput?.value || "").trim() || `${getPreviewOrigin()}/`,
        imageUrl: String(campaignImageUrlInput?.value || "").trim(),
        productId: selectedProduct?.id || "",
        productName: selectedProduct?.name || selectedProduct?.title || "",
        pushToMeta: true
      })
    });
    if (res?.campaign) {
      campaignsState = [res.campaign, ...campaignsState.filter((c) => c.id !== res.campaign.id)];
      renderCampaignsList();
      renderKpis();
    }
    showNotice(res?.message || "Campaign created!", "success");
  } catch (err) {
    showNotice(err?.message || "Could not create campaign.", "error");
  } finally {
    createCampaignBtn.disabled = false;
    createCampaignBtn.textContent = "Create & Launch Campaign";
  }
}

async function saveAdsenseSettings() {
  if (!saveAdsenseBtn) return;
  saveAdsenseBtn.disabled = true;
  saveAdsenseBtn.textContent = "Saving...";
  showNotice("");
  try {
    const res = await seoApiRequest("/api/seo/integrations/google-adsense", {
      method: "POST",
      body: JSON.stringify({
        enabled: Boolean(adsenseEnabledCheckbox?.checked),
        publisherId: String(adsensePublisherIdInput?.value || "").trim(),
        siteVerification: String(adsenseSiteVerificationInput?.value || "").trim(),
        autoAds: Boolean(adsenseAutoAdsCheckbox?.checked),
        placements: {
          home: Boolean(adsensePlaceHomeCheckbox?.checked),
          shop: Boolean(adsensePlaceShopCheckbox?.checked),
          product: Boolean(adsensePlaceProductCheckbox?.checked),
          blog: Boolean(adsensePlaceBlogCheckbox?.checked)
        },
        slots: {
          home: String(adsenseSlotHomeInput?.value || "").trim(),
          shop: String(adsenseSlotShopInput?.value || "").trim(),
          product: String(adsenseSlotProductInput?.value || "").trim(),
          blog: String(adsenseSlotBlogInput?.value || "").trim()
        }
      })
    });
    hydrateIntegrationsUi({ googleAdsense: res.googleAdsense });
    showNotice("Google AdSense & /ads.txt settings saved!", "success");
  } catch (err) {
    showNotice(err?.message || "Failed to save Google AdSense settings.", "error");
  } finally {
    saveAdsenseBtn.disabled = false;
    saveAdsenseBtn.textContent = "Save AdSense Settings";
  }
}

async function saveGoogleShoppingSettings() {
  if (!saveShoppingBtn) return;
  saveShoppingBtn.disabled = true;
  saveShoppingBtn.textContent = "Saving...";
  showNotice("");
  try {
    const res = await seoApiRequest("/api/seo/integrations/google-shopping", {
      method: "POST",
      body: JSON.stringify({
        enabled: Boolean(String(googleMerchantIdInput?.value || "").trim()),
        merchantId: String(googleMerchantIdInput?.value || "").trim(),
        siteVerification: String(shoppingSiteVerificationInput?.value || "").trim(),
        country: String(googleShoppingCountryInput?.value || "IN").trim(),
        currency: String(googleShoppingCurrencyInput?.value || "INR").trim(),
        brand: String(googleShoppingBrandInput?.value || "").trim(),
        shippingCost: String(googleShoppingShippingInput?.value || "").trim(),
        defaultCategory: String(googleShoppingCategoryInput?.value || "Home & Garden").trim()
      })
    });
    hydrateIntegrationsUi({ googleShopping: res.googleShopping });
    showNotice("Google Shopping & Merchant Center feed settings saved!", "success");
  } catch (err) {
    showNotice(err?.message || "Failed to save Google Shopping settings.", "error");
  } finally {
    saveShoppingBtn.disabled = false;
    saveShoppingBtn.textContent = "Save Google Shopping Settings";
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

/* Event Listeners */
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

if (testMetaAdsBtn) testMetaAdsBtn.addEventListener("click", testMetaAdsConnection);
if (saveMetaAdsBtn) saveMetaAdsBtn.addEventListener("click", () => saveMetaAdsSettings(false));
if (clearMetaTokenBtn) clearMetaTokenBtn.addEventListener("click", () => saveMetaAdsSettings(true));
if (syncMetaCampaignsBtn) syncMetaCampaignsBtn.addEventListener("click", () => refreshCampaigns(true));
if (createCampaignBtn) createCampaignBtn.addEventListener("click", createMetaCampaign);
if (saveAdsenseBtn) saveAdsenseBtn.addEventListener("click", saveAdsenseSettings);
if (saveShoppingBtn) saveShoppingBtn.addEventListener("click", saveGoogleShoppingSettings);
if (adsensePublisherIdInput) adsensePublisherIdInput.addEventListener("input", updateAdsTxtPreview);
if (campaignProductSearch) campaignProductSearch.addEventListener("input", populateCampaignProductDropdown);
if (campaignProductSelect) campaignProductSelect.addEventListener("change", applySelectedProductToCampaign);

if (campaignsListEl) {
  campaignsListEl.addEventListener("click", async (event) => {
    const toggleBtn = event.target.closest("button[data-toggle-campaign]");
    if (toggleBtn) {
      const cmpId = toggleBtn.dataset.toggleCampaign;
      const nextStatus = toggleBtn.dataset.nextStatus || "PAUSED";
      toggleBtn.disabled = true;
      try {
        const res = await seoApiRequest(`/api/seo/meta-ads/campaigns/${encodeURIComponent(cmpId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus })
        });
        campaignsState = campaignsState.map((c) => (c.id === cmpId && res?.campaign ? res.campaign : c));
        renderCampaignsList();
        showNotice(res?.message || `Campaign ${nextStatus.toLowerCase()}.`, "success");
      } catch (err) {
        showNotice(err?.message || "Failed to update campaign status.", "error");
        toggleBtn.disabled = false;
      }
      return;
    }

    const askDeleteBtn = event.target.closest("button[data-delete-campaign]");
    if (askDeleteBtn) {
      pendingDeleteCampaignId = askDeleteBtn.dataset.deleteCampaign || "";
      renderCampaignsList();
      return;
    }

    if (event.target.closest("button[data-cancel-delete-campaign]")) {
      pendingDeleteCampaignId = "";
      renderCampaignsList();
      return;
    }

    const confirmDeleteBtn = event.target.closest("button[data-confirm-delete-campaign]");
    if (confirmDeleteBtn) {
      const cmpId = confirmDeleteBtn.dataset.confirmDeleteCampaign;
      confirmDeleteBtn.disabled = true;
      try {
        await seoApiRequest(`/api/seo/meta-ads/campaigns/${encodeURIComponent(cmpId)}`, {
          method: "DELETE"
        });
        pendingDeleteCampaignId = "";
        campaignsState = campaignsState.filter((c) => c.id !== cmpId);
        renderCampaignsList();
        renderKpis();
        showNotice("Campaign removed.", "success");
      } catch (err) {
        showNotice(err?.message || "Could not remove campaign.", "error");
        confirmDeleteBtn.disabled = false;
      }
    }
  });
}

document.addEventListener("click", async (event) => {
  const copyBtn = event.target.closest("button[data-copy-target]");
  if (!copyBtn) return;
  const target = document.getElementById(copyBtn.dataset.copyTarget);
  const value = String(target?.textContent || "").trim();
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    const orig = copyBtn.textContent;
    copyBtn.textContent = "Copied!";
    setTimeout(() => {
      copyBtn.textContent = orig;
    }, 1500);
  } catch {
    showNotice("Copy failed. Please copy the URL manually.", "error");
  }
});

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
