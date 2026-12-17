/* ============================================================================
   SHARED SLUG & SEO UTILITIES
   Used across storefront pages, admin SEO manager, and product/category editors
============================================================================ */

export function slugify(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

export function getProductSlug(product) {
  if (!product) return "";
  const explicit = slugify(product.slug || "");
  if (explicit) return explicit;
  const fromName = slugify(product.name || product.title || "");
  if (fromName) return fromName;
  return "";
}

export function buildProductUrl(product) {
  if (!product) return "/shop";
  if (typeof product === "string") {
    return `/product.html?id=${encodeURIComponent(product)}`;
  }
  const slug = getProductSlug(product);
  if (slug) {
    return `/product/${encodeURIComponent(slug)}`;
  }
  if (product.id) {
    return `/product.html?id=${encodeURIComponent(product.id)}`;
  }
  return "/shop";
}

export function getCategorySlug(category) {
  if (!category) return "";
  const explicit = slugify(category.slug || "");
  if (explicit) return explicit;
  return slugify(category.name || category.title || "");
}

export function buildCategoryUrl(category, subCategory = null) {
  if (!category) return "/shop";

  const catSlug =
    typeof category === "object"
      ? getCategorySlug(category)
      : slugify(category);

  if (!catSlug) {
    const id = typeof category === "object" ? category.id : category;
    const params = new URLSearchParams();
    if (id) params.set("category", id);
    if (subCategory) {
      params.set("sub", typeof subCategory === "object" ? subCategory.id : subCategory);
    }
    return `/shop?${params.toString()}`;
  }

  if (subCategory) {
    const subSlug =
      typeof subCategory === "object"
        ? getCategorySlug(subCategory)
        : slugify(subCategory);
    if (subSlug) {
      return `/category/${encodeURIComponent(catSlug)}/${encodeURIComponent(subSlug)}`;
    }
  }

  return `/category/${encodeURIComponent(catSlug)}`;
}

export function parseKeywordList(input) {
  if (Array.isArray(input)) {
    return input
      .map((item) => String(item || "").trim())
      .filter(Boolean);
  }
  if (typeof input === "string") {
    return input
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function mergeUniqueKeywords(...sources) {
  const seen = new Set();
  const out = [];

  for (const src of sources) {
    const list = parseKeywordList(src);
    for (const raw of list) {
      const cleaned = raw.replace(/\s+/g, " ").trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
  }

  return out;
}

export function formatTagAsKeyword(tag) {
  if (!tag) return "";
  if (typeof tag === "object") {
    return String(tag.name || tag.slug || "").replace(/-/g, " ").trim();
  }
  return String(tag).replace(/-/g, " ").trim();
}

export function toAbsoluteUrl(rawUrl, origin = "") {
  const value = String(rawUrl || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  const base =
    origin ||
    (typeof window !== "undefined" && window.location?.origin) ||
    "";
  if (!base) return value;
  if (value.startsWith("/") && !value.startsWith("//")) {
    return base.replace(/\/+$/, "") + value;
  }
  return base.replace(/\/+$/, "") + "/" + value.replace(/^\/+/, "");
}

export function stripHtmlToText(input) {
  return String(input || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateSeoText(text, maxLen = 160) {
  const clean = stripHtmlToText(text);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim() + "…";
}

export function parseSlugRoute(pathname = "") {
  const cleanPath = String(pathname || "").replace(/\/+$/, "") || "/";

  const productMatch = cleanPath.match(/^\/product\/([^/]+)$/i);
  if (productMatch) {
    try {
      return { type: "product", slug: decodeURIComponent(productMatch[1]) };
    } catch {
      return { type: "product", slug: productMatch[1] };
    }
  }

  const catSubMatch = cleanPath.match(/^\/category\/([^/]+)\/([^/]+)$/i);
  if (catSubMatch) {
    try {
      return {
        type: "category",
        categorySlug: decodeURIComponent(catSubMatch[1]),
        subCategorySlug: decodeURIComponent(catSubMatch[2])
      };
    } catch {
      return {
        type: "category",
        categorySlug: catSubMatch[1],
        subCategorySlug: catSubMatch[2]
      };
    }
  }

  const catMatch = cleanPath.match(/^\/category\/([^/]+)$/i);
  if (catMatch) {
    try {
      return {
        type: "category",
        categorySlug: decodeURIComponent(catMatch[1]),
        subCategorySlug: ""
      };
    } catch {
      return {
        type: "category",
        categorySlug: catMatch[1],
        subCategorySlug: ""
      };
    }
  }

  return { type: "other" };
}

export function extractFilenameKeywords(urlStr = "") {
  try {
    const rawClean = String(urlStr || "").split("?")[0].split("#")[0];
    let decoded = rawClean;
    try {
      decoded = decodeURIComponent(rawClean);
    } catch {}
    const base = decoded.split("/").pop() || "";
    const noExt = base.replace(/\.[a-z0-9]{2,5}$/i, "");
    return noExt
      .replace(/^\d{10,16}-([a-z0-9]{4,8}-)?/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

export function buildProductImageAlt(product, categoryNames = [], index = 0) {
  const name = String(product?.name || product?.title || "Product").trim();
  const cat = Array.isArray(categoryNames)
    ? categoryNames.filter(Boolean).slice(0, 2).join(" - ")
    : String(categoryNames || "").trim();
  const tags = Array.isArray(product?.tags)
    ? product.tags.slice(0, 2).map((t) => formatTagAsKeyword(t)).filter(Boolean)
    : [];
  const parts = [name];
  if (cat && !name.toLowerCase().includes(cat.toLowerCase())) {
    parts.push(cat);
  }
  if (index === 0 && tags.length) {
    parts.push(tags.join(", "));
  } else if (index > 0) {
    parts.push(`View ${index + 1}`);
  }
  return parts.join(" — ").slice(0, 140);
}

export function buildProductSeoFileName(productName = "", originalFileName = "image.webp") {
  const extMatch = String(originalFileName || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  const ext = extMatch ? extMatch[1] : "webp";
  const baseSlug =
    slugify(productName) ||
    slugify(String(originalFileName || "").replace(/\.[^.]+$/, "")) ||
    "product";
  const rand = Math.random().toString(36).substring(2, 7);
  return `${baseSlug.slice(0, 64)}-${Date.now()}-${rand}.${ext}`;
}

