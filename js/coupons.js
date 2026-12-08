/* =========================================================
   COUPON ADMIN
   PRODUCT-SPECIFIC + FREE SHIPPING
   MOBILE FRIENDLY
   Cloudflare D1
========================================================= */

import { db } from "./cloudflare-api.js";

import {
    collection,
    addDoc,
    getDocs,
    updateDoc,
    deleteDoc,
    doc,
    Timestamp
} from "./cloudflare-api.js";


/* =========================================================
   DOM
========================================================= */

const listBox =
    document.getElementById("couponList");


const codeInput =
    document.getElementById("code");


const typeInput =
    document.getElementById("type");


const valueInput =
    document.getElementById("value");


const discountValueBox =
    document.getElementById(
        "discountValueBox"
    );


const minOrderInput =
    document.getElementById("minOrder");


const expiryInput =
    document.getElementById("expiry");


const freeShippingInput =
    document.getElementById(
        "freeShipping"
    );


const freeShippingBox =
    document.getElementById(
        "freeShippingBox"
    );


const hideFromCheckoutInput =
    document.getElementById(
        "hideFromCheckout"
    );


const scopeInput =
    document.getElementById("scope");


const stackRuleInput =
    document.getElementById(
        "stackRule"
    );


const couponFormCard =
    document.getElementById(
        "couponFormCard"
    );


const couponFormTitle =
    document.getElementById(
        "couponFormTitle"
    );


const couponEditBadge =
    document.getElementById(
        "couponEditBadge"
    );


const couponFormStatus =
    document.getElementById(
        "couponFormStatus"
    );


const saveCouponButton =
    document.getElementById(
        "saveCoupon"
    );


const cancelEditButton =
    document.getElementById(
        "cancelEditCoupon"
    );


/* =========================================================
   PRODUCT SELECTOR
========================================================= */

const productSelectorBox =
    document.getElementById(
        "productSelector"
    );


const productSearchInput =
    document.getElementById(
        "productSearch"
    );


const selectAllProductsButton =
    document.getElementById(
        "selectAllProducts"
    );


const clearProductsButton =
    document.getElementById(
        "clearProducts"
    );


const selectedProductCount =
    document.getElementById(
        "selectedProductCount"
    );


const productListBox =
    document.getElementById(
        "productList"
    );


/* =========================================================
   STATE
========================================================= */

let allProducts = [];

let allCoupons = [];

let selectedProductIds = [];

let editingCouponId = null;

function showFormStatus(message = "", kind = "success") {
    if (!couponFormStatus) return;

    if (!message) {
        couponFormStatus.style.display = "none";
        couponFormStatus.textContent = "";
        couponFormStatus.className = "coupon-form-status";
        return;
    }

    couponFormStatus.textContent = message;
    couponFormStatus.className = `coupon-form-status ${kind}`;
    couponFormStatus.style.display = "block";
}

function parseCouponExpiry(raw) {
    if (!raw) return null;

    if (typeof raw?.toDate === "function") {
        const d = raw.toDate();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }

    if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? null : raw;
    }

    if (typeof raw === "number") {
        const d = new Date(raw < 1e12 ? raw * 1000 : raw);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            const [y, m, day] = trimmed.split("-").map(Number);
            const d = new Date(y, m - 1, day, 23, 59, 59, 999);
            return Number.isNaN(d.getTime()) ? null : d;
        }
        const d = new Date(trimmed);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof raw === "object" && typeof raw.seconds === "number") {
        const d = new Date(raw.seconds * 1000);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    return null;
}

function formatDateForInput(raw) {
    const d = parseCouponExpiry(raw);
    if (!d) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

window.clearExpiryDate = function () {
    if (expiryInput) {
        expiryInput.value = "";
    }
};


/* =========================================================
   INITIALIZE
========================================================= */

async function initCouponAdmin() {

    try {

        setupCouponType();

        setupScopeChange();

        await loadProducts();

        await loadCoupons();

    }

    catch (error) {

        console.error(
            "Coupon admin initialization error:",
            error
        );

    }

}


/* =========================================================
   COUPON TYPE CHANGE
========================================================= */

function setupCouponType() {

    if (!typeInput) {

        return;

    }


    typeInput.addEventListener(
        "change",
        updateCouponTypeUI
    );


    updateCouponTypeUI();

}


/* =========================================================
   UPDATE COUPON TYPE UI
========================================================= */

function updateCouponTypeUI() {

    if (!typeInput) {

        return;

    }


    const type =
        typeInput.value;


    /* =====================================================
       FREE SHIPPING ONLY
    ===================================================== */

    if (
        type === "free_shipping"
    ) {

        /*
           Hide discount value.
        */

        if (discountValueBox) {

            discountValueBox.style.display =
                "none";

        }


        /*
           Automatically enable
           free shipping.
        */

        if (freeShippingInput) {

            freeShippingInput.checked =
                true;

        }


        /*
           Hide checkbox because
           it is already automatically
           enabled.
        */

        if (freeShippingBox) {

            freeShippingBox.style.display =
                "none";

        }

    }

    else {

        /*
           Show discount value.
        */

        if (discountValueBox) {

            discountValueBox.style.display =
                "block";

        }


        /*
           Show Free Shipping checkbox
           for Percent and Flat.
        */

        if (freeShippingBox) {

            freeShippingBox.style.display =
                "block";

        }

    }

}


/* =========================================================
   SCOPE CHANGE
========================================================= */

function setupScopeChange() {

    if (!scopeInput) {

        console.warn(
            "#scope not found."
        );

        return;

    }


    scopeInput.addEventListener(
        "change",
        () => {

            updateProductSelectorVisibility();

        }
    );


    updateProductSelectorVisibility();

}


/* =========================================================
   PRODUCT SELECTOR VISIBILITY
========================================================= */

function updateProductSelectorVisibility() {

    if (
        !productSelectorBox ||
        !scopeInput
    ) {

        return;

    }


    const scope =
        String(
            scopeInput.value || ""
        )
            .trim()
            .toLowerCase();


    if (
        scope === "product"
    ) {

        productSelectorBox.style.display =
            "block";


        renderProductList(
            productSearchInput?.value ||
            ""
        );

    }

    else {

        productSelectorBox.style.display =
            "none";

    }

}


/* =========================================================
   PRODUCT SEARCH
========================================================= */

if (productSearchInput) {

    productSearchInput.addEventListener(
        "input",
        () => {

            renderProductList(
                productSearchInput.value
            );

        }
    );

}


/* =========================================================
   SELECT ALL PRODUCTS
========================================================= */

if (selectAllProductsButton) {

    selectAllProductsButton.addEventListener(
        "click",
        () => {

            const search =
                String(
                    productSearchInput?.value ||
                    ""
                )
                    .trim()
                    .toLowerCase();


            allProducts.forEach(
                product => {

                    const name =
                        String(
                            product.name ||
                            ""
                        )
                            .toLowerCase();


                    if (
                        !search ||
                        name.includes(search)
                    ) {

                        if (
                            !selectedProductIds.includes(
                                product.id
                            )
                        ) {

                            selectedProductIds.push(
                                product.id
                            );

                        }

                    }

                }
            );


            renderProductList(
                productSearchInput?.value ||
                ""
            );

        }
    );

}


/* =========================================================
   CLEAR PRODUCTS
========================================================= */

if (clearProductsButton) {

    clearProductsButton.addEventListener(
        "click",
        () => {

            selectedProductIds = [];


            renderProductList(
                productSearchInput?.value ||
                ""
            );

        }
    );

}


/* =========================================================
   LOAD PRODUCTS
========================================================= */

async function loadProducts() {

    if (!productListBox) {

        return;

    }


    productListBox.innerHTML = `

        <div class="coupon-loading-products">
            Loading products...
        </div>

    `;


    try {

        const snap =
            await getDocs(
                collection(
                    db,
                    "products"
                )
            );


        allProducts = [];


        snap.forEach(
            d => {

                const data =
                    d.data();


                allProducts.push({

                    id:
                        d.id,

                    ...data

                });

            }
        );


        allProducts.sort(
            (a, b) => {

                return String(
                    a.name || ""
                )
                    .localeCompare(
                        String(
                            b.name || ""
                        )
                    );

            }
        );


        renderProductList(
            productSearchInput?.value ||
            ""
        );

    }

    catch (error) {

        console.error(
            "Product loading error:",
            error
        );


        productListBox.innerHTML = `

            <div class="coupon-product-error">

                Unable to load products.

            </div>

        `;

    }

}


/* =========================================================
   RENDER PRODUCT LIST
========================================================= */

function renderProductList(
    searchText = ""
) {

    if (!productListBox) {

        return;

    }


    const search =
        String(
            searchText || ""
        )
            .trim()
            .toLowerCase();


    const filteredProducts =
        allProducts.filter(
            product => {

                const name =
                    String(
                        product.name ||
                        ""
                    )
                        .toLowerCase();


                return (
                    !search ||
                    name.includes(search)
                );

            }
        );


    productListBox.innerHTML =
        "";


    if (!allProducts.length) {

        productListBox.innerHTML = `

            <div class="coupon-no-products">

                No products available.

            </div>

        `;


        updateSelectedProductCount();

        return;

    }


    if (!filteredProducts.length) {

        productListBox.innerHTML = `

            <div class="coupon-no-products">

                No products found.

            </div>

        `;


        updateSelectedProductCount();

        return;

    }


    filteredProducts.forEach(
        product => {

            const row =
                document.createElement(
                    "label"
                );


            row.className =
                "product-row";


            const isSelected =
                selectedProductIds.includes(
                    product.id
                );


            if (isSelected) {

                row.classList.add(
                    "selected"
                );

            }


            /* Checkbox */

            const checkbox =
                document.createElement(
                    "input"
                );


            checkbox.type =
                "checkbox";


            checkbox.value =
                product.id;


            checkbox.checked =
                isSelected;


            checkbox.addEventListener(
                "change",
                () => {

                    if (
                        checkbox.checked
                    ) {

                        if (
                            !selectedProductIds.includes(
                                product.id
                            )
                        ) {

                            selectedProductIds.push(
                                product.id
                            );

                        }

                    }

                    else {

                        selectedProductIds =
                            selectedProductIds.filter(
                                id =>
                                    id !==
                                    product.id
                            );

                    }


                    row.classList.toggle(
                        "selected",
                        checkbox.checked
                    );


                    updateSelectedProductCount();

                }
            );


            /* Product image */

            const image =
                document.createElement(
                    "img"
                );


            image.className =
                "product-image";


            image.src =
                product.images?.[0] ||
                product.image ||
                "";


            image.alt =
                product.name ||
                "Product";


            image.loading =
                "lazy";


            image.onerror =
                () => {

                    image.style.display =
                        "none";

                };


            /* Product info */

            const info =
                document.createElement(
                    "div"
                );


            info.className =
                "product-info";


            const name =
                document.createElement(
                    "div"
                );


            name.className =
                "product-name";


            name.textContent =
                product.name ||
                "Unnamed Product";


            const price =
                document.createElement(
                    "div"
                );


            price.className =
                "product-price";


            const productPrice =
                Number(
                    product.salePrice ??
                    product.basePrice ??
                    0
                );


            price.textContent =
                productPrice > 0
                    ?
                    `₹${productPrice}`
                    :
                    "";


            info.appendChild(
                name
            );


            info.appendChild(
                price
            );


            row.appendChild(
                checkbox
            );


            row.appendChild(
                image
            );


            row.appendChild(
                info
            );


            productListBox.appendChild(
                row
            );

        }
    );


    updateSelectedProductCount();

}


/* =========================================================
   SELECTED PRODUCT COUNT
========================================================= */

function updateSelectedProductCount() {

    if (!selectedProductCount) {

        return;

    }


    const count =
        selectedProductIds.length;


    selectedProductCount.textContent =
        `${count} product${
            count === 1
                ? ""
                : "s"
        } selected`;

}


/* =========================================================
   SAVE COUPON
========================================================= */

window.saveCoupon =
async function () {

    try {

        showFormStatus("");

        /* =================================================
           BASIC VALUES
        ================================================= */

        const code =
            codeInput?.value
                ?.trim()
                .toUpperCase() ||
            "";


        const type =
            typeInput?.value ||
            "percent";


        let value = 0;


        if (
            type !== "free_shipping"
        ) {

            value =
                Number(
                    valueInput?.value ||
                    0
                );

        }


        const minOrder =
            Number(
                minOrderInput?.value ||
                0
            );


        const expiryRaw =
            String(
                expiryInput?.value ||
                ""
            ).trim();


        const scope =
            scopeInput?.value ||
            "global";


        const stackRule =
            stackRuleInput?.value ||
            "stack";


        const hidden =
            Boolean(
                hideFromCheckoutInput?.checked
            );


        /* =================================================
           FREE SHIPPING
        ================================================= */

        let freeShipping =
            false;


        if (
            type === "free_shipping"
        ) {

            freeShipping =
                true;

        }

        else {

            freeShipping =
                freeShippingInput?.checked ||
                false;

        }


        /* =================================================
           PAYMENT MODES
        ================================================= */

        const modes =
            [
                ...document.querySelectorAll(
                    ".payMode:checked"
                )
            ]
                .map(
                    checkbox =>
                        checkbox.value
                );


        /* =================================================
           VALIDATION
        ================================================= */

        if (!code) {

            showFormStatus(
                "Please enter a coupon code.",
                "error"
            );

            codeInput?.focus();

            return;

        }


        const duplicate =
            allCoupons.find(
                item =>
                    String(item.code || "")
                        .trim()
                        .toUpperCase() === code &&
                    item.id !== editingCouponId
            );


        if (duplicate) {

            showFormStatus(
                `Coupon code "${code}" already exists.`,
                "error"
            );

            codeInput?.focus();

            return;

        }


        if (
            type !== "free_shipping" &&
            value <= 0
        ) {

            showFormStatus(
                "Please enter a valid discount value.",
                "error"
            );

            valueInput?.focus();

            return;

        }


        if (!modes.length) {

            showFormStatus(
                "Please select at least one payment mode.",
                "error"
            );

            return;

        }


        if (
            scope === "product" &&
            !selectedProductIds.length
        ) {

            showFormStatus(
                "Please select at least one product.",
                "error"
            );

            return;

        }


        if (
            type === "percent" &&
            value > 100
        ) {

            showFormStatus(
                "Percentage discount cannot be more than 100%.",
                "error"
            );

            valueInput?.focus();

            return;

        }


        /* =================================================
           EXPIRY (OPTIONAL)
        ================================================= */

        let expiryValue = null;

        if (expiryRaw) {

            const parts =
                expiryRaw
                    .split("-")
                    .map(Number);

            const expiry =
                parts.length === 3
                    ? new Date(
                        parts[0],
                        parts[1] - 1,
                        parts[2],
                        23,
                        59,
                        59,
                        999
                    )
                    : new Date(expiryRaw);

            if (
                Number.isNaN(
                    expiry.getTime()
                )
            ) {

                showFormStatus(
                    "Please select a valid expiry date.",
                    "error"
                );

                return;

            }

            expiryValue =
                Timestamp.fromDate(
                    expiry
                );

        }


        /* =================================================
           PRODUCT IDS
        ================================================= */

        const productIds =
            scope === "product"
                ? [ ...selectedProductIds ]
                : [];


        /* =================================================
           COUPON DATA
        ================================================= */

        const existingCoupon =
            editingCouponId
                ? allCoupons.find(c => c.id === editingCouponId)
                : null;

        const couponData = {

            code,

            type,

            value,

            minOrder,

            expiry: expiryValue,

            scope,

            productIds,

            allowedModes: modes,

            freeShipping,

            hidden,

            stackRule,

            active:
                existingCoupon
                    ? existingCoupon.active !== false
                    : true

        };


        if (editingCouponId) {

            await updateDoc(
                doc(
                    db,
                    "coupons",
                    editingCouponId
                ),
                {
                    ...couponData,
                    updatedAt: Date.now()
                }
            );

            clearForm();

            showFormStatus(
                `Coupon "${code}" updated successfully.`,
                "success"
            );

        }

        else {

            await addDoc(
                collection(
                    db,
                    "coupons"
                ),
                {
                    ...couponData,
                    createdAt: Date.now()
                }
            );

            clearForm();

            showFormStatus(
                `Coupon "${code}" saved successfully.`,
                "success"
            );

        }


        /* =================================================
           RELOAD
        ================================================= */

        await loadCoupons();

    }

    catch (error) {

        console.error(
            "Coupon save error:",
            error
        );


        showFormStatus(
            "Error saving coupon: " +
            (
                error?.message ||
                "Unknown error"
            ),
            "error"
        );

    }

};


/* =========================================================
   LOAD COUPONS
========================================================= */

async function loadCoupons() {

    if (!listBox) {

        return;

    }


    listBox.innerHTML = `

        <div class="coupon-loading">

            Loading coupons...

        </div>

    `;


    try {

        const snap =
            await getDocs(
                collection(
                    db,
                    "coupons"
                )
            );


        listBox.innerHTML =
            "";


        if (
            snap.empty
        ) {

            listBox.innerHTML = `

                <div class="coupon-empty">

                    No coupons created yet.

                </div>

            `;

            return;

        }


        allCoupons = [];


        snap.forEach(
            d => {

                allCoupons.push({

                    id:
                        d.id,

                    ...d.data()

                });

            }
        );


        const toMs = (val) => {
            if (!val) return 0;
            if (typeof val === "number") return val < 1e12 ? val * 1000 : val;
            if (typeof val?.toMillis === "function") return val.toMillis();
            if (typeof val === "object" && typeof val.seconds === "number") return val.seconds * 1000;
            const parsed = Date.parse(String(val));
            return Number.isNaN(parsed) ? 0 : parsed;
        };

        allCoupons.sort(
            (a, b) => toMs(b.createdAt) - toMs(a.createdAt)
        );


        allCoupons.forEach(
            coupon => {

                renderCouponCard(
                    coupon
                );

            }
        );

    }

    catch (error) {

        console.error(
            "Coupon loading error:",
            error
        );


        listBox.innerHTML = `

            <div class="coupon-error">

                <b>
                    Unable to load coupons.
                </b>

                <small>
                    ${escapeHtml(
                        error?.message ||
                        ""
                    )}
                </small>

            </div>

        `;

    }

}


/* =========================================================
   RENDER COUPON CARD
========================================================= */

function renderCouponCard(
    coupon
) {

    const card =
        document.createElement(
            "div"
        );


    card.className =
        "coupon-card";


    /* =====================================================
       EXPIRY
    ===================================================== */

    const expiryDate = parseCouponExpiry(coupon.expiry);

    const isExpired =
        Boolean(expiryDate) && expiryDate < new Date();

    const expiry =
        expiryDate
            ? expiryDate.toLocaleDateString("en-IN")
            : "No Expiry";


    /* =====================================================
       DISCOUNT TEXT
    ===================================================== */

    let discountText =
        "";


    if (
        coupon.type ===
        "free_shipping"
    ) {

        discountText =
            "FREE SHIPPING";

    }

    else if (
        coupon.type ===
        "percent"
    ) {

        discountText =
            `${coupon.value}% OFF`;

    }

    else {

        discountText =
            `₹${coupon.value} OFF`;

    }


    /* =====================================================
       SHIPPING TEXT
    ===================================================== */

    const shippingText =
        coupon.freeShipping
            ?
            " + Free Shipping"
            :
            "";


    /* =====================================================
       PAYMENT MODES
    ===================================================== */

    const modes =
        Array.isArray(
            coupon.allowedModes
        )
            ?
            coupon.allowedModes
                .map(
                    mode =>
                        formatPaymentMode(
                            mode
                        )
                )
                .join(", ")
            :
            "All";


    /* =====================================================
       PRODUCT IDS
    ===================================================== */

    const productIds =
        Array.isArray(
            coupon.productIds
        )
            ?
            coupon.productIds
            :
            [];


    /* =====================================================
       PRODUCT NAMES
    ===================================================== */

    const productNames =
        productIds.map(
            id => {

                const product =
                    allProducts.find(
                        item =>
                            item.id ===
                            id
                    );


                return product?.name ||
                    id;

            }
        );


    /* =====================================================
       PRODUCT HTML
    ===================================================== */

    let productHTML =
        "";


    if (
        coupon.scope ===
        "product"
    ) {

        if (
            productNames.length
        ) {

            productHTML = `

                <div class="coupon-products">

                    <div class="coupon-products-title">

                        Products

                    </div>


                    <div class="coupon-product-tags">

                        ${
                            productNames
                                .map(
                                    name => `

                                        <span
                                            class="coupon-product-tag"
                                        >

                                            ${escapeHtml(
                                                name
                                            )}

                                        </span>

                                    `
                                )
                                .join("")
                        }

                    </div>

                </div>

            `;

        }

        else {

            productHTML = `

                <div class="coupon-products warning">

                    Product-specific coupon

                    <small>
                        No products assigned
                    </small>

                </div>

            `;

        }

    }


    /* =====================================================
       SHIPPING BADGE
    ===================================================== */

    let shippingHTML =
        "";


    if (
        coupon.freeShipping
    ) {

        shippingHTML = `

            <div class="coupon-shipping-badge">

                🚚 Free Shipping

            </div>

        `;

    }


    /* =====================================================
       CARD
    ===================================================== */

    card.innerHTML = `

        <div class="coupon-card-top">

            <div>

                <div class="coupon-code">

                    ${escapeHtml(
                        coupon.code ||
                        ""
                    )}

                </div>


                <div class="coupon-discount">

                    ${escapeHtml(
                        discountText
                    )}

                    ${
                        shippingText
                    }

                </div>

            </div>


            <div class="coupon-badges">
                ${
                    coupon.hidden
                        ? `<span class="coupon-visibility-badge hidden-badge">Hidden (Manual)</span>`
                        : ""
                }
                <span class="coupon-status ${
                    coupon.active === false
                        ? "inactive"
                        : isExpired
                            ? "expired"
                            : ""
                }">
                    ${
                        coupon.active === false
                            ? "Inactive"
                            : isExpired
                                ? "Expired"
                                : "Active"
                    }
                </span>
            </div>

        </div>


        ${shippingHTML}


        <div class="coupon-details">

            <div class="coupon-detail">

                <span>
                    Minimum Order
                </span>

                <b>
                    ₹${Number(
                        coupon.minOrder ||
                        0
                    )}
                </b>

            </div>


            <div class="coupon-detail">

                <span>
                    Coupon Expiry
                </span>

                <b>
                    ${escapeHtml(
                        expiry
                    )}
                </b>

            </div>


            <div class="coupon-detail">

                <span>
                    Payment Modes
                </span>

                <b>
                    ${escapeHtml(
                        modes
                    )}
                </b>

            </div>


            <div class="coupon-detail">

                <span>
                    Scope
                </span>

                <b>

                    ${
                        coupon.scope ===
                        "product"

                            ?

                            "Product Specific"

                            :

                            "Global"

                    }

                </b>

            </div>


            <div class="coupon-detail">

                <span>
                    Checkout Visibility
                </span>

                <b>
                    ${
                        coupon.hidden
                            ? "Hidden (Manual Only)"
                            : "Visible"
                    }
                </b>

            </div>


            <div class="coupon-detail">

                <span>
                    Rule
                </span>

                <b>
                    ${escapeHtml(
                        coupon.stackRule ||
                        "stack"
                    )}
                </b>

            </div>

        </div>


        ${productHTML}


        <div class="coupon-card-actions">

            <button
                type="button"
                class="coupon-edit"
                onclick="editCoupon('${escapeAttribute(
                    coupon.id
                )}')"
            >
                Edit
            </button>

            <button
                type="button"
                class="coupon-toggle-hide"
                onclick="toggleCouponVisibility('${escapeAttribute(
                    coupon.id
                )}')"
            >
                ${coupon.hidden ? "Unhide" : "Hide"}
            </button>

            <button
                type="button"
                class="coupon-delete"
                onclick="deleteCoupon('${escapeAttribute(
                    coupon.id
                )}')"
            >
                Delete
            </button>

        </div>

    `;


    listBox.appendChild(
        card
    );

}


/* =========================================================
   EDIT COUPON
========================================================= */

window.editCoupon = function (id) {

    const coupon =
        allCoupons.find(
            item => item.id === id
        );

    if (!coupon) return;

    editingCouponId = coupon.id;

    showFormStatus("");

    if (codeInput) {
        codeInput.value = coupon.code || "";
    }

    if (typeInput) {
        typeInput.value = coupon.type || "percent";
    }

    if (valueInput) {
        valueInput.value =
            coupon.type === "free_shipping"
                ? ""
                : (coupon.value ?? "");
    }

    if (minOrderInput) {
        minOrderInput.value =
            coupon.minOrder
                ? coupon.minOrder
                : "";
    }

    if (expiryInput) {
        expiryInput.value =
            formatDateForInput(coupon.expiry);
    }

    if (freeShippingInput) {
        freeShippingInput.checked =
            Boolean(coupon.freeShipping);
    }

    if (hideFromCheckoutInput) {
        hideFromCheckoutInput.checked =
            Boolean(coupon.hidden);
    }

    if (scopeInput) {
        scopeInput.value =
            coupon.scope || "global";
    }

    if (stackRuleInput) {
        stackRuleInput.value =
            coupon.stackRule || "stack";
    }

    const allowedModes =
        Array.isArray(coupon.allowedModes)
            ? coupon.allowedModes.map(m => String(m || "").toLowerCase())
            : [];

    document
        .querySelectorAll(".payMode")
        .forEach(checkbox => {
            checkbox.checked =
                allowedModes.includes(
                    String(checkbox.value || "").toLowerCase()
                );
        });

    selectedProductIds =
        Array.isArray(coupon.productIds)
            ? [ ...coupon.productIds ]
            : [];

    if (productSearchInput) {
        productSearchInput.value = "";
    }

    updateCouponTypeUI();
    updateProductSelectorVisibility();
    renderProductList("");
    updateSelectedProductCount();

    if (couponFormTitle) {
        couponFormTitle.textContent =
            `Edit Coupon: ${coupon.code || ""}`;
    }

    if (couponEditBadge) {
        couponEditBadge.style.display = "inline-block";
    }

    if (saveCouponButton) {
        saveCouponButton.textContent = "Update Coupon";
    }

    if (cancelEditButton) {
        cancelEditButton.style.display = "block";
    }

    couponFormCard?.classList.add("editing");

    couponFormCard?.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });

};


window.cancelEditCoupon = function () {
    clearForm();
    showFormStatus("");
};


/* =========================================================
   TOGGLE COUPON VISIBILITY (HIDE / UNHIDE)
========================================================= */

window.toggleCouponVisibility = async function (id) {

    const coupon =
        allCoupons.find(
            item => item.id === id
        );

    if (!coupon) return;

    const nextHidden = !Boolean(coupon.hidden);

    try {

        await updateDoc(
            doc(db, "coupons", id),
            {
                hidden: nextHidden,
                updatedAt: Date.now()
            }
        );

        if (editingCouponId === id && hideFromCheckoutInput) {
            hideFromCheckoutInput.checked = nextHidden;
        }

        await loadCoupons();

        showFormStatus(
            nextHidden
                ? `Coupon "${coupon.code}" is now hidden on checkout (manual code entry only).`
                : `Coupon "${coupon.code}" is now visible on checkout.`,
            "success"
        );

    } catch (error) {

        console.error("Toggle coupon visibility error:", error);

        showFormStatus(
            "Unable to update coupon visibility: " + (error?.message || ""),
            "error"
        );

    }

};


/* =========================================================
   DELETE COUPON
========================================================= */

window.deleteCoupon =
async function(id) {

    if (
        !confirm(
            "Delete this coupon?"
        )
    ) {

        return;

    }


    try {

        await deleteDoc(
            doc(
                db,
                "coupons",
                id
            )
        );


        if (editingCouponId === id) {
            clearForm();
        }


        await loadCoupons();

        showFormStatus(
            "Coupon deleted.",
            "success"
        );

    }

    catch (error) {

        console.error(
            "Delete coupon error:",
            error
        );


        showFormStatus(
            "Unable to delete coupon: " +
            (
                error?.message ||
                ""
            ),
            "error"
        );

    }

};


/* =========================================================
   CLEAR FORM
========================================================= */

function clearForm() {

    editingCouponId = null;

    if (couponFormTitle) {
        couponFormTitle.textContent = "Create Coupon";
    }

    if (couponEditBadge) {
        couponEditBadge.style.display = "none";
    }

    if (saveCouponButton) {
        saveCouponButton.textContent = "Save Coupon";
    }

    if (cancelEditButton) {
        cancelEditButton.style.display = "none";
    }

    couponFormCard?.classList.remove("editing");

    if (codeInput) {
        codeInput.value = "";
    }

    if (valueInput) {
        valueInput.value = "";
    }

    if (minOrderInput) {
        minOrderInput.value = "";
    }

    if (expiryInput) {
        expiryInput.value = "";
    }

    if (freeShippingInput) {
        freeShippingInput.checked = false;
    }

    if (hideFromCheckoutInput) {
        hideFromCheckoutInput.checked = false;
    }

    if (stackRuleInput) {
        stackRuleInput.value = "stack";
    }

    /* Payment modes */

    document
        .querySelectorAll(".payMode")
        .forEach(checkbox => {
            checkbox.checked = false;
        });

    /* Scope */

    if (scopeInput) {
        scopeInput.value = "global";
    }

    /* Type */

    if (typeInput) {
        typeInput.value = "percent";
    }

    /* Products */

    selectedProductIds = [];

    if (productSearchInput) {
        productSearchInput.value = "";
    }

    updateSelectedProductCount();
    updateCouponTypeUI();
    updateProductSelectorVisibility();
    renderProductList("");

}


/* =========================================================
   PAYMENT MODE FORMAT
========================================================= */

function formatPaymentMode(
    mode
) {

    switch (
        String(
            mode || ""
        )
            .toLowerCase()
    ) {

        case "online":

            return "Online";


        case "cod":

            return "COD";


        case "advance":

            return "Advance";


        default:

            return mode ||
                "";

    }

}


/* =========================================================
   ESCAPE HTML
========================================================= */

function escapeHtml(
    value
) {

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


/* =========================================================
   ESCAPE ATTRIBUTE
========================================================= */

function escapeAttribute(
    value
) {

    return escapeHtml(
        value
    );

}


/* =========================================================
   START
========================================================= */

initCouponAdmin();