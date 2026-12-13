/* ============================================================================
   STOREFRONT AI SHOPPING ASSISTANT WIDGET
   Automatically mounted across customer storefront pages via js/site-settings.js
   ============================================================================ */

import { getIntegrationStatus } from "./integration-status.js";

const STORAGE_KEY = "ig_storefront_chat_v1";
const MAX_STORED_MESSAGES = 20;

function isAdminPage() {
  const path = window.location.pathname || "";
  return path.startsWith("/admin");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  );
}

function formatPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "";
  return "₹" + num.toLocaleString("en-IN");
}

function injectStylesheet() {
  if (document.querySelector('link[data-ig-chat-css="true"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/css/storefront-chat.css";
  link.dataset.igChatCss = "true";
  document.head.appendChild(link);
}

function detectCurrentPageContext() {
  const path = window.location.pathname || "/";
  const params = new URLSearchParams(window.location.search || "");
  const productId = params.get("id") || "";

  let productSlug = "";
  const slugMatch = path.match(/^\/product\/([^/?#]+)/i);
  if (slugMatch) {
    try {
      productSlug = decodeURIComponent(slugMatch[1]);
    } catch {
      productSlug = slugMatch[1];
    }
  }

  let productName = "";
  if (productId || productSlug || path.includes("product")) {
    const titleEl =
      document.getElementById("productTitle") ||
      document.querySelector(".product-title") ||
      document.querySelector("h1");
    if (titleEl && titleEl.textContent) {
      productName = titleEl.textContent.trim().slice(0, 140);
    }
  }

  return {
    path,
    productId,
    productSlug,
    productName
  };
}

function loadSavedMessages() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-MAX_STORED_MESSAGES) : [];
  } catch {
    return [];
  }
}

function saveMessages(messages) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
  } catch {
    // Ignore storage quota errors
  }
}

async function mountStorefrontChat() {
  if (isAdminPage()) return;
  if (document.getElementById("igChatDrawer")) return;

  const integrations = await getIntegrationStatus();
  if (!integrations.gemini || !integrations.geminiStorefrontChat) {
    return;
  }
  if (document.getElementById("igChatDrawer")) return;

  injectStylesheet();

  let storeMeta = {
    storeName: document.title?.split("-")[0]?.trim() || "Store",
    whatsapp: "",
    starterPrompts: [
      "Suggest your best products for me",
      "Can I customize a product?",
      "How do I place an order?",
      "When will I get delivery?"
    ]
  };
  let metaLoaded = false;
  let isOpen = false;
  let isSending = false;
  let messages = loadSavedMessages();

  // Detect product page mobile sticky bar so launcher clears it
  const isProductPage =
    window.location.pathname.includes("/product") ||
    Boolean(document.querySelector(".sticky-buy-bar, .mobile-buy-bar, #buyNowBtn"));

  // Launcher button
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.id = "igChatLauncher";
  launcher.className = "igc-launcher" + (isProductPage ? " has-bottom-bar" : "");
  launcher.setAttribute("aria-label", "Open shopping assistant");
  launcher.setAttribute("aria-expanded", "false");
  launcher.innerHTML = `
    <svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
    </svg>
    <span>Ask Assistant</span>
  `;

  // Drawer shell
  const drawer = document.createElement("section");
  drawer.id = "igChatDrawer";
  drawer.className = "igc-drawer";
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-label", "Shopping Assistant");
  drawer.setAttribute("aria-hidden", "true");
  drawer.innerHTML = `
    <header class="igc-header">
      <div class="igc-header-title-wrap">
        <span class="igc-header-title" id="igChatStoreTitle">Shopping Assistant</span>
        <span class="igc-header-sub">Product picks, customization, orders &amp; delivery</span>
      </div>
      <div class="igc-header-actions">
        <button type="button" class="igc-icon-btn" id="igChatResetBtn" title="Start a new chat">New</button>
        <button type="button" class="igc-icon-btn square" id="igChatCloseBtn" aria-label="Close assistant">
          <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    </header>
    <div class="igc-messages" id="igChatMessages" aria-live="polite"></div>
    <footer class="igc-footer">
      <form class="igc-form" id="igChatForm">
        <input
          type="text"
          id="igChatInput"
          class="igc-input"
          maxlength="600"
          autocomplete="off"
          placeholder="Ask for product ideas, delivery, customization..."
          aria-label="Ask the shopping assistant"
        >
        <button type="submit" class="igc-send-btn" id="igChatSendBtn">Send</button>
      </form>
      <div class="igc-handoff" id="igChatHandoff">
        <span>Answers adapt to our live catalog</span>
        <span id="igChatWhatsappSlot"></span>
      </div>
    </footer>
  `;

  document.body.appendChild(launcher);
  document.body.appendChild(drawer);

  const titleEl = drawer.querySelector("#igChatStoreTitle");
  const messagesEl = drawer.querySelector("#igChatMessages");
  const formEl = drawer.querySelector("#igChatForm");
  const inputEl = drawer.querySelector("#igChatInput");
  const sendBtn = drawer.querySelector("#igChatSendBtn");
  const closeBtn = drawer.querySelector("#igChatCloseBtn");
  const resetBtn = drawer.querySelector("#igChatResetBtn");
  const whatsappSlot = drawer.querySelector("#igChatWhatsappSlot");

  function updateStoreChrome() {
    if (titleEl) {
      titleEl.textContent = `${storeMeta.storeName} Assistant`;
    }
    if (whatsappSlot) {
      const digits = String(storeMeta.whatsapp || "").replace(/[^\d]/g, "");
      if (digits.length >= 8) {
        whatsappSlot.innerHTML = `<a href="https://wa.me/${escapeHtml(digits)}" target="_blank" rel="noopener noreferrer">WhatsApp Support</a>`;
      } else {
        whatsappSlot.textContent = "";
      }
    }
  }

  async function ensureMetaLoaded() {
    if (metaLoaded) return;
    metaLoaded = true;
    try {
      const res = await fetch("/api/ai/chat/meta", {
        headers: { "x-requested-with": "XMLHttpRequest" }
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === "object") {
        storeMeta = {
          storeName: data.storeName || storeMeta.storeName,
          whatsapp: data.whatsapp || "",
          starterPrompts:
            Array.isArray(data.starterPrompts) && data.starterPrompts.length
              ? data.starterPrompts
              : storeMeta.starterPrompts
        };
        updateStoreChrome();
        if (messages.length === 0) {
          renderMessages();
        }
      }
    } catch {
      // Keep graceful defaults
    }
  }

  function renderProductCards(products) {
    if (!Array.isArray(products) || !products.length) return null;

    const list = document.createElement("div");
    list.className = "igc-products";

    for (const prod of products) {
      const href = isSafeUrl(prod.url) ? prod.url : "/shop";
      const card = document.createElement("a");
      card.className = "igc-product-card";
      card.href = href;

      const hasSale = Boolean(prod.salePrice && prod.salePrice > 0 && prod.salePrice < prod.price);
      const displayPrice = hasSale ? formatPrice(prod.salePrice) : formatPrice(prod.price);
      const mrpPrice = hasSale ? formatPrice(prod.price) : "";

      const metaParts = [
        prod.category || "",
        prod.customizable ? "Customizable" : "",
        prod.inStock === false ? "Out of stock" : ""
      ].filter(Boolean);

      const safeImg = isSafeUrl(prod.image) ? prod.image : "";

      card.innerHTML = `
        <div class="igc-product-thumb">
          ${
            safeImg
              ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(prod.name)}" loading="lazy" referrerpolicy="no-referrer">`
              : `<span>Item</span>`
          }
        </div>
        <div class="igc-product-info">
          <div class="igc-product-name">${escapeHtml(prod.name)}</div>
          ${metaParts.length ? `<div class="igc-product-meta">${escapeHtml(metaParts.join(" · "))}</div>` : ""}
          <div class="igc-product-price-row">
            ${displayPrice ? `<span class="igc-product-price">${escapeHtml(displayPrice)}</span>` : ""}
            ${mrpPrice ? `<span class="igc-product-mrp">${escapeHtml(mrpPrice)}</span>` : ""}
          </div>
        </div>
        <span class="igc-product-arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6"></polyline>
          </svg>
        </span>
      `;

      const img = card.querySelector("img");
      if (img) {
        img.addEventListener("error", () => {
          img.replaceWith(Object.assign(document.createElement("span"), { textContent: "Item" }));
        });
      }

      list.appendChild(card);
    }

    return list;
  }

  function renderPromptButtons(prompts) {
    if (!Array.isArray(prompts) || !prompts.length) return null;
    const wrap = document.createElement("div");
    wrap.className = "igc-prompts";

    for (const q of prompts) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "igc-prompt-btn";
      btn.disabled = isSending;
      btn.textContent = q;
      btn.addEventListener("click", () => sendMessage(q));
      wrap.appendChild(btn);
    }

    return wrap;
  }

  function renderMessages() {
    messagesEl.innerHTML = "";

    // Welcome bubble
    const welcome = document.createElement("div");
    welcome.className = "igc-msg assistant";
    const welcomeBubble = document.createElement("div");
    welcomeBubble.className = "igc-bubble";
    welcomeBubble.textContent = `Hi! Welcome to ${storeMeta.storeName}. Tell me what you are looking for, your occasion or budget, or ask about customization, ordering, and delivery.`;
    welcome.appendChild(welcomeBubble);

    if (messages.length === 0) {
      const startersEl = renderPromptButtons(storeMeta.starterPrompts);
      if (startersEl) welcome.appendChild(startersEl);
    }
    messagesEl.appendChild(welcome);

    // Conversation messages
    messages.forEach((msg, idx) => {
      const row = document.createElement("div");
      row.className = `igc-msg ${msg.role === "user" ? "user" : "assistant"}`;

      const bubble = document.createElement("div");
      bubble.className = "igc-bubble" + (msg.isError ? " error" : "");
      bubble.textContent = msg.text;
      row.appendChild(bubble);

      if (msg.role === "assistant" && Array.isArray(msg.recommendedProducts) && msg.recommendedProducts.length) {
        const cardsEl = renderProductCards(msg.recommendedProducts);
        if (cardsEl) row.appendChild(cardsEl);
      }

      const isLast = idx === messages.length - 1;
      if (isLast && msg.role === "assistant" && Array.isArray(msg.followUpQuestions) && msg.followUpQuestions.length) {
        const followEl = renderPromptButtons(msg.followUpQuestions);
        if (followEl) row.appendChild(followEl);
      }

      messagesEl.appendChild(row);
    });

    if (isSending) {
      const loadingRow = document.createElement("div");
      loadingRow.className = "igc-msg assistant";
      loadingRow.innerHTML = `
        <div class="igc-typing" aria-label="Assistant is typing">
          <span></span><span></span><span></span>
        </div>
      `;
      messagesEl.appendChild(loadingRow);
    }

    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setDrawerOpen(nextOpen) {
    isOpen = nextOpen;
    drawer.classList.toggle("open", isOpen);
    drawer.setAttribute("aria-hidden", String(!isOpen));
    launcher.classList.toggle("is-open", isOpen);
    launcher.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      ensureMetaLoaded();
      renderMessages();
      setTimeout(() => inputEl?.focus(), 120);
    }
  }

  async function sendMessage(rawText) {
    const text = String(rawText || "").trim();
    if (!text || isSending) return;

    const historyForApi = messages
      .filter((m) => !m.isError)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    messages.push({ role: "user", text });
    saveMessages(messages);

    if (inputEl) inputEl.value = "";
    isSending = true;
    if (sendBtn) sendBtn.disabled = true;
    renderMessages();

    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "XMLHttpRequest"
        },
        body: JSON.stringify({
          message: text,
          history: historyForApi,
          currentPage: detectCurrentPageContext()
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Unable to reach the assistant right now.");
      }

      messages.push({
        role: "assistant",
        text: data.reply || "How else can I help you today?",
        recommendedProducts: Array.isArray(data.recommendedProducts) ? data.recommendedProducts : [],
        followUpQuestions: Array.isArray(data.followUpQuestions) ? data.followUpQuestions : []
      });
      saveMessages(messages);
    } catch (err) {
      messages.push({
        role: "assistant",
        text: err?.message || "Sorry, something went wrong. Please try again.",
        isError: true
      });
    } finally {
      isSending = false;
      if (sendBtn) sendBtn.disabled = false;
      renderMessages();
    }
  }

  launcher.addEventListener("click", () => setDrawerOpen(true));
  closeBtn?.addEventListener("click", () => setDrawerOpen(false));
  resetBtn?.addEventListener("click", () => {
    messages = [];
    saveMessages(messages);
    renderMessages();
    inputEl?.focus();
  });

  formEl?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage(inputEl?.value || "");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) {
      setDrawerOpen(false);
    }
  });

  updateStoreChrome();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountStorefrontChat);
} else {
  mountStorefrontChat();
}
