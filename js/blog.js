import {
  db,
  storage,
  collection,
  getDocs,
  ref,
  uploadBytes,
  getDownloadURL
} from "./cloudflare-api.js";
import { buildProductUrl, toAbsoluteUrl, truncateSeoText } from "./seo-utils.js";
import {
  extractYouTubeId,
  getYouTubeEmbedUrl,
  isSafeMediaUrl,
  buildBlogUrl,
  estimateReadMinutes,
  formatBlogDate,
  getBlogCoverImage,
  sanitizeStorageFileName
} from "./blog-utils.js";

const feedView = document.getElementById("blogFeedView");
const readerView = document.getElementById("blogReaderView");
const feedContainer = document.getElementById("blogFeedContainer");
const categoryFiltersEl = document.getElementById("blogCategoryFilters");
const feedSearchInput = document.getElementById("blogFeedSearch");

const openWriteBlogBtn = document.getElementById("openWriteBlogBtn");
const modalBackdrop = document.getElementById("writeBlogModalBackdrop");
const closeWriteBlogBtn = document.getElementById("closeWriteBlogBtn");
const cancelWriteBlogBtn = document.getElementById("cancelWriteBlogBtn");
const customerBlogForm = document.getElementById("customerBlogForm");
const customerBlogNotice = document.getElementById("customerBlogNotice");
const submitCustomerBlogBtn = document.getElementById("submitCustomerBlogBtn");

const custBlogImagesUpload = document.getElementById("custBlogImagesUpload");
const custImgUploadStatus = document.getElementById("custImgUploadStatus");
const custImagesChips = document.getElementById("custImagesChips");

const custBlogVideoUpload = document.getElementById("custBlogVideoUpload");
const custVidUploadStatus = document.getElementById("custVidUploadStatus");
const custVideosChips = document.getElementById("custVideosChips");

const custYoutubeInput = document.getElementById("custYoutubeInput");
const custAddYoutubeBtn = document.getElementById("custAddYoutubeBtn");
const custYoutubeChips = document.getElementById("custYoutubeChips");

const custProductSearch = document.getElementById("custProductSearch");
const custProductPicker = document.getElementById("custProductPicker");

let verifiedBlogs = [];
let productsById = new Map();
let allProductsList = [];
let activeCategory = "all";
let currentBlog = null;
let currentComments = [];

let custImages = [];
let custVideos = [];
let custYoutubeUrls = [];
let custSelectedProducts = new Set();

function getVisitorIdSafe() {
  if (typeof window.__getVisitorId === "function") {
    return window.__getVisitorId();
  }
  try {
    let id = localStorage.getItem("ig_visitor_id");
    if (!id || id.length < 6) {
      id = "v_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
      localStorage.setItem("ig_visitor_id", id);
    }
    return id;
  } catch {
    return "v_" + Math.random().toString(36).slice(2, 12);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getRequestedBlogLookup() {
  const path = String(window.location.pathname || "").replace(/\/+$/, "");
  const match = path.match(/^\/blog\/([^/]+)$/i);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  const params = new URLSearchParams(window.location.search);
  return String(params.get("slug") || params.get("id") || "").trim();
}

function setPageSeoMeta(title, description, canonicalPath, imageUrl = "") {
  document.documentElement.dataset.customPageTitle = "true";
  document.documentElement.dataset.customMetaDescription = "true";
  document.title = title;

  const upsert = (attr, key, val) => {
    if (!val) return;
    let el = document.querySelector(`meta[${attr}="${key}"]`);
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute("content", val);
  };

  const canonicalUrl = toAbsoluteUrl(canonicalPath);
  const absImg = toAbsoluteUrl(imageUrl);

  upsert("name", "description", description);
  upsert("property", "og:title", title);
  upsert("property", "og:description", description);
  upsert("property", "og:url", canonicalUrl);
  if (absImg) {
    upsert("property", "og:image", absImg);
    upsert("name", "twitter:image", absImg);
  }
  upsert("name", "twitter:title", title);
  upsert("name", "twitter:description", description);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.appendChild(canonical);
  }
  canonical.href = canonicalUrl;
}

/* ============================================================================
   DATA FETCHING
============================================================================ */

async function loadProductsCatalog() {
  try {
    const snap = await getDocs(collection(db, "products"));
    allProductsList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    productsById = new Map(allProductsList.map((p) => [p.id, p]));
    renderCustomerProductPicker();
  } catch (err) {
    console.warn("Could not load products for blog links:", err);
  }
}

async function fetchVerifiedBlogs() {
  const visitorId = encodeURIComponent(getVisitorIdSafe());
  const res = await fetch(`/api/blogs?visitorId=${visitorId}`, {
    credentials: "same-origin"
  });
  if (!res.ok) {
    throw new Error("Could not load blogs.");
  }
  const data = await res.json();
  verifiedBlogs = Array.isArray(data?.blogs) ? data.blogs : [];
}

async function fetchSingleBlog(slugOrId) {
  const visitorId = encodeURIComponent(getVisitorIdSafe());
  const res = await fetch(
    `/api/blogs/${encodeURIComponent(slugOrId)}?visitorId=${visitorId}`,
    { credentials: "same-origin" }
  );
  if (!res.ok) {
    return null;
  }
  return await res.json();
}

/* ============================================================================
   FEED RENDERING
============================================================================ */

function renderCategoryTabs() {
  if (!categoryFiltersEl) return;
  const cats = Array.from(
    new Set(verifiedBlogs.map((b) => String(b.category || "Stories").trim()).filter(Boolean))
  );

  const tabs = [{ key: "all", label: "All Stories" }].concat(
    cats.map((c) => ({ key: c, label: c }))
  );

  categoryFiltersEl.innerHTML = tabs
    .map(
      (t) =>
        `<button type="button" class="blog-filter-tab${activeCategory === t.key ? " active" : ""}" data-cat="${escapeHtml(t.key)}">${escapeHtml(t.label)}</button>`
    )
    .join("");
}

function buildCoverMarkup(blog, isFeatured = false) {
  const cover = getBlogCoverImage(blog);
  if (cover) {
    return `<img src="${escapeHtml(cover)}" alt="${escapeHtml(blog.title || "Blog cover")}" referrerpolicy="no-referrer" loading="${isFeatured ? "eager" : "lazy"}">`;
  }
  return `
    <div class="blog-media-fallback">
      <i class="fa-solid fa-book-open" aria-hidden="true"></i>
      <strong>${escapeHtml(blog.title || "Story")}</strong>
      <span>${escapeHtml(blog.category || "Journal")}</span>
    </div>
  `;
}

function renderBlogFeed() {
  if (!feedContainer) return;

  const q = String(feedSearchInput?.value || "").trim().toLowerCase();
  const filtered = verifiedBlogs.filter((b) => {
    if (activeCategory !== "all" && String(b.category || "").trim() !== activeCategory) {
      return false;
    }
    if (q) {
      const hay = `${b.title || ""} ${b.excerpt || ""} ${b.authorName || ""} ${b.category || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    feedContainer.innerHTML = `
      <div class="blog-empty-box">
        <h3>${verifiedBlogs.length ? "No matching stories found" : "No verified stories published yet"}</h3>
        <p>${verifiedBlogs.length ? "Try clearing your search or selecting another category." : "Be the first to share a story or gift guide with our community."}</p>
        <button type="button" class="blog-btn blog-btn-primary" id="emptyWriteBlogBtn" style="margin-top: 14px;">
          <i class="fa-solid fa-pen-nib" aria-hidden="true"></i> Write a Blog
        </button>
      </div>
    `;
    document.getElementById("emptyWriteBlogBtn")?.addEventListener("click", openWriteModal);
    return;
  }

  const [featured, ...rest] = filtered;
  const featuredReadMins = estimateReadMinutes(featured.content);
  const featuredDate = formatBlogDate(featured.publishedAt || featured.createdAt);
  const featuredProductsCount = Array.isArray(featured.linkedProductIds) ? featured.linkedProductIds.length : 0;

  const featuredHtml = `
    <article class="blog-featured-card" data-open-blog="${escapeHtml(featured.slug || featured.id)}">
      <div class="blog-featured-media">
        ${buildCoverMarkup(featured, true)}
      </div>
      <div class="blog-featured-body">
        <div class="blog-meta-line">
          <span>${escapeHtml(featured.category || "Stories")}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(featuredDate)}</span>
          <span aria-hidden="true">·</span>
          <span>${featuredReadMins} min read</span>
          ${featured.source === "customer" ? `<span aria-hidden="true">·</span><span>Verified Community Story</span>` : ""}
        </div>
        <h2 class="blog-featured-title">${escapeHtml(featured.title)}</h2>
        <p class="blog-excerpt">${escapeHtml(featured.excerpt || truncateSeoText(featured.content, 175))}</p>
        <div class="blog-card-footer">
          <span>By ${escapeHtml(featured.authorName || "Imaginary Gifts")}</span>
          <span>
            <i class="fa-regular fa-heart" aria-hidden="true"></i> ${Number(featured.likesCount || 0)}
            &nbsp;&nbsp;
            <i class="fa-regular fa-comment" aria-hidden="true"></i> ${Number(featured.approvedCommentCount || 0)}
            ${featuredProductsCount ? `&nbsp;&nbsp;<i class="fa-solid fa-bag-shopping" aria-hidden="true"></i> ${featuredProductsCount}` : ""}
          </span>
        </div>
      </div>
    </article>
  `;

  const gridHtml = rest.length
    ? `<div class="blog-grid">${rest
        .map((b) => {
          const mins = estimateReadMinutes(b.content);
          const dt = formatBlogDate(b.publishedAt || b.createdAt);
          const pCount = Array.isArray(b.linkedProductIds) ? b.linkedProductIds.length : 0;
          const hasVideo = (b.videos?.length || 0) + (b.youtubeUrls?.length || 0) > 0;
          return `
            <article class="blog-card" data-open-blog="${escapeHtml(b.slug || b.id)}">
              <div class="blog-card-media">
                ${buildCoverMarkup(b, false)}
              </div>
              <div class="blog-card-body">
                <div class="blog-meta-line">
                  <span>${escapeHtml(b.category || "Stories")}</span>
                  <span aria-hidden="true">·</span>
                  <span>${escapeHtml(dt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>${mins} min</span>
                  ${hasVideo ? `<span aria-hidden="true">·</span><span>Video</span>` : ""}
                </div>
                <h3 class="blog-card-title">${escapeHtml(b.title)}</h3>
                <p class="blog-excerpt">${escapeHtml(b.excerpt || truncateSeoText(b.content, 120))}</p>
                <div class="blog-card-footer">
                  <span>${escapeHtml(b.authorName || "Imaginary Gifts")}</span>
                  <span>
                    <i class="fa-regular fa-heart" aria-hidden="true"></i> ${Number(b.likesCount || 0)}
                    &nbsp;&nbsp;
                    <i class="fa-regular fa-comment" aria-hidden="true"></i> ${Number(b.approvedCommentCount || 0)}
                    ${pCount ? `&nbsp;&nbsp;<i class="fa-solid fa-bag-shopping" aria-hidden="true"></i> ${pCount}` : ""}
                  </span>
                </div>
              </div>
            </article>
          `;
        })
        .join("")}</div>`
    : "";

  feedContainer.innerHTML = featuredHtml + gridHtml;
}

/* ============================================================================
   SINGLE BLOG READER RENDERING
============================================================================ */

function renderParagraphs(text) {
  return String(text || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("");
}

function renderLinkedProductsSection(productIds) {
  if (!Array.isArray(productIds) || !productIds.length) return "";
  const resolved = productIds
    .map((pid) => productsById.get(pid))
    .filter(Boolean);

  if (!resolved.length) return "";

  const cards = resolved
    .map((p) => {
      const img = (Array.isArray(p.images) && p.images[0]) || p.image || "";
      const salePrice = Number(p.salePrice || p.price || p.basePrice || 0);
      const basePrice = Number(p.basePrice || p.mrp || salePrice);
      const hasDisc = basePrice > salePrice && salePrice > 0;
      const href = buildProductUrl(p);

      return `
        <a class="blog-linked-product" href="${escapeHtml(href)}" data-product-id="${escapeHtml(p.id)}">
          <div class="blog-linked-product-img">
            ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name || "Product")}" referrerpolicy="no-referrer" loading="lazy">` : `<div class="blog-media-fallback"><i class="fa-solid fa-gift" aria-hidden="true"></i></div>`}
          </div>
          <div class="blog-linked-product-body">
            <span class="blog-linked-product-name">${escapeHtml(p.name || "Product")}</span>
            <span class="blog-linked-product-price">
              ${salePrice > 0 ? "₹" + Math.round(salePrice).toLocaleString("en-IN") : "View Product"}
              ${hasDisc ? `<span class="blog-linked-product-mrp">₹${Math.round(basePrice).toLocaleString("en-IN")}</span>` : ""}
            </span>
          </div>
        </a>
      `;
    })
    .join("");

  return `
    <section class="blog-section-block">
      <h2 class="blog-section-heading">Featured Products in This Story</h2>
      <div class="blog-products-grid">${cards}</div>
    </section>
  `;
}

function renderBlogReader(blog, comments) {
  if (!readerView || !blog) return;
  currentBlog = blog;
  currentComments = Array.isArray(comments) ? comments : [];

  const cover = getBlogCoverImage(blog);
  const readMins = estimateReadMinutes(blog.content);
  const dateLabel = formatBlogDate(blog.publishedAt || blog.createdAt);

  // Deduplicate gallery images excluding cover if identical
  const extraImages = (Array.isArray(blog.images) ? blog.images : []).filter(
    (img) => isSafeMediaUrl(img) && img !== blog.coverImage
  );

  const videos = (Array.isArray(blog.videos) ? blog.videos : []).filter(isSafeMediaUrl);
  const youtubeEmbeds = (Array.isArray(blog.youtubeUrls) ? blog.youtubeUrls : [])
    .map((u) => getYouTubeEmbedUrl(u))
    .filter(Boolean);

  const commentsHtml = currentComments.length
    ? currentComments
        .map(
          (c) => `
          <div class="blog-comment-item">
            <div class="blog-meta-line">
              <strong style="color: var(--blog-text); font-size: 13.5px;">${escapeHtml(c.authorName || "Reader")}</strong>
              <span aria-hidden="true">·</span>
              <span>${escapeHtml(formatBlogDate(c.createdAt))}</span>
            </div>
            <p class="blog-comment-text">${escapeHtml(c.content || "")}</p>
          </div>
        `
        )
        .join("")
    : `<p style="color: var(--blog-muted); font-size: 14px;">No approved comments yet. Be the first to share your thoughts!</p>`;

  readerView.innerHTML = `
    <div class="blog-back-row">
      <button type="button" class="blog-btn" id="backToFeedBtn">
        <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> All Stories
      </button>
      <button type="button" class="blog-btn blog-btn-primary" id="readerWriteBlogBtn">
        <i class="fa-solid fa-pen-nib" aria-hidden="true"></i> Write a Blog
      </button>
    </div>

    <header class="blog-article-header">
      <div class="blog-meta-line">
        <span>${escapeHtml(blog.category || "Stories")}</span>
        <span aria-hidden="true">·</span>
        <span>By ${escapeHtml(blog.authorName || "Imaginary Gifts")}</span>
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(dateLabel)}</span>
        <span aria-hidden="true">·</span>
        <span>${readMins} min read</span>
        ${blog.source === "customer" ? `<span aria-hidden="true">·</span><span>Verified Community Story</span>` : ""}
      </div>
      <h1 class="blog-article-title">${escapeHtml(blog.title)}</h1>
    </header>

    ${
      cover
        ? `<div class="blog-article-cover"><img src="${escapeHtml(cover)}" alt="${escapeHtml(blog.title)}" referrerpolicy="no-referrer"></div>`
        : ""
    }

    <div class="blog-article-prose">
      ${renderParagraphs(blog.content)}
    </div>

    ${
      extraImages.length
        ? `
        <section class="blog-section-block">
          <h2 class="blog-section-heading">Photo Gallery</h2>
          <div class="blog-gallery-grid">
            ${extraImages
              .map(
                (img, idx) => `
                <div class="blog-gallery-item">
                  <img src="${escapeHtml(img)}" alt="${escapeHtml(blog.title)} photo ${idx + 1}" referrerpolicy="no-referrer" loading="lazy">
                </div>
              `
              )
              .join("")}
          </div>
        </section>
      `
        : ""
    }

    ${
      videos.length || youtubeEmbeds.length
        ? `
        <section class="blog-section-block">
          <h2 class="blog-section-heading">Videos</h2>
          <div class="blog-video-stack">
            ${videos
              .map(
                (v) => `
                <video class="blog-video-player" controls playsinline preload="metadata" src="${escapeHtml(v)}"></video>
              `
              )
              .join("")}
            ${youtubeEmbeds
              .map(
                (embedUrl) => `
                <div class="blog-youtube-frame">
                  <iframe
                    src="${escapeHtml(embedUrl)}"
                    title="${escapeHtml(blog.title)} YouTube Video"
                    loading="lazy"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin"
                  ></iframe>
                </div>
              `
              )
              .join("")}
          </div>
        </section>
      `
        : ""
    }

    ${renderLinkedProductsSection(blog.linkedProductIds)}

    <div class="blog-engage-bar">
      <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
        <button type="button" class="blog-btn blog-like-btn${blog.likedByMe ? " liked" : ""}" id="blogLikeBtn">
          <i class="${blog.likedByMe ? "fa-solid" : "fa-regular"} fa-heart" aria-hidden="true"></i>
          <span id="blogLikeLabel">${blog.likedByMe ? "Liked" : "Like"}</span>
          <span id="blogLikeCount">(${Number(blog.likesCount || 0)})</span>
        </button>
        <span style="font-size: 13.5px; color: var(--blog-muted);">
          <i class="fa-regular fa-comment" aria-hidden="true"></i> ${currentComments.length} Approved ${currentComments.length === 1 ? "Comment" : "Comments"}
        </span>
      </div>
      <button type="button" class="blog-btn" onclick="sharePage()">
        <i class="fa-solid fa-share-nodes" aria-hidden="true"></i> Share Story
      </button>
    </div>

    <section class="blog-section-block" id="blogCommentsSection">
      <h2 class="blog-section-heading">Comments</h2>
      <div id="commentSubmitNotice" class="blog-notice hidden" style="margin-bottom: 14px;"></div>

      <form id="blogCommentForm" class="blog-comment-form">
        <div class="blog-field">
          <label for="commentAuthorName">Your Name *</label>
          <input type="text" id="commentAuthorName" class="blog-input" required maxlength="80" placeholder="Enter your name">
        </div>
        <div class="blog-field">
          <label for="commentBody">Your Comment *</label>
          <textarea id="commentBody" class="blog-textarea" required maxlength="2000" placeholder="Share your thoughts on this story..."></textarea>
          <span class="blog-field-hint">Comments appear publicly once approved by our admin.</span>
        </div>
        <div style="display: flex; justify-content: flex-end;">
          <button type="submit" class="blog-btn blog-btn-primary" id="submitCommentBtn">Post Comment</button>
        </div>
      </form>

      <div class="blog-comments-list" id="blogCommentsList">
        ${commentsHtml}
      </div>
    </section>
  `;

  feedView?.classList.add("hidden");
  readerView.classList.remove("hidden");

  setPageSeoMeta(
    `${blog.title} | Blog`,
    blog.excerpt || truncateSeoText(blog.content, 160),
    buildBlogUrl(blog),
    cover
  );

  document.getElementById("backToFeedBtn")?.addEventListener("click", () => {
    navigateToFeed(true);
  });
  document.getElementById("readerWriteBlogBtn")?.addEventListener("click", openWriteModal);

  const likeBtn = document.getElementById("blogLikeBtn");
  likeBtn?.addEventListener("click", async () => {
    likeBtn.disabled = true;
    try {
      const res = await fetch(`/api/blogs/${encodeURIComponent(blog.id)}/like`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId: getVisitorIdSafe() })
      });
      if (!res.ok) throw new Error("Could not update like.");
      const data = await res.json();
      blog.likedByMe = Boolean(data.liked);
      blog.likesCount = Number(data.likesCount || 0);

      // Sync feed cache too
      const cached = verifiedBlogs.find((item) => item.id === blog.id);
      if (cached) {
        cached.likedByMe = blog.likedByMe;
        cached.likesCount = blog.likesCount;
      }

      likeBtn.classList.toggle("liked", blog.likedByMe);
      const icon = likeBtn.querySelector("i");
      if (icon) {
        icon.className = `${blog.likedByMe ? "fa-solid" : "fa-regular"} fa-heart`;
      }
      const label = document.getElementById("blogLikeLabel");
      const count = document.getElementById("blogLikeCount");
      if (label) label.textContent = blog.likedByMe ? "Liked" : "Like";
      if (count) count.textContent = `(${blog.likesCount})`;
    } catch (err) {
      console.error("Like error:", err);
    } finally {
      likeBtn.disabled = false;
    }
  });

  const commentForm = document.getElementById("blogCommentForm");
  commentForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const authorInput = document.getElementById("commentAuthorName");
    const bodyInput = document.getElementById("commentBody");
    const notice = document.getElementById("commentSubmitNotice");
    const submitBtn = document.getElementById("submitCommentBtn");

    const authorName = String(authorInput?.value || "").trim();
    const content = String(bodyInput?.value || "").trim();
    if (!authorName || content.length < 2) return;

    try {
      if (submitBtn) submitBtn.disabled = true;
      const res = await fetch(`/api/blogs/${encodeURIComponent(blog.id)}/comments`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authorName, content })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Could not submit comment.");
      }

      commentForm.reset();
      if (notice) {
        notice.textContent = "Thank you! Your comment has been submitted and will appear once approved by our admin.";
        notice.className = "blog-notice success";
      }
    } catch (err) {
      if (notice) {
        notice.textContent = err.message || "Could not post comment.";
        notice.className = "blog-notice error";
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

/* ============================================================================
   NAVIGATION BETWEEN FEED & SINGLE BLOG
============================================================================ */

function navigateToFeed(pushHistory = false) {
  currentBlog = null;
  readerView?.classList.add("hidden");
  feedView?.classList.remove("hidden");
  renderBlogFeed();
  if (pushHistory) {
    try {
      window.history.pushState({}, "", "/blog");
    } catch {}
  }
  setPageSeoMeta(
    "Blog & Gift Stories",
    "Explore gift guides, customer stories, videos, and inspiration.",
    "/blog"
  );
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function openBlogBySlug(slugOrId, pushHistory = true) {
  if (!slugOrId) {
    navigateToFeed(pushHistory);
    return;
  }

  feedView?.classList.add("hidden");
  if (readerView) {
    readerView.classList.remove("hidden");
    readerView.innerHTML = `<div class="blog-empty-box"><h3>Loading story...</h3></div>`;
  }

  const data = await fetchSingleBlog(slugOrId);
  if (!data?.blog) {
    if (readerView) {
      readerView.innerHTML = `
        <div class="blog-empty-box">
          <h3>Story not found</h3>
          <p>This blog may still be awaiting admin verification or may have been removed.</p>
          <button type="button" class="blog-btn blog-btn-primary" id="notFoundBackBtn" style="margin-top: 14px;">Back to Blog</button>
        </div>
      `;
      document.getElementById("notFoundBackBtn")?.addEventListener("click", () => navigateToFeed(true));
    }
    return;
  }

  if (pushHistory) {
    try {
      window.history.pushState({}, "", buildBlogUrl(data.blog));
    } catch {}
  }

  renderBlogReader(data.blog, data.comments || []);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ============================================================================
   CUSTOMER "WRITE A BLOG" MODAL
============================================================================ */

function showCustomerNotice(msg, type = "") {
  if (!customerBlogNotice) return;
  if (!msg) {
    customerBlogNotice.className = "blog-notice hidden";
    customerBlogNotice.textContent = "";
    return;
  }
  customerBlogNotice.textContent = msg;
  customerBlogNotice.className = `blog-notice${type ? " " + type : ""}`;
}

function renderCustomerDraftChips() {
  if (custImagesChips) {
    custImagesChips.innerHTML = custImages
      .map(
        (_, i) =>
          `<span class="blog-media-chip">Photo ${i + 1}${i === 0 ? " (Cover)" : ""}<button type="button" data-rm-cimg="${i}" aria-label="Remove">×</button></span>`
      )
      .join("");
  }
  if (custVideosChips) {
    custVideosChips.innerHTML = custVideos
      .map(
        (_, i) =>
          `<span class="blog-media-chip">Video ${i + 1}<button type="button" data-rm-cvid="${i}" aria-label="Remove">×</button></span>`
      )
      .join("");
  }
  if (custYoutubeChips) {
    custYoutubeChips.innerHTML = custYoutubeUrls
      .map((u, i) => {
        const vid = extractYouTubeId(u);
        return `<span class="blog-media-chip">YouTube: ${escapeHtml(vid)}<button type="button" data-rm-cyt="${i}" aria-label="Remove">×</button></span>`;
      })
      .join("");
  }
}

function renderCustomerProductPicker() {
  if (!custProductPicker) return;
  const q = String(custProductSearch?.value || "").trim().toLowerCase();
  const list = allProductsList.filter((p) => {
    if (!q) return true;
    return String(p.name || "").toLowerCase().includes(q);
  });

  if (!list.length) {
    custProductPicker.innerHTML = `<span style="font-size:12px; color:var(--blog-muted); padding:6px;">No products available.</span>`;
    return;
  }

  custProductPicker.innerHTML = list
    .slice(0, 40)
    .map((p) => {
      const selected = custSelectedProducts.has(p.id);
      const img = (Array.isArray(p.images) && p.images[0]) || p.image || "";
      return `
        <button type="button" class="customer-product-opt${selected ? " selected" : ""}" data-cust-prod="${escapeHtml(p.id)}">
          ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name || "Product")}" referrerpolicy="no-referrer">` : ""}
          <span>${escapeHtml(p.name || "Product")}</span>
        </button>
      `;
    })
    .join("");
}

function openWriteModal() {
  showCustomerNotice("");
  modalBackdrop?.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeWriteModal() {
  modalBackdrop?.classList.add("hidden");
  document.body.style.overflow = "";
}

async function uploadCustomerBlogMedia(file, folder = "images") {
  const safeName = sanitizeStorageFileName(file.name, folder === "videos" ? "mp4" : "jpg");
  const key = `blogs/customer-media/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
  const storageRef = ref(storage, key);
  await uploadBytes(storageRef, file);
  return await getDownloadURL(storageRef);
}

openWriteBlogBtn?.addEventListener("click", openWriteModal);
closeWriteBlogBtn?.addEventListener("click", closeWriteModal);
cancelWriteBlogBtn?.addEventListener("click", closeWriteModal);
modalBackdrop?.addEventListener("click", (e) => {
  if (e.target === modalBackdrop) closeWriteModal();
});

custProductSearch?.addEventListener("input", renderCustomerProductPicker);

custProductPicker?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-cust-prod]");
  if (!btn) return;
  const pid = btn.dataset.custProd;
  if (!pid) return;
  if (custSelectedProducts.has(pid)) {
    custSelectedProducts.delete(pid);
  } else if (custSelectedProducts.size < 8) {
    custSelectedProducts.add(pid);
  }
  renderCustomerProductPicker();
});

custBlogImagesUpload?.addEventListener("change", async () => {
  const files = Array.from(custBlogImagesUpload.files || []).slice(0, 8);
  if (!files.length) return;
  if (custImgUploadStatus) custImgUploadStatus.textContent = "Uploading image(s)...";
  try {
    for (const file of files) {
      if (file.size > 8 * 1024 * 1024) {
        throw new Error(`"${file.name}" exceeds 8 MB limit.`);
      }
      const url = await uploadCustomerBlogMedia(file, "images");
      custImages.push(url);
    }
    renderCustomerDraftChips();
    if (custImgUploadStatus) custImgUploadStatus.textContent = `${custImages.length} image(s) attached.`;
  } catch (err) {
    showCustomerNotice(err.message || "Image upload failed.", "error");
    if (custImgUploadStatus) custImgUploadStatus.textContent = "Upload failed. Try a smaller image.";
  } finally {
    custBlogImagesUpload.value = "";
  }
});

custBlogVideoUpload?.addEventListener("change", async () => {
  const file = custBlogVideoUpload.files?.[0];
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) {
    showCustomerNotice("Video must be 25 MB or smaller.", "error");
    custBlogVideoUpload.value = "";
    return;
  }
  if (custVidUploadStatus) custVidUploadStatus.textContent = "Uploading video...";
  try {
    const url = await uploadCustomerBlogMedia(file, "videos");
    custVideos.push(url);
    renderCustomerDraftChips();
    if (custVidUploadStatus) custVidUploadStatus.textContent = `${custVideos.length} video(s) attached.`;
  } catch (err) {
    showCustomerNotice(err.message || "Video upload failed.", "error");
    if (custVidUploadStatus) custVidUploadStatus.textContent = "Video upload failed.";
  } finally {
    custBlogVideoUpload.value = "";
  }
});

custAddYoutubeBtn?.addEventListener("click", () => {
  const raw = String(custYoutubeInput?.value || "").trim();
  const vid = extractYouTubeId(raw);
  if (!vid) {
    showCustomerNotice("Enter a valid YouTube link (youtube.com/watch?v=... or youtu.be/...).", "error");
    return;
  }
  const normalized = `https://www.youtube.com/watch?v=${vid}`;
  if (!custYoutubeUrls.includes(normalized)) {
    custYoutubeUrls.push(normalized);
  }
  if (custYoutubeInput) custYoutubeInput.value = "";
  showCustomerNotice("");
  renderCustomerDraftChips();
});

document.addEventListener("click", (e) => {
  const rmImg = e.target.closest("[data-rm-cimg]");
  if (rmImg) {
    custImages.splice(Number(rmImg.dataset.rmCimg), 1);
    renderCustomerDraftChips();
    return;
  }
  const rmVid = e.target.closest("[data-rm-cvid]");
  if (rmVid) {
    custVideos.splice(Number(rmVid.dataset.rmCvid), 1);
    renderCustomerDraftChips();
    return;
  }
  const rmYt = e.target.closest("[data-rm-cyt]");
  if (rmYt) {
    custYoutubeUrls.splice(Number(rmYt.dataset.rmCyt), 1);
    renderCustomerDraftChips();
  }
});

customerBlogForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  showCustomerNotice("");

  const authorName = String(document.getElementById("custAuthorName")?.value || "").trim();
  const authorEmail = String(document.getElementById("custAuthorEmail")?.value || "").trim();
  const title = String(document.getElementById("custBlogTitle")?.value || "").trim();
  const category = String(document.getElementById("custBlogCategory")?.value || "Customer Story").trim();
  const content = String(document.getElementById("custBlogContent")?.value || "").trim();

  if (!authorName || title.length < 3 || content.length < 15) {
    showCustomerNotice("Please enter your name, a blog title, and at least 15 characters of content.", "error");
    return;
  }

  try {
    if (submitCustomerBlogBtn) {
      submitCustomerBlogBtn.disabled = true;
      submitCustomerBlogBtn.textContent = "Submitting...";
    }

    const res = await fetch("/api/blogs/submit", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authorName,
        authorEmail,
        title,
        category,
        content,
        coverImage: custImages[0] || "",
        images: custImages,
        videos: custVideos,
        youtubeUrls: custYoutubeUrls,
        linkedProductIds: Array.from(custSelectedProducts)
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Could not submit your blog.");
    }

    customerBlogForm.reset();
    custImages = [];
    custVideos = [];
    custYoutubeUrls = [];
    custSelectedProducts = new Set();
    renderCustomerDraftChips();
    renderCustomerProductPicker();
    if (custImgUploadStatus) custImgUploadStatus.textContent = "First image becomes your cover photo.";
    if (custVidUploadStatus) custVidUploadStatus.textContent = "Optional unboxing or showcase video.";

    showCustomerNotice(
      "Thank you! Your blog has been submitted for admin verification. It will appear live on the Blog page once approved.",
      "success"
    );
  } catch (err) {
    showCustomerNotice(err.message || "Submission failed. Please try again.", "error");
  } finally {
    if (submitCustomerBlogBtn) {
      submitCustomerBlogBtn.disabled = false;
      submitCustomerBlogBtn.textContent = "Submit for Verification";
    }
  }
});

/* ============================================================================
   FEED INTERACTIONS & INITIALIZATION
============================================================================ */

categoryFiltersEl?.addEventListener("click", (e) => {
  const btn = e.target.closest(".blog-filter-tab");
  if (!btn) return;
  activeCategory = btn.dataset.cat || "all";
  categoryFiltersEl.querySelectorAll(".blog-filter-tab").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderBlogFeed();
});

feedSearchInput?.addEventListener("input", renderBlogFeed);

feedContainer?.addEventListener("click", (e) => {
  const card = e.target.closest("[data-open-blog]");
  if (!card) return;
  const slug = card.dataset.openBlog;
  if (slug) openBlogBySlug(slug, true);
});

window.addEventListener("popstate", () => {
  const lookup = getRequestedBlogLookup();
  if (lookup) {
    openBlogBySlug(lookup, false);
  } else {
    navigateToFeed(false);
  }
});

async function initBlogPage() {
  try {
    await Promise.all([fetchVerifiedBlogs(), loadProductsCatalog()]);
    renderCategoryTabs();

    const lookup = getRequestedBlogLookup();
    if (lookup) {
      await openBlogBySlug(lookup, false);
    } else {
      renderBlogFeed();
    }
  } catch (err) {
    console.error("Blog page init failed:", err);
    if (feedContainer) {
      feedContainer.innerHTML = `
        <div class="blog-empty-box">
          <h3>Unable to load stories right now</h3>
          <p>Please refresh the page in a moment.</p>
        </div>
      `;
    }
  }
}

initBlogPage();
