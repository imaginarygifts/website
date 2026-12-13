/* ============================================================================
   SHARED ADMIN AI COPYWRITING & IMAGE ANALYSIS HELPER
   Calls server-side POST /api/ai/generate (Gemini) — never exposes API keys
   ============================================================================ */

const MAX_DIMENSION = 768;
const MAX_IMAGES = 3;

export async function syncAdminAiVisibility() {
  try {
    const resp = await fetch("/api/integrations/public", {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    const data = await resp.json().catch(() => null);
    const enabled = Boolean(resp.ok && data?.gemini && data?.geminiAdmin);
    if (document.body) {
      document.body.dataset.geminiEnabled = enabled ? "true" : "false";
    }
    return enabled;
  } catch {
    if (document.body) {
      document.body.dataset.geminiEnabled = "false";
    }
    return false;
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

function countWords(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Loads an image from a URL (blob:, /media/..., or https://...) and compresses it
 * into a base64 JPEG payload suitable for fast Gemini multimodal analysis.
 */
function compressImageSource(src) {
  return new Promise((resolve) => {
    if (!src || typeof src !== "string") {
      resolve(null);
      return;
    }

    const img = new Image();
    const isSameOriginOrBlob =
      src.startsWith("blob:") ||
      src.startsWith("data:") ||
      src.startsWith("/") ||
      src.startsWith(window.location.origin);

    if (!isSameOriginOrBlob) {
      img.crossOrigin = "anonymous";
    }

    const timer = setTimeout(() => resolve(null), 8000);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;
        if (!naturalW || !naturalH) {
          resolve(null);
          return;
        }

        const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalW, naturalH));
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        const commaIdx = dataUrl.indexOf(",");
        if (commaIdx === -1) {
          resolve(null);
          return;
        }

        resolve({
          mimeType: "image/jpeg",
          data: dataUrl.slice(commaIdx + 1)
        });
      } catch {
        // Cross-origin canvas taint — skip gracefully
        resolve(null);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };

    img.src = src;
  });
}

export async function collectAiImages(sources) {
  const uniqueUrls = [];
  const seen = new Set();

  for (const raw of sources || []) {
    const url = typeof raw === "string" ? raw.trim() : "";
    if (!url || seen.has(url)) continue;
    seen.add(url);
    uniqueUrls.push(url);
    if (uniqueUrls.length >= MAX_IMAGES) break;
  }

  const encoded = await Promise.all(uniqueUrls.map((u) => compressImageSource(u)));
  return encoded.filter(Boolean);
}

export async function requestAiGeneration(payload) {
  const response = await fetch("/api/ai/generate", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest"
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `AI request failed (${response.status}).`);
  }
  return data;
}

export function setFieldValueWithInputEvent(el, value) {
  if (!el) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function renderTripletCards({
  triplet,
  sectionLabel = "",
  singleColumn = false,
  onSelect
}) {
  const wrapper = document.createElement("div");

  if (sectionLabel) {
    const label = document.createElement("div");
    label.className = "ai-section-divider";
    label.textContent = sectionLabel;
    wrapper.appendChild(label);
  }

  const grid = document.createElement("div");
  grid.className = singleColumn ? "ai-options-grid single-col" : "ai-options-grid";

  const tiers = [
    { key: "short", label: "Short" },
    { key: "medium", label: "Medium" },
    { key: "long", label: "Long" }
  ];

  for (const tier of tiers) {
    const text = String(triplet?.[tier.key] || "").trim();
    if (!text) continue;

    const card = document.createElement("div");
    card.className = "ai-option-card";

    const words = countWords(text);
    card.innerHTML = `
      <div>
        <div class="ai-option-top">
          <span class="ai-option-tier">${tier.label}</span>
          <span class="ai-option-count">${words} ${words === 1 ? "word" : "words"}</span>
        </div>
        <div class="ai-option-text" style="margin-top:8px;">${escapeHtml(text)}</div>
      </div>
      <div class="ai-option-footer">
        <button type="button" class="ai-btn ai-btn-primary" data-apply-option>Use This</button>
      </div>
    `;

    const applyBtn = card.querySelector("[data-apply-option]");
    applyBtn.addEventListener("click", () => {
      grid.querySelectorAll(".ai-option-card").forEach((c) => {
        c.classList.remove("applied");
        const b = c.querySelector("[data-apply-option]");
        if (b) b.textContent = "Use This";
      });
      card.classList.add("applied");
      applyBtn.textContent = "Applied";
      onSelect(text, tier.key);
    });

    grid.appendChild(card);
  }

  wrapper.appendChild(grid);
  return wrapper;
}

function renderBlogArticleCards({ articles, sectionLabel = "", onSelect }) {
  const wrapper = document.createElement("div");

  if (sectionLabel) {
    const label = document.createElement("div");
    label.className = "ai-section-divider";
    label.textContent = sectionLabel;
    wrapper.appendChild(label);
  }

  const grid = document.createElement("div");
  grid.className = "ai-options-grid";

  const tiers = [
    { key: "short", label: "Short Read" },
    { key: "medium", label: "Medium Read" },
    { key: "long", label: "Long Guide" }
  ];

  for (const tier of tiers) {
    const opt = articles?.[tier.key];
    if (!opt || !opt.content) continue;

    const card = document.createElement("div");
    card.className = "ai-option-card";

    const words = countWords(opt.content);
    card.innerHTML = `
      <div>
        <div class="ai-option-top">
          <span class="ai-option-tier">${tier.label}</span>
          <span class="ai-option-count">${words} words</span>
        </div>
        ${
          opt.excerpt
            ? `<div class="ai-option-excerpt" style="margin-top:8px;"><strong>Summary:</strong> ${escapeHtml(opt.excerpt)}</div>`
            : ""
        }
        <div class="ai-option-text" style="margin-top:6px;">${escapeHtml(opt.content)}</div>
      </div>
      <div class="ai-option-footer">
        <button type="button" class="ai-btn ai-btn-primary" data-apply-article>Use Article</button>
      </div>
    `;

    const applyBtn = card.querySelector("[data-apply-article]");
    applyBtn.addEventListener("click", () => {
      grid.querySelectorAll(".ai-option-card").forEach((c) => {
        c.classList.remove("applied");
        const b = c.querySelector("[data-apply-article]");
        if (b) b.textContent = "Use Article";
      });
      card.classList.add("applied");
      applyBtn.textContent = "Applied";
      onSelect(opt, tier.key);
    });

    grid.appendChild(card);
  }

  wrapper.appendChild(grid);
  return wrapper;
}

/**
 * Creates a reusable AI suggestion panel controller bound to a target DOM container.
 */
export function createAiPanelController({
  panelEl,
  heading,
  getContext,
  mode,
  onSelectTitle,
  onSelectDescription,
  onSelectArticle,
  onSelectKeywords,
  singleColumn = false
}) {
  let attempt = 0;
  let previousOptions = [];
  let isBusy = false;

  function renderLoading(imageCount) {
    panelEl.classList.remove("hidden");
    const statusText =
      imageCount > 0
        ? `Analyzing ${imageCount} uploaded ${imageCount === 1 ? "image" : "images"} and generating Short, Medium & Long options...`
        : "Generating Short, Medium & Long options...";
    panelEl.innerHTML = `
      <div class="ai-panel-head">
        <div class="ai-panel-heading">
          <span class="ai-panel-title">${escapeHtml(heading)}</span>
          <span class="ai-panel-meta">Working with Gemini AI</span>
        </div>
        <div class="ai-panel-actions">
          <button type="button" class="ai-btn ai-btn-subtle" data-ai-close>Close</button>
        </div>
      </div>
      <div class="ai-panel-body">
        <div class="ai-status-msg">
          <span class="ai-spinner" aria-hidden="true"></span>
          <span>${escapeHtml(statusText)}</span>
        </div>
      </div>
    `;
    panelEl.querySelector("[data-ai-close]")?.addEventListener("click", () => {
      panelEl.classList.add("hidden");
    });
  }

  function renderError(message) {
    panelEl.classList.remove("hidden");
    panelEl.innerHTML = `
      <div class="ai-panel-head">
        <div class="ai-panel-heading">
          <span class="ai-panel-title">${escapeHtml(heading)}</span>
          <span class="ai-panel-meta">Generation failed</span>
        </div>
        <div class="ai-panel-actions">
          <button type="button" class="ai-btn" data-ai-retry>Try Again</button>
          <button type="button" class="ai-btn ai-btn-subtle" data-ai-close>Close</button>
        </div>
      </div>
      <div class="ai-panel-body">
        <div class="ai-status-msg error">${escapeHtml(message)}</div>
      </div>
    `;
    panelEl.querySelector("[data-ai-retry]")?.addEventListener("click", () => run(true));
    panelEl.querySelector("[data-ai-close]")?.addEventListener("click", () => {
      panelEl.classList.add("hidden");
    });
  }

  function renderResults(result) {
    panelEl.classList.remove("hidden");
    const metaLabel =
      result.analyzedImages > 0
        ? `Based on ${result.analyzedImages} uploaded ${result.analyzedImages === 1 ? "image" : "images"} & your details`
        : "Based on your entered details";

    panelEl.innerHTML = `
      <div class="ai-panel-head">
        <div class="ai-panel-heading">
          <span class="ai-panel-title">${escapeHtml(heading)}</span>
          <span class="ai-panel-meta">${escapeHtml(metaLabel)}</span>
        </div>
        <div class="ai-panel-actions">
          <button type="button" class="ai-btn" data-ai-regenerate>Regenerate</button>
          <button type="button" class="ai-btn ai-btn-subtle" data-ai-close>Close</button>
        </div>
      </div>
      <div class="ai-panel-body" data-ai-body></div>
    `;

    const bodyEl = panelEl.querySelector("[data-ai-body]");

    if (result.titles && onSelectTitle) {
      const showSectionTitle = Boolean(result.descriptions || result.articles);
      bodyEl.appendChild(
        renderTripletCards({
          triplet: result.titles,
          sectionLabel: showSectionTitle ? "Title Options (Short · Medium · Long)" : "",
          singleColumn: false,
          onSelect: onSelectTitle
        })
      );
    }

    if (result.descriptions && onSelectDescription) {
      const showSectionTitle = Boolean(result.titles);
      bodyEl.appendChild(
        renderTripletCards({
          triplet: result.descriptions,
          sectionLabel: showSectionTitle ? "Description Options (Short · Medium · Long)" : "",
          singleColumn,
          onSelect: onSelectDescription
        })
      );
    }

    if (result.articles && onSelectArticle) {
      const showSectionTitle = Boolean(result.titles);
      bodyEl.appendChild(
        renderBlogArticleCards({
          articles: result.articles,
          sectionLabel: showSectionTitle ? "Full Article Options (Short · Medium · Long)" : "",
          onSelect: onSelectArticle
        })
      );
    }

    if (result.keywords && onSelectKeywords) {
      const kwWrap = document.createElement("div");
      kwWrap.className = "ai-vision-strip";
      kwWrap.style.margin = "14px 0 0";
      kwWrap.innerHTML = `
        <div class="ai-vision-copy">
          <span class="ai-vision-title">Suggested SEO Keywords</span>
          <span class="ai-vision-sub">${escapeHtml(result.keywords)}</span>
        </div>
        <button type="button" class="ai-btn ai-btn-primary" data-apply-kw>Use Keywords</button>
      `;
      const kwBtn = kwWrap.querySelector("[data-apply-kw]");
      kwBtn.addEventListener("click", () => {
        onSelectKeywords(result.keywords);
        kwBtn.textContent = "Applied";
      });
      bodyEl.appendChild(kwWrap);
    }

    panelEl.querySelector("[data-ai-regenerate]")?.addEventListener("click", () => run(true));
    panelEl.querySelector("[data-ai-close]")?.addEventListener("click", () => {
      panelEl.classList.add("hidden");
    });
  }

  async function run(isRegenerate = false) {
    if (isBusy) return;
    isBusy = true;

    try {
      const ctx = (await getContext()) || {};
      const imageSources = Array.isArray(ctx.imageSources) ? ctx.imageSources : [];
      renderLoading(Math.min(imageSources.length, MAX_IMAGES));

      const images = await collectAiImages(imageSources);

      if (!isRegenerate) {
        attempt = 1;
        previousOptions = [];
      } else {
        attempt += 1;
      }

      const result = await requestAiGeneration({
        mode,
        title: ctx.title || "",
        description: ctx.description || "",
        excerpt: ctx.excerpt || "",
        content: ctx.content || "",
        category: ctx.category || "",
        tags: ctx.tags || [],
        linkedProducts: ctx.linkedProducts || [],
        prompt: ctx.prompt || "",
        images,
        previousOptions: previousOptions.slice(-6),
        attempt
      });

      // Record shown outputs so next Regenerate produces fresh options
      const generatedSnippets = [];
      if (result.titles) {
        generatedSnippets.push(result.titles.short, result.titles.medium, result.titles.long);
      }
      if (result.descriptions) {
        generatedSnippets.push(
          String(result.descriptions.short || "").slice(0, 140),
          String(result.descriptions.medium || "").slice(0, 140),
          String(result.descriptions.long || "").slice(0, 140)
        );
      }
      if (result.articles) {
        generatedSnippets.push(
          result.articles.short?.excerpt,
          result.articles.medium?.excerpt,
          result.articles.long?.excerpt
        );
      }
      previousOptions = [
        ...previousOptions,
        ...generatedSnippets.filter(Boolean)
      ].slice(-9);

      renderResults(result);
    } catch (error) {
      renderError(error?.message || "Could not generate suggestions right now.");
    } finally {
      isBusy = false;
    }
  }

  return { run };
}

/**
 * Wires the AI Product Copywriting controls on both Add Product and Edit Product pages.
 */
export function initProductAiAssistant() {
  syncAdminAiVisibility();
  const nameInput = document.getElementById("name");
  const descInput = document.getElementById("desc");
  const seoKeywordsInput = document.getElementById("seoKeywords");
  const categorySelect = document.getElementById("category");
  const imagePreview = document.getElementById("imagePreview");

  const titleBtn = document.getElementById("aiGenerateTitleBtn");
  const descBtn = document.getElementById("aiGenerateDescBtn");
  const bundleBtn = document.getElementById("aiAnalyzeImagesBtn");
  const titlePanel = document.getElementById("aiTitlePanel");
  const descPanel = document.getElementById("aiDescPanel");
  const bundlePanel = document.getElementById("aiBundlePanel");
  const visionCountEl = document.getElementById("aiVisionCountText");

  if (!nameInput || !descInput) return;

  function getImageSources() {
    if (!imagePreview) return [];
    return Array.from(imagePreview.querySelectorAll("img"))
      .map((img) => img.currentSrc || img.src || "")
      .filter(Boolean);
  }

  function updateImageHint() {
    if (!visionCountEl) return;
    const count = getImageSources().length;
    if (count > 0) {
      visionCountEl.textContent = `${count} product ${count === 1 ? "image" : "images"} ready — AI will analyze ${count === 1 ? "it" : "them"} automatically to write titles & descriptions.`;
    } else {
      visionCountEl.textContent =
        "Upload product images first to auto-generate from photos, or type a rough title/description and click Generate.";
    }
  }

  if (imagePreview) {
    const observer = new MutationObserver(updateImageHint);
    observer.observe(imagePreview, { childList: true, subtree: true });
    updateImageHint();
  }

  function readProductContext() {
    const selectedCategoryText =
      categorySelect && categorySelect.selectedIndex >= 0
        ? categorySelect.options[categorySelect.selectedIndex]?.text || ""
        : "";
    const checkedTags = Array.from(
      document.querySelectorAll("#tagCheckboxes input[type='checkbox']:checked")
    )
      .map((cb) => {
        const label = cb.closest("label");
        return (label ? label.textContent : cb.value || "").trim();
      })
      .filter(Boolean);

    return {
      title: nameInput.value.trim(),
      description: descInput.value.trim(),
      category: selectedCategoryText.includes("Select") ? "" : selectedCategoryText.trim(),
      tags: checkedTags,
      imageSources: getImageSources()
    };
  }

  if (titleBtn && titlePanel) {
    const titleController = createAiPanelController({
      panelEl: titlePanel,
      heading: "AI Product Title Suggestions",
      mode: "product-title",
      getContext: readProductContext,
      onSelectTitle: (text) => setFieldValueWithInputEvent(nameInput, text)
    });
    titleBtn.addEventListener("click", () => titleController.run(false));
  }

  if (descBtn && descPanel) {
    const descController = createAiPanelController({
      panelEl: descPanel,
      heading: "AI Product Description Suggestions",
      mode: "product-description",
      getContext: readProductContext,
      onSelectDescription: (text) => setFieldValueWithInputEvent(descInput, text)
    });
    descBtn.addEventListener("click", () => descController.run(false));
  }

  if (bundleBtn && bundlePanel) {
    const bundleController = createAiPanelController({
      panelEl: bundlePanel,
      heading: "AI Product Title & Description from Images",
      mode: "product-bundle",
      getContext: readProductContext,
      onSelectTitle: (text) => setFieldValueWithInputEvent(nameInput, text),
      onSelectDescription: (text) => setFieldValueWithInputEvent(descInput, text),
      onSelectKeywords: seoKeywordsInput
        ? (kw) => setFieldValueWithInputEvent(seoKeywordsInput, kw)
        : null
    });
    bundleBtn.addEventListener("click", () => bundleController.run(false));
  }
}
