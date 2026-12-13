import { storage } from "./cloudflare-api.js";

import {
  ref,
  uploadBytes,
  listAll,
  listAllRecursive,
  getDownloadURL,
  deleteObject
} from "./cloudflare-api.js";

const grid = document.getElementById("galleryGrid");
const breadcrumbs = document.getElementById("breadcrumbs");
const galleryStats = document.getElementById("galleryStats");
const galleryNotice = document.getElementById("galleryNotice");

const deleteBtn = document.getElementById("deleteBtn");
const selectAll = document.getElementById("selectAll");

const imageInput = document.getElementById("imageInput");
const zipInput = document.getElementById("zipInput");

const processPopup = document.getElementById("processPopup");
const progressFill = document.getElementById("progressFill");
const progressText = document.getElementById("progressText");
const processTitle = document.getElementById("processTitle");

const viewer = document.getElementById("viewer");
const viewerImg = document.getElementById("viewerImg");
const copyViewerUrlBtn = document.getElementById("copyViewerUrlBtn");

const dialogModal = document.getElementById("galleryDialog");
const dialogTitle = document.getElementById("dialogTitle");
const dialogMessage = document.getElementById("dialogMessage");
const dialogInput = document.getElementById("dialogInput");
const dialogCancelBtn = document.getElementById("dialogCancelBtn");
const dialogConfirmBtn = document.getElementById("dialogConfirmBtn");

let currentFolder = "";
let selected = [];
let currentViewerUrl = "";
let noticeTimer = null;

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeFileName(rawName) {
  return String(rawName || "file")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "") || "file";
}

function isPlaceholderFile(fileRef) {
  const name = String(fileRef?.name || fileRef?.fullPath || "").split("/").pop() || "";
  return name === ".keep" || name === ".DS_Store" || name.startsWith("._");
}

function isImagePath(name) {
  return /\.(png|jpe?g|webp|gif|avif|svg|bmp)$/i.test(String(name || ""));
}

function showNotice(text, type = "info") {
  if (!galleryNotice) return;
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  if (!text) {
    galleryNotice.classList.add("hidden");
    galleryNotice.textContent = "";
    return;
  }
  galleryNotice.textContent = text;
  galleryNotice.className = `galleryNotice${type === "error" ? " is-error" : type === "success" ? " is-success" : ""}`;
  noticeTimer = setTimeout(() => {
    galleryNotice.classList.add("hidden");
  }, 4500);
}

function openDialog({ title, message, inputPlaceholder = "", confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    if (!dialogModal) {
      resolve(null);
      return;
    }

    dialogTitle.textContent = title || "Confirm";
    dialogMessage.textContent = message || "";
    const withInput = Boolean(inputPlaceholder);
    dialogInput.classList.toggle("hidden", !withInput);
    dialogInput.value = "";
    dialogInput.placeholder = inputPlaceholder || "";

    dialogConfirmBtn.textContent = confirmLabel;
    dialogConfirmBtn.className = `dialogBtn ${danger ? "danger" : "primary"}`;

    const cleanup = (result) => {
      dialogModal.classList.add("hidden");
      dialogCancelBtn.onclick = null;
      dialogConfirmBtn.onclick = null;
      dialogInput.onkeydown = null;
      resolve(result);
    };

    dialogCancelBtn.onclick = () => cleanup(null);
    dialogConfirmBtn.onclick = () => cleanup(withInput ? dialogInput.value.trim() : true);
    dialogInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        cleanup(dialogInput.value.trim());
      } else if (e.key === "Escape") {
        cleanup(null);
      }
    };

    dialogModal.classList.remove("hidden");
    if (withInput) {
      setTimeout(() => dialogInput.focus(), 40);
    }
  });
}

/* ================= PROCESS POPUP ================= */

function showProcess(title) {
  processTitle.innerText = title;
  progressFill.style.width = "0%";
  progressText.innerText = "0%";
  processPopup.classList.remove("hidden");
}

function updateProgress(percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  progressFill.style.width = clamped + "%";
  progressText.innerText = Math.round(clamped) + "%";
}

function hideProcess() {
  processPopup.classList.add("hidden");
}

/* ================= LOAD GALLERY ================= */

async function loadGallery(folder = "") {
  currentFolder = String(folder || "").replace(/^\/+|\/+$/g, "");
  selected = [];
  deleteBtn.style.display = "none";
  if (selectAll) selectAll.checked = false;

  grid.innerHTML = `<div class="galleryEmpty">Loading gallery...</div>`;
  updateBreadcrumbs();

  try {
    const path = currentFolder
      ? `product-images/${currentFolder}`
      : "product-images";

    const folderRef = ref(storage, path);
    const res = await listAll(folderRef);

    const folders = Array.isArray(res.prefixes) ? res.prefixes : [];
    const visibleFiles = (Array.isArray(res.items) ? res.items : []).filter(
      (file) => !isPlaceholderFile(file)
    );

    if (galleryStats) {
      const totalBytes = visibleFiles.reduce((s, f) => s + Number(f.size || 0), 0);
      const sizeStr = totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : "";
      galleryStats.textContent = `${folders.length} folder${folders.length === 1 ? "" : "s"}, ${visibleFiles.length} file${visibleFiles.length === 1 ? "" : "s"}${sizeStr}`;
    }

    grid.innerHTML = "";

    if (!folders.length && !visibleFiles.length) {
      grid.innerHTML = `<div class="galleryEmpty">This folder is empty. Use <strong>+ Add Folder</strong>, <strong>+ Add Images</strong>, or <strong>+ Upload ZIP</strong> below.</div>`;
      return;
    }

    /* ===== SHOW FOLDERS ===== */

    folders.forEach((f) => {
      const card = document.createElement("div");
      card.className = "folderCard";
      card.dataset.ref = f.fullPath;
      card.dataset.type = "folder";

      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "itemCheck";
      check.onchange = () => toggleSelect(card, check.checked);

      const icon = document.createElement("div");
      icon.className = "folderIcon";
      icon.textContent = "📁";

      const label = document.createElement("div");
      label.className = "folderName";
      label.textContent = decodeURIComponent(f.name || "");
      label.title = label.textContent;

      card.append(check, icon, label);

      card.onclick = (e) => {
        if (e.target === check) return;
        const folderPath = f.fullPath.replace(/^product-images\/?/, "");
        loadGallery(folderPath);
      };

      grid.appendChild(card);
    });

    /* ===== SHOW IMAGES ===== */

    for (const file of visibleFiles) {
      const url = await getDownloadURL(file);

      const card = document.createElement("div");
      card.className = "imageCard";
      card.dataset.ref = file.fullPath;
      card.dataset.type = "image";

      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "itemCheck";
      check.onchange = () => toggleSelect(card, check.checked);

      const img = document.createElement("img");
      img.src = url;
      img.alt = decodeURIComponent(file.name || "Image");
      img.loading = "lazy";
      img.onclick = () => openViewer(url);

      const nameEl = document.createElement("div");
      nameEl.className = "imageName";
      nameEl.textContent = decodeURIComponent(file.name || "");
      nameEl.title = nameEl.textContent;

      card.append(check, img, nameEl);

      if (file.size) {
        const metaEl = document.createElement("div");
        metaEl.className = "imageMeta";
        metaEl.textContent = formatBytes(file.size);
        card.appendChild(metaEl);
      }

      grid.appendChild(card);
    }
  } catch (err) {
    console.error("Load gallery error:", err);
    grid.innerHTML = `<div class="galleryEmpty">Could not load gallery: ${err?.message || "Unknown error"}</div>`;
    showNotice(err?.message || "Failed to load gallery.", "error");
  }
}

window.refreshGallery = () => loadGallery(currentFolder);

loadGallery();

/* ================= SELECT ================= */

function updateDeleteBtn() {
  if (!deleteBtn) return;
  deleteBtn.style.display = selected.length ? "inline-block" : "none";
  deleteBtn.textContent = selected.length ? `🗑 Delete (${selected.length})` : "🗑 Delete";
}

function toggleSelect(card, checked) {
  const refPath = card.dataset.ref;
  const isFolder = card.dataset.type === "folder";

  card.classList.toggle("is-selected", checked);

  if (checked) {
    if (!selected.some((i) => i.path === refPath)) {
      selected.push({ path: refPath, isFolder });
    }
  } else {
    selected = selected.filter((i) => i.path !== refPath);
  }

  updateDeleteBtn();
}

/* ================= SELECT ALL ================= */

if (selectAll) {
  selectAll.onchange = () => {
    selected = [];
    document.querySelectorAll(".itemCheck").forEach((cb) => {
      cb.checked = selectAll.checked;
      const card = cb.closest(".folderCard,.imageCard");
      if (!card) return;
      card.classList.toggle("is-selected", selectAll.checked);
      const path = card.dataset.ref;
      const isFolder = card.dataset.type === "folder";
      if (selectAll.checked && path) {
        selected.push({ path, isFolder });
      }
    });
    updateDeleteBtn();
  };
}

/* ================= DELETE ================= */

window.deleteSelected = async () => {
  if (!selected.length) return;

  const ok = await openDialog({
    title: "Delete Selected Items",
    message: `Are you sure you want to permanently delete ${selected.length} selected item${selected.length === 1 ? "" : "s"}? Folders and all files inside them will be removed.`,
    confirmLabel: "Delete",
    danger: true
  });
  if (!ok) return;

  showProcess("Deleting Files");

  let count = 0;
  let failed = 0;

  try {
    for (const item of selected) {
      try {
        if (item.isFolder) {
          await deleteFolder(item.path);
        } else {
          await deleteObject(ref(storage, item.path));
        }
      } catch (err) {
        console.error("Delete item error:", item.path, err);
        failed++;
      }

      count++;
      updateProgress((count / selected.length) * 100);
    }

    if (failed > 0) {
      showNotice(`Deleted ${count - failed} item(s), ${failed} failed.`, "error");
    } else {
      showNotice(`Deleted ${count} item${count === 1 ? "" : "s"} successfully.`, "success");
    }
  } finally {
    hideProcess();
    selected = [];
    await loadGallery(currentFolder);
  }
};

/* ================= DELETE FOLDER ================= */

async function deleteFolder(path) {
  const allFiles = await listAllRecursive(ref(storage, path));
  for (const file of allFiles) {
    await deleteObject(file);
  }
}

/* ================= CREATE FOLDER ================= */

window.createFolder = async () => {
  const name = await openDialog({
    title: "Create New Folder",
    message: "Enter a name for the new gallery folder:",
    inputPlaceholder: "e.g. Name-Plates",
    confirmLabel: "Create Folder"
  });

  if (!name) return;

  const clean = name.replace(/[^\w\-]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!clean) {
    showNotice("Please enter a valid folder name.", "error");
    return;
  }

  const path = currentFolder
    ? `product-images/${currentFolder}/${clean}/.keep`
    : `product-images/${clean}/.keep`;

  showProcess("Creating Folder");
  updateProgress(40);

  try {
    await uploadBytes(
      ref(storage, path),
      new Blob(["folder"], { type: "text/plain" })
    );
    updateProgress(100);
    showNotice(`Folder "${clean}" created.`, "success");
  } catch (err) {
    console.error("Create folder error:", err);
    showNotice(err?.message || "Failed to create folder.", "error");
  } finally {
    hideProcess();
    await loadGallery(currentFolder);
  }
};

/* ================= UPLOAD IMAGES ================= */

imageInput.addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;

  showProcess("Uploading Images");
  let count = 0;
  let failed = 0;

  try {
    for (const file of files) {
      const safeName = sanitizeFileName(file.name);
      const path = currentFolder
        ? `product-images/${currentFolder}/${safeName}`
        : `product-images/${safeName}`;

      try {
        await uploadBytes(ref(storage, path), file);
      } catch (err) {
        console.error("Upload image error:", file.name, err);
        failed++;
      }

      count++;
      updateProgress((count / files.length) * 100);
    }

    if (failed > 0) {
      showNotice(`Uploaded ${count - failed}/${files.length} images (${failed} failed).`, "error");
    } else {
      showNotice(`Uploaded ${count} image${count === 1 ? "" : "s"} successfully.`, "success");
    }
  } finally {
    imageInput.value = "";
    hideProcess();
    await loadGallery(currentFolder);
  }
});

/* ================= UPLOAD ZIP ================= */

zipInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (typeof JSZip === "undefined") {
    showNotice("ZIP extractor failed to load. Please refresh and try again.", "error");
    zipInput.value = "";
    return;
  }

  showProcess("Extracting ZIP");

  try {
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files).filter((entry) => {
      if (entry.dir) return false;
      const lower = entry.name.toLowerCase();
      if (lower.startsWith("__macosx/") || lower.includes("/.ds_store") || lower.endsWith(".ds_store")) {
        return false;
      }
      const baseName = entry.name.split("/").pop() || "";
      if (baseName.startsWith("._")) return false;
      return isImagePath(entry.name);
    });

    if (!entries.length) {
      showNotice("No image files found inside the ZIP archive.", "error");
      return;
    }

    let count = 0;
    let failed = 0;

    for (const entry of entries) {
      const cleanRelPath = entry.name
        .split("/")
        .filter(Boolean)
        .map(sanitizeFileName)
        .join("/");

      const path = currentFolder
        ? `product-images/${currentFolder}/${cleanRelPath}`
        : `product-images/${cleanRelPath}`;

      try {
        const blob = await entry.async("blob");
        await uploadBytes(ref(storage, path), blob);
      } catch (err) {
        console.error("ZIP entry upload error:", entry.name, err);
        failed++;
      }

      count++;
      updateProgress((count / entries.length) * 100);
    }

    if (failed > 0) {
      showNotice(`Uploaded ${count - failed}/${entries.length} images from ZIP (${failed} failed).`, "error");
    } else {
      showNotice(`Extracted and uploaded ${count} image${count === 1 ? "" : "s"} from ZIP.`, "success");
    }
  } catch (err) {
    console.error("ZIP upload error:", err);
    showNotice(err?.message || "Failed to extract ZIP archive.", "error");
  } finally {
    zipInput.value = "";
    hideProcess();
    await loadGallery(currentFolder);
  }
});

/* ================= BREADCRUMBS ================= */

function updateBreadcrumbs() {
  breadcrumbs.innerHTML = "";
  const parts = currentFolder.split("/").filter(Boolean);

  const root = document.createElement("span");
  root.innerText = "Home";
  root.style.cursor = "pointer";
  root.onclick = () => loadGallery("");
  breadcrumbs.appendChild(root);

  parts.forEach((p, i) => {
    const span = document.createElement("span");
    span.innerText = " / " + decodeURIComponent(p);
    span.style.cursor = "pointer";
    const path = parts.slice(0, i + 1).join("/");
    span.onclick = () => loadGallery(path);
    breadcrumbs.appendChild(span);
  });
}

/* ================= IMAGE VIEWER ================= */

function openViewer(url) {
  currentViewerUrl = url;
  viewer.style.display = "flex";
  viewerImg.src = url;
}

window.closeViewer = () => {
  viewer.style.display = "none";
  viewerImg.src = "";
};

copyViewerUrlBtn?.addEventListener("click", async () => {
  if (!currentViewerUrl) return;
  try {
    await navigator.clipboard.writeText(currentViewerUrl);
    showNotice("Image link copied to clipboard.", "success");
  } catch {
    showNotice("Image URL: " + currentViewerUrl, "info");
  }
});