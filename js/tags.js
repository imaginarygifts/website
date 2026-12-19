import { db } from "./cloudflare-api.js";
import {
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  doc
} from "./cloudflare-api.js";

const listBox = document.getElementById("tagList");
const statusEl = document.getElementById("tagOrderStatus");
const tagNameInput = document.getElementById("tagName");

let currentTags = [];
let draggedTagId = null;
let pendingDeleteId = null;
let pendingDeleteTimer = null;
let statusTimer = null;
let savingOrder = false;

// ================= HELPERS =================
function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function isBestsellerTagVariant(raw) {
  const norm = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    norm === "bestseller" ||
    norm === "bestsellers" ||
    norm === "besseller" ||
    norm === "bessellers"
  );
}

function sortTagsByOrder(tags) {
  return [...tags].sort((a, b) => {
    const ao = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.MAX_SAFE_INTEGER;
    const bo = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    const at = Number(a.createdAt || 0);
    const bt = Number(b.createdAt || 0);
    if (at && bt && at !== bt) return at - bt;
    return String(a.name || a.slug || "").localeCompare(String(b.name || b.slug || ""));
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function showPopup(msg) {
  const p = document.getElementById("popup");
  if (!p) return;
  p.innerText = msg;
  p.classList.remove("hidden");
  clearTimeout(showPopup._timer);
  showPopup._timer = setTimeout(() => p.classList.add("hidden"), 2200);
}

function setOrderStatus(msg) {
  if (!statusEl) return;
  statusEl.textContent = msg;
  clearTimeout(statusTimer);
  if (msg) {
    statusTimer = setTimeout(() => {
      statusEl.textContent = "";
    }, 2400);
  }
}

// ================= SAVE TAG =================
window.saveTag = async function () {
  const name = String(tagNameInput?.value || "").trim();
  if (!name) return showPopup("Enter tag name");

  const slug = slugify(name);
  if (!slug) return showPopup("Enter a valid tag name");

  try {
    const snap = await getDocs(collection(db, "tags"));
    const existingTags = [];
    snap.forEach(d => existingTags.push({ id: d.id, ...(d.data() || {}) }));

    const duplicateSlug = existingTags.find(
      t => slugify(t.slug || t.name) === slug
    );
    if (duplicateSlug) {
      showPopup("Tag already exists");
      return;
    }

    if (isBestsellerTagVariant(name) || isBestsellerTagVariant(slug)) {
      const existingBestseller = existingTags.find(
        t => isBestsellerTagVariant(t.slug) || isBestsellerTagVariant(t.name)
      );
      if (existingBestseller) {
        showPopup(`Default "${existingBestseller.name || "Bestseller"}" tag already exists`);
        return;
      }
    }

    const maxOrder = existingTags.reduce((max, t) => {
      const n = Number(t.order);
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, -1);

    await addDoc(collection(db, "tags"), {
      name,
      slug,
      order: maxOrder + 1,
      createdAt: Date.now()
    });

    if (tagNameInput) tagNameInput.value = "";
    showPopup("Tag saved");
    await loadTags();
  } catch (err) {
    showPopup(err?.message || "Failed to save tag");
  }
};

// ================= PERSIST ORDER =================
async function persistTagOrder() {
  if (savingOrder) return;
  savingOrder = true;
  setOrderStatus("Saving order...");

  try {
    const updates = currentTags.map((tag, index) => {
      tag.order = index;
      return updateDoc(doc(db, "tags", tag.id), { order: index });
    });
    await Promise.all(updates);
    setOrderStatus("Order saved");
    showPopup("Tag order updated");
  } catch (err) {
    console.error("Tag order save error:", err);
    setOrderStatus("");
    showPopup(err?.message || "Failed to save tag order");
  } finally {
    savingOrder = false;
  }
}

function moveTagIndex(fromIndex, toIndex) {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= currentTags.length ||
    toIndex >= currentTags.length ||
    fromIndex === toIndex
  ) {
    return;
  }
  const [moved] = currentTags.splice(fromIndex, 1);
  currentTags.splice(toIndex, 0, moved);
  renderTags();
  persistTagOrder();
}

window.moveTag = function (id, delta) {
  const index = currentTags.findIndex(t => t.id === id);
  if (index === -1) return;
  moveTagIndex(index, index + delta);
};

// ================= RENDER TAGS =================
function renderTags() {
  if (!listBox) return;
  listBox.innerHTML = "";

  if (!currentTags.length) {
    listBox.innerHTML = `<p style="opacity:0.6">No tags yet</p>`;
    return;
  }

  currentTags.forEach((t, index) => {
    const isDefaultBestseller = isBestsellerTagVariant(t.slug) || isBestsellerTagVariant(t.name);
    const isConfirmingDelete = pendingDeleteId === t.id;

    const div = document.createElement("div");
    div.className = "card tag-order-card";
    div.draggable = true;
    div.dataset.tagId = t.id;

    div.innerHTML = `
      <span class="tag-drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
      <span class="tag-order-index">${index + 1}</span>
      <div class="tag-order-meta">
        <div class="tag-order-name-row">
          <b>${escapeHtml(t.name || t.slug)}</b>
          ${isDefaultBestseller ? '<span class="tag-default-badge">Default</span>' : ""}
        </div>
        <small>${escapeHtml(t.slug || "")}</small>
      </div>
      <div class="tag-order-actions">
        <button type="button" class="btn-outline tag-order-btn" title="Move up" onclick="moveTag('${escapeHtml(t.id)}', -1)" ${index === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn-outline tag-order-btn" title="Move down" onclick="moveTag('${escapeHtml(t.id)}', 1)" ${index === currentTags.length - 1 ? "disabled" : ""}>↓</button>
        <button type="button" class="btn-outline tag-order-btn ${isConfirmingDelete ? "tag-delete-confirm" : ""}" onclick="deleteTag('${escapeHtml(t.id)}')">${isConfirmingDelete ? "Confirm?" : "Delete"}</button>
      </div>
    `;

    div.addEventListener("dragstart", (e) => {
      draggedTagId = t.id;
      div.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", t.id);
      }
    });

    div.addEventListener("dragend", () => {
      draggedTagId = null;
      listBox.querySelectorAll(".tag-order-card").forEach(el => {
        el.classList.remove("is-dragging", "is-drag-over");
      });
    });

    div.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      if (!draggedTagId || draggedTagId === t.id) return;
      div.classList.add("is-drag-over");
    });

    div.addEventListener("dragleave", () => {
      div.classList.remove("is-drag-over");
    });

    div.addEventListener("drop", (e) => {
      e.preventDefault();
      div.classList.remove("is-drag-over");
      const sourceId = draggedTagId || e.dataTransfer?.getData("text/plain");
      if (!sourceId || sourceId === t.id) return;
      const fromIndex = currentTags.findIndex(item => item.id === sourceId);
      const toIndex = currentTags.findIndex(item => item.id === t.id);
      moveTagIndex(fromIndex, toIndex);
    });

    listBox.appendChild(div);
  });
}

// ================= LOAD TAGS =================
async function loadTags() {
  if (!listBox) return;
  listBox.innerHTML = `<p style="opacity:0.6">Loading...</p>`;

  try {
    const snap = await getDocs(collection(db, "tags"));
    const rows = [];
    snap.forEach(d => {
      rows.push({ id: d.id, ...(d.data() || {}) });
    });
    currentTags = sortTagsByOrder(rows);
    renderTags();
  } catch (err) {
    console.error("Load tags error:", err);
    listBox.innerHTML = `<p style="opacity:0.6">Failed to load tags</p>`;
  }
}

// ================= DELETE (INLINE CONFIRM) =================
window.deleteTag = async function (id) {
  if (pendingDeleteId !== id) {
    pendingDeleteId = id;
    clearTimeout(pendingDeleteTimer);
    pendingDeleteTimer = setTimeout(() => {
      pendingDeleteId = null;
      renderTags();
    }, 3500);
    renderTags();
    return;
  }

  clearTimeout(pendingDeleteTimer);
  pendingDeleteId = null;

  try {
    await deleteDoc(doc(db, "tags", id));
    currentTags = currentTags.filter(t => t.id !== id);
    renderTags();
    if (currentTags.length) {
      await persistTagOrder();
    } else {
      showPopup("Tag deleted");
    }
  } catch (err) {
    showPopup(err?.message || "Failed to delete tag");
  }
};

loadTags();