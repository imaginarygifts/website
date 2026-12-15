/* ============================================================
   CART SIDEBAR
   Cart drawer + WhatsApp checkout

   IMPORTANT:
   - Uses the existing cart.js as the single cart source.
   - Keeps the existing cart sidebar UI/classes.
   - Saves cart orders in the same Firestore structure used by
     the normal checkout, including legacy top-level fields.
   - Uses a Firestore transaction for the order counter.
   ============================================================ */

import { db } from "./cloudflare-api.js";

import {
    doc,
    getDoc
} from "./cloudflare-api.js";

import { createStoreOrder } from "./order-api.js";

import {
    getCart,
    setCartItemQuantity,
    removeCartItem
} from "./cart.js";

import { getIntegrationStatus } from "./site-settings.js";
import { requireCustomerLogin } from "./customer-auth.js";


/* ============================================================
   SITE SETTINGS
   ============================================================ */

let siteSettings = {
    companyName: "ShopCom Store",
    whatsapp: "",
    email: "",
    logoUrl: "",
    razorpayKeyId: "",
    orderPrefix: "SC",
    orderButton: "whatsapp",
    websiteTitle: ""
};

let cartSidebar = null;
let cartOverlay = null;
let cartContent = null;
let cartSubtotalElement = null;
let cartShippingElement = null;
let cartTotalElement = null;
let cartWhatsAppFormOverlay = null;

let integrationStatus = {
    shiprocket: false,
    razorpay: false,
    gemini: false,
    geminiStorefrontChat: false,
    geminiAdmin: false,
    whatsapp: false
};

async function syncCartIntegrationStatus() {
    try {
        integrationStatus = await getIntegrationStatus();
    } catch {
        // keep current
    }
    return integrationStatus;
}


/* ============================================================
   HELPERS
   ============================================================ */

function formatMoney(value) {
    return Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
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

function escapeAttribute(value) {
    return escapeHtml(value);
}

function getCartItems() {
    const items = getCart();
    return Array.isArray(items) ? items : [];
}

function getProductSnapshot(item) {
    return item?.productSnapshot || item?.product || {};
}

function getProductId(item) {
    return item?.productId || getProductSnapshot(item)?.id || "";
}

function getProductName(item) {
    return item?.name || getProductSnapshot(item)?.name || "Product";
}

function getCartItemImage(item) {
    return (
        item?.image ||
        item?.productSnapshot?.images?.[0] ||
        item?.product?.images?.[0] ||
        ""
    );
}

function getCartItemUnitPrice(item) {
    return Math.max(0, Number(item?.price || 0));
}

function getCartItemTotal(item) {
    return getCartItemUnitPrice(item) * Math.max(
        1,
        Number(item?.quantity || 1)
    );
}

function getVariantValue(value) {
    if (value === null || value === undefined) {
        return "";
    }

    if (typeof value === "object") {
        return String(
            value.name ??
            value.value ??
            value.label ??
            ""
        ).trim();
    }

    return String(value).trim();
}

function getColorValue(item) {
    return getVariantValue(item?.color);
}

function getSizeValue(item) {
    return getVariantValue(item?.size);
}


/* ============================================================
   CUSTOM OPTIONS
   ============================================================ */

function getCustomOptionEntries(item) {
    const product = getProductSnapshot(item);

    const customOptions = Array.isArray(
        product?.customOptions
    )
        ? product.customOptions
        : [];

    const optionValues =
        item?.optionValues || {};

    const optionPrices =
        item?.customOptionPrices ||
        item?.options ||
        {};

    const imageLinks =
        item?.imageLinks ||
        {};

    const keys = [
        ...new Set([
            ...Object.keys(optionValues),
            ...Object.keys(optionPrices),
            ...Object.keys(imageLinks)
        ])
    ];

    return keys
        .map(key => {

            const index = Number(key);

            const option =
                Number.isInteger(index)
                    ? customOptions[index]
                    : null;

            let value =
                optionValues[key];

            if (
                value === undefined ||
                value === null ||
                value === ""
            ) {
                value =
                    optionPrices[key];
            }

            if (
                value &&
                typeof value === "object"
            ) {
                value =
                    value.name ??
                    value.value ??
                    value.label ??
                    "";
            }

            value =
                String(value ?? "")
                    .trim();

            const image =
                imageLinks[key] ||
                null;

            if (!value && !image) {
                return null;
            }

            return {
                key,

                label:
                    String(
                        option?.label ||
                        `Option ${
                            Number.isInteger(index)
                                ? index + 1
                                : key
                        }`
                    ).trim(),

                value:
                    value ||
                    "Selected",

                imageLink:
                    image
            };
        })
        .filter(Boolean);
}


function getConfigurationHtml(item) {

    const color =
        getColorValue(item);

    const size =
        getSizeValue(item);

    const options =
        getCustomOptionEntries(item);

    let html = "";


    if (color) {

        html += `
            <div class="cart-item-option">
                <span>Color:</span>
                ${escapeHtml(color)}
            </div>
        `;
    }


    if (size) {

        html += `
            <div class="cart-item-option">
                <span>Size:</span>
                ${escapeHtml(size)}
            </div>
        `;
    }


    options.forEach(option => {

        html += `
            <div class="cart-item-option">
                <span>
                    ${escapeHtml(option.label)}:
                </span>

                ${escapeHtml(option.value)}
            </div>
        `;
    });


    return html;
}


/* ============================================================
   SHIPPING
   ============================================================ */

function isProductFreeDelivery(product) {
    return Boolean(
        product?.freeDelivery === true ||
        product?.shipping?.freeDelivery === true
    );
}

function resolveCartItemPackageDimensions(item) {
    const product = getProductSnapshot(item);
    const prodDims =
        product?.packageDimensions && typeof product.packageDimensions === "object"
            ? product.packageDimensions
            : {};

    const selectedSizeName = String(getSizeValue(item) || "").trim().toLowerCase();
    const directSize =
        item?.size && typeof item.size === "object"
            ? item.size
            : null;
    const prodSizes = product?.variants?.sizes || product?.sizes || [];
    const matchedSize =
        selectedSizeName && Array.isArray(prodSizes)
            ? prodSizes.find(
                s => String(s?.name || "").trim().toLowerCase() === selectedSizeName
            ) || null
            : null;

    const sizeObj = directSize || matchedSize || null;
    const sizeDims =
        sizeObj?.packageDimensions && typeof sizeObj.packageDimensions === "object"
            ? sizeObj.packageDimensions
            : {};

    const toPos = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };

    const resolved = {
        weight: toPos(sizeDims.weight ?? sizeObj?.weight ?? matchedSize?.weight ?? matchedSize?.packageDimensions?.weight ?? prodDims.weight ?? product?.packageWeight),
        length: toPos(sizeDims.length ?? sizeObj?.length ?? matchedSize?.length ?? matchedSize?.packageDimensions?.length ?? prodDims.length ?? product?.packageLength),
        breadth: toPos(sizeDims.breadth ?? sizeObj?.breadth ?? matchedSize?.breadth ?? matchedSize?.packageDimensions?.breadth ?? prodDims.breadth ?? product?.packageBreadth),
        height: toPos(sizeDims.height ?? sizeObj?.height ?? matchedSize?.height ?? matchedSize?.packageDimensions?.height ?? prodDims.height ?? product?.packageHeight)
    };

    if (!resolved.weight && !resolved.length && !resolved.breadth && !resolved.height) {
        return null;
    }

    return resolved;
}

function hasNonFreeCartItems(items = getCartItems()) {
    return items.some(item => !isProductFreeDelivery(getProductSnapshot(item)));
}

function getCartShiprocketParams(items = getCartItems()) {
    let totalWeight = 0;
    let maxLength = 0;
    let maxBreadth = 0;
    let sumHeight = 0;
    let hasNonFree = false;

    for (const item of items) {
        const prod = getProductSnapshot(item);
        if (isProductFreeDelivery(prod)) continue;
        hasNonFree = true;
        const qty = Math.max(1, Number(item?.quantity || 1));
        const d = resolveCartItemPackageDimensions(item) || {};
        totalWeight += (d.weight || 0.5) * qty;
        maxLength = Math.max(maxLength, d.length || 15);
        maxBreadth = Math.max(maxBreadth, d.breadth || 12);
        sumHeight += (d.height || 10) * qty;
    }

    return {
        hasNonFree,
        weight: Math.round(Math.max(0.05, totalWeight) * 100) / 100,
        length: Math.round(Math.max(1, maxLength) * 100) / 100,
        breadth: Math.round(Math.max(1, maxBreadth) * 100) / 100,
        height: Math.round(Math.max(1, Math.min(300, sumHeight)) * 100) / 100
    };
}

let cartShiprocketQuote = {
    key: "",
    charge: 0,
    ready: false,
    serviceable: true,
    eta: "",
    message: ""
};

function getCartQuoteKey(pin, items = getCartItems()) {
    const sig = items.map(it => `${getProductId(it)}:${getSizeValue(it)}:${Number(it?.quantity || 1)}`).join("|");
    return `${String(pin || "").replace(/\D/g, "")}::${sig}`;
}

async function fetchCartShiprocketQuote(pincode, items = getCartItems()) {
    const cleanPin = String(pincode || "").replace(/\D/g, "").slice(0, 6);
    await syncCartIntegrationStatus();
    if (!integrationStatus.shiprocket) {
        cartShiprocketQuote = {
            key: "",
            charge: 0,
            ready: false,
            serviceable: true,
            eta: "",
            message: ""
        };
        return cartShiprocketQuote;
    }

    const params = getCartShiprocketParams(items);
    if (!params.hasNonFree) {
        cartShiprocketQuote = {
            key: getCartQuoteKey(cleanPin, items),
            charge: 0,
            ready: true,
            serviceable: true,
            eta: "",
            message: "Free delivery on all items"
        };
        return cartShiprocketQuote;
    }

    if (!/^\d{6}$/.test(cleanPin)) {
        return { key: "", charge: 0, ready: false, serviceable: true, eta: "", message: "" };
    }

    const key = getCartQuoteKey(cleanPin, items);
    if (cartShiprocketQuote.key === key && cartShiprocketQuote.ready) {
        return cartShiprocketQuote;
    }

    const qs = new URLSearchParams({
        pincode: cleanPin,
        weight: String(params.weight),
        length: String(params.length),
        breadth: String(params.breadth),
        height: String(params.height),
        cod: "0"
    });

    const resp = await fetch(`/api/shiprocket/serviceability?${qs.toString()}`, {
        method: "GET",
        headers: { "Accept": "application/json" }
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.serviceable) {
        const charge = Math.max(0, Math.round(Number(data.shippingCharge || 0)));
        const eta = data.estimatedDeliveryDate
            ? `Est. ${data.estimatedDeliveryDate}`
            : data.estimatedDaysMin
                ? `${data.estimatedDaysMin}${data.estimatedDaysMax && data.estimatedDaysMax > data.estimatedDaysMin ? `–${data.estimatedDaysMax}` : ""} days`
                : "";
        cartShiprocketQuote = {
            key,
            charge,
            ready: true,
            serviceable: true,
            eta,
            message: charge > 0 ? `Shiprocket Shipping: ₹${charge}${eta ? ` (${eta})` : ""}` : `Delivery available${eta ? ` (${eta})` : ""}`
        };
        try {
            localStorage.setItem("lastDeliveryPincode", cleanPin);
        } catch {
            // ignore
        }
        return cartShiprocketQuote;
    }

    cartShiprocketQuote = {
        key: "",
        charge: 0,
        ready: false,
        serviceable: false,
        eta: "",
        message: data?.message || "Delivery rate unavailable for this pincode right now."
    };
    return cartShiprocketQuote;
}

function getCartItemShipping(item) {
    return 0;
}


function calculateCartTotals(
    items = getCartItems(),
    liveShippingOverride = null
) {

    let subtotal = 0;

    items.forEach(item => {
        subtotal +=
            getCartItemTotal(item);
    });

    const hasNonFree = integrationStatus.shiprocket && hasNonFreeCartItems(items);
    let shipping = 0;

    if (hasNonFree) {
        if (typeof liveShippingOverride === "number" && Number.isFinite(liveShippingOverride)) {
            shipping = Math.max(0, liveShippingOverride);
        } else {
            const activePin = String(
                document.getElementById("cartCustomerPincode")?.value ||
                localStorage.getItem("lastDeliveryPincode") ||
                ""
            ).replace(/\D/g, "");
            if (/^\d{6}$/.test(activePin) && cartShiprocketQuote.ready && cartShiprocketQuote.key === getCartQuoteKey(activePin, items)) {
                shipping = cartShiprocketQuote.charge;
            }
        }
    }

    return {

        subtotal:
            Math.max(
                0,
                subtotal
            ),

        shipping:
            Math.max(
                0,
                shipping
            ),

        hasNonFree,

        hasLiveShipping:
            !hasNonFree ||
            (typeof liveShippingOverride === "number" && Number.isFinite(liveShippingOverride)) ||
            (cartShiprocketQuote.ready && cartShiprocketQuote.key === getCartQuoteKey(
                String(document.getElementById("cartCustomerPincode")?.value || localStorage.getItem("lastDeliveryPincode") || "").replace(/\D/g, ""),
                items
            )),

        total:
            Math.max(
                0,
                subtotal + shipping
            )
    };
}


/* ============================================================
   CART COUNT
   ============================================================ */

function updateCartCount() {

    const element =
        document.getElementById(
            "cartCount"
        );

    if (!element) {
        return;
    }


    const count =
        getCartItems().reduce(
            (sum, item) =>
                sum +
                Math.max(
                    0,
                    Number(
                        item?.quantity || 0
                    )
                ),
            0
        );


    element.textContent =
        count > 99
            ? "99+"
            : String(count);


    element.style.display =
        count > 0
            ? "flex"
            : "none";
}


/* ============================================================
   CREATE CART SIDEBAR
   ============================================================ */

function createCartSidebar() {

    if (
        document.getElementById(
            "cartSidebar"
        )
    ) {

        cartSidebar =
            document.getElementById(
                "cartSidebar"
            );

        cartOverlay =
            document.getElementById(
                "cartSidebarOverlay"
            );

        cartContent =
            document.getElementById(
                "cartSidebarContent"
            );

        cartSubtotalElement =
            document.getElementById(
                "cartSubtotal"
            );

        cartShippingElement =
            document.getElementById(
                "cartShipping"
            );

        cartTotalElement =
            document.getElementById(
                "cartTotal"
            );

        return;
    }


    cartOverlay =
        document.createElement(
            "div"
        );

    cartOverlay.id =
        "cartSidebarOverlay";

    cartOverlay.className =
        "cart-sidebar-overlay";


    cartSidebar =
        document.createElement(
            "aside"
        );

    cartSidebar.id =
        "cartSidebar";

    cartSidebar.className =
        "cart-sidebar";

    cartSidebar.setAttribute(
        "aria-hidden",
        "true"
    );


    cartSidebar.innerHTML = `

        <div class="cart-sidebar-header">

            <div class="cart-sidebar-title">

                <i class="fa-solid fa-cart-shopping"></i>

                <span>Your Cart</span>

            </div>


            <button
                type="button"
                id="cartSidebarCloseButton"
                class="cart-sidebar-close"
                aria-label="Close cart"
            >
                <i class="fa-solid fa-xmark"></i>
            </button>

        </div>


        <div
            id="cartSidebarContent"
            class="cart-sidebar-content"
        ></div>


        <div class="cart-sidebar-footer">

            <div class="cart-summary-row">

                <span>
                    Subtotal
                </span>

                <strong id="cartSubtotal">
                    ₹0
                </strong>

            </div>


            <div class="cart-summary-row">

                <span>
                    Shipping
                </span>

                <strong id="cartShipping">
                    FREE
                </strong>

            </div>


            <div class="cart-summary-divider"></div>


            <div class="cart-summary-row cart-summary-total">

                <span>
                    Total
                </span>

                <strong id="cartTotal">
                    ₹0
                </strong>

            </div>


            <button
                type="button"
                id="cartCheckoutButton"
                class="cart-checkout-button"
            >

                <span>
                    Checkout
                </span>

                <i class="fa-solid fa-arrow-right"></i>

            </button>

        </div>
    `;


    document.body.appendChild(
        cartOverlay
    );

    document.body.appendChild(
        cartSidebar
    );


    cartContent =
        document.getElementById(
            "cartSidebarContent"
        );

    cartSubtotalElement =
        document.getElementById(
            "cartSubtotal"
        );

    cartShippingElement =
        document.getElementById(
            "cartShipping"
        );

    cartTotalElement =
        document.getElementById(
            "cartTotal"
        );


    document
        .getElementById(
            "cartSidebarCloseButton"
        )
        ?.addEventListener(
            "click",
            closeCartSidebar
        );


    cartOverlay.addEventListener(
        "click",
        closeCartSidebar
    );


    document
        .getElementById(
            "cartCheckoutButton"
        )
        ?.addEventListener(
            "click",
            checkoutFromCart
        );


    cartContent.addEventListener(
        "click",
        handleCartAction
    );
}


/* ============================================================
   RENDER CART
   ============================================================ */

function renderCartSidebar() {

    createCartSidebar();


    const items =
        getCartItems();

    const totals =
        calculateCartTotals(
            items
        );


    updateCartCount();


    const checkoutButton =
        document.getElementById(
            "cartCheckoutButton"
        );


    if (!items.length) {

        cartContent.innerHTML = `

            <div class="cart-empty-state">

                <div class="cart-empty-icon">

                    <i class="fa-solid fa-cart-shopping"></i>

                </div>


                <h3>
                    Your cart is empty
                </h3>


                <p>
                    Add something you love and it will appear here.
                </p>

            </div>
        `;


        cartSubtotalElement.textContent =
            "₹0";

        cartShippingElement.textContent =
            "FREE";

        cartTotalElement.textContent =
            "₹0";


        if (checkoutButton) {
            checkoutButton.disabled =
                true;
        }

        return;
    }


    if (checkoutButton) {
        checkoutButton.disabled =
            false;
    }


    cartContent.innerHTML =
        items.map(item => {

            const key =
                String(
                    item?.cartItemKey ||
                    item?.id ||
                    ""
                );


            const quantity =
                Math.max(
                    1,
                    Number(
                        item?.quantity || 1
                    )
                );


            const image =
                getCartItemImage(item);


            const name =
                getProductName(item);


            const unitPrice =
                getCartItemUnitPrice(item);


            const lineTotal =
                getCartItemTotal(item);


            const shipping =
                getCartItemShipping(item);


            const configurationHtml =
                getConfigurationHtml(
                    item
                );


            return `

                <div
                    class="cart-item-card"
                    data-cart-key="${escapeAttribute(key)}"
                >

                    <div class="cart-item-main">


                        <div class="cart-item-image-wrap">

                            ${
                                image
                                    ? `

                                <img
                                    class="cart-item-image"
                                    src="${escapeAttribute(image)}"
                                    alt="${escapeAttribute(name)}"
                                    loading="lazy"
                                >

                            `
                                    : `

                                <div class="cart-item-image-placeholder">

                                    <i class="fa-solid fa-image"></i>

                                </div>

                            `
                            }

                        </div>


                        <div class="cart-item-info">


                            <div class="cart-item-name-row">

                                <h3 class="cart-item-name">

                                    ${escapeHtml(name)}

                                </h3>


                                <button
                                    type="button"
                                    class="cart-remove-button"
                                    data-action="remove"
                                    data-key="${escapeAttribute(key)}"
                                    aria-label="Remove ${escapeAttribute(name)}"
                                >

                                    <i class="fa-solid fa-trash"></i>

                                </button>

                            </div>


                            <div class="cart-item-price">

                                ₹${formatMoney(unitPrice)}

                            </div>


                            <div class="cart-item-configuration">

                                ${configurationHtml}

                            </div>


                            <div class="cart-item-bottom-row">


                                <div class="cart-quantity-control">


                                    <button
                                        type="button"
                                        class="cart-quantity-button"
                                        data-action="decrease"
                                        data-key="${escapeAttribute(key)}"
                                        aria-label="Decrease quantity"
                                    >
                                        −
                                    </button>


                                    <span class="cart-quantity-value">

                                        ${quantity}

                                    </span>


                                    <button
                                        type="button"
                                        class="cart-quantity-button"
                                        data-action="increase"
                                        data-key="${escapeAttribute(key)}"
                                        aria-label="Increase quantity"
                                    >
                                        +
                                    </button>


                                </div>


                                <strong class="cart-item-total">

                                    ₹${formatMoney(lineTotal)}

                                </strong>


                            </div>


                            <div class="cart-item-shipping">

                                ${
                                    isProductFreeDelivery(getProductSnapshot(item))
                                        ? "Free Delivery"
                                        : (integrationStatus.shiprocket ? "Shiprocket Delivery" : "Standard Delivery")
                                }

                            </div>


                        </div>

                    </div>

                </div>

            `;
        })
        .join("");


    cartSubtotalElement.textContent =
        `₹${formatMoney(
            totals.subtotal
        )}`;


    cartShippingElement.textContent =
        !totals.hasNonFree
            ? "FREE"
            : !totals.hasLiveShipping
                ? "At checkout"
                : totals.shipping <= 0
                    ? "FREE"
                    : `₹${formatMoney(totals.shipping)}`;


    cartTotalElement.textContent =
        `₹${formatMoney(
            totals.total
        )}`;
}


/* ============================================================
   CART ACTIONS
   ============================================================ */

function handleCartAction(event) {

    const button =
        event.target.closest(
            "[data-action]"
        );


    if (!button) {
        return;
    }


    const action =
        button.dataset.action;

    const key =
        button.dataset.key;


    if (!key) {
        return;
    }


    const item =
        getCartItems().find(
            cartItem =>
                String(
                    cartItem?.cartItemKey ||
                    cartItem?.id ||
                    ""
                ) ===
                String(key)
        );


    if (!item) {
        return;
    }


    const currentQuantity =
        Math.max(
            1,
            Number(
                item.quantity || 1
            )
        );


    if (action === "increase") {

        setCartItemQuantity(
            key,
            currentQuantity + 1
        );
    }


    if (action === "decrease") {

        if (currentQuantity <= 1) {

            removeCartItem(
                key
            );

        } else {

            setCartItemQuantity(
                key,
                currentQuantity - 1
            );
        }
    }


    if (action === "remove") {

        removeCartItem(
            key
        );
    }


    renderCartSidebar();
}


/* ============================================================
   OPEN / CLOSE
   ============================================================ */

function openCartSidebar() {

    createCartSidebar();

    renderCartSidebar();

    syncCartIntegrationStatus().then(() => {
        renderCartSidebar();
    }).catch(() => {});


    document.body.classList.add(
        "cart-sidebar-open"
    );


    cartOverlay?.classList.add(
        "show"
    );


    cartSidebar?.classList.add(
        "open"
    );


    cartSidebar?.setAttribute(
        "aria-hidden",
        "false"
    );
}


function closeCartSidebar() {

    document.body.classList.remove(
        "cart-sidebar-open"
    );


    cartOverlay?.classList.remove(
        "show"
    );


    cartSidebar?.classList.remove(
        "open"
    );


    cartSidebar?.setAttribute(
        "aria-hidden",
        "true"
    );
}


/* ============================================================
   CART BUTTON
   ============================================================ */

function connectCartButton() {

    const button =
        document.getElementById(
            "cartButton"
        );


    if (
        !button ||
        button.dataset.cartSidebarConnected === "true"
    ) {
        return;
    }


    button.dataset.cartSidebarConnected =
        "true";


    button.addEventListener(
        "click",
        event => {

            event.preventDefault();

            event.stopPropagation();

            openCartSidebar();

        }
    );
}


/* ============================================================
   SITE SETTINGS
   ============================================================ */

async function loadSiteSettings() {

    try {

        const [snapshot] = await Promise.all([
            getDoc(
                doc(
                    db,
                    "settings",
                    "general"
                )
            ),
            syncCartIntegrationStatus()
        ]);


        if (snapshot.exists()) {

            siteSettings = {

                ...siteSettings,

                ...snapshot.data()

            };
        }

    } catch (error) {

        console.error(
            "Cart site settings error:",
            error
        );
    }


    window.siteSettings =
        siteSettings;


    return siteSettings;
}


/* ============================================================
   ORDER NUMBER

   Uses a transaction so concurrent customers do not receive
   the same order number.
   ============================================================ */

async function generateOrderNumber() {

    const prefix =
        String(
            siteSettings.orderPrefix ||
            "IG"
        )
            .trim()
            .replace(
                /\s+/g,
                ""
            )
            .toUpperCase();


    if (!prefix) {

        throw new Error(
            "Order prefix is not configured in Site Settings."
        );
    }


    const counterRef =
        doc(
            db,
            "counters",
            "orders"
        );


    const nextNumber =
        await runTransaction(
            db,
            async transaction => {

                const snapshot =
                    await transaction.get(
                        counterRef
                    );


                let current =
                    1000;


                if (
                    snapshot.exists()
                ) {

                    current =
                        Number(
                            snapshot.data()
                                ?.current ||
                            1000
                        );
                }


                const next =
                    current + 1;


                transaction.set(
                    counterRef,
                    {
                        current: next
                    },
                    {
                        merge: true
                    }
                );


                return next;
            }
        );


    return `${prefix}-${nextNumber}`;
}


/* ============================================================
   WHATSAPP FORM
   ============================================================ */

function createCartWhatsAppForm() {

    if (
        document.getElementById(
            "cartWhatsAppFormOverlay"
        )
    ) {

        cartWhatsAppFormOverlay =
            document.getElementById(
                "cartWhatsAppFormOverlay"
            );

        return;
    }


    cartWhatsAppFormOverlay =
        document.createElement(
            "div"
        );


    cartWhatsAppFormOverlay.id =
        "cartWhatsAppFormOverlay";


    cartWhatsAppFormOverlay.className =
        "cart-whatsapp-form-overlay";


    cartWhatsAppFormOverlay.innerHTML = `

        <div
            class="cart-whatsapp-form-box"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cartWhatsAppFormTitle"
        >

            <div class="cart-whatsapp-form-header">

                <h2 id="cartWhatsAppFormTitle">

                    Checkout on WhatsApp

                </h2>


                <button
                    type="button"
                    id="cartWhatsAppCloseButton"
                    class="cart-whatsapp-close"
                    aria-label="Close"
                >

                    <i class="fa-solid fa-xmark"></i>

                </button>

            </div>


            <form id="cartWhatsAppForm">


                <div class="cart-form-field">

                    <label for="cartCustomerName">

                        Name
                        <span>*</span>

                    </label>


                    <input
                        id="cartCustomerName"
                        type="text"
                        placeholder="Enter Name"
                        autocomplete="name"
                        required
                    >

                </div>


                <div class="cart-form-field">

                    <label for="cartCustomerPhone">

                        Mobile Number
                        <span>*</span>

                    </label>


                    <input
                        id="cartCustomerPhone"
                        type="tel"
                        inputmode="numeric"
                        placeholder="Enter Mobile Number"
                        autocomplete="tel"
                        maxlength="10"
                        required
                    >

                </div>


                <div class="cart-form-field">

                    <label for="cartCustomerAddress">

                        Address
                        <span>*</span>

                    </label>


                    <textarea
                        id="cartCustomerAddress"
                        rows="3"
                        placeholder="Enter Full Address"
                        autocomplete="street-address"
                        required
                    ></textarea>

                </div>


                <div class="cart-form-field">

                    <label for="cartCustomerPincode">

                        Pincode
                        <span>*</span>

                    </label>


                    <input
                        id="cartCustomerPincode"
                        type="text"
                        inputmode="numeric"
                        placeholder="Enter 6-digit Pincode"
                        maxlength="6"
                        required
                    >

                    <div
                        id="cartWhatsAppShippingStatus"
                        style="margin-top:6px;font-size:12px;color:#a5b4fc;min-height:16px;"
                    ></div>

                </div>


                <button
                    type="submit"
                    id="cartWhatsAppSubmitButton"
                    class="cart-whatsapp-submit-button"
                >

                    <span>
                        Continue to WhatsApp
                    </span>

                    <i class="fa-brands fa-whatsapp"></i>

                </button>


            </form>

        </div>

    `;


    document.body.appendChild(
        cartWhatsAppFormOverlay
    );


    document
        .getElementById(
            "cartWhatsAppCloseButton"
        )
        ?.addEventListener(
            "click",
            closeCartWhatsAppForm
        );


    cartWhatsAppFormOverlay.addEventListener(
        "click",
        event => {

            if (
                event.target ===
                cartWhatsAppFormOverlay
            ) {

                closeCartWhatsAppForm();
            }
        }
    );


    const pinInputEl = document.getElementById("cartCustomerPincode");
    pinInputEl?.addEventListener("input", async () => {
        pinInputEl.value = pinInputEl.value.replace(/\D/g, "").slice(0, 6);
        const statusEl = document.getElementById("cartWhatsAppShippingStatus");
        if (!integrationStatus.shiprocket) {
            if (statusEl) statusEl.textContent = "";
            return;
        }
        const items = getCartItems();
        if (!hasNonFreeCartItems(items)) {
            if (statusEl) statusEl.textContent = "Delivery: FREE";
            return;
        }
        if (pinInputEl.value.length === 6) {
            if (statusEl) statusEl.textContent = "Checking Shiprocket shipping rate...";
            try {
                const quote = await fetchCartShiprocketQuote(pinInputEl.value, items);
                if (statusEl) statusEl.textContent = quote.message || "";
                renderCartSidebar();
            } catch {
                if (statusEl) statusEl.textContent = "Shipping rate will be confirmed shortly.";
            }
        } else if (statusEl) {
            statusEl.textContent = "Enter 6-digit pincode to calculate Shiprocket shipping.";
        }
    });


    document
        .getElementById(
            "cartWhatsAppForm"
        )
        ?.addEventListener(
            "submit",
            submitCartWhatsAppForm
        );
}


async function isCartWhatsappApiConnected() {
    try {
        const resp = await fetch("/api/whatsapp/status", {
            method: "GET",
            cache: "no-store"
        });
        const data = await resp.json().catch(() => null);
        return Boolean(resp.ok && data?.connected);
    } catch {
        return false;
    }
}

async function openCartWhatsAppForm() {

    createCartWhatsAppForm();

    const [connected] = await Promise.all([
        isCartWhatsappApiConnected(),
        syncCartIntegrationStatus()
    ]);
    if (submitBtn) {
        submitBtn.innerHTML = connected
            ? `<span>Place Order</span><i class="fa-solid fa-check"></i>`
            : `<span>Continue to WhatsApp</span><i class="fa-brands fa-whatsapp"></i>`;
    }

    const pinInputEl = document.getElementById("cartCustomerPincode");
    const statusEl = document.getElementById("cartWhatsAppShippingStatus");
    try {
        const savedPin = localStorage.getItem("lastDeliveryPincode") || "";
        if (pinInputEl && !pinInputEl.value && /^\d{6}$/.test(savedPin)) {
            pinInputEl.value = savedPin;
        }
    } catch {
        // ignore
    }

    const items = getCartItems();
    if (!integrationStatus.shiprocket) {
        if (statusEl) statusEl.textContent = "";
    } else if (!hasNonFreeCartItems(items)) {
        if (statusEl) statusEl.textContent = "Delivery: FREE";
    } else if (pinInputEl && /^\d{6}$/.test(pinInputEl.value)) {
        if (statusEl) statusEl.textContent = "Checking Shiprocket shipping rate...";
        fetchCartShiprocketQuote(pinInputEl.value, items).then(q => {
            if (statusEl) statusEl.textContent = q.message || "";
            renderCartSidebar();
        }).catch(() => {});
    } else if (statusEl) {
        statusEl.textContent = "Enter 6-digit pincode to calculate Shiprocket shipping.";
    }

    cartWhatsAppFormOverlay?.classList.add(
        "show"
    );


    setTimeout(
        () => {

            document
                .getElementById(
                    "cartCustomerName"
                )
                ?.focus();

        },
        50
    );
}


function closeCartWhatsAppForm() {

    cartWhatsAppFormOverlay?.classList.remove(
        "show"
    );
}


async function buildCartCheckoutItems(items) {

    return Promise.all(
        items.map(async item => {

            const snapshot =
                getProductSnapshot(item);

            const productId =
                getProductId(item);

            let fullProduct = {
                ...snapshot,
                id: productId || snapshot?.id || null,
                name: getProductName(item),
                images:
                    Array.isArray(snapshot?.images) &&
                    snapshot.images.length
                        ? snapshot.images
                        : (getCartItemImage(item) ? [getCartItemImage(item)] : [])
            };

            if (
                productId &&
                (
                    !fullProduct.paymentSettings ||
                    !fullProduct.shipping ||
                    !Array.isArray(fullProduct.customOptions) ||
                    !fullProduct.packageDimensions
                )
            ) {

                try {

                    const productSnap =
                        await getDoc(
                            doc(
                                db,
                                "products",
                                productId
                            )
                        );

                    if (productSnap.exists()) {

                        fullProduct = {
                            ...fullProduct,
                            ...productSnap.data(),
                            id: productSnap.id
                        };
                    }

                } catch (error) {

                    console.error(
                        "Cart product fetch error:",
                        error
                    );
                }
            }

            return {

                product: fullProduct,

                color: item?.color || null,

                size: item?.size || null,

                options: item?.options || {},

                optionValues: item?.optionValues || {},

                imageLinks: item?.imageLinks || {},

                quantity: Math.max(
                    1,
                    Number(item?.quantity || 1)
                ),

                finalPrice: getCartItemUnitPrice(item)

            };
        })
    );
}


async function checkoutFromCart() {

    const items =
        getCartItems();

    if (!items.length) {
        return;
    }

    const auth = await requireCustomerLogin({
        subtitle: "Please sign in to proceed to checkout."
    });

    if (!auth.allowed) {
        return;
    }

    if (auth.customer) {
        const nameEl = document.getElementById("cartCustomerName");
        const phoneEl = document.getElementById("cartCustomerPhone");
        const addrEl = document.getElementById("cartCustomerAddress");
        const pinEl = document.getElementById("cartCustomerPincode");
        if (nameEl && !nameEl.value.trim() && auth.customer.name) {
            nameEl.value = auth.customer.name;
        }
        if (phoneEl && !phoneEl.value.trim() && auth.customer.phone) {
            const digits = String(auth.customer.phone).replace(/\D/g, "");
            phoneEl.value = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
        }
        const addr = auth.customer.address || {};
        const fullAddr = [addr.line1, addr.line2, addr.city, addr.state].filter(Boolean).join(", ");
        if (addrEl && !addrEl.value.trim() && fullAddr) {
            addrEl.value = fullAddr;
        }
        if (pinEl && !pinEl.value.trim() && addr.pincode) {
            pinEl.value = addr.pincode;
        }
    }


    const checkoutButton =
        document.getElementById(
            "cartCheckoutButton"
        );

    const previousLabel =
        checkoutButton?.innerHTML || "";


    if (checkoutButton) {

        checkoutButton.disabled = true;
    }


    try {

        await loadSiteSettings();

        const razorpayReady = Boolean(
            integrationStatus.razorpay &&
            siteSettings.razorpayKeyId
        );

        if (
            siteSettings.orderButton === "buyNow" &&
            razorpayReady
        ) {

            const checkoutItems =
                await buildCartCheckoutItems(
                    items
                );

            const checkoutData = {

                source: "cart",

                fromCart: true,

                items: checkoutItems,

                site: {

                    companyName:
                        siteSettings.companyName ||
                        "",

                    email:
                        siteSettings.email ||
                        "",

                    logoUrl:
                        siteSettings.logoUrl ||
                        "",

                    razorpayKeyId:
                        siteSettings.razorpayKeyId ||
                        ""

                }

            };

            localStorage.setItem(
                "checkoutData",
                JSON.stringify(
                    checkoutData
                )
            );

            closeCartSidebar();

            location.href = "order";

            return;
        }


        openCartWhatsAppForm();

    } catch (error) {

        console.error(
            "Cart checkout error:",
            error
        );

        alert(
            "Unable to prepare checkout. Please try again."
        );

    } finally {

        if (checkoutButton) {

            checkoutButton.disabled =
                !getCartItems().length;

            if (previousLabel) {
                checkoutButton.innerHTML =
                    previousLabel;
            }
        }
    }
}


/* ============================================================
   CUSTOMER FORM VALIDATION
   ============================================================ */

function getCustomerFormData() {

    const name =
        String(
            document
                .getElementById(
                    "cartCustomerName"
                )
                ?.value ||
            ""
        ).trim();


    const phone =
        String(
            document
                .getElementById(
                    "cartCustomerPhone"
                )
                ?.value ||
            ""
        ).replace(
            /\D/g,
            ""
        );


    const address =
        String(
            document
                .getElementById(
                    "cartCustomerAddress"
                )
                ?.value ||
            ""
        ).trim();


    const pincode =
        String(
            document
                .getElementById(
                    "cartCustomerPincode"
                )
                ?.value ||
            ""
        ).replace(
            /\D/g,
            ""
        );


    if (!name) {

        alert(
            "Please enter your name."
        );

        return null;
    }


    if (
        !/^[6-9]\d{9}$/.test(
            phone
        )
    ) {

        alert(
            "Please enter a valid 10-digit mobile number."
        );

        return null;
    }


    if (!address) {

        alert(
            "Please enter your address."
        );

        return null;
    }


    if (
        !/^\d{6}$/.test(
            pincode
        )
    ) {

        alert(
            "Please enter a valid 6-digit pincode."
        );

        return null;
    }


    return {
        name,
        phone,
        address,
        pincode
    };
}


/* ============================================================
   WHATSAPP PRODUCT BLOCK
   ============================================================ */

function buildWhatsAppProductBlock(
    item,
    index
) {

    const productId =
        getProductId(item);


    const productName =
        getProductName(item);


    const quantity =
        Math.max(
            1,
            Number(
                item?.quantity || 1
            )
        );


    const unitPrice =
        getCartItemUnitPrice(
            item
        );


    const productTotal =
        getCartItemTotal(
            item
        );


    const shipping =
        getCartItemShipping(
            item
        );


    const color =
        getColorValue(item);


    const size =
        getSizeValue(item);


    const options =
        getCustomOptionEntries(
            item
        );


    const productUrl =
        productId
            ? `${window.location.origin}/product?id=${encodeURIComponent(productId)}`
            : "";


    let block =
        `*${index + 1}. ${productName}*\n`;


    block +=
        `Quantity: ${quantity}\n`;


    block +=
        `Unit Price: ₹${formatMoney(unitPrice)}\n`;


    if (color) {

        block +=
            `Color: ${color}\n`;
    }


    if (size) {

        block +=
            `Size: ${size}\n`;
    }


    options.forEach(
        option => {

            block +=
                `${option.label}: ${option.value}\n`;


            if (option.imageLink) {

                block +=
                    `Image: ${option.imageLink}\n`;
            }
        }
    );


    block +=
        `Delivery: ${
            isProductFreeDelivery(getProductSnapshot(item))
                ? "FREE"
                : (integrationStatus.shiprocket ? "Shiprocket" : "Standard")
        }\n`;


    block +=
        `Product Total: ₹${formatMoney(productTotal)}\n`;


    if (productUrl) {

        block +=
            `Product Link: ${productUrl}\n`;
    }


    return block;
}


/* ============================================================
   WHATSAPP MESSAGE
   ============================================================ */

function buildCartWhatsAppMessage(
    customer,
    orderNumber,
    items,
    totals
) {

    const companyName =
        String(
            siteSettings.companyName ||
            "ShopCom Store"
        ).trim();


    let message =
        `*NEW ORDER — ${companyName}*\n`;


    message +=
        `*Order No:* ${orderNumber}\n\n`;


    message +=
        `*CUSTOMER DETAILS*\n`;


    message +=
        `Name: ${customer.name}\n`;


    message +=
        `Mobile: ${customer.phone}\n`;


    message +=
        `Address: ${customer.address}\n`;


    message +=
        `Pincode: ${customer.pincode}\n\n`;


    message +=
        `------------------------------\n`;


    message +=
        `*ORDER DETAILS*\n`;


    message +=
        `------------------------------\n\n`;


    items.forEach(
        (item, index) => {

            message +=
                buildWhatsAppProductBlock(
                    item,
                    index
                );


            message +=
                `\n------------------------------\n\n`;
        }
    );


    message +=
        `*PRICE BREAKDOWN*\n`;


    message +=
        `Subtotal: ₹${formatMoney(
            totals.subtotal
        )}\n`;


    message +=
        `Shipping: ${
            totals.shipping <= 0
                ? "FREE"
                : `₹${formatMoney(
                    totals.shipping
                )}`
        }\n`;


    message +=
        `*Grand Total: ₹${formatMoney(
            totals.total
        )}*\n\n`;


    message +=
        `Please confirm my order. Thank you!`;


    return message;
}


/* ============================================================
   BUILD FIRESTORE ORDER ITEMS

   IMPORTANT:
   The existing normal checkout stores each item with:
   productId
   productName
   productImage
   quantity
   variants
   customOptions
   lineSubtotal
   shipping

   We use the same structure here.
   ============================================================ */

function buildOrderItems(items) {

    return items.map(
        item => {

            const product =
                getProductSnapshot(
                    item
                );


            const productId =
                getProductId(item);


            const productName =
                getProductName(item);


            const productImage =
                getCartItemImage(item);


            const quantity =
                Math.max(
                    1,
                    Number(
                        item?.quantity || 1
                    )
                );


            const lineTotal =
                getCartItemTotal(
                    item
                );


            const shipping =
                getCartItemShipping(
                    item
                );


            const optionValues =
                item?.optionValues ||
                {};


            const optionPrices =
                item?.customOptionPrices ||
                item?.options ||
                {};


            const imageLinks =
                item?.imageLinks ||
                {};


            const customOptions =
                Array.isArray(
                    product?.customOptions
                )
                    ? product.customOptions
                    : [];


            const optionKeys = [
                ...new Set([
                    ...Object.keys(
                        optionValues
                    ),

                    ...Object.keys(
                        optionPrices
                    ),

                    ...Object.keys(
                        imageLinks
                    )
                ])
            ];


            const normalizedCustomOptions =
                optionKeys
                    .map(
                        key => {

                            const index =
                                Number(
                                    key
                                );


                            const option =
                                Number.isInteger(
                                    index
                                )
                                    ? customOptions[
                                        index
                                    ]
                                    : null;


                            let value =
                                optionValues[
                                    key
                                ];


                            if (
                                value ===
                                    undefined ||
                                value ===
                                    null ||
                                value ===
                                    ""
                            ) {

                                value =
                                    optionPrices[
                                        key
                                    ];
                            }


                            if (
                                value &&
                                typeof value ===
                                    "object"
                            ) {

                                value =
                                    value.name ??
                                    value.value ??
                                    value.label ??
                                    "";
                            }


                            value =
                                String(
                                    value ??
                                    ""
                                ).trim();


                            const image =
                                imageLinks[
                                    key
                                ] ||
                                null;


                            if (
                                !value &&
                                !image
                            ) {

                                return null;
                            }


                            return {

                                label:
                                    String(
                                        option?.label ||
                                        `Option ${
                                            Number.isInteger(
                                                index
                                            )
                                                ? index + 1
                                                : key
                                        }`
                                    ).trim(),

                                value:
                                    value ||
                                    "Selected",

                                image

                            };
                        }
                    )
                    .filter(
                        Boolean
                    );


            return {

                cartItemKey:
                    item?.cartItemKey ||
                    null,


                productId:
                    productId ||
                    null,


                productName:
                    productName ||
                    "",


                productImage:
                    productImage ||
                    "",


                categoryId:
                    product?.categoryId ||
                    null,


                tags:
                    Array.isArray(
                        product?.tags
                    )
                        ? product.tags
                        : [],


                quantity,


                unitPrice:
                    getCartItemUnitPrice(
                        item
                    ),


                /*
                   IMPORTANT:
                   Normal checkout calls this
                   lineSubtotal.
                */

                lineSubtotal:
                    Number(
                        lineTotal
                    ),


                /*
                   Keep lineTotal too.
                */

                lineTotal:
                    Number(
                        lineTotal
                    ),


                variants: {

                    color:
                        item?.color ||
                        null,

                    size:
                        item?.size ||
                        null

                },


                /*
                   IMPORTANT:
                   Admin expects an ARRAY here,
                   not the raw options object.
                */

                customOptions:
                    normalizedCustomOptions,


                /*
                   Preserve raw cart configuration.
                */

                options:
                    item?.options ||
                    {},


                optionValues,


                customOptionPrices:
                    item?.customOptionPrices ||
                    Object.values(
                        item?.options ||
                        {}
                    ),


                imageLinks,


                shipping:
                    Number(
                        shipping
                    ),

                packageDimensions: resolveCartItemPackageDimensions(item),

                productLink:
                    productId

                        ? `${window.location.origin}/product?id=${encodeURIComponent(productId)}`

                        : ""

            };
        }
    );
}


/* ============================================================
   SAVE CART ORDER

   This is the main fix for the admin Orders page.
   ============================================================ */

function aggregateCartOrderPackageDimensions(orderItems) {
    let totalWeight = 0;
    let hasWeight = false;
    let maxLength = 0;
    let maxBreadth = 0;
    let maxHeight = 0;

    for (const item of orderItems) {
        const qty = Math.max(1, Number(item?.quantity || 1));
        const d = item?.packageDimensions || {};
        if (Number(d.weight) > 0) {
            totalWeight += Number(d.weight) * qty;
            hasWeight = true;
        }
        if (Number(d.length) > maxLength) maxLength = Number(d.length);
        if (Number(d.breadth) > maxBreadth) maxBreadth = Number(d.breadth);
        if (Number(d.height) > maxHeight) maxHeight = Number(d.height);
    }

    if (!hasWeight && !maxLength && !maxBreadth && !maxHeight) {
        return null;
    }

    return {
        weight: hasWeight ? Math.round(totalWeight * 100) / 100 : null,
        length: maxLength > 0 ? Math.round(maxLength * 100) / 100 : null,
        breadth: maxBreadth > 0 ? Math.round(maxBreadth * 100) / 100 : null,
        height: maxHeight > 0 ? Math.round(maxHeight * 100) / 100 : null
    };
}

function showCartOrderSuccessPopup(orderNumber, autoSent) {
    document.getElementById("cartWaSuccessOverlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "cartWaSuccessOverlay";
    overlay.style.cssText = "position:fixed;inset:0;z-index:999999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,0.72);backdrop-filter:blur(5px);";

    const box = document.createElement("div");
    box.style.cssText = "width:min(380px,100%);padding:30px 24px;border-radius:20px;background:#1b1b1f;color:#fff;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.45);";

    const msg = autoSent
        ? "Thank you! Your order confirmation has been sent automatically to your WhatsApp."
        : "Thank you! Your order has been received successfully.";

    box.innerHTML = `
        <div style="width:68px;height:68px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:#20d879;color:#fff;font-size:40px;font-weight:700;">✓</div>
        <h2 style="margin:0 0 10px;font-size:22px;font-weight:700;color:#fff;">Order Placed Successfully!</h2>
        <p style="margin:0 auto 18px;color:#c9c9ce;font-size:15px;line-height:1.45;">${escapeHtml(msg)}</p>
        <div style="margin-bottom:22px;font-size:15px;color:#dddddf;">Order No: <strong style="color:#fff;">${escapeHtml(orderNumber)}</strong></div>
        <button type="button" id="cartWaSuccessCloseBtn" style="width:100%;height:46px;border:none;border-radius:12px;background:#20d879;color:#fff;font-size:15px;font-weight:700;cursor:pointer;">Continue Shopping</button>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    document.getElementById("cartWaSuccessCloseBtn")?.addEventListener("click", () => {
        overlay.remove();
    });
}

async function saveCartOrder(
    customer,
    items,
    totals
) {

    const orderItems =
        buildOrderItems(
            items
        );

    const firstItem =
        orderItems[0] ||
        null;

    const packageDimensions =
        aggregateCartOrderPackageDimensions(orderItems);

    const orderData = {

        customer: {

            name:
                customer.name,

            phone:
                customer.phone,

            address:
                customer.address,

            pincode:
                customer.pincode

        },

        productId:
            firstItem?.productId ||
            null,

        productName:
            firstItem?.productName ||
            "",

        productImage:
            firstItem?.productImage ||
            "",

        categoryId:
            firstItem?.categoryId ||
            null,

        tags:
            Array.isArray(
                firstItem?.tags
            )
                ? firstItem.tags
                : [],

        variants:
            firstItem?.variants ||
            {
                color: null,
                size: null
            },

        customOptions:
            firstItem?.customOptions ||
            [],

        productLink:
            firstItem?.productLink ||
            "",

        items:
            orderItems,

        packageDimensions,

        pricing: {

            subTotal:
                Number(
                    totals.subtotal
                ),

            subtotal:
                Number(
                    totals.subtotal
                ),

            shipping:
                Number(
                    totals.shipping
                ),

            finalAmount:
                Number(
                    totals.total
                ),

            totalAmount:
                Number(
                    totals.total
                )

        },

        payment: {

            mode:
                "whatsapp",

            status:
                "pending",

            paymentId:
                null,

            paidAmount:
                0,

            balanceAmount:
                Number(
                    totals.total
                )

        },

        orderStatus:
            "pending",

        source:
            "cart-whatsapp",

        companyName:
            siteSettings.companyName ||
            "ShopCom Store",

        orderPrefix:
            siteSettings.orderPrefix ||
            "IG",

        createdAt:
            Date.now()

    };

    return createStoreOrder(orderData);
}


/* ============================================================
   SUBMIT WHATSAPP CHECKOUT
   ============================================================ */

async function submitCartWhatsAppForm(
    event
) {

    event.preventDefault();


    const customer =
        getCustomerFormData();


    if (!customer) {
        return;
    }


    const items =
        getCartItems();


    if (!items.length) {

        closeCartWhatsAppForm();

        renderCartSidebar();

        alert(
            "Your cart is empty."
        );

        return;
    }


    const submitButton =
        document.getElementById(
            "cartWhatsAppSubmitButton"
        );


    if (submitButton) {

        submitButton.disabled =
            true;


        submitButton.innerHTML = `

            <span>
                Creating Order...
            </span>

            <i class="fa-solid fa-spinner fa-spin"></i>

        `;
    }


    try {

        await loadSiteSettings();

        const waConnected = await isCartWhatsappApiConnected();

        const whatsappNumber =
            String(
                siteSettings.whatsapp ||
                ""
            ).replace(
                /\D/g,
                ""
            );


        if (!waConnected && !whatsappNumber) {

            throw new Error(
                "WhatsApp number is not configured in Site Settings."
            );
        }


        let liveShipping = 0;
        if (integrationStatus.shiprocket && hasNonFreeCartItems(items)) {
            try {
                const quote = await fetchCartShiprocketQuote(customer.pincode, items);
                liveShipping = Number(quote?.charge || 0);
            } catch {
                liveShipping = 0;
            }
        }

        const totals =
            calculateCartTotals(
                items,
                liveShipping
            );

        const created = await saveCartOrder(
            customer,
            items,
            totals
        );

        const orderNumber = created.orderNumber;
        const autoSent = Boolean(created.whatsappAutoSent || waConnected);


        items.forEach(
            item => {

                const key =
                    item?.cartItemKey ||
                    item?.id;


                if (key) {

                    removeCartItem(
                        key
                    );
                }
            }
        );


        closeCartWhatsAppForm();

        closeCartSidebar();

        renderCartSidebar();


        if (!autoSent && whatsappNumber) {

            const message =
                buildCartWhatsAppMessage(
                    customer,
                    orderNumber,
                    items,
                    totals
                );

            const whatsappUrl =
                `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
                    message
                )}`;

            window.location.href =
                whatsappUrl;
            return;
        }

        showCartOrderSuccessPopup(orderNumber, autoSent);

    }
    catch (error) {

        console.error(
            "Cart WhatsApp checkout failed:",
            error
        );


        alert(
            error?.message ||
            "Order failed. Please try again."
        );

    }
    finally {

        if (submitButton) {

            submitButton.disabled =
                false;


            submitButton.innerHTML = `

                <span>
                    Continue to WhatsApp
                </span>

                <i class="fa-brands fa-whatsapp"></i>

            `;
        }
    }
}


/* ============================================================
   CART UPDATED EVENT
   ============================================================ */

window.addEventListener(
    "cartUpdated",
    () => {

        updateCartCount();


        if (
            cartSidebar?.classList.contains(
                "open"
            )
        ) {

            renderCartSidebar();
        }

    }
);


/* ============================================================
   ESCAPE KEY
   ============================================================ */

window.addEventListener(
    "keydown",
    event => {

        if (
            event.key !==
            "Escape"
        ) {

            return;
        }


        closeCartWhatsAppForm();

        closeCartSidebar();

    }
);


/* ============================================================
   INIT
   ============================================================ */

function initCartSidebar() {

    createCartSidebar();

    createCartWhatsAppForm();

    connectCartButton();

    updateCartCount();

    loadSiteSettings();


    /*
       Topbar markup may be inserted shortly
       after page load.
    */

    setTimeout(
        connectCartButton,
        100
    );


    setTimeout(
        connectCartButton,
        500
    );
}


if (
    document.readyState ===
    "loading"
) {

    document.addEventListener(

        "DOMContentLoaded",

        initCartSidebar,

        {
            once: true
        }

    );

}
else {

    initCartSidebar();

}


/* ============================================================
   GLOBAL ACCESS
   ============================================================ */

window.openCartSidebar =
    openCartSidebar;

window.closeCartSidebar =
    closeCartSidebar;

window.renderCartSidebar =
    renderCartSidebar;