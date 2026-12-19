import { db, storage } from "./cloudflare-api.js";

import {
  collection,
  addDoc,
  getDocs,
  doc,
  getDoc,
  updateDoc,
  query,
  orderBy
} from "./cloudflare-api.js";

import {
  ref,
  uploadBytes,
  getDownloadURL,
  listAll
} from "./cloudflare-api.js";
import { slugify, buildProductSeoFileName } from "./seo-utils.js";
import { getIntegrationStatus } from "./integration-status.js";
import { createProductVideoController } from "./video-compressor.js";

const productVideoController = createProductVideoController();


/*==================================================
    INPUTS
==================================================*/

const nameInput =
  document.getElementById("name");

const descInput =
  document.getElementById("desc");

const priceInput =
  document.getElementById("price");

const catSelect =
  document.getElementById("category");

const imagesInput =
  document.getElementById("images");

const preview =
  document.getElementById("imagePreview");

const salePriceInput =
  document.getElementById("salePrice");

const stockStatus =
  document.getElementById("stockStatus");

const seoSlugInput =
  document.getElementById("seoSlug");

const seoSlugPreview =
  document.getElementById("seoSlugPreview");

const seoKeywordsInput =
  document.getElementById("seoKeywords");

let slugManuallyEdited = false;

function refreshSlugPreview(){
  if(!seoSlugPreview) return;
  const activeSlug = slugify(seoSlugInput?.value || nameInput?.value || "");
  seoSlugPreview.textContent = activeSlug
    ? `Product URL: /product/${activeSlug}`
    : "Product URL: /product/product-name";
}

if(seoSlugInput){
  seoSlugInput.addEventListener("input", () => {
    slugManuallyEdited = Boolean(seoSlugInput.value.trim());
    refreshSlugPreview();
  });
}

if(nameInput){
  nameInput.addEventListener("input", () => {
    if(!slugManuallyEdited && seoSlugInput){
      seoSlugInput.value = slugify(nameInput.value);
    }
    refreshSlugPreview();
  });
}


/*==================================================
    SHIPPING INPUTS
==================================================*/

const freeDeliveryCheckbox =
  document.getElementById("freeDelivery");

const deliveryChargeInput =
  document.getElementById("deliveryCharge");

const customDeliveryWrap =
  document.getElementById("customDeliveryWrap");

const shippingModeHint =
  document.getElementById("shippingModeHint");

const shiprocketDimsBlock =
  document.getElementById("shiprocketDimsBlock");

const sizeDeliveryChargeInput =
  document.getElementById("sizeDeliveryCharge");

const sizeDeliveryWrap =
  document.getElementById("sizeDeliveryWrap");

const sizeDimsBox =
  document.getElementById("sizeDimsBox");

const sizeWeightInput =
  document.getElementById("sizeWeight");

const sizeLengthInput =
  document.getElementById("sizeLength");

const sizeBreadthInput =
  document.getElementById("sizeBreadth");

const sizeHeightInput =
  document.getElementById("sizeHeight");

const packageWeightInput =
  document.getElementById("packageWeight");

const packageLengthInput =
  document.getElementById("packageLength");

const packageBreadthInput =
  document.getElementById("packageBreadth");

const packageHeightInput =
  document.getElementById("packageHeight");

let isShiprocketIntegrated = false;

function parseOptionalDeliveryCharge(rawVal){
  if(rawVal === null || rawVal === undefined || String(rawVal).trim() === "") return null;
  const n = Number(rawVal);
  if(!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function syncShippingModeUI(){
  const free = Boolean(freeDeliveryCheckbox?.checked);
  if(deliveryChargeInput){
    deliveryChargeInput.disabled = free;
    if(free) deliveryChargeInput.style.opacity = "0.5";
    else deliveryChargeInput.style.opacity = "1";
  }
  if(customDeliveryWrap){
    customDeliveryWrap.style.display = isShiprocketIntegrated ? "none" : "block";
  }
  if(shiprocketDimsBlock){
    shiprocketDimsBlock.style.display = isShiprocketIntegrated ? "block" : "none";
  }
  if(sizeDeliveryWrap){
    sizeDeliveryWrap.style.display = isShiprocketIntegrated ? "none" : "block";
  }
  if(sizeDimsBox){
    sizeDimsBox.style.display = isShiprocketIntegrated ? "block" : "none";
  }
  if(shippingModeHint){
    shippingModeHint.textContent = isShiprocketIntegrated
      ? "Shiprocket is connected — live shipping rates are fetched automatically at checkout unless Free Delivery is checked."
      : "Shiprocket is not integrated — set your custom delivery charge below (or check Free Delivery). Size variants can also override this delivery charge.";
  }
}

freeDeliveryCheckbox?.addEventListener("change", syncShippingModeUI);

getIntegrationStatus().then(status => {
  isShiprocketIntegrated = Boolean(status?.shiprocket);
  syncShippingModeUI();
  renderSizes();
}).catch(() => {
  syncShippingModeUI();
});


/*==================================================
    TAGS & BESTSELLER
==================================================*/

const tagBox =
  document.getElementById("tagCheckboxes");

const bestsellerCheckbox =
  document.getElementById("isBestseller");


/*==================================================
    PAYMENT & DISCOUNTS
==================================================*/

const allowOnline =
  document.getElementById("allowOnline");

const allowCOD =
  document.getElementById("allowCOD");

const allowAdvance =
  document.getElementById("allowAdvance");

const onlineDiscountType =
  document.getElementById("onlineDiscountType");

const onlineDiscountValue =
  document.getElementById("onlineDiscountValue");

const codDiscountType =
  document.getElementById("codDiscountType");

const codDiscountValue =
  document.getElementById("codDiscountValue");

const advanceDiscountType =
  document.getElementById("advanceDiscountType");

const advanceDiscountValue =
  document.getElementById("advanceDiscountValue");

const advanceType =
  document.getElementById("advanceType");

const advanceValue =
  document.getElementById("advanceValue");


/*==================================================
    STATE
==================================================*/

let colors = [];

let sizes = [];

let customOptions = [];


/*
  Product images are stored as objects internally.

  Example:

  {
    type: "file",
    file: File,
    preview: "blob:..."
  }

  OR

  {
    type: "url",
    url: "https://..."
  }
*/

let productImages = [];

let gallerySelected = [];

let currentGalleryPath =
  "product-images";

let relatedDesigns = [];

let allProducts = [];

let selectedTags = [];


/*==================================================
    ACCORDION
==================================================*/

const SECTION_TOGGLE_CONFIG = {
  shipping: { sectionId: "shippingSection", checkboxId: "enableShippingToggle", stateId: "shippingToggleState" },
  variants: { sectionId: "variantsSection", checkboxId: "enableVariantsToggle", stateId: "variantsToggleState" },
  custom: { sectionId: "customSection", checkboxId: "enableCustomOptionsToggle", stateId: "customToggleState" },
  payments: { sectionId: "paymentSection", checkboxId: "enablePaymentsToggle", stateId: "paymentsToggleState" }
};

function isProductSectionEnabled(key){
  const cfg = SECTION_TOGGLE_CONFIG[key];
  const cb = cfg ? document.getElementById(cfg.checkboxId) : null;
  return Boolean(cb?.checked);
}

window.setProductSectionEnabled = (key, enabled, options = {}) => {
  const cfg = SECTION_TOGGLE_CONFIG[key];
  if(!cfg) return;
  const isOn = Boolean(enabled);
  const cb = document.getElementById(cfg.checkboxId);
  if(cb && cb.checked !== isOn) cb.checked = isOn;
  const card = document.querySelector(`[data-toggle-card="${key}"]`);
  card?.classList.toggle("is-enabled", isOn);
  const stateEl = document.getElementById(cfg.stateId);
  if(stateEl) stateEl.textContent = isOn ? "Enabled" : "Disabled";
  const section = document.getElementById(cfg.sectionId);
  const chevron = document.querySelector(`[data-chevron="${cfg.sectionId}"]`);
  if(section){
    const shouldExpand = isOn && (options.expand !== false);
    section.classList.toggle("hidden", !shouldExpand);
    if(chevron) chevron.textContent = shouldExpand ? "▼" : "▶";
  }
};

window.handleToggleHeaderClick = (key, sectionId) => {
  if(!isProductSectionEnabled(key)) return;
  window.toggleSection(sectionId);
};

window.toggleSection = (id) => {

  const section =
    document.getElementById(id);

  if(section){

    const isNowHidden = section.classList.toggle("hidden");

    const chevron = document.querySelector(`[data-chevron="${id}"]`);
    if(chevron){
      chevron.textContent = isNowHidden ? "▶" : "▼";
    }

    const triggers = document.querySelectorAll(
      `[onclick*="toggleSection('${id}')"], [onclick*='toggleSection("${id}")']`
    );
    triggers.forEach((trigger) => {
      const txt = trigger.textContent || "";
      if(/^\s*[▶▼]/.test(txt)){
        trigger.textContent = txt.replace(/^\s*[▶▼]/, isNowHidden ? "▶" : "▼");
      }
      trigger.classList.toggle("open", !isNowHidden);
    });

  }

};

Object.keys(SECTION_TOGGLE_CONFIG).forEach((key) => {
  window.setProductSectionEnabled(key, false, { expand: false });
});


/*==================================================
    POPUP
==================================================*/

let popupTimer = null;

function showPopup(msg, options = {}){

  const p =
    document.getElementById("popup");

  if(!p){
    return;
  }

  if(popupTimer){
    clearTimeout(popupTimer);
    popupTimer = null;
  }

  const {
    autoCloseMs = 0,
    dismissible = false
  } = options || {};

  p.innerHTML = "";
  p.onclick = null;

  if(dismissible){
    const card = document.createElement("div");
    card.className = "popup-card";
    card.addEventListener("click", (e) => e.stopPropagation());

    const msgEl = document.createElement("div");
    msgEl.textContent = String(msg ?? "");
    card.appendChild(msgEl);

    const actions = document.createElement("div");
    actions.className = "popup-actions";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-outline";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", hidePopup);
    actions.appendChild(closeBtn);
    card.appendChild(actions);

    p.appendChild(card);
    p.onclick = hidePopup;
  } else {
    p.innerText = String(msg ?? "");
  }

  p.classList.remove("hidden");

  if(autoCloseMs > 0){
    popupTimer = setTimeout(hidePopup, autoCloseMs);
  }

}


function hidePopup(){

  if(popupTimer){
    clearTimeout(popupTimer);
    popupTimer = null;
  }

  const p =
    document.getElementById("popup");

  if(p){

    p.classList.add("hidden");
    p.onclick = null;

  }

}


/*==================================================
    SIZE DIMENSIONS HELPERS
==================================================*/

function normalizeDimNumber(val){
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function readSizeDimsFromContainer(root){
  const wEl = root?.querySelector ? root.querySelector(".edit-size-weight") : sizeWeightInput;
  const lEl = root?.querySelector ? root.querySelector(".edit-size-length") : sizeLengthInput;
  const bEl = root?.querySelector ? root.querySelector(".edit-size-breadth") : sizeBreadthInput;
  const hEl = root?.querySelector ? root.querySelector(".edit-size-height") : sizeHeightInput;

  const weight = normalizeDimNumber(wEl?.value);
  const length = normalizeDimNumber(lEl?.value);
  const breadth = normalizeDimNumber(bEl?.value);
  const height = normalizeDimNumber(hEl?.value);

  return { weight, length, breadth, height };
}

function formatSizeDimsSummary(size){
  const w = normalizeDimNumber(size?.weight ?? size?.packageDimensions?.weight);
  const l = normalizeDimNumber(size?.length ?? size?.packageDimensions?.length);
  const b = normalizeDimNumber(size?.breadth ?? size?.packageDimensions?.breadth);
  const h = normalizeDimNumber(size?.height ?? size?.packageDimensions?.height);
  const parts = [];
  if(w) parts.push(`${w} kg`);
  if(l && b && h) parts.push(`${l}×${b}×${h} cm`);
  else if(l || b || h) parts.push(`${l || "–"}×${b || "–"}×${h || "–"} cm`);
  return parts.join(" · ");
}


/*==================================================
    LOAD CATEGORIES
==================================================*/

async function loadCategories(){

  if(!catSelect){

    return;

  }

  catSelect.innerHTML =
    `<option value="">Select category</option>`;

  try{

    const snap =
      await getDocs(
        query(
          collection(db, "categories"),
          orderBy("order")
        )
      );

    const categories = [];

    snap.forEach(docSnap => {

      categories.push({

        id: docSnap.id,

        ...docSnap.data()

      });

    });

    const mains =
      categories.filter(
        c => !c.parentId
      );

    mains.forEach(main => {

      const opt =
        document.createElement("option");

      opt.value =
        main.id;

      opt.textContent =
        main.name;

      opt.dataset.type =
        "main";

      catSelect.appendChild(opt);


      const subs =
        categories.filter(
          c =>
            c.parentId === main.id
        );

      subs.forEach(sub => {

        const subOpt =
          document.createElement("option");

        subOpt.value =
          sub.id;

        subOpt.textContent =
          "— " + sub.name;

        subOpt.dataset.type =
          "sub";

        subOpt.dataset.parent =
          main.id;

        catSelect.appendChild(
          subOpt
        );

      });

    });

  }

  catch(error){

    console.error(
      "Category loading error:",
      error
    );

  }

}


loadCategories();


/*==================================================
    PRODUCT IMAGE PICKER
==================================================*/

if(imagesInput){

  imagesInput.addEventListener(
    "change",
    event => {

      const files =
        Array.from(
          event.target.files || []
        );

      files.forEach(file => {

        productImages.push({

          type: "file",

          file: file,

          preview:
            URL.createObjectURL(file)

        });

      });

      renderImagePreview();

      imagesInput.value = "";

    }
  );

}


/*==================================================
    IMAGE PREVIEW
    IMAGE-ONLY DRAG + DROP + DELETE
==================================================*/

function renderImagePreview(){

  if(!preview){
    return;
  }

  preview.innerHTML = "";

  productImages.forEach(
    (image, index) => {

      const card =
        document.createElement("div");

      card.className =
        "image-card";

      card.draggable =
        true;

      card.dataset.index =
        index;


      /*--------------------------------------------
          IMAGE
      --------------------------------------------*/

      const img =
        document.createElement("img");

      if(image.type === "file"){

        img.src =
          image.preview;

      }
      else{

        img.src =
          image.url;

      }

      img.draggable =
        false;


      /*--------------------------------------------
          DELETE BUTTON
      --------------------------------------------*/

      const del =
        document.createElement("button");

      del.type =
        "button";

      del.className =
        "image-delete";

      del.innerText =
        "×";

      del.title =
        "Remove image";


      del.addEventListener(
        "click",
        event => {

          event.stopPropagation();

          if(
            image.type === "file" &&
            image.preview
          ){

            URL.revokeObjectURL(
              image.preview
            );

          }

          productImages.splice(
            index,
            1
          );

          renderImagePreview();

        }
      );


      card.appendChild(img);

      card.appendChild(del);


      /*============================================
          DRAG START
      ============================================*/

      card.addEventListener(
        "dragstart",
        event => {

          event.dataTransfer.effectAllowed =
            "move";

          event.dataTransfer.setData(
            "text/plain",
            String(index)
          );

          card.classList.add(
            "dragging"
          );

        }
      );


      /*============================================
          DRAG END
      ============================================*/

      card.addEventListener(
        "dragend",
        () => {

          card.classList.remove(
            "dragging"
          );

          document
            .querySelectorAll(
              "#imagePreview .image-card"
            )
            .forEach(item => {

              item.classList.remove(
                "drag-over"
              );

            });

        }
      );


      /*============================================
          DRAG OVER
      ============================================*/

      card.addEventListener(
        "dragover",
        event => {

          event.preventDefault();

          event.dataTransfer.dropEffect =
            "move";

          card.classList.add(
            "drag-over"
          );

        }
      );


      /*============================================
          DRAG LEAVE
      ============================================*/

      card.addEventListener(
        "dragleave",
        () => {

          card.classList.remove(
            "drag-over"
          );

        }
      );


      /*============================================
          DROP
      ============================================*/

      card.addEventListener(
        "drop",
        event => {

          event.preventDefault();

          card.classList.remove(
            "drag-over"
          );

          const fromIndex =
            Number(
              event.dataTransfer.getData(
                "text/plain"
              )
            );

          const toIndex =
            Number(
              card.dataset.index
            );


          if(
            Number.isNaN(fromIndex) ||
            Number.isNaN(toIndex)
          ){

            return;

          }


          if(
            fromIndex === toIndex
          ){

            return;

          }


          const moved =
            productImages.splice(
              fromIndex,
              1
            )[0];


          productImages.splice(
            toIndex,
            0,
            moved
          );


          renderImagePreview();

        }
      );


      preview.appendChild(
        card
      );

    }
  );

}


/*==================================================
    COLORS
==================================================*/

window.addColor = () => {

  const name =
    document
      .getElementById("colorName")
      .value
      .trim();

  const price =
    Number(
      document
        .getElementById("colorPrice")
        .value || 0
    );

  const required =
    document
      .getElementById("colorRequired")
      ?.checked ||
    false;

  if(!name){

    return;

  }

  colors.push({

    name,

    price,

    required

  });

  renderColors();

  document.getElementById(
    "colorName"
  ).value = "";

  document.getElementById(
    "colorPrice"
  ).value = "";

  const requiredInput =
    document.getElementById(
      "colorRequired"
    );

  if(requiredInput){

    requiredInput.checked =
      false;

  }

};


/*==================================================
    RENDER COLORS
==================================================*/

function renderColors(){

  const list =
    document.getElementById(
      "colorList"
    );

  if(!list){

    return;

  }

  list.innerHTML = "";

  colors.forEach(
    (color, index) => {

      const div =
        document.createElement(
          "div"
        );

      div.className =
        "variant-item";

      div.draggable = true;
      div.dataset.index = index;

      div.innerHTML = `

        <div class="variant-drag-handle" title="Drag to reorder">
          ☰
        </div>

        <div class="variant-info">

          <strong>
            ${escapeHtml(color.name)}
          </strong>

          <span>
            +₹${Number(color.price || 0)}
          </span>

          <span>
            ${
              color.required
              ? "Required"
              : "Optional"
            }
          </span>

        </div>

        <div class="variant-actions">

          <button
            type="button"
            class="btn-outline"
            onclick="editColor(${index})"
          >
            Edit
          </button>

          <button
            type="button"
            class="btn-outline"
            onclick="removeColor(${index})"
          >
            Remove
          </button>

        </div>

      `;

      div.addEventListener("dragstart", (event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(index));
        div.classList.add("dragging");
      });

      div.addEventListener("dragend", () => {
        div.classList.remove("dragging");
        document
          .querySelectorAll("#colorList .variant-item")
          .forEach((item) => item.classList.remove("drag-over"));
      });

      div.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        div.classList.add("drag-over");
      });

      div.addEventListener("dragleave", () => {
        div.classList.remove("drag-over");
      });

      div.addEventListener("drop", (event) => {
        event.preventDefault();
        div.classList.remove("drag-over");
        const fromIndex = Number(event.dataTransfer.getData("text/plain"));
        const toIndex = Number(div.dataset.index);
        if (Number.isNaN(fromIndex) || Number.isNaN(toIndex) || fromIndex === toIndex) {
          return;
        }
        const moved = colors.splice(fromIndex, 1)[0];
        colors.splice(toIndex, 0, moved);
        renderColors();
      });

      list.appendChild(div);

    }
  );

}


/*==================================================
    EDIT COLOR
==================================================*/

window.editColor =
function(index){

  const color =
    colors[index];

  if(!color){

    return;

  }

  const list =
    document.getElementById(
      "colorList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }

  item.draggable = false;

  item.innerHTML = `

    <div class="variant-edit-box">

      <input
        type="text"
        class="edit-color-name"
        value="${escapeAttribute(color.name)}"
        placeholder="Color"
      >

      <input
        type="number"
        class="edit-color-price"
        value="${Number(color.price || 0)}"
        placeholder="Extra price"
        min="0"
      >

      <label>

        <input
          type="checkbox"
          class="edit-color-required"
          ${color.required ? "checked" : ""}
        >

        Required

      </label>

      <div class="variant-actions">

        <button
          type="button"
          class="btn-outline"
          onclick="saveEditedColor(${index})"
        >
          Save
        </button>

        <button
          type="button"
          class="btn-outline"
          onclick="renderColors()"
        >
          Cancel
        </button>

      </div>

    </div>

  `;

};


/*==================================================
    SAVE COLOR
==================================================*/

window.saveEditedColor =
function(index){

  const list =
    document.getElementById(
      "colorList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }

  const name =
    item
      .querySelector(
        ".edit-color-name"
      )
      ?.value
      .trim();

  const price =
    Number(
      item
        .querySelector(
          ".edit-color-price"
        )
        ?.value || 0
    );

  const required =
    item
      .querySelector(
        ".edit-color-required"
      )
      ?.checked ||
    false;

  if(!name){

    showPopup(
      "⚠ Please enter color."
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }

  colors[index] = {

    ...colors[index],

    name,

    price,

    required

  };

  renderColors();

};


/*==================================================
    REMOVE COLOR
==================================================*/

window.removeColor =
function(index){

  colors.splice(
    index,
    1
  );

  renderColors();

};


/*==================================================
    SIZES
==================================================*/

window.addSize = () => {

  const name =
    document
      .getElementById("sizeName")
      .value
      .trim();

  const price =
    Number(
      document
        .getElementById("sizePrice")
        .value || 0
    );

  const required =
    document
      .getElementById("sizeRequired")
      ?.checked ||
    false;

  if(!name){

    showPopup(
      "⚠ Please enter size."
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }

  const dims = readSizeDimsFromContainer(null);
  const hasAnyDim = Boolean(dims.weight || dims.length || dims.breadth || dims.height);
  const sizeDeliveryCharge = parseOptionalDeliveryCharge(sizeDeliveryChargeInput?.value);

  sizes.push({
    name,
    price,
    required,
    deliveryCharge: sizeDeliveryCharge,
    weight: dims.weight,
    length: dims.length,
    breadth: dims.breadth,
    height: dims.height,
    packageDimensions: hasAnyDim ? dims : null
  });

  renderSizes();

  document.getElementById("sizeName").value = "";
  document.getElementById("sizePrice").value = "";

  const requiredInput = document.getElementById("sizeRequired");
  if(requiredInput){
    requiredInput.checked = false;
  }

  if(sizeDeliveryChargeInput) sizeDeliveryChargeInput.value = "";
  if(sizeWeightInput) sizeWeightInput.value = "";
  if(sizeLengthInput) sizeLengthInput.value = "";
  if(sizeBreadthInput) sizeBreadthInput.value = "";
  if(sizeHeightInput) sizeHeightInput.value = "";

};


/*==================================================
    RENDER SIZES
==================================================*/

function renderSizes(){

  const list =
    document.getElementById(
      "sizeList"
    );

  if(!list){

    return;

  }

  list.innerHTML = "";

  sizes.forEach(
    (size, index) => {

      const div =
        document.createElement(
          "div"
        );

      div.className =
        "size-item";

      div.draggable =
        true;

      div.dataset.index =
        index;

      const dimsSummary = formatSizeDimsSummary(size);
      const sizeDel = parseOptionalDeliveryCharge(size.deliveryCharge);
      const deliveryTag = !isShiprocketIntegrated
        ? (sizeDel !== null
            ? `<span class="variant-dims-tag">${sizeDel === 0 ? "Free delivery" : `Delivery: ₹${sizeDel}`}</span>`
            : `<span style="opacity:0.6;font-size:12px;">Uses product delivery charge</span>`)
        : (dimsSummary
            ? `<span class="variant-dims-tag">${escapeHtml(dimsSummary)}</span>`
            : `<span style="opacity:0.6;font-size:12px;">Uses product dimensions</span>`);

      div.innerHTML = `

        <div
          class="variant-drag-handle"
          title="Drag to reorder"
        >
          ☰
        </div>

        <div class="variant-info">

          <strong>
            ${escapeHtml(size.name)}
          </strong>

          <span>
            +₹${Number(size.price || 0)}
          </span>

          <span>
            ${
              size.required
              ? "Required"
              : "Optional"
            }
          </span>

          ${deliveryTag}

        </div>

        <div class="variant-actions">

          <button
            type="button"
            class="btn-outline"
            onclick="editSize(${index})"
          >
            Edit
          </button>

          <button
            type="button"
            class="btn-outline"
            onclick="removeSize(${index})"
          >
            Remove
          </button>

        </div>

      `;


      /* DRAG */

      div.addEventListener(
        "dragstart",
        event => {

          event.dataTransfer.effectAllowed =
            "move";

          event.dataTransfer.setData(
            "text/plain",
            String(index)
          );

          div.classList.add(
            "dragging"
          );

        }
      );


      div.addEventListener(
        "dragend",
        () => {

          div.classList.remove(
            "dragging"
          );

        }
      );


      div.addEventListener(
        "dragover",
        event => {

          event.preventDefault();

          div.classList.add(
            "drag-over"
          );

        }
      );


      div.addEventListener(
        "dragleave",
        () => {

          div.classList.remove(
            "drag-over"
          );

        }
      );


      div.addEventListener(
        "drop",
        event => {

          event.preventDefault();

          div.classList.remove(
            "drag-over"
          );

          const fromIndex =
            Number(
              event.dataTransfer.getData(
                "text/plain"
              )
            );

          const toIndex =
            Number(
              div.dataset.index
            );

          if(
            Number.isNaN(fromIndex) ||
            Number.isNaN(toIndex) ||
            fromIndex === toIndex
          ){

            return;

          }

          const moved =
            sizes.splice(
              fromIndex,
              1
            )[0];

          sizes.splice(
            toIndex,
            0,
            moved
          );

          renderSizes();

        }
      );


      list.appendChild(div);

    }
  );

}


/*==================================================
    EDIT SIZE
==================================================*/

window.editSize =
function(index){

  const size =
    sizes[index];

  if(!size){

    return;

  }

  const list =
    document.getElementById(
      "sizeList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }

  item.draggable =
    false;

  const curW = normalizeDimNumber(size.weight ?? size.packageDimensions?.weight) ?? "";
  const curL = normalizeDimNumber(size.length ?? size.packageDimensions?.length) ?? "";
  const curB = normalizeDimNumber(size.breadth ?? size.packageDimensions?.breadth) ?? "";
  const curH = normalizeDimNumber(size.height ?? size.packageDimensions?.height) ?? "";
  const curDel = parseOptionalDeliveryCharge(size.deliveryCharge);
  const curDelStr = curDel !== null ? String(curDel) : "";

  item.innerHTML = `

    <div class="variant-edit-box">

      <input
        type="text"
        class="edit-size-name"
        value="${escapeAttribute(size.name)}"
        placeholder="Size"
      >

      <input
        type="number"
        class="edit-size-price"
        value="${Number(size.price || 0)}"
        placeholder="Extra price"
        min="0"
      >

      <div style="${isShiprocketIntegrated ? "display:none;" : ""}">
        <label>Custom Delivery Charge (₹, optional)</label>
        <input
          type="number"
          class="edit-size-delivery"
          value="${escapeAttribute(curDelStr)}"
          placeholder="Blank = product default (0 = Free)"
          min="0"
          step="1"
        >
      </div>

      <div class="dims-grid" style="${isShiprocketIntegrated ? "" : "display:none;"}">
        <div>
          <label>Weight (kg)</label>
          <input
            type="number"
            class="edit-size-weight"
            value="${curW}"
            placeholder="Optional"
            min="0.05"
            max="100"
            step="0.01"
          >
        </div>
        <div>
          <label>Length (cm)</label>
          <input
            type="number"
            class="edit-size-length"
            value="${curL}"
            placeholder="Optional"
            min="1"
            max="300"
            step="0.1"
          >
        </div>
        <div>
          <label>Breadth (cm)</label>
          <input
            type="number"
            class="edit-size-breadth"
            value="${curB}"
            placeholder="Optional"
            min="1"
            max="300"
            step="0.1"
          >
        </div>
        <div>
          <label>Height (cm)</label>
          <input
            type="number"
            class="edit-size-height"
            value="${curH}"
            placeholder="Optional"
            min="1"
            max="300"
            step="0.1"
          >
        </div>
      </div>

      <label>

        <input
          type="checkbox"
          class="edit-size-required"
          ${size.required ? "checked" : ""}
        >

        Required

      </label>

      <div class="variant-actions">

        <button
          type="button"
          class="btn-outline"
          onclick="saveEditedSize(${index})"
        >
          Save
        </button>

        <button
          type="button"
          class="btn-outline"
          onclick="renderSizes()"
        >
          Cancel
        </button>

      </div>

    </div>

  `;

};


/*==================================================
    SAVE EDITED SIZE
==================================================*/

window.saveEditedSize =
function(index){

  const list =
    document.getElementById(
      "sizeList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }

  const name =
    item
      .querySelector(
        ".edit-size-name"
      )
      ?.value
      .trim();

  const price =
    Number(
      item
        .querySelector(
          ".edit-size-price"
        )
        ?.value || 0
    );

  const required =
    item
      .querySelector(
        ".edit-size-required"
      )
      ?.checked ||
    false;

  if(!name){

    showPopup(
      "⚠ Please enter size."
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }

  const dims = readSizeDimsFromContainer(item);
  const hasAnyDim = Boolean(dims.weight || dims.length || dims.breadth || dims.height);
  const editedDelivery = parseOptionalDeliveryCharge(
    item.querySelector(".edit-size-delivery")?.value
  );

  sizes[index] = {
    ...sizes[index],
    name,
    price,
    required,
    deliveryCharge: editedDelivery,
    weight: dims.weight,
    length: dims.length,
    breadth: dims.breadth,
    height: dims.height,
    packageDimensions: hasAnyDim ? dims : null
  };

  renderSizes();

  showPopup(
    "✅ Variant updated"
  );

  setTimeout(
    hidePopup,
    1200
  );

};


/*==================================================
    REMOVE SIZE
==================================================*/

window.removeSize =
function(index){

  if(
    index < 0 ||
    index >= sizes.length
  ){

    return;

  }

  sizes.splice(
    index,
    1
  );

  renderSizes();

};


/*==================================================
    CUSTOM DROPDOWN PRICE EDITOR
==================================================*/

/*
  Dropdown choices are now stored as:

  choices: [
    {
      name: "Design1",
      price: 100
    },
    {
      name: "Design2",
      price: 200
    },
    {
      name: "Design3",
      price: 300
    }
  ]

  The existing customChoices input can still be used
  to enter comma-separated names:

  Design1, Design2, Design3

  Once entered, separate price fields are automatically
  generated below it.
*/


let customChoiceEditor = null;


/*==================================================
    CREATE DROPDOWN PRICE EDITOR
==================================================*/

function createCustomChoiceEditor(){

  const choicesInput =
    document.getElementById(
      "customChoices"
    );

  if(!choicesInput){

    return null;

  }


  if(customChoiceEditor){

    return customChoiceEditor;

  }


  customChoiceEditor =
    document.createElement(
      "div"
    );

  customChoiceEditor.className =
    "custom-choice-price-editor";


  customChoiceEditor.style.cssText = `
    width:100%;
    margin-top:10px;
    display:none;
  `;


  choicesInput.insertAdjacentElement(
    "afterend",
    customChoiceEditor
  );


  choicesInput.addEventListener(
    "input",
    updateCustomChoicePriceEditor
  );


  return customChoiceEditor;

}


/*==================================================
    GET DROPDOWN CHOICE NAMES
==================================================*/

function getChoiceNamesFromInput(){

  const choicesInput =
    document.getElementById(
      "customChoices"
    );

  if(!choicesInput){

    return [];

  }


  return choicesInput.value
    .split(",")
    .map(
      value =>
        value.trim()
    )
    .filter(Boolean);

}


/*==================================================
    RENDER PRICE INPUTS FOR EACH CHOICE
==================================================*/

function updateCustomChoicePriceEditor(
  existingChoices = null
){

  const editor =
    createCustomChoiceEditor();

  if(!editor){

    return;

  }


  const names =
    getChoiceNamesFromInput();


  if(!names.length){

    editor.innerHTML = "";

    editor.style.display =
      "none";

    return;

  }


  editor.style.display =
    "block";


  editor.innerHTML = `

    <div
      style="
        font-size:13px;
        font-weight:600;
        color:#ddd;
        margin-bottom:8px;
      "
    >
      Dropdown option prices
    </div>

  `;


  names.forEach(
    (name, index) => {

      let price = 0;


      if(
        Array.isArray(existingChoices)
      ){

        const oldChoice =
          existingChoices[index];


        if(
          oldChoice &&
          typeof oldChoice === "object"
        ){

          price =
            Number(
              oldChoice.price || 0
            );

        }
        else{

          price = 0;

        }

      }


      const row =
        document.createElement(
          "div"
        );


      row.className =
        "custom-choice-price-row";


      row.style.cssText = `
        display:grid;
        grid-template-columns:minmax(0,1fr) 110px;
        gap:8px;
        align-items:center;
        margin-bottom:8px;
      `;


      row.innerHTML = `

        <div
          style="
            min-width:0;
            padding:9px 10px;
            border:1px solid rgba(255,255,255,0.10);
            border-radius:9px;
            background:#161a23;
            color:#fff;
            font-size:13px;
            overflow:hidden;
            text-overflow:ellipsis;
            white-space:nowrap;
          "
        >
          ${escapeHtml(name)}
        </div>

        <input
          type="number"
          class="custom-choice-price-input"
          data-choice-index="${index}"
          value="${price}"
          min="0"
          step="0.01"
          placeholder="Price"
          style="
            width:100%;
            margin:0;
            padding:9px 10px;
            border-radius:9px;
            background:#11141b;
            border:1px solid rgba(255,255,255,0.12);
            color:#fff;
            font-size:13px;
            outline:none;
          "
        >

      `;


      editor.appendChild(row);

    }
  );

}


/*==================================================
    READ DROPDOWN CHOICES + PRICES
==================================================*/

function readCustomDropdownChoices(){

  const names =
    getChoiceNamesFromInput();


  const editor =
    createCustomChoiceEditor();


  if(!names.length){

    return [];

  }


  const priceInputs =
    editor
    ?
    Array.from(
      editor.querySelectorAll(
        ".custom-choice-price-input"
      )
    )
    :
    [];


  return names.map(
    (name, index) => {

      const input =
        priceInputs[index];


      const price =
        Number(
          input?.value || 0
        );


      return {

        name,

        price

      };

    }
  );

}


/*==================================================
    CUSTOM TYPE CHANGE
==================================================*/

const customTypeInput =
  document.getElementById(
    "customType"
  );


if(customTypeInput){

  customTypeInput.addEventListener(
    "change",
    () => {

      const customPrice =
        document.getElementById(
          "customPrice"
        );

      const choicesInput =
        document.getElementById(
          "customChoices"
        );


      if(
        customTypeInput.value ===
        "dropdown"
      ){

        if(customPrice){

          customPrice.style.display =
            "none";

          customPrice.value =
            "";

        }

        if(choicesInput){

          choicesInput.style.display =
            "block";

        }


        updateCustomChoicePriceEditor();

      }
      else{

        if(customPrice){

          customPrice.style.display =
            "block";

        }

        if(choicesInput){

          choicesInput.style.display =
            "none";

          choicesInput.value =
            "";

        }


        if(customChoiceEditor){

          customChoiceEditor.innerHTML =
            "";

          customChoiceEditor.style.display =
            "none";

        }

      }

    }
  );


  /*
    Run once on page load.
  */

  setTimeout(
    () => {

      customTypeInput.dispatchEvent(
        new Event("change")
      );

    },
    0
  );

}


/*==================================================
    CUSTOM OPTIONS
==================================================*/

window.addCustomOption =
function(){

  const type =
    document
      .getElementById(
        "customType"
      )
      .value;


  const label =
    document
      .getElementById(
        "customLabel"
      )
      .value
      .trim();


  /*
    Normal price is used for:
    text / checkbox / image

    Dropdown uses individual
    prices for every choice.
  */

  let price = 0;


  if(
    type !== "dropdown"
  ){

    price =
      Number(
        document
          .getElementById(
            "customPrice"
          )
          .value || 0
      );

  }


  const choicesRaw =
    document
      .getElementById(
        "customChoices"
      )
      .value;


  const required =
    document
      .getElementById(
        "customRequired"
      )
      ?.checked ||
    false;


  if(!label){

    showPopup(
      "⚠ Please enter option label."
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }


  const option = {

    type,

    label,

    price,

    required

  };


  /*============================================
      DROPDOWN
  ============================================*/

  if(
    type === "dropdown"
  ){

    const choices =
      readCustomDropdownChoices();


    if(!choices.length){

      showPopup(
        "⚠ Please enter dropdown options."
      );

      setTimeout(
        hidePopup,
        1800
      );

      return;

    }


    option.choices =
      choices;

  }


  customOptions.push(
    option
  );


  renderCustomOptions();


  /*============================================
      RESET FORM
  ============================================*/

  document.getElementById(
    "customLabel"
  ).value = "";

  document.getElementById(
    "customPrice"
  ).value = "";

  document.getElementById(
    "customChoices"
  ).value = "";


  const requiredInput =
    document.getElementById(
      "customRequired"
    );

  if(requiredInput){

    requiredInput.checked =
      false;

  }


  if(customChoiceEditor){

    customChoiceEditor.innerHTML =
      "";

    customChoiceEditor.style.display =
      "none";

  }

};


/*==================================================
    RENDER CUSTOM OPTIONS
    DRAG + EDIT + REMOVE
==================================================*/

function renderCustomOptions(){

  const list =
    document.getElementById(
      "customList"
    );

  if(!list){

    return;

  }

  list.innerHTML = "";


  customOptions.forEach(
    (option, index) => {

      const div =
        document.createElement(
          "div"
        );

      div.className =
        "custom-option-item";

      div.draggable =
        true;

      div.dataset.index =
        index;


      /*--------------------------------------------
          NORMAL PRICE
      --------------------------------------------*/

      let priceHTML = "";


      if(
        option.type === "dropdown"
      ){

        priceHTML = "";

      }
      else{

        priceHTML = `

          <span>
            +₹${Number(option.price || 0)}
          </span>

        `;

      }


      /*--------------------------------------------
          DROPDOWN CHOICES
      --------------------------------------------*/

      let choicesHTML = "";


      if(
        option.type === "dropdown"
      ){

        const normalizedChoices =
          normalizeDropdownChoices(
            option.choices
          );


        choicesHTML = `

          <div
            class="custom-dropdown-choice-list"
            style="
              margin-top:8px;
              display:flex;
              flex-direction:column;
              gap:5px;
            "
          >

            ${
              normalizedChoices
                .map(
                  choice => `

                    <small
                      style="
                        display:flex;
                        justify-content:space-between;
                        gap:10px;
                        padding:5px 7px;
                        border-radius:6px;
                        background:rgba(255,255,255,0.05);
                        color:#bbb;
                      "
                    >

                      <span>
                        ${escapeHtml(choice.name)}
                      </span>

                      <strong
                        style="color:#fff;"
                      >
                        +₹${Number(
                          choice.price || 0
                        )}
                      </strong>

                    </small>

                  `
                )
                .join("")
            }

          </div>

        `;

      }


      div.innerHTML = `

        <div
          class="custom-drag-handle"
          title="Drag to reorder"
        >
          ☰
        </div>

        <div class="custom-option-info">

          <strong>
            ${escapeHtml(option.type)}
          </strong>

          <span>
            ${escapeHtml(option.label)}
          </span>

          ${priceHTML}

          <span>
            ${
              option.required
              ? "Required"
              : "Optional"
            }
          </span>

          ${choicesHTML}

        </div>

        <div class="custom-option-actions">

          <button
            type="button"
            class="btn-outline"
            onclick="editCustomOption(${index})"
          >
            Edit
          </button>

          <button
            type="button"
            class="btn-outline"
            onclick="removeCustomOption(${index})"
          >
            Remove
          </button>

        </div>

      `;


      /*============================================
          DRAG START
      ============================================*/

      div.addEventListener(
        "dragstart",
        event => {

          event.dataTransfer.effectAllowed =
            "move";

          event.dataTransfer.setData(
            "text/plain",
            String(index)
          );

          div.classList.add(
            "dragging"
          );

        }
      );


      /*============================================
          DRAG END
      ============================================*/

      div.addEventListener(
        "dragend",
        () => {

          div.classList.remove(
            "dragging"
          );

          document
            .querySelectorAll(
              ".custom-option-item"
            )
            .forEach(item => {

              item.classList.remove(
                "drag-over"
              );

            });

        }
      );


      /*============================================
          DRAG OVER
      ============================================*/

      div.addEventListener(
        "dragover",
        event => {

          event.preventDefault();

          event.dataTransfer.dropEffect =
            "move";

          div.classList.add(
            "drag-over"
          );

        }
      );


      /*============================================
          DRAG LEAVE
      ============================================*/

      div.addEventListener(
        "dragleave",
        () => {

          div.classList.remove(
            "drag-over"
          );

        }
      );


      /*============================================
          DROP
      ============================================*/

      div.addEventListener(
        "drop",
        event => {

          event.preventDefault();

          div.classList.remove(
            "drag-over"
          );


          const fromIndex =
            Number(
              event.dataTransfer.getData(
                "text/plain"
              )
            );


          const toIndex =
            Number(
              div.dataset.index
            );


          if(
            Number.isNaN(fromIndex) ||
            Number.isNaN(toIndex)
          ){

            return;

          }


          if(
            fromIndex === toIndex
          ){

            return;

          }


          const moved =
            customOptions.splice(
              fromIndex,
              1
            )[0];


          customOptions.splice(
            toIndex,
            0,
            moved
          );


          renderCustomOptions();

        }
      );


      list.appendChild(
        div
      );

    }
  );

}


/*==================================================
    NORMALIZE DROPDOWN CHOICES
==================================================*/

/*
  This also keeps old dropdown data working.

  Old:

  [
    "Design1",
    "Design2"
  ]

  becomes internally:

  [
    {
      name: "Design1",
      price: 0
    },
    {
      name: "Design2",
      price: 0
    }
  ]
*/

function normalizeDropdownChoices(
  choices
){

  if(
    !Array.isArray(choices)
  ){

    return [];

  }


  return choices.map(
    choice => {

      if(
        typeof choice === "string"
      ){

        return {

          name:
            choice,

          price:
            0

        };

      }


      return {

        name:
          String(
            choice?.name ??
            choice?.value ??
            ""
          ),

        price:
          Number(
            choice?.price || 0
          )

      };

    }
  );

}


/*==================================================
    EDIT CUSTOM OPTION
    SAME CARD
==================================================*/

window.editCustomOption =
function(index){

  const option =
    customOptions[index];

  if(!option){

    return;

  }


  const list =
    document.getElementById(
      "customList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }


  item.draggable =
    false;


  const normalizedChoices =
    normalizeDropdownChoices(
      option.choices
    );


  const choicesNames =
    normalizedChoices
      .map(
        choice =>
          choice.name
      )
      .join(", ");


  item.innerHTML = `

    <div class="custom-option-edit-box">

      <select
        class="edit-custom-type"
      >

        <option
          value="text"
          ${option.type === "text" ? "selected" : ""}
        >
          Text
        </option>

        <option
          value="checkbox"
          ${option.type === "checkbox" ? "selected" : ""}
        >
          Checkbox
        </option>

        <option
          value="dropdown"
          ${option.type === "dropdown" ? "selected" : ""}
        >
          Dropdown
        </option>

        <option
          value="image"
          ${option.type === "image" ? "selected" : ""}
        >
          Image
        </option>

      </select>


      <input
        type="text"
        class="edit-custom-label"
        value="${escapeAttribute(option.label)}"
        placeholder="Option label"
      >


      <input
        type="number"
        class="edit-custom-price"
        value="${Number(option.price || 0)}"
        placeholder="Extra price"
        min="0"
        ${
          option.type === "dropdown"
          ? "style='display:none'"
          : ""
        }
      >


      <input
        type="text"
        class="edit-custom-choices"
        value="${escapeAttribute(
          choicesNames
        )}"
        placeholder="Dropdown choices (comma separated)"
        ${
          option.type !== "dropdown"
          ? "style='display:none'"
          : ""
        }
      >


      <div
        class="edit-custom-choice-prices"
        style="
          width:100%;
          display:${
            option.type === "dropdown"
            ? "block"
            : "none"
          };
        "
      ></div>


      <label>

        <input
          type="checkbox"
          class="edit-custom-required"
          ${option.required ? "checked" : ""}
        >

        Required

      </label>


      <div class="custom-option-actions">

        <button
          type="button"
          class="btn-outline"
          onclick="saveEditedCustomOption(${index})"
        >
          Save
        </button>

        <button
          type="button"
          class="btn-outline"
          onclick="renderCustomOptions()"
        >
          Cancel
        </button>

      </div>

    </div>

  `;


  /*============================================
      ELEMENTS
  ============================================*/

  const typeSelect =
    item.querySelector(
      ".edit-custom-type"
    );


  const priceInput =
    item.querySelector(
      ".edit-custom-price"
    );


  const choicesInput =
    item.querySelector(
      ".edit-custom-choices"
    );


  const choicePriceEditor =
    item.querySelector(
      ".edit-custom-choice-prices"
    );


  /*============================================
      RENDER EDIT CHOICE PRICES
  ============================================*/

  function renderEditChoicePrices(
    oldChoices = normalizedChoices
  ){

    if(
      !choicePriceEditor
    ){

      return;

    }


    const names =
      (choicesInput?.value || "")
        .split(",")
        .map(
          value =>
            value.trim()
        )
        .filter(Boolean);


    if(!names.length){

      choicePriceEditor.innerHTML =
        "";

      choicePriceEditor.style.display =
        "none";

      return;

    }


    choicePriceEditor.style.display =
      "block";


    choicePriceEditor.innerHTML = `

      <div
        style="
          font-size:13px;
          font-weight:600;
          color:#ddd;
          margin-bottom:8px;
        "
      >
        Dropdown option prices
      </div>

    `;


    names.forEach(
      (name, choiceIndex) => {

        const oldChoice =
          oldChoices?.[choiceIndex];


        const oldPrice =
          oldChoice &&
          typeof oldChoice === "object"
          ?
          Number(
            oldChoice.price || 0
          )
          :
          0;


        const row =
          document.createElement(
            "div"
          );


        row.style.cssText = `
          display:grid;
          grid-template-columns:minmax(0,1fr) 110px;
          gap:8px;
          align-items:center;
          margin-bottom:8px;
        `;


        row.innerHTML = `

          <div
            style="
              min-width:0;
              padding:9px 10px;
              border:1px solid rgba(255,255,255,0.10);
              border-radius:9px;
              background:#161a23;
              color:#fff;
              font-size:13px;
              overflow:hidden;
              text-overflow:ellipsis;
              white-space:nowrap;
            "
          >
            ${escapeHtml(name)}
          </div>

          <input
            type="number"
            class="edit-custom-choice-price"
            data-choice-index="${choiceIndex}"
            value="${oldPrice}"
            min="0"
            step="0.01"
            placeholder="Price"
            style="
              width:100%;
              margin:0;
              padding:9px 10px;
              border-radius:9px;
              background:#11141b;
              border:1px solid rgba(255,255,255,0.12);
              color:#fff;
              font-size:13px;
              outline:none;
            "
          >

        `;


        choicePriceEditor.appendChild(
          row
        );

      }
    );

  }


  /*============================================
      INITIAL EDIT PRICE FIELDS
  ============================================*/

  if(
    option.type === "dropdown"
  ){

    renderEditChoicePrices(
      normalizedChoices
    );

  }


  /*============================================
      TYPE CHANGE
  ============================================*/

  if(typeSelect){

    typeSelect.addEventListener(
      "change",
      () => {

        if(
          typeSelect.value ===
          "dropdown"
        ){

          if(priceInput){

            priceInput.style.display =
              "none";

            priceInput.value =
              "";

          }

          if(choicesInput){

            choicesInput.style.display =
              "block";

          }


          renderEditChoicePrices([]);

        }
        else{

          if(priceInput){

            priceInput.style.display =
              "block";

          }

          if(choicesInput){

            choicesInput.style.display =
              "none";

            choicesInput.value =
              "";

          }


          if(choicePriceEditor){

            choicePriceEditor.innerHTML =
              "";

            choicePriceEditor.style.display =
              "none";

          }

        }

      }
    );

  }


  /*============================================
      CHOICES CHANGE
  ============================================*/

  if(choicesInput){

    choicesInput.addEventListener(
      "input",
      () => {

        const currentPrices =
          Array.from(
            item.querySelectorAll(
              ".edit-custom-choice-price"
            )
          )
          .map(
            input => ({
              name: "",
              price:
                Number(
                  input.value || 0
                )
            })
          );


        renderEditChoicePrices(
          currentPrices
        );

      }
    );

  }

};


/*==================================================
    SAVE EDITED CUSTOM OPTION
==================================================*/

window.saveEditedCustomOption =
function(index){

  const list =
    document.getElementById(
      "customList"
    );

  const item =
    list?.children[index];

  if(!item){

    return;

  }


  const type =
    item
      .querySelector(
        ".edit-custom-type"
      )
      ?.value ||
    "text";


  const label =
    item
      .querySelector(
        ".edit-custom-label"
      )
      ?.value
      .trim();


  const required =
    item
      .querySelector(
        ".edit-custom-required"
      )
      ?.checked ||
    false;


  if(!label){

    showPopup(
      "⚠ Please enter option label."
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }


  const updated = {

    ...customOptions[index],

    type,

    label,

    required

  };


  /*============================================
      DROPDOWN
  ============================================*/

  if(
    type === "dropdown"
  ){

    const choicesInput =
      item.querySelector(
        ".edit-custom-choices"
      );


    const names =
      (choicesInput?.value || "")
        .split(",")
        .map(
          value =>
            value.trim()
        )
        .filter(Boolean);


    if(!names.length){

      showPopup(
        "⚠ Please enter dropdown options."
      );

      setTimeout(
        hidePopup,
        1800
      );

      return;

    }


    const priceInputs =
      Array.from(
        item.querySelectorAll(
          ".edit-custom-choice-price"
        )
      );


    updated.choices =
      names.map(
        (name, choiceIndex) => {

          const price =
            Number(
              priceInputs[choiceIndex]
                ?.value || 0
            );


          return {

            name,

            price

          };

        }
      );


    /*
      Dropdown no longer uses
      one common price.
    */

    updated.price =
      0;

  }
  else{

    /*==========================================
        NON-DROPDOWN PRICE
    ==========================================*/

    const price =
      Number(
        item
          .querySelector(
            ".edit-custom-price"
          )
          ?.value || 0
      );


    updated.price =
      price;


    delete updated.choices;

  }


  customOptions[index] =
    updated;


  renderCustomOptions();


  showPopup(
    "✅ Custom option updated"
  );


  setTimeout(
    hidePopup,
    1200
  );

};


/*==================================================
    REMOVE CUSTOM OPTION
==================================================*/

window.removeCustomOption =
function(index){

  if(
    index < 0 ||
    index >= customOptions.length
  ){

    return;

  }

  customOptions.splice(
    index,
    1
  );

  renderCustomOptions();

};


/*==================================================
    RELATED DESIGNS
==================================================*/

async function loadDesignProducts(){

  try{

    const snap =
      await getDocs(
        collection(
          db,
          "products"
        )
      );

    allProducts = [];

    snap.forEach(
      docSnap => {

        allProducts.push({

          id:
            docSnap.id,

          ...docSnap.data()

        });

      }
    );


    renderDesignList(
      allProducts
    );

  }

  catch(error){

    console.error(
      "Loading design products error:",
      error
    );

  }

}


function renderDesignList(list){

  const box =
    document.getElementById(
      "designList"
    );

  if(!box){

    return;

  }

  box.innerHTML = "";


  list.forEach(product => {

    const row =
      document.createElement(
        "div"
      );

    row.className =
      "design-item";


    const checked =
      relatedDesigns.includes(
        product.id
      );


    row.innerHTML = `

      <input
        type="checkbox"
        ${checked ? "checked" : ""}
        onchange="
          toggleDesign(
            '${product.id}'
          )
        "
      >

      <img
        src="${
          product.images?.[0] || ""
        }"
      >

      <span>
        ${escapeHtml(
          product.name || ""
        )}
      </span>

    `;


    box.appendChild(row);

  });

}


window.toggleDesign =
function(productId){

  if(
    relatedDesigns.includes(
      productId
    )
  ){

    relatedDesigns =
      relatedDesigns.filter(
        id => id !== productId
      );

  }
  else{

    relatedDesigns.push(
      productId
    );

  }

};


window.filterDesigns =
function(){

  const searchInput =
    document.getElementById(
      "designSearch"
    );

  const q =
    searchInput
    ?
    searchInput.value.toLowerCase()
    :
    "";


  const filtered =
    allProducts.filter(
      product =>

        String(
          product.name || ""
        )
        .toLowerCase()
        .includes(q)
    );


  renderDesignList(
    filtered
  );

};


loadDesignProducts();


/*==================================================
    TAGS
==================================================*/

async function loadTags(){

  if(!tagBox){

    return;

  }

  try{

    const snap =
      await getDocs(
        collection(
          db,
          "tags"
        )
      );

    tagBox.innerHTML = "";


    const tagRows = [];
    snap.forEach(docSnap => {
      tagRows.push({ id: docSnap.id, ...(docSnap.data() || {}) });
    });
    tagRows.sort((a, b) => {
      const ao = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.MAX_SAFE_INTEGER;
      const bo = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.MAX_SAFE_INTEGER;
      if(ao !== bo) return ao - bo;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

    tagRows.forEach(
      tag => {

        const row =
          document.createElement(
            "div"
          );

        row.className =
          "design-item";


        row.innerHTML = `

          <input
            type="checkbox"
            onchange="
              toggleTag(
                '${escapeAttribute(tag.slug)}',
                this.checked
              )
            "
          >

          <span>
            ${escapeHtml(
              tag.name || ""
            )}
          </span>

        `;


        tagBox.appendChild(row);

      }
    );

  }

  catch(error){

    console.error(
      "Tags loading error:",
      error
    );

  }

}


window.toggleTag =
function(slug, checked){

  if(checked){

    if(
      !selectedTags.includes(slug)
    ){

      selectedTags.push(slug);

    }

  }
  else{

    selectedTags =
      selectedTags.filter(
        tag => tag !== slug
      );

  }

};


loadTags();


/*==================================================
    STORAGE GALLERY PICKER
==================================================*/

window.openGalleryPicker =
function(){

  const picker =
    document.getElementById(
      "galleryPicker"
    );

  if(!picker){

    return;

  }

  picker.classList.remove(
    "hidden"
  );


  setTimeout(
    () => {

      loadGalleryFolder(
        "product-images"
      );

    },
    10
  );

};


/*==================================================
    LOAD GALLERY FOLDER
==================================================*/

async function loadGalleryFolder(path){

  try{

    currentGalleryPath =
      path;


    updateGalleryBreadcrumbs(
      path
    );


    const grid =
      document.getElementById(
        "galleryPickerGrid"
      );

    if(!grid){

      return;

    }

    grid.innerHTML = "";


    const folderRef =
      ref(
        storage,
        path
      );


    const result =
      await listAll(
        folderRef
      );


    /* FOLDERS */

    result.prefixes.forEach(
      folder => {

        const div =
          document.createElement(
            "div"
          );

        div.className =
          "gallery-folder";


        div.innerHTML = `

          <div class="folder-icon">
            📁
          </div>

          <span>
            ${escapeHtml(
              folder.name
            )}
          </span>

        `;


        div.onclick =
          () =>
            loadGalleryFolder(
              folder.fullPath
            );


        grid.appendChild(div);

      }
    );


    /* IMAGES */

    const visibleItems = (result.items || []).filter(
      file => file?.name !== ".keep" && !String(file?.fullPath || "").endsWith("/.keep")
    );

    if(!result.prefixes.length && !visibleItems.length){
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;opacity:0.7;padding:24px;">No images in this folder.</div>`;
    }

    for(
      const file of visibleItems
    ){

      const url =
        await getDownloadURL(
          file
        );


      const div =
        document.createElement(
          "div"
        );

      div.className =
        "gallery-img";


      const checked =
        gallerySelected.includes(
          url
        )
        ?
        "checked"
        :
        "";


      div.innerHTML = `

        <input
          type="checkbox"
          class="gallery-check"
          ${checked}
        >

        <img
          src="${escapeAttribute(url)}"
        >

      `;


      const checkbox =
        div.querySelector(
          "input"
        );


      checkbox.onchange =
        () => {

          if(
            checkbox.checked
          ){

            if(
              !gallerySelected.includes(
                url
              )
            ){

              gallerySelected.push(
                url
              );

            }

          }
          else{

            gallerySelected =
              gallerySelected.filter(
                item => item !== url
              );

          }

        };


      grid.appendChild(div);

    }

  }

  catch(error){

    console.error(
      "Gallery loading error:",
      error
    );


    showPopup(
      "Unable to load gallery."
    );


    setTimeout(
      hidePopup,
      1800
    );

  }

}


/*==================================================
    GALLERY BREADCRUMBS
==================================================*/

function updateGalleryBreadcrumbs(path){

  let breadcrumbs =
    document.getElementById(
      "galleryBreadcrumbs"
    );


  if(!breadcrumbs){

    const picker =
      document.getElementById(
        "galleryPicker"
      );

    if(!picker){

      return;

    }


    breadcrumbs =
      document.createElement(
        "div"
      );


    breadcrumbs.id =
      "galleryBreadcrumbs";

    breadcrumbs.className =
      "gallery-breadcrumbs";


    const grid =
      document.getElementById(
        "galleryPickerGrid"
      );


    picker.insertBefore(
      breadcrumbs,
      grid
    );

  }


  breadcrumbs.innerHTML = "";


  const parts =
    path
      .replace(
        "product-images",
        ""
      )
      .split("/")
      .filter(Boolean);


  const home =
    document.createElement(
      "span"
    );

  home.innerText =
    "Home";

  home.style.cursor =
    "pointer";

  home.onclick =
    () =>
      loadGalleryFolder(
        "product-images"
      );

  breadcrumbs.appendChild(home);


  let current =
    "product-images";


  parts.forEach(part => {

    current +=
      "/" + part;


    const span =
      document.createElement(
        "span"
      );

    span.innerText =
      " / " +
      decodeURIComponent(part);

    span.style.cursor =
      "pointer";


    const pathCopy =
      current;


    span.onclick =
      () =>
        loadGalleryFolder(
          pathCopy
        );


    breadcrumbs.appendChild(span);

  });

}


/*==================================================
    CLOSE GALLERY
==================================================*/

window.closeGalleryPicker =
function(){

  const picker =
    document.getElementById(
      "galleryPicker"
    );

  if(picker){

    picker.classList.add(
      "hidden"
    );

  }

};


/*==================================================
    ADD SELECTED GALLERY IMAGES
==================================================*/

window.addSelectedImages =
function(){

  if(
    !gallerySelected.length
  ){

    showPopup(
      "⚠ Select images first",
      { autoCloseMs: 1500, dismissible: true }
    );

    return;

  }


  gallerySelected.forEach(url => {

    const alreadyExists =
      productImages.some(
        image =>
          image.type === "url" &&
          image.url === url
      );


    if(!alreadyExists){

      productImages.push({

        type: "url",

        url

      });

    }

  });


  gallerySelected = [];


  renderImagePreview();


  const picker =
    document.getElementById(
      "galleryPicker"
    );


  if(picker){

    picker.classList.add(
      "hidden"
    );

  }

};


/*==================================================
    SAVE PRODUCT
==================================================*/

window.saveProduct =
async () => {

  const name =
    nameInput
    ?
    nameInput.value.trim()
    :
    "";


  const price =
    priceInput
    ?
    priceInput.value
    :
    "";


  const selectedOption =
    catSelect?.options[
      catSelect.selectedIndex
    ];


  let categoryId =
    null;

  let subCategoryId =
    null;


  if(
    selectedOption?.dataset.type ===
    "main"
  ){

    categoryId =
      selectedOption.value;

  }


  if(
    selectedOption?.dataset.type ===
    "sub"
  ){

    subCategoryId =
      selectedOption.value;

    categoryId =
      selectedOption.dataset.parent;

  }


  const isBestseller =
    bestsellerCheckbox?.checked ||
    false;


  /* REQUIRED */

  if(
    !name ||
    !price ||
    !selectedOption?.value
  ){

    showPopup(
      "⚠ Fill all required fields"
    );

    setTimeout(
      hidePopup,
      1500
    );

    return;

  }


  /* FREE DELIVERY TOGGLE */

  const isFreeDelivery =
    Boolean(freeDeliveryCheckbox?.checked);


  try{

    /*============================================
        UPLOAD PRODUCT IMAGES
    ============================================*/

    showPopup(
      "Uploading images..."
    );


    const uploadedImages = [];


    /*
      Loop through productImages
      in exact drag/drop order.
    */

    for(
      const image of productImages
    ){

      if(
        image.type === "url"
      ){

        uploadedImages.push(
          image.url
        );

        continue;

      }


      if(
        image.type === "file"
      ){

        const file =
          image.file;


        const imgRef =
          ref(
            storage,
            `products/${buildProductSeoFileName(name, file.name)}`
          );


        await uploadBytes(
          imgRef,
          file
        );


        const url =
          await getDownloadURL(
            imgRef
          );


        uploadedImages.push(
          url
        );

      }

    }


    /*============================================
        PRODUCT VIDEO (480P UPLOAD OR YOUTUBE)
    ============================================*/

    const savedVideo = await productVideoController.resolveForSave(
      async (videoFile) => {
        const videoRef = ref(
          storage,
          `products/videos/${buildProductSeoFileName(name, videoFile.name || "video.webm")}`
        );
        await uploadBytes(videoRef, videoFile);
        return getDownloadURL(videoRef);
      },
      (msg) => showPopup(msg)
    );


    /*============================================
        SECTION TOGGLE STATES
    ============================================*/

    const shippingEnabled = isProductSectionEnabled("shipping");
    const variantsEnabled = isProductSectionEnabled("variants");
    const customOptionsEnabled = isProductSectionEnabled("custom");
    const paymentsEnabled = isProductSectionEnabled("payments");

    /*============================================
        PAYMENT SETTINGS
    ============================================*/

    const paymentSettings = paymentsEnabled
      ? {
          online: {
            enabled: allowOnline?.checked || false,
            discountType: onlineDiscountType?.value || "none",
            discountValue: Number(onlineDiscountValue?.value || 0)
          },
          cod: {
            enabled: allowCOD?.checked || false,
            discountType: codDiscountType?.value || "none",
            discountValue: Number(codDiscountValue?.value || 0)
          },
          advance: {
            enabled: allowAdvance?.checked || false,
            discountType: advanceDiscountType?.value || "none",
            discountValue: Number(advanceDiscountValue?.value || 0),
            type: advanceType?.value || "percent",
            value: Number(advanceValue?.value || 0)
          }
        }
      : {
          online: { enabled: true, discountType: "none", discountValue: 0 },
          cod: { enabled: false, discountType: "none", discountValue: 0 },
          advance: { enabled: false, discountType: "none", discountValue: 0, type: "percent", value: 0 }
        };


    /*============================================
        SHIPPING & PACKAGE DIMENSIONS
    ============================================*/

    const effectiveFreeDelivery = shippingEnabled ? isFreeDelivery : false;
    const customDeliveryCharge = !shippingEnabled || effectiveFreeDelivery
      ? 0
      : (parseOptionalDeliveryCharge(deliveryChargeInput?.value) ?? 0);

    const productShipping = {

      type:
        effectiveFreeDelivery ? "free" : (isShiprocketIntegrated ? "shiprocket" : "custom"),

      amount:
        customDeliveryCharge,

      freeDelivery:
        effectiveFreeDelivery

    };

    const rawPkgWeight = shippingEnabled ? Number(packageWeightInput?.value || 0) : 0;
    const rawPkgLength = shippingEnabled ? Number(packageLengthInput?.value || 0) : 0;
    const rawPkgBreadth = shippingEnabled ? Number(packageBreadthInput?.value || 0) : 0;
    const rawPkgHeight = shippingEnabled ? Number(packageHeightInput?.value || 0) : 0;

    const packageDimensions = {
      weight: rawPkgWeight > 0 ? Math.round(rawPkgWeight * 100) / 100 : null,
      length: rawPkgLength > 0 ? Math.round(rawPkgLength * 100) / 100 : null,
      breadth: rawPkgBreadth > 0 ? Math.round(rawPkgBreadth * 100) / 100 : null,
      height: rawPkgHeight > 0 ? Math.round(rawPkgHeight * 100) / 100 : null
    };


    /*============================================
        SAVE PRODUCT
    ============================================*/

    showPopup(
      "Saving product..."
    );


    const docRef =
      await addDoc(
        collection(
          db,
          "products"
        ),
        {

          name,

          description:
            descInput?.value ||
            "",

          basePrice:
            Number(price),

          salePrice:
            Number(
              salePriceInput?.value ||
              price
            ),

          inStock:
            stockStatus
            ?
            stockStatus.value ===
              "true"
            :
            true,

          categoryId,

          subCategoryId,

          images:
            uploadedImages,

          video:
            savedVideo,


          /*======================================
              VARIANTS
          ======================================*/

          variantsEnabled,

          variants: variantsEnabled
            ? {
                colors,
                sizes
              }
            : {
                colors: [],
                sizes: []
              },


          /* SHIPPING */

          shippingEnabled,

          freeDelivery: effectiveFreeDelivery,

          deliveryCharge: customDeliveryCharge,

          shippingAmount: customDeliveryCharge,

          shipping:
            productShipping,

          packageDimensions,
          packageWeight: packageDimensions.weight,
          packageLength: packageDimensions.length,
          packageBreadth: packageDimensions.breadth,
          packageHeight: packageDimensions.height,


          /*======================================
              CUSTOM OPTIONS

              Dropdown example:

              {
                type: "dropdown",
                label: "Choose Design",
                price: 0,
                required: true,
                choices: [
                  {
                    name: "Design1",
                    price: 100
                  },
                  {
                    name: "Design2",
                    price: 200
                  },
                  {
                    name: "Design3",
                    price: 300
                  }
                ]
              }
          ======================================*/

          customOptionsEnabled,

          customOptions: customOptionsEnabled ? customOptions : [],


          /* PAYMENT */

          paymentsEnabled,

          paymentSettings,


          /* RELATED */

          relatedDesigns,


          /* TAGS */

          tags:
            selectedTags,


          /* BESTSELLER */

          isBestseller,


          /* SEO & SLUG */

          slug:
            slugify(seoSlugInput?.value || name),

          seoKeywords:
            String(seoKeywordsInput?.value || "").trim(),


          /* CREATED */

          createdAt:
            Date.now()

        }
      );


    const newId =
      docRef.id;


    /*============================================
        BIDIRECTIONAL RELATED DESIGNS
    ============================================*/

    for(
      const rid of relatedDesigns
    ){

      const refDoc =
        doc(
          db,
          "products",
          rid
        );


      const snap =
        await getDoc(
          refDoc
        );


      if(
        snap.exists()
      ){

        const data =
          snap.data();


        const arr =
          Array.isArray(
            data.relatedDesigns
          )
          ?
          [
            ...data.relatedDesigns
          ]
          :
          [];


        if(
          !arr.includes(newId)
        ){

          arr.push(newId);


          await updateDoc(
            refDoc,
            {
              relatedDesigns:
                arr
            }
          );

        }

      }

    }


    /* SUCCESS */

    showPopup(
      "✅ Product saved"
    );


    setTimeout(
      () => {

        hidePopup();

        location.href =
          "products.html";

      },
      1200
    );

  }

  catch(error){

    console.error(
      "Save product error:",
      error
    );


    showPopup(
      "❌ " +
      (
        error?.message ||
        "Unable to save product."
      )
    );

  }

};


/*==================================================
    ESCAPE HTML
==================================================*/

function escapeHtml(value){

  return String(
    value ?? ""
  )
  .replace(
    /&/g,
    "&amp;"
  )
  .replace(
    /</g,
    "&lt;"
  )
  .replace(
    />/g,
    "&gt;"
  )
  .replace(
    /"/g,
    "&quot;"
  )
  .replace(
    /'/g,
    "&#039;"
  );

}


/*==================================================
    ESCAPE ATTRIBUTE
==================================================*/

function escapeAttribute(value){

  return escapeHtml(value);

}