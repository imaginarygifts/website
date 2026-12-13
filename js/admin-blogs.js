import {
  auth,
  db,
  storage,
  onAuthStateChanged,
  collection,
  doc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  ref,
  uploadBytes,
  getDownloadURL
} from "./cloudflare-api.js";
import {
  extractYouTubeId,
  getYouTubeThumbUrl,
  isSafeMediaUrl,
  buildBlogUrl,
  formatBlogDate,
  getBlogCoverImage,
  sanitizeStorageFileName,
  slugify,
  truncateSeoText
} from "./blog-utils.js";
import {
  createAiPanelController,
  setFieldValueWithInputEvent,
  syncAdminAiVisibility
} from "./admin-ai.js";

const noticeEl = document.getElementById("blogAdminNotice");
const tabsContainer = document.getElementById("blogAdminTabs");
const tabPanelList = document.getElementById("tabPanelList");
const tabPanelComposer = document.getElementById("tabPanelComposer");
const tabPanelComments = document.getElementById("tabPanelComments");
const composerTabBtn = document.getElementById("composerTabBtn");
const commentsTabBtn = document.getElementById("commentsTabBtn");

const kpiTotalBlogs = document.getElementById("kpiTotalBlogs");
const kpiPublishedBlogs = document.getElementById("kpiPublishedBlogs");
const kpiPendingBlogs = document.getElementById("kpiPendingBlogs");
const kpiPendingComments = document.getElementById("kpiPendingComments");

const blogsListContainer = document.getElementById("blogsListContainer");
const blogStatusFilters = document.getElementById("blogStatusFilters");
const blogSearchInput = document.getElementById("blogSearchInput");

const commentsListContainer = document.getElementById("commentsListContainer");
const commentStatusFilters = document.getElementById("commentStatusFilters");
const commentSearchInput = document.getElementById("commentSearchInput");

const form = document.getElementById("blogComposerForm");
const editBlogIdInput = document.getElementById("editBlogId");
const composerHeading = document.getElementById("composerHeading");
const blogTitleInput = document.getElementById("blogTitle");
const blogSlugInput = document.getElementById("blogSlug");
const blogSlugPreview = document.getElementById("blogSlugPreview");
const blogCategoryInput = document.getElementById("blogCategory");
const blogAuthorInput = document.getElementById("blogAuthor");
const blogStatusSelect = document.getElementById("blogStatus");
const blogExcerptInput = document.getElementById("blogExcerpt");
const blogContentInput = document.getElementById("blogContent");
const blogKeywordsInput = document.getElementById("blogKeywords");
const blogCoverImageInput = document.getElementById("blogCoverImage");
const coverImageUpload = document.getElementById("coverImageUpload");

const galleryImageUrlInput = document.getElementById("galleryImageUrlInput");
const addGalleryUrlBtn = document.getElementById("addGalleryUrlBtn");
const galleryImageUpload = document.getElementById("galleryImageUpload");
const galleryImagesList = document.getElementById("galleryImagesList");

const videoUrlInput = document.getElementById("videoUrlInput");
const addVideoUrlBtn = document.getElementById("addVideoUrlBtn");
const blogVideoUpload = document.getElementById("blogVideoUpload");
const blogVideosList = document.getElementById("blogVideosList");

const youtubeUrlInput = document.getElementById("youtubeUrlInput");
const addYoutubeBtn = document.getElementById("addYoutubeBtn");
const youtubeList = document.getElementById("youtubeList");

const productPickerSearch = document.getElementById("productPickerSearch");
const productPickerList = document.getElementById("productPickerList");
const linkedProductCountLabel = document.getElementById("linkedProductCountLabel");

const saveBlogBtn = document.getElementById("saveBlogBtn");
const resetComposerBtn = document.getElementById("resetComposerBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const newBlogQuickBtn = document.getElementById("newBlogQuickBtn");

let allBlogs = [];
let allComments = [];
let allProducts = [];

let activeBlogFilter = "all";
let activeCommentFilter = "pending";
let manualSlugEdited = false;

let draftImages = [];
let draftVideos = [];
let draftYoutubeUrls = [];
let draftLinkedProductIds = new Set();

function showNotice(msg, type = "warn") {
  if (!noticeEl) return;
  if (!msg) {
    noticeEl.classList.add("hidden");
    noticeEl.classList.remove("success", "error");
    noticeEl.textContent = "";
    return;
  }
  noticeEl.textContent = msg;
  noticeEl.classList.remove("hidden", "success", "error");
  if (type === "success") noticeEl.classList.add("success");
  if (type === "error") noticeEl.classList.add("error");
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function switchTab(tabName) {
  tabsContainer?.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  tabPanelList?.classList.toggle("hidden", tabName !== "list");
  tabPanelComposer?.classList.toggle("hidden", tabName !== "composer");
  tabPanelComments?.classList.toggle("hidden", tabName !== "comments");
}

function updateSlugPreview() {
  const slug = slugify(blogSlugInput?.value || blogTitleInput?.value || "");
  if (blogSlugPreview) {
    blogSlugPreview.textContent = slug ? `/blog/${slug}` : "/blog/your-blog-slug";
  }
}

function updateKpis() {
  const total = allBlogs.length;
  const published = allBlogs.filter((b) => b.verified === true && b.status === "approved").length;
  const pendingBlogs = allBlogs.filter((b) => b.status === "pending" || b.verified !== true && b.status !== "rejected").length;
  const pendingComments = allComments.filter((c) => c.status === "pending").length;

  if (kpiTotalBlogs) kpiTotalBlogs.textContent = String(total);
  if (kpiPublishedBlogs) kpiPublishedBlogs.textContent = String(published);
  if (kpiPendingBlogs) kpiPendingBlogs.textContent = String(pendingBlogs);
  if (kpiPendingComments) kpiPendingComments.textContent = String(pendingComments);

  if (commentsTabBtn) {
    commentsTabBtn.textContent = pendingComments > 0
      ? `Comment Moderation (${pendingComments})`
      : "Comment Moderation";
  }
}

/* ============================================================================
   MEDIA & PRODUCT PICKER RENDERING
============================================================================ */

function renderMediaDrafts() {
  if (galleryImagesList) {
    galleryImagesList.innerHTML = draftImages
      .map(
        (url, idx) => `
          <div class="media-chip-card">
            <img src="${escapeHtml(url)}" alt="Gallery image ${idx + 1}" referrerpolicy="no-referrer">
            <div class="media-chip-footer">
              <span>Image ${idx + 1}</span>
              <button type="button" class="media-remove-btn" data-remove-img="${idx}">Remove</button>
            </div>
          </div>
        `
      )
      .join("");
  }

  if (blogVideosList) {
    blogVideosList.innerHTML = draftVideos
      .map(
        (url, idx) => `
          <div class="media-chip-card">
            <video src="${escapeHtml(url)}" muted playsinline preload="metadata"></video>
            <div class="media-chip-footer">
              <span>Video ${idx + 1}</span>
              <button type="button" class="media-remove-btn" data-remove-vid="${idx}">Remove</button>
            </div>
          </div>
        `
      )
      .join("");
  }

  if (youtubeList) {
    youtubeList.innerHTML = draftYoutubeUrls
      .map((url, idx) => {
        const thumb = getYouTubeThumbUrl(url);
        const vid = extractYouTubeId(url);
        return `
          <div class="media-chip-card">
            <img src="${escapeHtml(thumb)}" alt="YouTube video ${escapeHtml(vid)}" referrerpolicy="no-referrer">
            <div class="media-chip-footer">
              <span>YT: ${escapeHtml(vid)}</span>
              <button type="button" class="media-remove-btn" data-remove-yt="${idx}">Remove</button>
            </div>
          </div>
        `;
      })
      .join("");
  }
}

function renderProductPicker() {
  if (!productPickerList) return;
  const q = String(productPickerSearch?.value || "").trim().toLowerCase();

  const filtered = allProducts.filter((p) => {
    if (!q) return true;
    return String(p.name || "").toLowerCase().includes(q);
  });

  if (linkedProductCountLabel) {
    linkedProductCountLabel.textContent = `${draftLinkedProductIds.size} selected`;
  }

  if (!filtered.length) {
    productPickerList.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;">No matching products found.</div>`;
    return;
  }

  productPickerList.innerHTML = filtered
    .slice(0, 80)
    .map((p) => {
      const selected = draftLinkedProductIds.has(p.id);
      const img = (Array.isArray(p.images) && p.images[0]) || p.image || "";
      const price = Number(p.salePrice || p.price || p.basePrice || 0);
      return `
        <button type="button" class="product-pick-item${selected ? " selected" : ""}" data-pick-product="${escapeHtml(p.id)}">
          ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name || "Product")}" referrerpolicy="no-referrer">` : `<div style="width:40px;height:40px;border-radius:6px;background:#1e2636;flex-shrink:0;"></div>`}
          <div class="product-pick-info">
            <div class="product-pick-name">${escapeHtml(p.name || "Untitled Product")}</div>
            <div class="product-pick-price">${price > 0 ? "₹" + Math.round(price).toLocaleString("en-IN") : "Custom price"}${selected ? " · Linked" : ""}</div>
          </div>
        </button>
      `;
    })
    .join("");
}

/* ============================================================================
   UPLOAD HELPER (R2 -> blogs/admin-media/)
============================================================================ */

async function uploadAdminBlogMedia(file, folder = "images") {
  const safeName = sanitizeStorageFileName(file.name, folder === "videos" ? "mp4" : "jpg");
  const key = `blogs/admin-media/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
  const storageRef = ref(storage, key);
  await uploadBytes(storageRef, file);
  return await getDownloadURL(storageRef);
}

/* ============================================================================
   COMPOSER STATE MANAGEMENT
============================================================================ */

function resetComposer() {
  if (editBlogIdInput) editBlogIdInput.value = "";
  if (composerHeading) composerHeading.textContent = "Write a New Blog Post";
  if (saveBlogBtn) saveBlogBtn.textContent = "Publish Verified Blog";
  if (composerTabBtn) composerTabBtn.textContent = "Create / Edit Blog";
  form?.reset();
  if (blogCategoryInput) blogCategoryInput.value = "Gift Guide";
  if (blogAuthorInput) blogAuthorInput.value = "Imaginary Gifts Team";
  if (blogStatusSelect) blogStatusSelect.value = "approved";
  manualSlugEdited = false;
  draftImages = [];
  draftVideos = [];
  draftYoutubeUrls = [];
  draftLinkedProductIds = new Set();
  renderMediaDrafts();
  renderProductPicker();
  updateSlugPreview();
}

function loadBlogIntoComposer(blog) {
  if (!blog) return;
  if (editBlogIdInput) editBlogIdInput.value = blog.id;
  if (composerHeading) composerHeading.textContent = `Edit Blog: ${blog.title || ""}`;
  if (saveBlogBtn) saveBlogBtn.textContent = "Save Changes";
  if (blogTitleInput) blogTitleInput.value = blog.title || "";
  if (blogSlugInput) blogSlugInput.value = blog.slug || slugify(blog.title || "");
  if (blogCategoryInput) blogCategoryInput.value = blog.category || "Gift Guide";
  if (blogAuthorInput) blogAuthorInput.value = blog.authorName || "Imaginary Gifts Team";
  if (blogStatusSelect) {
    if (blog.verified === true && blog.status === "approved") {
      blogStatusSelect.value = "approved";
    } else if (blog.status === "rejected") {
      blogStatusSelect.value = "rejected";
    } else {
      blogStatusSelect.value = "pending";
    }
  }
  if (blogExcerptInput) blogExcerptInput.value = blog.excerpt || "";
  if (blogContentInput) blogContentInput.value = blog.content || "";
  if (blogKeywordsInput) {
    blogKeywordsInput.value = Array.isArray(blog.seoKeywords)
      ? blog.seoKeywords.join(", ")
      : String(blog.seoKeywords || "");
  }
  if (blogCoverImageInput) blogCoverImageInput.value = blog.coverImage || "";

  manualSlugEdited = Boolean(blog.slug);
  draftImages = Array.isArray(blog.images) ? [...blog.images] : [];
  draftVideos = Array.isArray(blog.videos) ? [...blog.videos] : [];
  draftYoutubeUrls = Array.isArray(blog.youtubeUrls) ? [...blog.youtubeUrls] : [];
  draftLinkedProductIds = new Set(Array.isArray(blog.linkedProductIds) ? blog.linkedProductIds : []);

  renderMediaDrafts();
  renderProductPicker();
  updateSlugPreview();
  switchTab("composer");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ============================================================================
   RENDER BLOG LIST & COMMENTS LIST
============================================================================ */

function renderBlogsList() {
  if (!blogsListContainer) return;
  const q = String(blogSearchInput?.value || "").trim().toLowerCase();

  const commentsByBlog = new Map();
  allComments.forEach((c) => {
    if (!c.blogId) return;
    const entry = commentsByBlog.get(c.blogId) || { approved: 0, pending: 0 };
    if (c.status === "approved") entry.approved += 1;
    if (c.status === "pending") entry.pending += 1;
    commentsByBlog.set(c.blogId, entry);
  });

  const filtered = allBlogs.filter((b) => {
    const isVerified = b.verified === true && b.status === "approved";
    if (activeBlogFilter === "approved" && !isVerified) return false;
    if (activeBlogFilter === "pending" && (isVerified || b.status === "rejected")) return false;
    if (activeBlogFilter === "customer" && b.source !== "customer") return false;
    if (activeBlogFilter === "admin" && b.source === "customer") return false;

    if (q) {
      const hay = `${b.title || ""} ${b.authorName || ""} ${b.category || ""} ${b.excerpt || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    blogsListContainer.innerHTML = `<div class="empty-state">No blogs match this filter yet. Click "+ Write New Blog" to create your first post.</div>`;
    return;
  }

  blogsListContainer.innerHTML = filtered
    .map((b) => {
      const isVerified = b.verified === true && b.status === "approved";
      const statusClass = isVerified ? "approved" : b.status === "rejected" ? "rejected" : "pending";
      const statusLabel = isVerified
        ? "Verified Live"
        : b.status === "rejected"
          ? "Rejected"
          : "Pending Verification";

      const cover = getBlogCoverImage(b);
      const commentStats = commentsByBlog.get(b.id) || { approved: 0, pending: 0 };
      const likes = Number(b.likesCount || (Array.isArray(b.likedVisitorIds) ? b.likedVisitorIds.length : 0));
      const linkedCount = Array.isArray(b.linkedProductIds) ? b.linkedProductIds.length : 0;
      const mediaCounts = [
        Array.isArray(b.images) && b.images.length ? `${b.images.length} img` : "",
        Array.isArray(b.videos) && b.videos.length ? `${b.videos.length} video` : "",
        Array.isArray(b.youtubeUrls) && b.youtubeUrls.length ? `${b.youtubeUrls.length} YouTube` : ""
      ]
        .filter(Boolean)
        .join(", ");

      const liveHref = `..${buildBlogUrl(b)}`;

      return `
        <div class="blog-row-card" data-blog-id="${escapeHtml(b.id)}">
          <div class="blog-row-thumb">
            ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(b.title || "Blog")}" referrerpolicy="no-referrer">` : `<span>No Cover</span>`}
          </div>
          <div>
            <h3 class="blog-row-title">${escapeHtml(b.title || "Untitled Blog")}</h3>
            <div class="blog-row-meta">
              <span class="status-text ${statusClass}">${statusLabel}</span>
              <span>·</span>
              <span>${b.source === "customer" ? "Customer Post" : "Admin Post"}</span>
              <span>·</span>
              <span>By ${escapeHtml(b.authorName || "Imaginary Gifts")}</span>
              <span>·</span>
              <span>${escapeHtml(b.category || "Stories")}</span>
              <span>·</span>
              <span>${formatBlogDate(b.publishedAt || b.createdAt)}</span>
              <span>·</span>
              <span class="mono-num">${likes} likes</span>
              <span>·</span>
              <span class="mono-num">${commentStats.approved} approved${commentStats.pending ? ` (${commentStats.pending} pending)` : ""} comments</span>
              ${linkedCount ? `<span>·</span><span class="mono-num">${linkedCount} linked products</span>` : ""}
              ${mediaCounts ? `<span>·</span><span>${escapeHtml(mediaCounts)}</span>` : ""}
            </div>
            <p class="blog-row-excerpt">${escapeHtml(b.excerpt || truncateSeoText(b.content || "", 150))}</p>
          </div>
          <div class="blog-row-actions">
            ${
              !isVerified
                ? `<button type="button" class="btn btn-sm btn-primary" data-blog-action="approve" data-id="${escapeHtml(b.id)}">Verify &amp; Publish</button>`
                : `<button type="button" class="btn btn-sm" data-blog-action="unpublish" data-id="${escapeHtml(b.id)}">Unpublish</button>`
            }
            ${
              isVerified
                ? `<a class="btn btn-sm" href="${escapeHtml(liveHref)}" target="_blank" rel="noopener">View</a>`
                : ""
            }
            <button type="button" class="btn btn-sm" data-blog-action="edit" data-id="${escapeHtml(b.id)}">Edit</button>
            <button type="button" class="btn btn-sm btn-danger" data-blog-action="delete" data-id="${escapeHtml(b.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderCommentsList() {
  if (!commentsListContainer) return;
  const q = String(commentSearchInput?.value || "").trim().toLowerCase();

  const blogTitleMap = new Map(allBlogs.map((b) => [b.id, b.title || "Untitled Blog"]));

  const filtered = allComments.filter((c) => {
    if (activeCommentFilter !== "all" && c.status !== activeCommentFilter) return false;
    if (q) {
      const hay = `${c.authorName || ""} ${c.content || ""} ${c.blogTitle || blogTitleMap.get(c.blogId) || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    commentsListContainer.innerHTML = `<div class="empty-state">No comments in this queue.</div>`;
    return;
  }

  commentsListContainer.innerHTML = filtered
    .map((c) => {
      const statusClass = c.status === "approved" ? "approved" : c.status === "rejected" ? "rejected" : "pending";
      const statusLabel = c.status === "approved" ? "Approved" : c.status === "rejected" ? "Rejected" : "Pending Approval";
      const targetBlogTitle = c.blogTitle || blogTitleMap.get(c.blogId) || "Blog Post";

      return `
        <div class="comment-mod-card">
          <div class="comment-mod-body">
            <div class="blog-row-meta">
              <strong style="color: var(--text-primary);">${escapeHtml(c.authorName || "Reader")}</strong>
              <span>·</span>
              <span class="status-text ${statusClass}">${statusLabel}</span>
              <span>·</span>
              <span>On: ${escapeHtml(targetBlogTitle)}</span>
              <span>·</span>
              <span>${formatBlogDate(c.createdAt)}</span>
            </div>
            <p class="comment-mod-text">${escapeHtml(c.content || "")}</p>
          </div>
          <div class="blog-row-actions">
            ${
              c.status !== "approved"
                ? `<button type="button" class="btn btn-sm btn-primary" data-comment-action="approve" data-id="${escapeHtml(c.id)}">Approve</button>`
                : ""
            }
            ${
              c.status !== "rejected"
                ? `<button type="button" class="btn btn-sm" data-comment-action="reject" data-id="${escapeHtml(c.id)}">Hide / Reject</button>`
                : ""
            }
            <button type="button" class="btn btn-sm btn-danger" data-comment-action="delete" data-id="${escapeHtml(c.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join("");
}

/* ============================================================================
   DATA LOADING
============================================================================ */

async function loadAllData() {
  try {
    const [blogsSnap, commentsSnap, productsSnap] = await Promise.all([
      getDocs(collection(db, "blogs")),
      getDocs(collection(db, "blogComments")),
      getDocs(collection(db, "products"))
    ]);

    allBlogs = blogsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (Date.parse(b.createdAt || b.publishedAt || 0) || 0) - (Date.parse(a.createdAt || a.publishedAt || 0) || 0));

    allComments = commentsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0));

    allProducts = productsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

    updateKpis();
    renderBlogsList();
    renderCommentsList();
    renderProductPicker();
  } catch (err) {
    console.error("Failed to load blog admin data:", err);
    showNotice("Could not load blogs right now. Make sure you are signed in as admin.", "error");
  }
}

/* ============================================================================
   EVENT HANDLERS
============================================================================ */

tabsContainer?.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  switchTab(btn.dataset.tab);
});

newBlogQuickBtn?.addEventListener("click", () => {
  resetComposer();
  switchTab("composer");
});

resetComposerBtn?.addEventListener("click", resetComposer);
cancelEditBtn?.addEventListener("click", () => {
  resetComposer();
  switchTab("list");
});

blogTitleInput?.addEventListener("input", () => {
  if (!manualSlugEdited && blogSlugInput) {
    blogSlugInput.value = slugify(blogTitleInput.value);
  }
  updateSlugPreview();
});

blogSlugInput?.addEventListener("input", () => {
  manualSlugEdited = Boolean(blogSlugInput.value.trim());
  updateSlugPreview();
});

blogStatusFilters?.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  activeBlogFilter = btn.dataset.filter || "all";
  blogStatusFilters.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderBlogsList();
});

blogSearchInput?.addEventListener("input", renderBlogsList);

commentStatusFilters?.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  activeCommentFilter = btn.dataset.cfilter || "pending";
  commentStatusFilters.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderCommentsList();
});

commentSearchInput?.addEventListener("input", renderCommentsList);
productPickerSearch?.addEventListener("input", renderProductPicker);

productPickerList?.addEventListener("click", (e) => {
  const item = e.target.closest("[data-pick-product]");
  if (!item) return;
  const pid = item.dataset.pickProduct;
  if (!pid) return;
  if (draftLinkedProductIds.has(pid)) {
    draftLinkedProductIds.delete(pid);
  } else {
    if (draftLinkedProductIds.size >= 12) {
      showNotice("You can link up to 12 products per blog post.", "warn");
      return;
    }
    draftLinkedProductIds.add(pid);
  }
  renderProductPicker();
});

coverImageUpload?.addEventListener("change", async () => {
  const file = coverImageUpload.files?.[0];
  if (!file) return;
  try {
    showNotice("Uploading cover image...", "warn");
    const url = await uploadAdminBlogMedia(file, "images");
    if (blogCoverImageInput) blogCoverImageInput.value = url;
    showNotice("Cover image uploaded.", "success");
  } catch (err) {
    showNotice("Cover upload failed: " + (err.message || err), "error");
  } finally {
    coverImageUpload.value = "";
  }
});

addGalleryUrlBtn?.addEventListener("click", () => {
  const url = String(galleryImageUrlInput?.value || "").trim();
  if (!isSafeMediaUrl(url)) {
    showNotice("Enter a valid http://, https://, or /media/... image URL.", "error");
    return;
  }
  if (!draftImages.includes(url)) draftImages.push(url);
  if (galleryImageUrlInput) galleryImageUrlInput.value = "";
  renderMediaDrafts();
  showNotice("");
});

galleryImageUpload?.addEventListener("change", async () => {
  const files = Array.from(galleryImageUpload.files || []);
  if (!files.length) return;
  try {
    showNotice(`Uploading ${files.length} image(s)...`, "warn");
    for (const file of files) {
      const url = await uploadAdminBlogMedia(file, "images");
      draftImages.push(url);
    }
    renderMediaDrafts();
    showNotice("Gallery images uploaded.", "success");
  } catch (err) {
    showNotice("Image upload failed: " + (err.message || err), "error");
  } finally {
    galleryImageUpload.value = "";
  }
});

addVideoUrlBtn?.addEventListener("click", () => {
  const url = String(videoUrlInput?.value || "").trim();
  if (!isSafeMediaUrl(url)) {
    showNotice("Enter a valid http://, https://, or /media/... video URL.", "error");
    return;
  }
  if (!draftVideos.includes(url)) draftVideos.push(url);
  if (videoUrlInput) videoUrlInput.value = "";
  renderMediaDrafts();
  showNotice("");
});

blogVideoUpload?.addEventListener("change", async () => {
  const file = blogVideoUpload.files?.[0];
  if (!file) return;
  try {
    showNotice("Uploading video (this may take a moment)...", "warn");
    const url = await uploadAdminBlogMedia(file, "videos");
    draftVideos.push(url);
    renderMediaDrafts();
    showNotice("Video uploaded successfully.", "success");
  } catch (err) {
    showNotice("Video upload failed: " + (err.message || err), "error");
  } finally {
    blogVideoUpload.value = "";
  }
});

addYoutubeBtn?.addEventListener("click", () => {
  const raw = String(youtubeUrlInput?.value || "").trim();
  const vid = extractYouTubeId(raw);
  if (!vid) {
    showNotice("Please paste a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or Shorts).", "error");
    return;
  }
  const normalized = `https://www.youtube.com/watch?v=${vid}`;
  if (!draftYoutubeUrls.includes(normalized)) {
    draftYoutubeUrls.push(normalized);
  }
  if (youtubeUrlInput) youtubeUrlInput.value = "";
  renderMediaDrafts();
  showNotice("");
});

document.addEventListener("click", (e) => {
  const rmImg = e.target.closest("[data-remove-img]");
  if (rmImg) {
    draftImages.splice(Number(rmImg.dataset.removeImg), 1);
    renderMediaDrafts();
    return;
  }
  const rmVid = e.target.closest("[data-remove-vid]");
  if (rmVid) {
    draftVideos.splice(Number(rmVid.dataset.removeVid), 1);
    renderMediaDrafts();
    return;
  }
  const rmYt = e.target.closest("[data-remove-yt]");
  if (rmYt) {
    draftYoutubeUrls.splice(Number(rmYt.dataset.removeYt), 1);
    renderMediaDrafts();
  }
});

/* BLOG ROW ACTIONS */
blogsListContainer?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-blog-action]");
  if (!btn) return;
  const action = btn.dataset.blogAction;
  const blogId = btn.dataset.id;
  const blog = allBlogs.find((b) => b.id === blogId);
  if (!blog) return;

  if (action === "edit") {
    loadBlogIntoComposer(blog);
    return;
  }

  try {
    btn.disabled = true;
    if (action === "approve") {
      await updateDoc(doc(db, "blogs", blogId), {
        status: "approved",
        verified: true,
        publishedAt: blog.publishedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      showNotice(`"${blog.title}" is now verified and live on the Blog page.`, "success");
    } else if (action === "unpublish") {
      await updateDoc(doc(db, "blogs", blogId), {
        status: "pending",
        verified: false,
        updatedAt: new Date().toISOString()
      });
      showNotice(`"${blog.title}" has been moved back to Pending Verification.`, "warn");
    } else if (action === "delete") {
      if (!confirm(`Delete blog "${blog.title}" and its comments permanently?`)) {
        btn.disabled = false;
        return;
      }
      await deleteDoc(doc(db, "blogs", blogId));
      const relatedComments = allComments.filter((c) => c.blogId === blogId);
      for (const c of relatedComments) {
        await deleteDoc(doc(db, "blogComments", c.id)).catch(() => {});
      }
      showNotice(`Deleted "${blog.title}".`, "success");
    }
    await loadAllData();
  } catch (err) {
    showNotice("Action failed: " + (err.message || err), "error");
    btn.disabled = false;
  }
});

/* COMMENT MODERATION ACTIONS */
commentsListContainer?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-comment-action]");
  if (!btn) return;
  const action = btn.dataset.commentAction;
  const commentId = btn.dataset.id;
  if (!commentId) return;

  try {
    btn.disabled = true;
    if (action === "approve") {
      await updateDoc(doc(db, "blogComments", commentId), {
        status: "approved",
        approved: true,
        moderatedAt: new Date().toISOString()
      });
      showNotice("Comment approved and now visible on the storefront blog.", "success");
    } else if (action === "reject") {
      await updateDoc(doc(db, "blogComments", commentId), {
        status: "rejected",
        approved: false,
        moderatedAt: new Date().toISOString()
      });
      showNotice("Comment hidden from storefront.", "warn");
    } else if (action === "delete") {
      if (!confirm("Delete this comment permanently?")) {
        btn.disabled = false;
        return;
      }
      await deleteDoc(doc(db, "blogComments", commentId));
      showNotice("Comment deleted.", "success");
    }
    await loadAllData();
  } catch (err) {
    showNotice("Comment moderation failed: " + (err.message || err), "error");
    btn.disabled = false;
  }
});

/* SAVE / PUBLISH BLOG FORM */
form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = String(blogTitleInput?.value || "").trim();
  const content = String(blogContentInput?.value || "").trim();
  if (title.length < 3 || content.length < 10) {
    showNotice("Please enter a title and blog content.", "error");
    return;
  }

  const editingId = String(editBlogIdInput?.value || "").trim();
  const existing = editingId ? allBlogs.find((b) => b.id === editingId) : null;
  const statusVal = String(blogStatusSelect?.value || "approved");
  const isVerified = statusVal === "approved";

  const coverRaw = String(blogCoverImageInput?.value || "").trim();
  if (coverRaw && !isSafeMediaUrl(coverRaw)) {
    showNotice("Cover image URL must start with /, http://, or https://.", "error");
    return;
  }

  const slug = slugify(blogSlugInput?.value || title) || `blog-${Date.now()}`;
  const excerpt = String(blogExcerptInput?.value || "").trim() || truncateSeoText(content, 160);
  const nowIso = new Date().toISOString();

  const payload = {
    title,
    slug,
    excerpt,
    content,
    category: String(blogCategoryInput?.value || "Gift Guide").trim() || "Gift Guide",
    authorName: String(blogAuthorInput?.value || "Imaginary Gifts Team").trim() || "Imaginary Gifts Team",
    source: existing?.source || "admin",
    status: statusVal,
    verified: isVerified,
    coverImage: coverRaw || draftImages[0] || "",
    images: [...draftImages],
    videos: [...draftVideos],
    youtubeUrls: [...draftYoutubeUrls],
    linkedProductIds: Array.from(draftLinkedProductIds),
    seoKeywords: String(blogKeywordsInput?.value || "").trim(),
    updatedAt: nowIso
  };

  if (isVerified) {
    payload.publishedAt = existing?.publishedAt || nowIso;
  }

  try {
    if (saveBlogBtn) saveBlogBtn.disabled = true;
    if (editingId) {
      await updateDoc(doc(db, "blogs", editingId), payload);
      showNotice(`Updated "${title}" successfully.`, "success");
    } else {
      payload.createdAt = nowIso;
      payload.likesCount = 0;
      payload.likedVisitorIds = [];
      await addDoc(collection(db, "blogs"), payload);
      showNotice(`Published "${title}" successfully.`, "success");
    }

    resetComposer();
    await loadAllData();
    switchTab("list");
  } catch (err) {
    showNotice("Failed to save blog: " + (err.message || err), "error");
  } finally {
    if (saveBlogBtn) saveBlogBtn.disabled = false;
  }
});

/* ============================================================================
   AI BLOG WRITER & IMAGE ANALYSIS INTEGRATION
   ============================================================================ */

const aiBlogTitleBtn = document.getElementById("aiBlogTitleBtn");
const aiBlogContentBtn = document.getElementById("aiBlogContentBtn");
const aiBlogBundleBtn = document.getElementById("aiBlogBundleBtn");
const aiBlogTitlePanel = document.getElementById("aiBlogTitlePanel");
const aiBlogContentPanel = document.getElementById("aiBlogContentPanel");
const aiBlogBundlePanel = document.getElementById("aiBlogBundlePanel");

function getBlogAiContext() {
  const coverUrl = String(blogCoverImageInput?.value || "").trim();
  const imageSources = [coverUrl, ...draftImages].filter(Boolean);
  const linkedProductNames = allProducts
    .filter((p) => draftLinkedProductIds.has(p.id))
    .map((p) => p.name)
    .filter(Boolean);

  return {
    title: String(blogTitleInput?.value || "").trim(),
    excerpt: String(blogExcerptInput?.value || "").trim(),
    content: String(blogContentInput?.value || "").trim(),
    category: String(blogCategoryInput?.value || "").trim(),
    linkedProducts: linkedProductNames,
    imageSources
  };
}

function applyBlogArticleOption(opt) {
  if (!opt) return;
  if (opt.content) setFieldValueWithInputEvent(blogContentInput, opt.content);
  if (opt.excerpt) setFieldValueWithInputEvent(blogExcerptInput, opt.excerpt);
  if (opt.keywords && blogKeywordsInput) {
    setFieldValueWithInputEvent(blogKeywordsInput, opt.keywords);
  }
}

if (aiBlogTitleBtn && aiBlogTitlePanel) {
  const titleAi = createAiPanelController({
    panelEl: aiBlogTitlePanel,
    heading: "AI Blog Title Suggestions",
    mode: "blog-title",
    getContext: getBlogAiContext,
    onSelectTitle: (text) => setFieldValueWithInputEvent(blogTitleInput, text)
  });
  aiBlogTitleBtn.addEventListener("click", () => titleAi.run(false));
}

if (aiBlogContentBtn && aiBlogContentPanel) {
  const contentAi = createAiPanelController({
    panelEl: aiBlogContentPanel,
    heading: "AI Blog Article Suggestions",
    mode: "blog-content",
    getContext: getBlogAiContext,
    onSelectArticle: applyBlogArticleOption
  });
  aiBlogContentBtn.addEventListener("click", () => contentAi.run(false));
}

if (aiBlogBundleBtn && aiBlogBundlePanel) {
  const bundleAi = createAiPanelController({
    panelEl: aiBlogBundlePanel,
    heading: "AI Complete Blog Generator",
    mode: "blog-bundle",
    getContext: getBlogAiContext,
    onSelectTitle: (text) => setFieldValueWithInputEvent(blogTitleInput, text),
    onSelectArticle: applyBlogArticleOption
  });
  aiBlogBundleBtn.addEventListener("click", () => bundleAi.run(false));
}

resetComposer();
syncAdminAiVisibility();
onAuthStateChanged(auth, (user) => {
  if (user) {
    syncAdminAiVisibility();
    loadAllData();
  }
});
