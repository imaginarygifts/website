/* ============================================================================
   SHARED BLOG UTILITIES (Media, YouTube ID Validation, Slugs, Safe Formatting)
============================================================================ */

import { slugify, toAbsoluteUrl, truncateSeoText } from "./seo-utils.js";

export function extractYouTubeId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";

  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
    return raw;
  }

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : "";
    }

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const vParam = parsed.searchParams.get("v") || "";
      if (/^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;

      const segments = parsed.pathname.split("/").filter(Boolean);
      if (
        segments.length >= 2 &&
        ["embed", "shorts", "live", "v"].includes(segments[0].toLowerCase()) &&
        /^[A-Za-z0-9_-]{11}$/.test(segments[1])
      ) {
        return segments[1];
      }
    }
  } catch {
    return "";
  }

  return "";
}

export function getYouTubeEmbedUrl(input) {
  const vid = extractYouTubeId(input);
  if (!vid) return "";
  return `https://www.youtube-nocookie.com/embed/${vid}?rel=0`;
}

export function getYouTubeThumbUrl(input) {
  const vid = extractYouTubeId(input);
  if (!vid) return "";
  return `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
}

export function isSafeMediaUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function getBlogSlug(blog) {
  if (!blog) return "";
  const explicit = slugify(blog.slug || "");
  if (explicit) return explicit;
  return slugify(blog.title || "");
}

export function buildBlogUrl(blog) {
  if (!blog) return "/blog";
  if (typeof blog === "string") {
    return `/blog/${encodeURIComponent(blog)}`;
  }
  const slug = getBlogSlug(blog);
  if (slug) {
    return `/blog/${encodeURIComponent(slug)}`;
  }
  if (blog.id) {
    return `/blog.html?id=${encodeURIComponent(blog.id)}`;
  }
  return "/blog";
}

export function estimateReadMinutes(text) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 190));
}

export function formatBlogDate(value) {
  if (!value) return "";
  const date = typeof value === "number" ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

export function getBlogCoverImage(blog) {
  if (!blog) return "";
  if (blog.coverImage && isSafeMediaUrl(blog.coverImage)) {
    return blog.coverImage;
  }
  if (Array.isArray(blog.images)) {
    const first = blog.images.find((img) => isSafeMediaUrl(img));
    if (first) return first;
  }
  if (Array.isArray(blog.youtubeUrls) && blog.youtubeUrls.length) {
    const thumb = getYouTubeThumbUrl(blog.youtubeUrls[0]);
    if (thumb) return thumb;
  }
  return "";
}

export function sanitizeStorageFileName(name, fallbackExt = "bin") {
  const clean = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!clean) return `file.${fallbackExt}`;
  return clean;
}

export { slugify, toAbsoluteUrl, truncateSeoText };
