/*==================================================
HOMEPAGE
MOBILE FIRST
==================================================*/

import {
    db,
    storage,
    collection,
    getDocs,
    query,
    where,
    doc,
    getDoc,
    ref,
    uploadBytes,
    getDownloadURL
} from "./cloudflare-api.js";
import { renderYoutubeCarousel } from "./youtube-carousel.js";
import { buildProductUrl, buildProductImageAlt } from "./seo-utils.js";
import { addToCart } from "./cart.js";
import { isWishlisted, toggleWishlist } from "./wishlist.js";
import { requireCustomerLogin } from "./customer-auth.js";

const homepageProductLookup = new Map();


/*==================================================
DOM
==================================================*/

const homepage =
    document.getElementById("homepage");

const loader =
    document.getElementById("homepageLoader");


/*==================================================
INIT
==================================================*/

document.addEventListener(
    "DOMContentLoaded",
    async () => {

        setupHomepageAddToCart();

        await loadHomepageNote();

        await loadHomepage();

    }
);

function buildDefaultCartConfiguration() {
    return {
        color: null,
        size: null,
        options: {},
        optionValues: {},
        customOptionPrices: [],
        imageLinks: {}
    };
}

function getNormalizedColors(product) {
    const raw = Array.isArray(product?.variants?.colors)
        ? product.variants.colors
        : Array.isArray(product?.colors)
            ? product.colors
            : [];
    return raw
        .map((c) => {
            if (typeof c === "string") {
                const name = c.trim();
                return name ? { name, price: 0, hex: "" } : null;
            }
            if (c && typeof c === "object") {
                return {
                    ...c,
                    name: String(c.name || c.label || "").trim(),
                    price: Number(c.price || 0) || 0,
                    hex: String(c.hex || c.value || "").trim()
                };
            }
            return null;
        })
        .filter((c) => c && c.name);
}

function getNormalizedSizes(product) {
    const raw = Array.isArray(product?.variants?.sizes)
        ? product.variants.sizes
        : Array.isArray(product?.sizes)
            ? product.sizes
            : [];
    return raw
        .map((s) => {
            if (typeof s === "string") {
                const name = s.trim();
                return name ? { name, price: 0 } : null;
            }
            if (s && typeof s === "object") {
                return {
                    ...s,
                    name: String(s.name || s.label || "").trim(),
                    price: Number(s.price || 0) || 0
                };
            }
            return null;
        })
        .filter((s) => s && s.name);
}

function getNormalizedCustomOptions(product) {
    return Array.isArray(product?.customOptions)
        ? product.customOptions.filter((opt) => opt && typeof opt === "object")
        : [];
}

function normalizeDropdownChoice(choice) {
    if (choice && typeof choice === "object") {
        return {
            name: String(choice.name ?? choice.label ?? choice.value ?? "").trim(),
            price: Number(choice.price || 0) || 0
        };
    }
    return {
        name: String(choice ?? "").trim(),
        price: 0
    };
}

function productRequiresSelectionModal(product) {
    return (
        getNormalizedColors(product).length > 0 ||
        getNormalizedSizes(product).length > 0 ||
        getNormalizedCustomOptions(product).length > 0
    );
}

function computeModalUnitPrice(product, state) {
    const base = Number(product?.basePrice || 0) || 0;
    const sale = Number(product?.salePrice || 0) || 0;
    let total = sale > 0 && sale < base
        ? sale
        : (base > 0 ? base : Number(product?.price || product?.pricing?.price || 0) || 0);

    if (state?.color) {
        total += Number(state.color.price || 0) || 0;
    }
    if (state?.size) {
        total += Number(state.size.price || 0) || 0;
    }
    if (state?.options && typeof state.options === "object") {
        Object.values(state.options).forEach((extra) => {
            total += Number(extra || 0) || 0;
        });
    }
    return Math.max(0, total);
}

function validateModalSelections(product, state) {
    const errors = [];
    const colors = getNormalizedColors(product);
    const sizes = getNormalizedSizes(product);
    const customOptions = getNormalizedCustomOptions(product);

    if (colors.length > 0 && !state.color) {
        errors.push("Please select a color");
    }

    if (sizes.length > 0 && !state.size) {
        errors.push("Please select a size");
    }

    if (Object.values(state.uploading || {}).some(Boolean)) {
        errors.push("Please wait for image upload to finish");
    }

    customOptions.forEach((option, index) => {
        if (!option?.required) return;
        const label = option.label || "Required option";

        if (option.type === "text" || option.type === "dropdown") {
            if (!String(state.optionValues[index] || "").trim()) {
                errors.push(`Please fill ${label}`);
            }
        } else if (option.type === "checkbox") {
            if (!state.optionValues[index]) {
                errors.push(`Please select ${label}`);
            }
        } else if (option.type === "image") {
            if (!state.imageLinks[index]) {
                errors.push(`Please upload ${label}`);
            }
        }
    });

    return errors;
}

function completeCardAddSuccess(product, sourceButton) {
    try {
        if (typeof window.igTrackAddToCart === "function") {
            window.igTrackAddToCart(product);
        }
    } catch {}

    if (sourceButton) {
        const originalText = sourceButton.dataset.originalLabel || "ADD TO CART";
        sourceButton.dataset.originalLabel = originalText;
        sourceButton.classList.add("is-added");
        sourceButton.textContent = "ADDED TO CART ✓";

        window.setTimeout(() => {
            sourceButton.classList.remove("is-added");
            sourceButton.textContent = originalText;
        }, 1400);
    }

    if (typeof window.openCartSidebar === "function") {
        window.openCartSidebar();
    } else if (typeof window.openCart === "function") {
        window.openCart();
    }
}

let activeVariantModalClose = null;

function ensureHomepageVariantModal() {
    let overlay = document.getElementById("homeVariantModalOverlay");
    if (overlay) return overlay;

    overlay = document.createElement("div");
    overlay.id = "homeVariantModalOverlay";
    overlay.className = "home-variant-modal-overlay hidden";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "homeVariantModalTitle");

    overlay.innerHTML = `
        <div class="home-variant-modal-box">
            <div class="home-variant-modal-header">
                <div class="home-variant-modal-product">
                    <img id="homeVariantModalImg" class="home-variant-modal-thumb hidden" alt="">
                    <div class="home-variant-modal-meta">
                        <h3 id="homeVariantModalTitle">Customize Product</h3>
                        <div class="home-variant-modal-price-row">
                            <span id="homeVariantModalPrice" class="home-variant-modal-price">₹0</span>
                            <span id="homeVariantModalOldPrice" class="home-variant-modal-old-price hidden"></span>
                        </div>
                    </div>
                </div>
                <button type="button" id="homeVariantModalCloseBtn" class="home-variant-modal-close" aria-label="Close options">×</button>
            </div>

            <div id="homeVariantModalBody" class="home-variant-modal-body"></div>

            <div id="homeVariantModalErrors" class="home-variant-modal-errors hidden" role="alert"></div>

            <div class="home-variant-modal-footer">
                <a id="homeVariantModalLink" class="home-variant-modal-details-link" href="#">View Full Details</a>
                <button type="button" id="homeVariantModalSubmitBtn" class="home-variant-modal-submit">ADD TO CART</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    return overlay;
}

function openHomepageVariantModal(product, sourceButton) {
    if (typeof activeVariantModalClose === "function") {
        activeVariantModalClose();
    }

    const overlay = ensureHomepageVariantModal();
    const imgEl = document.getElementById("homeVariantModalImg");
    const titleEl = document.getElementById("homeVariantModalTitle");
    const priceEl = document.getElementById("homeVariantModalPrice");
    const oldPriceEl = document.getElementById("homeVariantModalOldPrice");
    const bodyEl = document.getElementById("homeVariantModalBody");
    const errorsEl = document.getElementById("homeVariantModalErrors");
    const closeBtn = document.getElementById("homeVariantModalCloseBtn");
    const detailsLink = document.getElementById("homeVariantModalLink");
    const submitBtn = document.getElementById("homeVariantModalSubmitBtn");

    const colors = getNormalizedColors(product);
    const sizes = getNormalizedSizes(product);
    const customOptions = getNormalizedCustomOptions(product);

    const state = {
        color: null,
        size: null,
        options: {},
        optionValues: {},
        imageLinks: {},
        uploading: {}
    };

    const productTitle = String(product?.name || product?.title || "Product");
    const imageSrc = getProductImage(product);

    if (imgEl) {
        if (imageSrc) {
            imgEl.src = imageSrc;
            imgEl.alt = productTitle;
            imgEl.classList.remove("hidden");
        } else {
            imgEl.removeAttribute("src");
            imgEl.classList.add("hidden");
        }
    }

    if (titleEl) {
        titleEl.textContent = productTitle;
    }

    if (detailsLink) {
        detailsLink.href = getProductLink(product);
    }

    const baseCompare = Number(product?.basePrice || product?.comparePrice || product?.mrp || 0) || 0;
    const baseSale = Number(product?.salePrice || 0) || 0;
    if (oldPriceEl) {
        if (baseCompare > 0 && baseSale > 0 && baseSale < baseCompare) {
            oldPriceEl.textContent = `₹${baseCompare}`;
            oldPriceEl.classList.remove("hidden");
        } else {
            oldPriceEl.textContent = "";
            oldPriceEl.classList.add("hidden");
        }
    }

    const refreshPriceAndErrors = () => {
        const unitPrice = computeModalUnitPrice(product, state);
        if (priceEl) {
            priceEl.textContent = `₹${unitPrice}`;
        }
        if (submitBtn) {
            const isUploading = Object.values(state.uploading).some(Boolean);
            submitBtn.disabled = isUploading;
            submitBtn.textContent = isUploading
                ? "UPLOADING IMAGE..."
                : `ADD TO CART — ₹${unitPrice}`;
        }
    };

    const renderErrors = (list) => {
        if (!errorsEl) return;
        if (!list || !list.length) {
            errorsEl.innerHTML = "";
            errorsEl.classList.add("hidden");
            return;
        }
        errorsEl.innerHTML = list.map((msg) => `<div>• ${escapeHtml(msg)}</div>`).join("");
        errorsEl.classList.remove("hidden");
    };

    let bodyHtml = "";

    if (colors.length > 0) {
        bodyHtml += `
            <div class="home-variant-group">
                <div class="home-variant-label">Color <span class="home-variant-req">*</span></div>
                <div class="home-variant-chips" data-group="color">
                    ${colors.map((c, idx) => `
                        <button type="button" class="home-variant-chip" data-color-index="${idx}">
                            ${c.hex ? `<span class="home-variant-swatch" style="background:${escapeAttribute(c.hex)}"></span>` : ""}
                            <span>${escapeHtml(c.name)}</span>
                            ${Number(c.price || 0) > 0 ? `<small>+₹${escapeHtml(String(c.price))}</small>` : ""}
                        </button>
                    `).join("")}
                </div>
            </div>
        `;
    }

    if (sizes.length > 0) {
        bodyHtml += `
            <div class="home-variant-group">
                <div class="home-variant-label">Size <span class="home-variant-req">*</span></div>
                <div class="home-variant-chips" data-group="size">
                    ${sizes.map((s, idx) => `
                        <button type="button" class="home-variant-chip" data-size-index="${idx}">
                            <span>${escapeHtml(s.name)}</span>
                            ${Number(s.price || 0) > 0 ? `<small>+₹${escapeHtml(String(s.price))}</small>` : ""}
                        </button>
                    `).join("")}
                </div>
            </div>
        `;
    }

    customOptions.forEach((option, index) => {
        const label = String(option.label || "Option");
        const reqBadge = option.required ? ' <span class="home-variant-req">*</span>' : "";
        const extraPrice = Number(option.price || 0) || 0;

        if (option.type === "text") {
            bodyHtml += `
                <div class="home-variant-group">
                    <label class="home-variant-label" for="homeOptText_${index}">
                        ${escapeHtml(label)}${reqBadge}
                        ${extraPrice > 0 ? `<small class="home-variant-extra">(+₹${escapeHtml(String(extraPrice))})</small>` : ""}
                    </label>
                    <input
                        id="homeOptText_${index}"
                        type="text"
                        class="home-variant-input"
                        data-opt-text="${index}"
                        placeholder="${escapeAttribute(label)}"
                    >
                </div>
            `;
        } else if (option.type === "checkbox") {
            bodyHtml += `
                <div class="home-variant-group">
                    <label class="home-variant-checkbox-row" for="homeOptCheck_${index}">
                        <input id="homeOptCheck_${index}" type="checkbox" data-opt-check="${index}">
                        <span>
                            ${escapeHtml(label)}${reqBadge}
                            ${extraPrice > 0 ? `<small class="home-variant-extra">(+₹${escapeHtml(String(extraPrice))})</small>` : ""}
                        </span>
                    </label>
                </div>
            `;
        } else if (option.type === "dropdown") {
            const choices = Array.isArray(option.choices)
                ? option.choices.map(normalizeDropdownChoice).filter((c) => c.name)
                : [];
            bodyHtml += `
                <div class="home-variant-group">
                    <label class="home-variant-label" for="homeOptSelect_${index}">${escapeHtml(label)}${reqBadge}</label>
                    <select id="homeOptSelect_${index}" class="home-variant-select" data-opt-select="${index}">
                        <option value="">Select ${escapeHtml(label)}</option>
                        ${choices.map((c) => `
                            <option value="${escapeAttribute(c.name)}">
                                ${escapeHtml(c.name)}${c.price > 0 ? ` (+₹${escapeHtml(String(c.price))})` : ""}
                            </option>
                        `).join("")}
                    </select>
                </div>
            `;
        } else if (option.type === "image") {
            bodyHtml += `
                <div class="home-variant-group">
                    <label class="home-variant-label" for="homeOptFile_${index}">
                        ${escapeHtml(label)}${reqBadge}
                        ${extraPrice > 0 ? `<small class="home-variant-extra">(+₹${escapeHtml(String(extraPrice))})</small>` : ""}
                    </label>
                    <input
                        id="homeOptFile_${index}"
                        type="file"
                        accept="image/*"
                        class="home-variant-file"
                        data-opt-file="${index}"
                    >
                    <div id="homeOptUploadStatus_${index}" class="home-variant-upload-status"></div>
                </div>
            `;
        }
    });

    if (bodyEl) {
        bodyEl.innerHTML = bodyHtml;
    }

    renderErrors([]);
    refreshPriceAndErrors();

    const closeModal = () => {
        overlay.classList.add("hidden");
        overlay.classList.remove("show");
        document.body.classList.remove("home-variant-modal-open");
        document.removeEventListener("keydown", onKeyDown);
        overlay.onclick = null;
        if (closeBtn) closeBtn.onclick = null;
        if (submitBtn) submitBtn.onclick = null;
        if (bodyEl) {
            bodyEl.onclick = null;
            bodyEl.oninput = null;
            bodyEl.onchange = null;
        }
        activeVariantModalClose = null;
    };

    const onKeyDown = (e) => {
        if (e.key === "Escape") {
            closeModal();
        }
    };

    activeVariantModalClose = closeModal;

    overlay.onclick = (e) => {
        if (e.target === overlay) {
            closeModal();
        }
    };

    if (closeBtn) {
        closeBtn.onclick = closeModal;
    }

    document.addEventListener("keydown", onKeyDown);

    if (bodyEl) {
        bodyEl.onclick = (e) => {
            const colorBtn = e.target.closest("[data-color-index]");
            if (colorBtn) {
                const idx = Number(colorBtn.dataset.colorIndex);
                state.color = colors[idx] || null;
                bodyEl.querySelectorAll("[data-color-index]").forEach((el) => el.classList.remove("active"));
                colorBtn.classList.add("active");
                renderErrors([]);
                refreshPriceAndErrors();
                return;
            }

            const sizeBtn = e.target.closest("[data-size-index]");
            if (sizeBtn) {
                const idx = Number(sizeBtn.dataset.sizeIndex);
                state.size = sizes[idx] || null;
                bodyEl.querySelectorAll("[data-size-index]").forEach((el) => el.classList.remove("active"));
                sizeBtn.classList.add("active");
                renderErrors([]);
                refreshPriceAndErrors();
            }
        };

        bodyEl.oninput = (e) => {
            const textInput = e.target.closest("[data-opt-text]");
            if (!textInput) return;
            const idx = Number(textInput.dataset.optText);
            const val = String(textInput.value || "").trim();
            const option = customOptions[idx];
            if (!val) {
                delete state.options[idx];
                delete state.optionValues[idx];
            } else {
                state.options[idx] = Number(option?.price || 0) || 0;
                state.optionValues[idx] = val;
            }
            renderErrors([]);
            refreshPriceAndErrors();
        };

        bodyEl.onchange = async (e) => {
            const checkInput = e.target.closest("[data-opt-check]");
            if (checkInput) {
                const idx = Number(checkInput.dataset.optCheck);
                const option = customOptions[idx];
                if (checkInput.checked) {
                    state.options[idx] = Number(option?.price || 0) || 0;
                    state.optionValues[idx] = "Yes";
                } else {
                    delete state.options[idx];
                    delete state.optionValues[idx];
                }
                renderErrors([]);
                refreshPriceAndErrors();
                return;
            }

            const selectInput = e.target.closest("[data-opt-select]");
            if (selectInput) {
                const idx = Number(selectInput.dataset.optSelect);
                const option = customOptions[idx];
                const selectedVal = String(selectInput.value || "").trim();
                const choices = Array.isArray(option?.choices)
                    ? option.choices.map(normalizeDropdownChoice)
                    : [];
                const choice = choices.find((c) => c.name === selectedVal);
                if (!selectedVal || !choice) {
                    delete state.options[idx];
                    delete state.optionValues[idx];
                } else {
                    state.options[idx] = Number(choice.price || 0) || 0;
                    state.optionValues[idx] = choice.name;
                }
                renderErrors([]);
                refreshPriceAndErrors();
                return;
            }

            const fileInput = e.target.closest("[data-opt-file]");
            if (fileInput) {
                const idx = Number(fileInput.dataset.optFile);
                const file = fileInput.files && fileInput.files[0];
                const statusEl = document.getElementById(`homeOptUploadStatus_${idx}`);
                if (!file) return;

                if (file.size > 15 * 1024 * 1024) {
                    if (statusEl) {
                        statusEl.innerHTML = '<span class="is-error">File size must be under 15 MB.</span>';
                    }
                    fileInput.value = "";
                    return;
                }

                const option = customOptions[idx];
                const safeFileName = String(file.name || "image").replace(/[^a-zA-Z0-9._-]/g, "_");
                state.uploading[idx] = true;
                if (statusEl) {
                    statusEl.innerHTML = `<span class="is-uploading">Uploading ${escapeHtml(file.name)}...</span>`;
                }
                refreshPriceAndErrors();

                try {
                    const storageRef = ref(storage, `custom-images/${Date.now()}-${safeFileName}`);
                    await uploadBytes(storageRef, file);
                    const url = await getDownloadURL(storageRef);

                    state.options[idx] = Number(option?.price || 0) || 0;
                    state.optionValues[idx] = file.name;
                    state.imageLinks[idx] = url;
                    delete state.uploading[idx];

                    if (statusEl) {
                        statusEl.innerHTML = `<span class="is-success">✓ Uploaded: ${escapeHtml(file.name)}</span>`;
                    }
                    renderErrors([]);
                } catch (err) {
                    console.error("Homepage modal image upload failed:", err);
                    delete state.uploading[idx];
                    delete state.imageLinks[idx];
                    delete state.options[idx];
                    delete state.optionValues[idx];
                    if (statusEl) {
                        statusEl.innerHTML = '<span class="is-error">Upload failed. Please try again.</span>';
                    }
                } finally {
                    refreshPriceAndErrors();
                }
            }
        };
    }

    if (submitBtn) {
        submitBtn.onclick = async () => {
            const errors = validateModalSelections(product, state);
            if (errors.length > 0) {
                renderErrors(errors);
                return;
            }

            const auth = await requireCustomerLogin({
                subtitle: "Please sign in to add items to your cart."
            });
            if (!auth.allowed) {
                return;
            }

            const configuration = {
                color: state.color || null,
                size: state.size || null,
                options: state.options || {},
                optionValues: state.optionValues || {},
                customOptionPrices: Object.values(state.options || {}),
                imageLinks: state.imageLinks || {}
            };

            const added = addToCart(product, configuration, 1);
            if (added) {
                closeModal();
                completeCardAddSuccess(product, sourceButton);
            }
        };
    }

    overlay.classList.remove("hidden");
    overlay.classList.add("show");
    document.body.classList.add("home-variant-modal-open");
}

function setupHomepageAddToCart() {
    if (!homepage || homepage.dataset.cartHandlerBound === "true") return;
    homepage.dataset.cartHandlerBound = "true";

    homepage.addEventListener("click", async (event) => {
        const btn = event.target.closest(".product-add-cart-btn");
        if (!btn) return;

        event.preventDefault();
        event.stopPropagation();

        if (btn.disabled) return;

        const productId = btn.dataset.productId || "";
        const product = homepageProductLookup.get(productId);
        if (!product) return;

        if (productRequiresSelectionModal(product)) {
            openHomepageVariantModal(product, btn);
            return;
        }

        const auth = await requireCustomerLogin({
            subtitle: "Please sign in to add items to your cart."
        });
        if (!auth.allowed) {
            return;
        }

        const config = buildDefaultCartConfiguration();
        const added = addToCart(product, config, 1);

        if (added) {
            completeCardAddSuccess(product, btn);
        }
    });
}



/* =========================================
   LOAD HOMEPAGE NOTE
========================================= */

async function loadHomepageNote() {

    const bar =
        document.getElementById(
            "homepageNoteBar"
        );

    const track =
        document.getElementById(
            "homepageNoteTrack"
        );


    if (
        !bar ||
        !track
    ) {

        console.warn(
            "Homepage note elements not found."
        );

        return;

    }


    try {

        const settingsRef =
            doc(
                db,
                "settings",
                "general"
            );


        const snapshot =
            await getDoc(
                settingsRef
            );


        if (
            !snapshot.exists()
        ) {

            bar.style.display =
                "none";

            return;

        }


        const settings =
            snapshot.data();


        const note =
            String(
                settings.homepageNote ||
                ""
            ).trim();


        /*
           No note configured
        */

        if (!note) {

            bar.style.display =
                "none";

            return;

        }


        /*
           Show note
        */

        track.textContent =
            note;


        bar.style.display =
            "flex";


        console.log(
            "Homepage note loaded:",
            note
        );

    }

    catch (error) {

        console.error(
            "Homepage note loading error:",
            error
        );


        bar.style.display =
            "none";

    }

}

/*==================================================
LOAD HOMEPAGE
==================================================*/

async function loadHomepage(){

    try{

        showLoader();

        const snapshot =
            await getDocs(
                collection(
                    db,
                    "homepageSections"
                )
            );


        let sections =
            snapshot.docs.map(
                docSnap => ({

                    id:
                        docSnap.id,

                    ...docSnap.data()

                })
            );


        /*==================================================
        ONLY PUBLISHED
        ==================================================*/

        sections =
            sections.filter(
                section =>
                    section.published !== false
            );


        /*==================================================
        SORT
        ==================================================*/

        sections.sort(
            (a,b) =>
                Number(a.order || 0) -
                Number(b.order || 0)
        );


        /*==================================================
        CLEAR HOMEPAGE
        ==================================================*/

        homepage.innerHTML = "";


        /*==================================================
        EMPTY HOMEPAGE
        ==================================================*/

        if(!sections.length){

            homepage.innerHTML = `

                <div class="homepage-empty">

                    <h2>
                        Homepage
                    </h2>

                    <p>
                        No sections have been published yet.
                    </p>

                </div>

            `;

            hideLoader();

            return;
        }


        /*==================================================
        RENDER SECTIONS
        ==================================================*/

        for(
            const section of sections
        ){

            await renderSection(
                homepage,
                section
            );

        }


        hideLoader();

    }

    catch(error){

        console.error(
            "Homepage loading error:",
            error
        );


        homepage.innerHTML = `

            <div class="homepage-error">

                <h2>
                    Unable to load homepage
                </h2>

                <p>
                    Please try again later.
                </p>

            </div>

        `;


        hideLoader();

    }

}


/*==================================================
SECTION ROUTER
==================================================*/

async function renderSection(
    parent,
    section
){

    const wrapper =
        document.createElement(
            "section"
        );


    wrapper.className =
        "home-section";


    wrapper.classList.add(
        `home-section-${section.type}`
    );


    wrapper.dataset.sectionId =
        section.id;


    /*==================================================
    BACKGROUND COLOR
    ==================================================*/

    applyAdaptiveSectionBackground(
        wrapper,
        section.backgroundColor
    );


    /*==================================================
    SECTION TYPE
    ==================================================*/

    switch(
        section.type
    ){

        /*==============================================
        HEADING
        ==============================================*/

        case "heading":

            renderHeading(
                wrapper,
                section
            );

            break;


        /*==============================================
        BANNER
        ==============================================*/

        case "banner":

            renderBanner(
                wrapper,
                section
            );

            break;


        /*==============================================
        PRODUCT CAROUSEL
        ==============================================*/

        case "productCarousel":

            await renderProductCarousel(
                wrapper,
                section
            );

            break;


        /*==============================================
        IMAGE CAROUSEL
        ==============================================*/

        case "imageCarousel":

            renderImageCarousel(
                wrapper,
                section
            );

            break;


        /*==============================================
        YOUTUBE CAROUSEL
        ==============================================*/

        case "youtubeCarousel":

            await renderYoutubeCarousel(
                wrapper,
                section
            );

            break;


        /*==============================================
        REVIEW CAROUSEL
        ==============================================*/

        case "reviewCarousel":

            await renderReviewCarousel(
                wrapper,
                section
            );

            break;


        /*==============================================
        SPACER
        ==============================================*/

        case "spacer":

            renderSpacer(
                wrapper,
                section
            );

            break;


        /*==============================================
        UNKNOWN
        ==============================================*/

        default:

            console.warn(
                "Unknown homepage section:",
                section.type
            );

            return;

    }


    parent.appendChild(
        wrapper
    );

}


/*==================================================
REUSABLE SECTION HEADING
==================================================*/

function renderSectionHeading(
    section,
    className = "carousel-heading"
){

    const hasTitle =
        Boolean(
            section.title
        );


    const hasSubtitle =
        Boolean(
            section.subtitle
        );


    if(
        !hasTitle &&
        !hasSubtitle
    ){

        return "";

    }


    const titleColorStyle =
        buildAdaptiveColorStyle(section.titleColor);

    const subtitleColorStyle =
        buildAdaptiveColorStyle(section.subtitleColor);


    return `

        <div class="${className}">

            <div>

                ${
                    hasTitle
                    ?
                    `
                    <h2${titleColorStyle}>

                        ${escapeHtml(
                            section.title
                        )}

                    </h2>
                    `
                    :
                    ""
                }


                ${
                    hasSubtitle
                    ?
                    `
                    <p${subtitleColorStyle}>

                        ${escapeHtml(
                            section.subtitle
                        )}

                    </p>
                    `
                    :
                    ""
                }

            </div>

        </div>

    `;

}


function isLegacyDarkDefaultBg(color){

    const normalized = String(color || "")
        .trim()
        .toLowerCase();

    if(!normalized){
        return false;
    }

    const darkDefaultBgs = new Set([
        "#000",
        "#000000",
        "black",
        "#08080b",
        "#0b0b0d",
        "#0b0b0f",
        "#0d0d11",
        "#0f0f13",
        "#0f0f14",
        "#111",
        "#111111",
        "#121216",
        "#141418",
        "#15151a",
        "#16161b",
        "#17171d",
        "#18181d",
        "#18181f",
        "#1a1a1f",
        "#1d1d24",
        "#202027"
    ]);

    return darkDefaultBgs.has(normalized);

}


function applyAdaptiveSectionBackground(
    element,
    rawColor,
    useBackgroundShorthand = false
){

    const raw = String(rawColor || "").trim();

    if(!raw){
        return;
    }

    const normalized = raw.toLowerCase();

    if(
        normalized === "default" ||
        normalized === "transparent" ||
        normalized === "none"
    ){
        return;
    }

    if(isLegacyDarkDefaultBg(normalized)){

        element.dataset.legacyDefaultBg = "true";

        element.style.setProperty(
            "--section-custom-bg",
            raw
        );

        return;

    }

    if(useBackgroundShorthand){
        element.style.background = raw;
    } else {
        element.style.backgroundColor = raw;
    }

}


function buildAdaptiveColorStyle(color){

    const raw = String(color || "").trim();

    if(!raw){
        return "";
    }

    const normalized = raw.toLowerCase();

    if(normalized === "default"){
        return "";
    }

    const defaultLightNeutrals = new Set([
        "#fff",
        "#ffffff",
        "white",
        "#aaa",
        "#aaaaaa",
        "#a5a5ae",
        "#bbb",
        "#bbbbbb",
        "#ccc",
        "#cccccc",
        "#ddd",
        "#dddddd",
        "#eee",
        "#eeeeee",
        "#f5f5f7"
    ]);

    if(defaultLightNeutrals.has(normalized)){
        return "";
    }

    const defaultDarkNeutrals = new Set([
        "#000",
        "#000000",
        "black",
        "#111",
        "#111111",
        "#111827",
        "#1f2937",
        "#374151",
        "#4b5563",
        "#525866"
    ]);

    if(defaultDarkNeutrals.has(normalized)){
        return ` class="adaptive-dark-text" style="--adaptive-text-color:${escapeAttribute(raw)};"`;
    }

    return ` style="color:${escapeAttribute(raw)};"`;

}


/*==================================================
HEADING
==================================================*/

function renderHeading(
    container,
    section
){

    const titleColorStyle =
        buildAdaptiveColorStyle(section.titleColor);

    const subtitleColorStyle =
        buildAdaptiveColorStyle(section.subtitleColor);

    container.innerHTML = `

        <div class="home-container">

            <div class="heading-section">

                ${
                    section.badge
                    ?
                    `
                    <div class="heading-badge">

                        ${escapeHtml(
                            section.badge
                        )}

                    </div>
                    `
                    :
                    ""
                }


                ${
                    section.title
                    ?
                    `
                    <h2${titleColorStyle}>

                        ${escapeHtml(
                            section.title
                        )}

                    </h2>
                    `
                    :
                    ""
                }


                ${
                    section.subtitle
                    ?
                    `
                    <p${subtitleColorStyle}>

                        ${escapeHtml(
                            section.subtitle
                        )}

                    </p>
                    `
                    :
                    ""
                }

            </div>

        </div>

    `;

}


/*==================================================
BANNER
==================================================*/

function renderBanner(
    container,
    section
){

    const slides =
        Array.isArray(
            section.slides
        )
        ?
        section.slides
        :
        [];


    if(
        !slides.length
    ){

        container.remove();

        return;

    }


    container.innerHTML = `

        <div class="home-container banner-container">

            <div class="home-banner">

                <div class="banner-track">

                    ${
                        slides.map(
                            (
                                slide,
                                index
                            ) => {

                                const titleColor =
                                    section.titleColor ||
                                    slide.titleColor ||
                                    "#ffffff";


                                const subtitleColor =
                                    section.subtitleColor ||
                                    slide.subtitleColor ||
                                    "#ffffff";


                                const slideContent =
                                    slide.title ||
                                    slide.subtitle ||
                                    slide.buttonText;


                                const bannerImage =
                                    slide.image
                                    ?
                                    `
                                    <img
                                        src="${escapeAttribute(
                                            slide.image
                                        )}"
                                        alt="${escapeAttribute(
                                            slide.title ||
                                            slide.subtitle ||
                                            "Featured Banner"
                                        )}"
                                        title="${escapeAttribute(
                                            slide.title ||
                                            slide.subtitle ||
                                            "Featured Banner"
                                        )}"
                                    >
                                    `
                                    :
                                    `
                                    <div class="banner-no-image">

                                        Banner

                                    </div>
                                    `;


                                const content =
                                    slideContent
                                    ?
                                    `
                                    <div
                                        class="
                                            banner-content
                                            banner-content-${
                                                slide.buttonPosition ||
                                                "center"
                                            }
                                        "
                                    >

                                        ${
                                            slide.title
                                            ?
                                            `
                                            <h2
                                                style="
                                                    color:${escapeAttribute(
                                                        titleColor
                                                    )};
                                                "
                                            >

                                                ${escapeHtml(
                                                    slide.title
                                                )}

                                            </h2>
                                            `
                                            :
                                            ""
                                        }


                                        ${
                                            slide.subtitle
                                            ?
                                            `
                                            <p
                                                style="
                                                    color:${escapeAttribute(
                                                        subtitleColor
                                                    )};
                                                "
                                            >

                                                ${escapeHtml(
                                                    slide.subtitle
                                                )}

                                            </p>
                                            `
                                            :
                                            ""
                                        }


                                        ${
                                            slide.buttonText
                                            ?
                                            `
                                            <a
                                                class="banner-button"
                                                href="${escapeAttribute(
                                                    slide.buttonLink ||
                                                    "#"
                                                )}"
                                            >

                                                ${escapeHtml(
                                                    slide.buttonText
                                                )}

                                            </a>
                                            `
                                            :
                                            ""
                                        }

                                    </div>
                                    `
                                    :
                                    "";


                                /*==================================
                                COMPLETE BANNER LINK
                                ==================================*/

                                if(
                                    slide.bannerLink
                                ){

                                    return `

                                        <div
                                            class="
                                                banner-slide
                                                ${
                                                    index === 0
                                                    ?
                                                    "active"
                                                    :
                                                    ""
                                                }
                                            "
                                            data-index="${index}"
                                        >

                                            <a
                                                class="banner-main-link"
                                                href="${escapeAttribute(
                                                    slide.bannerLink
                                                )}"
                                            >

                                                ${bannerImage}

                                                ${content}

                                            </a>

                                        </div>

                                    `;

                                }


                                /*==================================
                                NORMAL BANNER
                                ==================================*/

                                return `

                                    <div
                                        class="
                                            banner-slide
                                            ${
                                                index === 0
                                                ?
                                                "active"
                                                :
                                                ""
                                            }
                                        "
                                        data-index="${index}"
                                    >

                                        ${bannerImage}

                                        ${content}

                                    </div>

                                `;

                            }
                        ).join("")
                    }

                </div>


                ${
                    slides.length > 1
                    ?
                    `

                    <button
                        class="banner-prev"
                        type="button"
                        aria-label="Previous banner"
                    >

                        ‹

                    </button>


                    <button
                        class="banner-next"
                        type="button"
                        aria-label="Next banner"
                    >

                        ›

                    </button>


                    <div class="banner-dots">

                        ${
                            slides.map(
                                (
                                    _,
                                    index
                                ) => `

                                <button
                                    class="
                                        banner-dot
                                        ${
                                            index === 0
                                            ?
                                            "active"
                                            :
                                            ""
                                        }
                                    "
                                    data-index="${index}"
                                    type="button"
                                ></button>

                            `
                            ).join("")
                        }

                    </div>

                    `
                    :
                    ""
                }

            </div>

        </div>

    `;


    initBannerSlider(
        container,
        section
    );

}


/*==================================================
BANNER SLIDER
==================================================*/

function initBannerSlider(
    container,
    section
){

    const slides =
        container.querySelectorAll(
            ".banner-slide"
        );


    if(
        slides.length <= 1
    ){

        return;

    }


    const dots =
        container.querySelectorAll(
            ".banner-dot"
        );


    let current =
        0;


    let timer =
        null;


    /*==================================================
    SHOW SLIDE
    ==================================================*/

    function showSlide(
        index
    ){

        current =
            (
                index +
                slides.length
            )
            %
            slides.length;


        slides.forEach(
            (
                slide,
                i
            ) => {

                slide.classList.toggle(
                    "active",
                    i === current
                );

            }
        );


        dots.forEach(
            (
                dot,
                i
            ) => {

                dot.classList.toggle(
                    "active",
                    i === current
                );

            }
        );

    }


    /*==================================================
    START
    ==================================================*/

    function start(){

        if(
            section.autoPlay === false
        ){

            return;

        }


        const interval =
            Number(
                section.interval ||
                5000
            );


        timer =
            setInterval(
                () => {

                    showSlide(
                        current + 1
                    );

                },
                interval
            );

    }


    /*==================================================
    STOP
    ==================================================*/

    function stop(){

        if(
            timer
        ){

            clearInterval(
                timer
            );


            timer =
                null;

        }

    }


    /*==================================================
    NEXT
    ==================================================*/

    container
        .querySelector(
            ".banner-next"
        )
        ?.addEventListener(
            "click",
            () => {

                stop();


                showSlide(
                    current + 1
                );


                start();

            }
        );


    /*==================================================
    PREVIOUS
    ==================================================*/

    container
        .querySelector(
            ".banner-prev"
        )
        ?.addEventListener(
            "click",
            () => {

                stop();


                showSlide(
                    current - 1
                );


                start();

            }
        );


    /*==================================================
    DOTS
    ==================================================*/

    dots.forEach(
        dot => {

            dot.addEventListener(
                "click",
                () => {

                    stop();


                    showSlide(
                        Number(
                            dot.dataset.index
                        )
                    );


                    start();

                }
            );

        }
    );


    start();

}


/*==================================================
PRODUCT CAROUSEL
==================================================*/

async function renderProductCarousel(
    container,
    section
){

    const snapshot =
        await getDocs(
            collection(
                db,
                "products"
            )
        );


    let products =
        snapshot.docs.map(
            docSnap => ({

                id:
                    docSnap.id,

                ...docSnap.data()

            })
        );


    /*==================================================
    CATEGORY FILTER
    ==================================================*/

    if(
        section.categoryId
    ){

        products =
            products.filter(
                product => {

                    if(
                        section.categoryType ===
                        "main"
                    ){

                        return (

                            product.categoryId ===
                            section.categoryId

                        )
                        ||
                        (

                            product.category?.id ===
                            section.categoryId

                        );

                    }


                    if(
                        section.categoryType ===
                        "sub"
                    ){

                        return (

                            product.subCategoryId ===
                            section.categoryId

                        )
                        ||
                        (

                            product.subcategoryId ===
                            section.categoryId

                        )
                        ||
                        (

                            product.subCategory?.id ===
                            section.categoryId

                        );

                    }


                    return (

                        product.categoryId ===
                        section.categoryId

                    );

                }
            );

    }


    /*==================================================
    TAG FILTER
    ==================================================*/

    if(
        Array.isArray(
            section.tags
        )
        &&
        section.tags.length
    ){

        products =
            products.filter(
                product => {

                    const tags =
                        getProductTags(
                            product
                        );


                    return section.tags.some(
                        selectedTag =>
                            tags.includes(
                                String(
                                    selectedTag
                                ).toLowerCase()
                            )
                    );

                }
            );

    }


    /*==================================================
    SPECIFIC PRODUCTS
    ==================================================*/

    if(
        Array.isArray(
            section.productIds
        )
        &&
        section.productIds.length
    ){

        const ids =
            new Set(
                section.productIds
            );


        products =
            products.filter(
                product =>
                    ids.has(
                        product.id
                    )
            );

    }


    /*==================================================
    LATEST
    ==================================================*/

    if(
        section.filterType ===
        "latest"
    ){

        products.sort(
            (
                a,
                b
            ) =>
                getTimestamp(
                    b.createdAt
                )
                -
                getTimestamp(
                    a.createdAt
                )
        );

    }


    /*==================================================
    RANDOM
    ==================================================*/

    if(
        section.filterType ===
        "random"
    ){

        products.sort(
            () =>
                Math.random() -
                0.5
        );

    }


    /*==================================================
    LIMIT
    ==================================================*/

    const limit =
        Number(
            section.limit ||
            10
        );


    products =
        products.slice(
            0,
            limit
        );


    /*==================================================
    HTML
    ==================================================*/

    container.innerHTML = `

        <div class="home-container">

            ${renderSectionHeading(
                section
            )}


            ${
                products.length
                ?
                `

                <div class="carousel-stage">

                    ${renderCarouselArrows("products")}

                    <div class="product-carousel">

                        ${
                            products.map(
                                product =>
                                    createProductCard(
                                        product
                                    )
                            ).join("")
                        }

                    </div>

                </div>


                <div class="carousel-dots product-dots">

                    ${
                        products.map(
                            (
                                _,
                                index
                            ) => `

                            <span
                                class="${
                                    index === 0
                                    ?
                                    "active"
                                    :
                                    ""
                                }"
                            ></span>

                        `
                        ).join("")
                    }

                </div>

                `
                :
                `

                <div class="carousel-empty">

                    No products found.

                </div>

                `
            }

        </div>

    `;


    initHorizontalCarousel(
        container,
        ".product-carousel"
    );

}


/*==================================================
PRODUCT CARD
==================================================*/

function createProductCard(
    product
){

    const image =
        getProductImage(
            product
        );


    const name =
        product.name ||
        product.title ||
        "Product";


    /*==================================================
    SALE PRICE
    ==================================================*/

    const salePrice =
        product.salePrice ??
        product.price ??
        product.pricing?.salePrice ??
        product.pricing?.price ??
        "";


    /*==================================================
    BASE PRICE
    ==================================================*/

    const basePrice =
        product.basePrice ??
        product.originalPrice ??
        product.mrp ??
        product.pricing?.basePrice ??
        product.pricing?.mrp ??
        "";


    /*==================================================
    DISCOUNT
    ==================================================*/

    let discount =
        "";


    if(
        basePrice !== "" &&
        salePrice !== "" &&
        Number(basePrice) >
        Number(salePrice)
    ){

        discount =
            Math.round(
                (
                    (
                        Number(basePrice) -
                        Number(salePrice)
                    )
                    /
                    Number(basePrice)
                )
                *
                100
            );

    }


    /*==================================================
    BESTSELLER
    ==================================================*/

    const bestseller =
        product.bestseller === true ||
        product.isBestseller === true ||
        product.bestSeller === true;


    if (product && product.id) {
        homepageProductLookup.set(String(product.id), product);
    }

    const isOutOfStock =
        product?.inStock === false ||
        product?.stockStatus === false ||
        product?.stockStatus === "false";


    return `

        <a
            class="product-card"
            href="${getProductLink(
                product
            )}"
        >

            <div class="product-image">

                ${
                    image
                    ?
                    `

                    <img
                        src="${escapeAttribute(
                            image
                        )}"
                        alt="${escapeAttribute(
                            buildProductImageAlt(product, product.categoryName || product.category || "", 0)
                        )}"
                        title="${escapeAttribute(
                            name
                        )}"
                        loading="lazy"
                    >

                    `
                    :
                    `

                    <div class="product-image-empty">

                        No Image

                    </div>

                    `
                }


                ${
                    discount
                    ?
                    `

                    <div class="product-discount">

                        -${discount}%

                    </div>

                    `
                    :
                    ""
                }


                ${
                    bestseller
                    ?
                    `

                    <div class="product-bestseller">

                        🔥 Bestseller

                    </div>

                    `
                    :
                    ""
                }


                <button
                    class="product-wishlist ${isWishlisted(product.id) ? "active" : ""}"
                    type="button"
                    data-wishlist-product-id="${escapeAttribute(product.id)}"
                    aria-pressed="${isWishlisted(product.id) ? "true" : "false"}"
                    aria-label="${isWishlisted(product.id) ? "Remove from wishlist" : "Add to wishlist"}"
                    onclick="
                        event.preventDefault();
                        event.stopPropagation();
                        window.toggleShopcomWishlist && window.toggleShopcomWishlist(this.dataset.wishlistProductId);
                    "
                >

                    ${isWishlisted(product.id) ? "♥" : "♡"}

                </button>

            </div>


            <div class="product-info">

                <h3>

                    ${escapeHtml(
                        name
                    )}

                </h3>


                ${
                    salePrice !== "" ||
                    basePrice !== ""
                    ?
                    `

                    <div class="product-prices">

                        ${
                            salePrice !== ""
                            ?
                            `

                            <span
                                class="
                                    product-sale-price
                                "
                            >

                                ₹${escapeHtml(
                                    String(
                                        salePrice
                                    )
                                )}

                            </span>

                            `
                            :
                            ""
                        }


                        ${
                            basePrice !== "" &&
                            Number(basePrice) >
                            Number(salePrice)
                            ?
                            `

                            <span
                                class="
                                    product-old-price
                                "
                            >

                                ₹${escapeHtml(
                                    String(
                                        basePrice
                                    )
                                )}

                            </span>

                            `
                            :
                            ""
                        }

                    </div>

                    `
                    :
                    ""
                }


                <button
                    type="button"
                    class="product-button product-add-cart-btn${isOutOfStock ? " is-out-of-stock" : ""}"
                    data-product-id="${escapeAttribute(String(product.id || ""))}"
                    aria-label="${isOutOfStock ? "Out of stock" : `Add ${escapeAttribute(name)} to cart`}"
                    ${isOutOfStock ? "disabled" : ""}
                >

                    ${isOutOfStock ? "OUT OF STOCK" : "ADD TO CART"}

                </button>

            </div>

        </a>

    `;

}


/*==================================================
PRODUCT IMAGE
==================================================*/

function getProductImage(
    product
){

    if(
        Array.isArray(
            product.images
        )
        &&
        product.images.length
    ){

        const first =
            product.images[0];


        if(
            typeof first ===
            "string"
        ){

            return first;

        }


        return (
            first?.url ||
            first?.src ||
            ""
        );

    }


    return (
        product.image ||
        product.imageUrl ||
        product.thumbnail ||
        ""
    );

}


/*==================================================
PRODUCT PRICE
==================================================*/

function getProductPrice(
    product
){

    if(
        product.price !== undefined &&
        product.price !== null
    ){

        return product.price;

    }


    if(
        product.basePrice !== undefined &&
        product.basePrice !== null
    ){

        return product.basePrice;

    }


    if(
        product.pricing?.price !== undefined
    ){

        return product.pricing.price;

    }


    return "";

}


/*==================================================
PRODUCT OLD PRICE
==================================================*/

function getProductOldPrice(
    product
){

    return (
        product.comparePrice ??
        product.mrp ??
        product.originalPrice ??
        ""
    );

}


/*==================================================
PRODUCT LINK
==================================================*/

function getProductLink(
    product
){

    if(
        product.link
    ){

        return product.link;

    }


    return buildProductUrl(product);

}


/*==================================================
PRODUCT TAGS
==================================================*/

function getProductTags(
    product
){

    let tags =
        [];


    if(
        Array.isArray(
            product.tags
        )
    ){

        tags.push(
            ...product.tags
        );

    }


    if(
        product.tag
    ){

        if(
            Array.isArray(
                product.tag
            )
        ){

            tags.push(
                ...product.tag
            );

        }
        else{

            tags.push(
                product.tag
            );

        }

    }


    return tags.map(
        tag => {

            if(
                typeof tag ===
                "object"
            ){

                return String(
                    tag.slug ||
                    tag.name ||
                    ""
                ).toLowerCase();

            }


            return String(
                tag
            ).toLowerCase();

        }
    );

}


/*==================================================
IMAGE CAROUSEL
==================================================*/

function renderImageCarousel(
    container,
    section
){

    const images =
        Array.isArray(
            section.images
        )
        ?
        section.images
        :
        [];


    if(
        !images.length
    ){

        container.remove();

        return;

    }


    const allowedShapes = [
        "square",
        "round",
        "rect-9-16",
        "rect-16-9"
    ];

    const imageShape =
        allowedShapes.includes(section.imageShape)
            ? section.imageShape
            : "square";

    container.innerHTML = `

        <div class="home-container">

            ${renderSectionHeading(
                section
            )}


            <div class="carousel-stage">

                ${renderCarouselArrows("images")}

                <div class="image-carousel image-shape-${escapeAttribute(imageShape)}">

                    ${
                        images.map(
                            image => {

                                const html = `

                                    <div class="image-box">

                                        <img
                                            src="${escapeAttribute(
                                                image.src ||
                                                ""
                                            )}"
                                            alt="${escapeAttribute(
                                                image.title ||
                                                section?.title ||
                                                "Store Showcase"
                                            )}"
                                            title="${escapeAttribute(
                                                image.title ||
                                                section?.title ||
                                                "Store Showcase"
                                            )}"
                                            loading="lazy"
                                        >

                                    </div>


                                    ${
                                        image.title
                                        ?
                                        `

                                        <div
                                            class="
                                                image-carousel-title
                                            "
                                        >

                                            ${escapeHtml(
                                                image.title
                                            )}

                                        </div>

                                        `
                                        :
                                        ""
                                    }

                                `;


                                if(
                                    image.link
                                ){

                                    return `

                                        <a
                                            class="
                                                image-carousel-item
                                            "
                                            href="${escapeAttribute(
                                                image.link
                                            )}"
                                        >

                                            ${html}

                                        </a>

                                    `;

                                }


                                return `

                                    <div
                                        class="
                                            image-carousel-item
                                        "
                                    >

                                        ${html}

                                    </div>

                                `;

                            }
                        ).join("")
                    }

                </div>

            </div>


            <div class="carousel-dots">

                ${
                    images.map(
                        (
                            _,
                            index
                        ) => `

                        <span
                            class="${
                                index === 0
                                ?
                                "active"
                                :
                                ""
                            }"
                        ></span>

                    `
                    ).join("")
                }

            </div>

        </div>

    `;


    initHorizontalCarousel(
        container,
        ".image-carousel"
    );

}


/*==================================================
REVIEW CAROUSEL

IMPORTANT:
This is the homepage REVIEW DISPLAY.

customer-review.js is NOT imported here
because customer-review.js is the REVIEW FORM.

PUBLIC USERS CAN ONLY LOAD:

approved == true
published == true
==================================================*/

async function renderReviewCarousel(
    container,
    section
){

    try{

        /*==================================================
        PUBLIC REVIEWS QUERY

        IMPORTANT:

        Do NOT load the complete reviews collection.

        Firestore rules allow public reading only when:

        approved == true
        published == true

        Therefore the query MUST contain these
        two conditions.
        ==================================================*/

        const reviewsQuery =
            query(

                collection(
                    db,
                    "reviews"
                ),

                where(
                    "approved",
                    "==",
                    true
                ),

                where(
                    "published",
                    "==",
                    true
                )

            );


        /*==================================================
        LOAD PUBLIC REVIEWS
        ==================================================*/

        const snapshot =
            await getDocs(
                reviewsQuery
            );


        let reviews =
            snapshot.docs.map(
                docSnap => ({

                    id:
                        docSnap.id,

                    ...docSnap.data()

                })
            );


        /*==================================================
        EXTRA FRONTEND SAFETY

        Firestore already filtered these.

        This additionally prevents a rejected review
        from being displayed if your data contains:

        rejected: true
        ==================================================*/

        reviews =
            reviews.filter(
                review =>

                    review.approved === true
                    &&
                    review.published === true
                    &&
                    review.rejected !== true

            );


        /*==================================================
        NEWEST FIRST
        ==================================================*/

        reviews.sort(
            (
                a,
                b
            ) =>

                getTimestamp(
                    b.createdAt
                )
                -
                getTimestamp(
                    a.createdAt
                )
        );


        /*==================================================
        LIMIT
        ==================================================*/

        const limit =
            Number(
                section.limit ||
                10
            );


        reviews =
            reviews.slice(
                0,
                limit
            );


        console.log(
            "Public homepage reviews:",
            reviews
        );


        /*==================================================
        NO REVIEWS
        ==================================================*/

        if(
            !reviews.length
        ){

            container.remove();

            return;

        }


        /*==================================================
        HYDRATE LINKED PRODUCTS FOR REVIEWS
        ==================================================*/

        const productsById = new Map();
        const productsByName = new Map();

        try{
            const prodSnap = await getDocs(
                collection(db, "products")
            );
            prodSnap.forEach(docSnap => {
                const p = docSnap.data() || {};
                const pName = p.name || p.title || p.productName || "";
                let pImage = "";
                if(Array.isArray(p.images) && p.images.length){
                    const first = p.images[0];
                    pImage = typeof first === "string" ? first : (first?.url || first?.src || "");
                } else {
                    pImage = p.image || p.imageUrl || p.thumbnail || "";
                }
                const basePrice = Number(p.basePrice || p.price || 0);
                const salePrice = Number(p.salePrice || basePrice || 0);
                const normalized = {
                    id: docSnap.id,
                    name: pName,
                    image: pImage,
                    salePrice,
                    basePrice
                };
                productsById.set(docSnap.id, normalized);
                if(pName){
                    productsByName.set(pName.trim().toLowerCase(), normalized);
                }
            });
        } catch(prodErr){
            console.warn("Could not hydrate review products:", prodErr);
        }


        /*==================================================
        HTML
        ==================================================*/

        container.innerHTML = `

            <div class="home-container">

                ${renderSectionHeading(
                    section
                )}


                <div class="carousel-stage">

                    ${renderCarouselArrows("reviews")}

                    <div class="review-carousel">

                    ${
                        reviews.map(
                            review => {

                                /*==================================
                                CUSTOMER NAME
                                ==================================*/

                                const name =
                                    review.customerName ||
                                    review.name ||
                                    "Customer";


                                /*==================================
                                CUSTOMER IMAGE
                                ==================================*/

                                const customerImage =
                                    review.customerPhoto ||
                                    review.customerImage ||
                                    review.image ||
                                    review.userPhoto ||
                                    "";


                                /*==================================
                                CUSTOMER PRODUCT PHOTO

                                DO NOT USE productImage
                                ==================================*/

                                const customerProductImage =
                                    review.customerProductImage ||
                                    review.reviewProductImage ||
                                    review.productPhoto ||
                                    "";


                                /*==================================
                                LINKED CATALOG PRODUCT
                                ==================================*/

                                const rawProductId = String(review.productId || "").trim();
                                const rawProductName = String(
                                    review.productName ||
                                    review.product ||
                                    ""
                                ).trim();

                                const catalogProduct =
                                    (rawProductId && productsById.get(rawProductId)) ||
                                    (rawProductName && productsByName.get(rawProductName.toLowerCase())) ||
                                    null;

                                const linkedProductId = catalogProduct?.id || rawProductId;
                                const linkedProductName = catalogProduct?.name || rawProductName;
                                const linkedProductImage =
                                    catalogProduct?.image ||
                                    review.productImage ||
                                    "";
                                const linkedSalePrice = Number(catalogProduct?.salePrice || 0);
                                const linkedBasePrice = Number(catalogProduct?.basePrice || 0);
                                const showOldPrice = linkedBasePrice > linkedSalePrice && linkedSalePrice > 0;
                                const linkedProductUrl = catalogProduct
                                    ? buildProductUrl(catalogProduct)
                                    : linkedProductId
                                        ? buildProductUrl(linkedProductId)
                                        : (review.productLink || review.link || "");


                                /*==================================
                                REVIEW TEXT
                                ==================================*/

                                const reviewText =
                                    review.review ||
                                    review.text ||
                                    review.comment ||
                                    "";


                                /*==================================
                                RATING
                                ==================================*/

                                const rating =
                                    Number(
                                        review.rating ??
                                        review.stars ??
                                        5
                                    );


                                const linkedProductCardHtml =
                                    (linkedProductName || linkedProductId)
                                    ? (
                                        linkedProductUrl
                                        ? `
                                            <a
                                                class="review-product-card"
                                                href="${escapeAttribute(linkedProductUrl)}"
                                                aria-label="View ${escapeAttribute(linkedProductName || "product")}"
                                            >
                                                ${
                                                    linkedProductImage
                                                    ? `<img class="review-product-card-thumb" src="${escapeAttribute(linkedProductImage)}" alt="${escapeAttribute(linkedProductName || "Product")}" loading="lazy" onerror="this.style.display='none';">`
                                                    : `<div class="review-product-card-thumb review-product-card-thumb-empty"></div>`
                                                }
                                                <div class="review-product-card-info">
                                                    <span class="review-product-card-label">Reviewed Product</span>
                                                    <div class="review-product-card-name">${escapeHtml(linkedProductName || "View Product")}</div>
                                                    ${
                                                        linkedSalePrice > 0
                                                        ? `
                                                            <div class="review-product-card-price">
                                                                <span>₹${linkedSalePrice.toLocaleString("en-IN")}</span>
                                                                ${showOldPrice ? `<del>₹${linkedBasePrice.toLocaleString("en-IN")}</del>` : ""}
                                                            </div>
                                                        `
                                                        : ""
                                                    }
                                                </div>
                                                <span class="review-product-card-arrow" aria-hidden="true">&#8250;</span>
                                            </a>
                                        `
                                        : `
                                            <div class="review-product-name">
                                                ${escapeHtml(linkedProductName)}
                                            </div>
                                        `
                                    )
                                    : "";


                                return `

                                    <article
                                        class="review-card"
                                    >

                                        <!-- CUSTOMER -->

                                        <div
                                            class="
                                                review-customer
                                            "
                                        >

                                            ${
                                                customerImage
                                                ?

                                                `

                                                <img
                                                    class="
                                                        review-avatar
                                                    "
                                                    src="${escapeAttribute(
                                                        customerImage
                                                    )}"
                                                    alt="${escapeAttribute(
                                                        name
                                                    )}"
                                                    loading="lazy"
                                                    onerror="
                                                        this.style.display='none';
                                                        this.nextElementSibling.style.display='flex';
                                                    "
                                                >

                                                <div
                                                    class="
                                                        review-avatar
                                                        review-avatar-empty
                                                    "
                                                    style="
                                                        display:none;
                                                    "
                                                >

                                                    ${escapeHtml(
                                                        name
                                                            .charAt(
                                                                0
                                                            )
                                                            .toUpperCase()
                                                    )}

                                                </div>

                                                `

                                                :

                                                `

                                                <div
                                                    class="
                                                        review-avatar
                                                        review-avatar-empty
                                                    "
                                                >

                                                    ${escapeHtml(
                                                        name
                                                            .charAt(
                                                                0
                                                            )
                                                            .toUpperCase()
                                                    )}

                                                </div>

                                                `
                                            }


                                            <div
                                                class="
                                                    review-customer-info
                                                "
                                            >

                                                <h3
                                                    class="review-name"
                                                >

                                                    ${escapeHtml(
                                                        name
                                                    )}

                                                </h3>


                                                <div
                                                    class="
                                                        review-stars
                                                    "
                                                >

                                                    ${renderStars(
                                                        rating
                                                    )}

                                                </div>

                                            </div>

                                        </div>


                                        <!-- REVIEW TEXT -->

                                        ${
                                            reviewText
                                            ?

                                            `

                                            <p
                                                class="
                                                    review-text
                                                "
                                            >

                                                ${escapeHtml(
                                                    reviewText
                                                )}

                                            </p>

                                            `

                                            :

                                            ""
                                        }


                                        <!-- CUSTOMER PRODUCT PHOTO -->

                                        ${
                                            customerProductImage
                                            ?

                                            `

                                            <div
                                                class="
                                                    review-product-image
                                                "
                                            >

                                                <img
                                                    src="${escapeAttribute(
                                                        customerProductImage
                                                    )}"
                                                    alt="Customer product photo"
                                                    loading="lazy"
                                                    onerror="
                                                        this.parentElement.style.display='none';
                                                    "
                                                >

                                            </div>

                                            `

                                            :

                                            ""
                                        }


                                        <!-- CLICKABLE LINKED PRODUCT CARD -->

                                        ${linkedProductCardHtml}

                                    </article>

                                `;

                            }
                        ).join("")
                    }

                    </div>

                </div>


                ${
                    reviews.length > 1
                    ?

                    `

                    <div
                        class="
                            carousel-dots
                            review-dots
                        "
                    >

                        ${
                            reviews.map(
                                (
                                    _,
                                    index
                                ) => `

                                    <span
                                        class="${
                                            index === 0
                                            ?
                                            "active"
                                            :
                                            ""
                                        }"
                                    ></span>

                                `
                            ).join("")
                        }

                    </div>

                    `

                    :

                    ""
                }

            </div>

        `;


        /*==================================================
        INITIALIZE CAROUSEL
        ==================================================*/

        initHorizontalCarousel(
            container,
            ".review-carousel"
        );

    }

    catch(error){

        console.error(
            "Review carousel error:",
            error
        );

        container.remove();

    }

}


/*==================================================
STARS
==================================================*/

function renderStars(
    stars
){

    const rating =
        Math.max(
            0,
            Math.min(
                5,
                Number(
                    stars
                ) || 0
            )
        );


    return (

        "★".repeat(
            rating
        )

        +

        "☆".repeat(
            5 - rating
        )

    );

}

/*==================================================
SPACER
==================================================*/

function renderSpacer(
    container,
    section
){

    container.style.height =
        `${Number(
            section.height ||
            40
        )}px`;


    if(section.background){

        applyAdaptiveSectionBackground(
            container,
            section.background,
            true
        );

    }


    if(section.backgroundColor){

        applyAdaptiveSectionBackground(
            container,
            section.backgroundColor,
            false
        );

    }

}


/*==================================================
CAROUSEL CORNER ARROWS (DESKTOP)
==================================================*/

function renderCarouselArrows(
    label = "items"
){

    const safeLabel =
        escapeAttribute(label);

    return `

        <button
            type="button"
            class="carousel-arrow carousel-arrow-prev is-hidden"
            aria-label="Scroll ${safeLabel} left"
        >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
        </button>

        <button
            type="button"
            class="carousel-arrow carousel-arrow-next is-hidden"
            aria-label="Scroll ${safeLabel} right"
        >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
        </button>

    `;

}


/*==================================================
HORIZONTAL CAROUSEL
==================================================*/

function initHorizontalCarousel(
    container,
    selector
){

    const carousel =
        container.querySelector(
            selector
        );


    if(!carousel){

        return;

    }


    const stage =
        carousel.closest(".carousel-stage") ||
        container;

    const prevBtn =
        stage.querySelector(".carousel-arrow-prev");

    const nextBtn =
        stage.querySelector(".carousel-arrow-next");


    const getScrollStep = () =>
        Math.max(
            260,
            Math.round(carousel.clientWidth * 0.78)
        );


    const updateArrowState = () => {

        if(!prevBtn || !nextBtn){

            return;

        }

        const maxScroll =
            Math.max(
                0,
                carousel.scrollWidth - carousel.clientWidth
            );

        const hasOverflow =
            maxScroll > 4;

        prevBtn.classList.toggle(
            "is-hidden",
            !hasOverflow
        );

        nextBtn.classList.toggle(
            "is-hidden",
            !hasOverflow
        );

        const atStart =
            carousel.scrollLeft <= 2;

        const atEnd =
            carousel.scrollLeft >= maxScroll - 2;

        prevBtn.classList.toggle(
            "is-disabled",
            atStart
        );
        prevBtn.disabled = atStart;

        nextBtn.classList.toggle(
            "is-disabled",
            atEnd
        );
        nextBtn.disabled = atEnd;

    };


    if(prevBtn && nextBtn){

        prevBtn.addEventListener(
            "click",
            event => {
                event.preventDefault();
                event.stopPropagation();
                carousel.scrollBy({
                    left: -getScrollStep(),
                    behavior: "smooth"
                });
            }
        );

        nextBtn.addEventListener(
            "click",
            event => {
                event.preventDefault();
                event.stopPropagation();
                carousel.scrollBy({
                    left: getScrollStep(),
                    behavior: "smooth"
                });
            }
        );

        window.addEventListener(
            "resize",
            updateArrowState,
            { passive: true }
        );

        if(typeof ResizeObserver !== "undefined"){
            const ro = new ResizeObserver(updateArrowState);
            ro.observe(carousel);
        }

    }


    carousel.addEventListener(
        "scroll",
        () => {

            updateCarouselDots(
                carousel,
                container
            );

            updateArrowState();

        },
        {
            passive:true
        }
    );


    /*==================================================
    INITIAL DOT & ARROW UPDATE
    ==================================================*/

    requestAnimationFrame(
        () => {

            updateCarouselDots(
                carousel,
                container
            );

            updateArrowState();

        }
    );

    setTimeout(updateArrowState, 350);

}


/*==================================================
CAROUSEL DOTS
==================================================*/

function updateCarouselDots(
    carousel,
    container
){

    const dots =
        container.querySelectorAll(
            ".carousel-dots span"
        );


    if(
        !dots.length
    ){

        return;

    }


    const max =
        carousel.scrollWidth -
        carousel.clientWidth;


    if(
        max <= 0
    ){

        return;

    }


    const progress =
        carousel.scrollLeft /
        max;


    const index =
        Math.round(
            progress *
            (
                dots.length -
                1
            )
        );


    dots.forEach(
        (
            dot,
            i
        ) => {

            dot.classList.toggle(
                "active",
                i === index
            );

        }
    );

}


/*==================================================
TIMESTAMP
==================================================*/

function getTimestamp(
    value
){

    if(
        !value
    ){

        return 0;

    }


    if(
        typeof value.toMillis ===
        "function"
    ){

        return value.toMillis();

    }


    if(
        typeof value ===
        "number"
    ){

        return value;

    }


    /*==================================================
    SUPPORT FIRESTORE TIMESTAMP-LIKE OBJECTS
    ==================================================*/

    if(
        value.seconds !== undefined
    ){

        return (
            Number(
                value.seconds
            ) *
            1000
        )
        +
        Math.floor(
            Number(
                value.nanoseconds ||
                0
            ) /
            1000000
        );

    }


    /*==================================================
    SUPPORT DATE STRING
    ==================================================*/

    if(
        typeof value ===
        "string"
    ){

        const parsed =
            Date.parse(
                value
            );


        return Number.isNaN(
            parsed
        )
        ?
        0
        :
        parsed;

    }


    return 0;

}


/*==================================================
LOADER
==================================================*/

function showLoader(){

    if(
        loader
    ){

        loader.classList.remove(
            "hidden"
        );

    }

}


function hideLoader(){

    if(
        loader
    ){

        loader.classList.add(
            "hidden"
        );

    }

}


/*==================================================
ESCAPE HTML
==================================================*/

function escapeHtml(
    value
){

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

function escapeAttribute(
    value
){

    return escapeHtml(
        value
    );

}


/*==================================================
EXPORT
==================================================*/

export {

    loadHomepage,

    renderSection

};
