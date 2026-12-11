window.sharePage = async function () {
  const canonicalHref = document.querySelector('link[rel="canonical"]')?.href || "";
  const url = canonicalHref || window.location.href;
  const meta = window.__activeProductMeta || null;
  const title = document.title || meta?.name || "Check this out";
  const text = meta?.name
    ? (meta.price > 0
        ? `Check out ${meta.name} (₹${Number(meta.price).toLocaleString("en-IN")}) 👇`
        : `Have a look at ${meta.name} 👇`)
    : "Have a look at this 👇";

  // ✅ Modern browsers (Mobile)
  if (navigator.share) {
    try {
      await navigator.share({
        title,
        text,
        url
      });
      if (typeof window.__trackProductShare === "function") {
        window.__trackProductShare();
      }
    } catch (err) {
      console.log("Share cancelled", err);
    }
    return;
  }

  // 🔁 Fallback — Copy link
  try {
    await navigator.clipboard.writeText(url);
    if (typeof window.__trackProductShare === "function") {
      window.__trackProductShare();
    }
    showShareToast("Link copied 📋");
  } catch (err) {
    if (typeof window.__trackProductShare === "function") {
      window.__trackProductShare();
    }
    showShareToast("Copy link from address bar");
  }
};

/* ===== SMALL TOAST ===== */
function showShareToast(msg) {
  let toast = document.createElement("div");
  toast.innerText = msg;

  toast.style.position = "fixed";
  toast.style.bottom = "90px";
  toast.style.left = "50%";
  toast.style.transform = "translateX(-50%)";
  toast.style.background = "#000";
  toast.style.color = "#fff";
  toast.style.padding = "10px 16px";
  toast.style.borderRadius = "20px";
  toast.style.fontSize = "14px";
  toast.style.zIndex = "9999";
  toast.style.opacity = "0";
  toast.style.transition = "opacity .3s ease";

  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
  });

  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 2000);
}