/* ======================================================
   ORDER / CHECKOUT PAGE

   FEATURES
   ------------------------------------------------------
   ✓ Single product checkout
   ✓ Multiple product checkout
   ✓ Product variants
   ✓ Size-specific shipping
   ✓ Common shipping
   ✓ Free shipping
   ✓ Payment-method discount
   ✓ Coupon discount
   ✓ Coupon free shipping
   ✓ STACK / REPLACE / BEST
   ✓ Product-specific coupons
   ✓ Shipping in summary
   ✓ Shipping in price breakdown
   ✓ Advance payment
   ✓ Razorpay
   ✓ WhatsApp
   ✓ Common checkout note
====================================================== */

import { db } from "./cloudflare-api.js";

import {
    collection,
    doc,
    getDoc,
    getDocs
} from "./cloudflare-api.js";

import { createStoreOrder } from "./order-api.js";

import { clearCart } from "./cart.js";
import {
    getCustomerSession,
    isCustomerAccountsEnabled,
    requireCustomerLogin
} from "./customer-auth.js";


/* ======================================================
   GLOBAL STATE
====================================================== */

let orderData = null;

let siteSettings = {

    companyName: "",
    whatsapp: "",
    email: "",
    logoUrl: "",
    faviconUrl: "",
    websiteTitle: "",
    metaDescription: "",
    metaKeywords: "",
    razorpayKeyId: "",
    orderPrefix: "SC"

};

let integrationStatus = {
    shiprocket: false,
    razorpay: false,
    whatsapp: false
};

async function loadIntegrationStatus() {
    try {
        const resp = await fetch("/api/integrations/public", {
            method: "GET",
            cache: "no-store",
            headers: { Accept: "application/json" }
        });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data && typeof data === "object") {
            integrationStatus = {
                shiprocket: Boolean(data.shiprocket),
                razorpay: Boolean(data.razorpay),
                whatsapp: Boolean(data.whatsapp)
            };
        }
    } catch {
        // fail closed
    }
    return integrationStatus;
}


/*
   All checkout items.

   This supports:
   checkoutData.items
   checkoutData.products
   checkoutData.cart

   and old:
   checkoutData.product
*/
let orderItems = [];


/*
   Original subtotal before discounts.
*/
let subTotal = 0;


/*
   Original shipping before free shipping.
*/
let originalShipping = 0;


/*
   Final shipping after free shipping.
*/
let shippingAmount = 0;


/*
   Payment method discount.
*/
let paymentDiscount = 0;


/*
   Coupon discount.
*/
let couponDiscount = 0;


/*
   Actual discount applied after
   STACK / REPLACE / BEST.
*/
let totalDiscount = 0;


/*
   Final amount.
*/
let finalAmount = 0;


/*
   Currently applied coupon.
*/
let appliedCoupon = null;


/*
   Available coupons.
*/
let availableCoupons = [];


/*
   Payment mode.
*/
let selectedPaymentMode = "online";


/*
   Order number.
*/
let orderNumber = null;


/*
   Prevent double order submission.
*/
let orderSubmitting = false;

let whatsappApiConnected = false;

async function checkWhatsappApiConnected() {
    try {
        const resp = await fetch("/api/whatsapp/status", {
            method: "GET",
            cache: "no-store"
        });
        const data = await resp.json().catch(() => null);
        whatsappApiConnected = Boolean(resp.ok && data?.connected);
        return whatsappApiConnected;
    } catch {
        whatsappApiConnected = false;
        return false;
    }
}


/*
   Common checkout note.

   This is NOT loaded from settings.
   Change the text here whenever required.
*/
const CHECKOUT_NOTE =
    "Please check your product details, customization and delivery information carefully before placing the order.";


/* ======================================================
   LOAD SITE SETTINGS
====================================================== */

async function loadSiteSettings() {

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


        if (snapshot.exists()) {

            siteSettings = {

                ...siteSettings,

                ...snapshot.data()

            };

        }


        window.siteSettings =
            siteSettings;


        applySiteSettings();


        return siteSettings;

    }

    catch (error) {

        console.error(
            "Site settings loading error:",
            error
        );


        window.siteSettings =
            siteSettings;


        return siteSettings;

    }

}


/* ======================================================
   APPLY SITE SETTINGS
====================================================== */

function applySiteSettings() {

    const companyName =
        siteSettings.companyName ||
        "";


    document.title =
        siteSettings.websiteTitle ||
        companyName;


    document
        .querySelectorAll(
            "[data-company-name]"
        )
        .forEach(
            element => {

                element.textContent =
                    companyName;

            }
        );


    document
        .querySelectorAll(
            "[data-site-logo]"
        )
        .forEach(
            image => {

                if (
                    siteSettings.logoUrl
                ) {

                    image.src =
                        siteSettings.logoUrl;

                }


                image.alt =
                    companyName;

            }
        );


    if (
        siteSettings.faviconUrl
    ) {

        let favicon =
            document.querySelector(
                'link[rel="icon"]'
            );


        if (!favicon) {

            favicon =
                document.createElement(
                    "link"
                );


            favicon.rel =
                "icon";


            document.head.appendChild(
                favicon
            );

        }


        favicon.href =
            siteSettings.faviconUrl;

    }


    if (
        siteSettings.metaDescription
    ) {

        let meta =
            document.querySelector(
                'meta[name="description"]'
            );


        if (!meta) {

            meta =
                document.createElement(
                    "meta"
                );


            meta.name =
                "description";


            document.head.appendChild(
                meta
            );

        }


        meta.content =
            siteSettings.metaDescription;

    }

}


/* ======================================================
   LOAD ORDER
====================================================== */

function prefillOrderFormFromCustomer(loggedInCustomer) {
    if (!loggedInCustomer) return;
    const nameEl = document.getElementById("custName");
    const phoneEl = document.getElementById("custPhone");
    const addrEl = document.getElementById("custAddress");
    const pinEl = document.getElementById("custPincode");

    if (nameEl && !nameEl.value.trim() && loggedInCustomer.name) {
        nameEl.value = loggedInCustomer.name;
    }
    if (phoneEl && !phoneEl.value.trim() && loggedInCustomer.phone) {
        const digits = String(loggedInCustomer.phone).replace(/\D/g, "");
        phoneEl.value = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    }
    const addr = loggedInCustomer.address || {};
    const fullAddress = [addr.line1, addr.line2, addr.city, addr.state].filter(Boolean).join(", ");
    if (addrEl && !addrEl.value.trim() && fullAddress) {
        addrEl.value = fullAddress;
    }
    if (pinEl && !pinEl.value.trim() && addr.pincode) {
        pinEl.value = addr.pincode;
    }
}

async function loadOrder() {

    try {

        const [, , , accountsEnabled, loggedInCustomer] = await Promise.all([
            loadSiteSettings(),
            checkWhatsappApiConnected(),
            loadIntegrationStatus(),
            isCustomerAccountsEnabled().catch(() => false),
            getCustomerSession().catch(() => null)
        ]);

        if (loggedInCustomer) {
            prefillOrderFormFromCustomer(loggedInCustomer);
        } else if (accountsEnabled) {
            requireCustomerLogin({
                subtitle: "Please sign in to complete your checkout."
            }).then((auth) => {
                if (auth?.customer) {
                    prefillOrderFormFromCustomer(auth.customer);
                }
            });
        }


        const raw =
            localStorage.getItem(
                "checkoutData"
            );


        if (!raw) {

            alert(
                "No product selected"
            );


            location.href =
                "shop";


            return;

        }


        orderData =
            JSON.parse(
                raw
            );


        if (!orderData) {

            alert(
                "Invalid checkout data"
            );


            location.href =
                "shop";


            return;

        }


        /*
           Convert checkout data into
           standard orderItems array.
        */

        orderItems =
            normalizeCheckoutItems(
                orderData
            );


        if (!orderItems.length) {

            alert(
                "No products selected"
            );


            location.href =
                "shop";


            return;

        }


        await hydrateOrderItems();


        /*
           Calculate base subtotal and shipping before rendering summary.
        */

        calculateSubtotal();

        calculateOriginalShipping();


        /*
           Render products.
        */

        renderSummary();


        /*
           Setup payment methods.
        */

        setupPaymentModes();


        /*
           Load coupons.
        */

        await loadCoupons();


        /*
           Calculate everything and initialize Shiprocket shipping quote.
        */

        recalcPrice();


        updateAdvancePaymentInfo();


        /*
           Render common checkout note.
        */

        renderCheckoutNote();

        setupShippingQuoteListeners();
        await fetchLiveShippingQuote({ silent: true });

        try {
            const checkoutValue = orderItems.reduce(
                (sum, item) => sum + (Number(item?.unitPrice ?? item?.price ?? 0) || 0) * Math.max(1, Number(item?.quantity || 1) || 1),
                0
            );
            window.__trackMetaEvent?.("InitiateCheckout", {
                content_ids: orderItems.map((i) => i.productId || i.id).filter(Boolean),
                num_items: orderItems.reduce((sum, i) => sum + Math.max(1, Number(i?.quantity || 1) || 1), 0),
                content_type: "product",
                currency: "INR",
                value: checkoutValue
            });
        } catch {}


        console.log(
            "Order data loaded:",
            orderData
        );


        console.log(
            "Normalized order items:",
            orderItems
        );

    }

    catch (error) {

        console.error(
            "Order loading error:",
            error
        );


        showOrderPopup(
            false,
            "Unable to Load Order",
            "We could not load your order details. Please try again."
        );

    }

}


/* ======================================================
   NORMALIZE CHECKOUT ITEMS
====================================================== */

function normalizeCheckoutItems(
    data
) {

    let rawItems = [];


    /*
       New multiple-product format
    */

    if (
        Array.isArray(
            data.items
        ) &&
        data.items.length
    ) {

        rawItems =
            data.items;

    }


    /*
       Alternative multiple-product format
    */

    else if (
        Array.isArray(
            data.products
        ) &&
        data.products.length
    ) {

        rawItems =
            data.products;

    }


    /*
       Alternative cart format
    */

    else if (
        Array.isArray(
            data.cart
        ) &&
        data.cart.length
    ) {

        rawItems =
            data.cart;

    }


    /*
       Existing single product format
    */

    else if (
        data.product
    ) {

        rawItems = [

            {

                product:
                    data.product,

                color:
                    data.color ||
                    null,

                size:
                    data.size ||
                    null,

                options:
                    data.options ||
                    {},

                optionValues:
                    data.optionValues ||
                    {},

                imageLinks:
                    data.imageLinks ||
                    {},

                quantity:
                    Number(
                        data.quantity ||
                        1
                    ),

                finalPrice:
                    data.finalPrice

            }

        ];

    }


    return rawItems
        .map(
            item => {

                /*
                   Some carts may directly contain
                   product properties.
                */

                const product =
                    item.product ||
                    item.productSnapshot ||
                    item;


                return {

                    product,

                    color:
                        item.color ||
                        null,

                    size:
                        item.size ||
                        null,

                    options:
                        item.options ||
                        {},

                    optionValues:
                        item.optionValues ||
                        {},

                    imageLinks:
                        item.imageLinks ||
                        {},

                    quantity:
                        Math.max(
                            Number(
                                item.quantity ||
                                1
                            ),
                            1
                        ),

                    finalPrice:
                        item.finalPrice ??
                        item.price

                };

            }
        );

}


/* ======================================================
   HYDRATE ORDER ITEMS FROM D1
====================================================== */

async function hydrateOrderItems() {

    await Promise.all(
        orderItems.map(async item => {

            const product =
                item.product || {};

            const productId =
                product.id ||
                item.productId ||
                null;

            if (
                !productId ||
                (
                    product.paymentSettings &&
                    product.shipping &&
                    Array.isArray(product.customOptions) &&
                    product.packageDimensions
                )
            ) {
                return;
            }

            try {

                const snap =
                    await getDoc(
                        doc(
                            db,
                            "products",
                            productId
                        )
                    );

                if (snap.exists()) {

                    item.product = {
                        ...product,
                        ...snap.data(),
                        id: snap.id
                    };
                }

            } catch (error) {

                console.error(
                    "Order product hydration error:",
                    error
                );
            }
        })
    );
}


/* ======================================================
   GET ITEM UNIT PRICE
====================================================== */

function getItemUnitPrice(
    item
) {

    /*
       If checkout already calculated
       finalPrice, use it.

       This is useful because your product
       page may already calculate:

       base price
       + color
       + size
       + custom options
    */

    if (
        item.finalPrice !== undefined &&
        item.finalPrice !== null &&
        item.finalPrice !== ""
    ) {

        const value =
            Number(
                item.finalPrice
            );


        if (
            Number.isFinite(
                value
            )
        ) {

            return Math.max(
                value,
                0
            );

        }

    }


    const product =
        item.product ||
        {};


    const base =
        Number(
            product.basePrice || 0
        );

    const sale =
        Number(
            product.salePrice || 0
        );

    let price =
        sale > 0 && sale < base
            ? sale
            : base > 0
                ? base
                : Number(product.price || 0);


    /*
       COLOR PRICE
    */

    if (
        item.color
    ) {

        price +=
            Number(
                item.color.price ||
                0
            );

    }


    /*
       SIZE PRICE

       If size object already contains price,
       use it.
    */

    if (
        item.size
    ) {

        price +=
            Number(
                item.size.price ||
                0
            );

    }


    /*
       CUSTOM OPTION PRICES

       Calculate only when finalPrice was
       not already supplied.
    */

    const customOptions =
        product.customOptions ||
        [];


    Object
        .keys(
            item.options ||
            {}
        )
        .forEach(
            index => {

                const option =
                    customOptions[index];


                if (!option) {

                    return;

                }


                price +=
                    Number(
                        option.price ||
                        0
                    );

            }
        );


    return Math.max(
        price,
        0
    );

}


/* ======================================================
   CALCULATE SUBTOTAL
====================================================== */

function calculateSubtotal() {

    subTotal = 0;


    orderItems.forEach(
        item => {

            const unitPrice =
                getItemUnitPrice(
                    item
                );


            const quantity =
                Math.max(
                    Number(
                        item.quantity ||
                        1
                    ),
                    1
                );


            item.calculatedUnitPrice =
                unitPrice;


            item.calculatedQuantity =
                quantity;


            item.calculatedSubtotal =
                unitPrice *
                quantity;


            subTotal +=
                item.calculatedSubtotal;

        }
    );


    subTotal =
        Math.round(
            subTotal *
            100
        ) / 100;

}


/* ======================================================
   SHIPPING HELPERS (SHIPROCKET + FREE DELIVERY)
====================================================== */

function isProductFreeDelivery(product) {
    return Boolean(
        product?.freeDelivery === true ||
        product?.shipping?.freeDelivery === true
    );
}

function resolveItemPackageDimensions(item) {
    const product = item?.product || {};
    const prodDims =
        product?.packageDimensions && typeof product.packageDimensions === "object"
            ? product.packageDimensions
            : {};

    const rawSize = item?.size || null;
    const sizeName = String(
        typeof rawSize === "object"
            ? (rawSize?.name ?? rawSize?.value ?? rawSize?.label ?? "")
            : (rawSize ?? "")
    ).trim().toLowerCase();

    const productSizes = product?.variants?.sizes || product?.sizes || [];
    const matchedSize =
        sizeName && Array.isArray(productSizes)
            ? productSizes.find(
                s => String(s?.name || "").trim().toLowerCase() === sizeName
            ) || null
            : null;

    const sizeObj = (rawSize && typeof rawSize === "object" ? rawSize : null) || matchedSize || null;
    const sizeDims =
        sizeObj?.packageDimensions && typeof sizeObj.packageDimensions === "object"
            ? sizeObj.packageDimensions
            : {};

    const toPosDim = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };

    const resolved = {
        weight: toPosDim(sizeDims.weight ?? sizeObj?.weight ?? matchedSize?.weight ?? matchedSize?.packageDimensions?.weight ?? prodDims.weight ?? product?.packageWeight),
        length: toPosDim(sizeDims.length ?? sizeObj?.length ?? matchedSize?.length ?? matchedSize?.packageDimensions?.length ?? prodDims.length ?? product?.packageLength),
        breadth: toPosDim(sizeDims.breadth ?? sizeObj?.breadth ?? matchedSize?.breadth ?? matchedSize?.packageDimensions?.breadth ?? prodDims.breadth ?? product?.packageBreadth),
        height: toPosDim(sizeDims.height ?? sizeObj?.height ?? matchedSize?.height ?? matchedSize?.packageDimensions?.height ?? prodDims.height ?? product?.packageHeight)
    };

    if (!resolved.weight && !resolved.length && !resolved.breadth && !resolved.height) {
        return null;
    }

    return resolved;
}

let liveShippingQuote = {
    key: "",
    shipping: 0,
    loading: false,
    fetched: false,
    serviceable: true,
    eta: "",
    courier: "",
    message: ""
};

function getOrderShiprocketRequestParams() {
    let totalWeight = 0;
    let maxLength = 0;
    let maxBreadth = 0;
    let sumHeight = 0;
    let hasNonFree = false;

    orderItems.forEach(item => {
        if (isProductFreeDelivery(item.product)) return;
        hasNonFree = true;
        const qty = Math.max(1, Number(item.quantity || 1));
        const dims = resolveItemPackageDimensions(item) || {};
        totalWeight += (dims.weight || 0.5) * qty;
        maxLength = Math.max(maxLength, dims.length || 15);
        maxBreadth = Math.max(maxBreadth, dims.breadth || 12);
        sumHeight += (dims.height || 10) * qty;
    });

    const isCod = selectedPaymentMode === "cod";
    return {
        hasNonFree,
        weight: Math.round(Math.max(0.05, totalWeight) * 100) / 100,
        length: Math.round(Math.max(1, maxLength) * 100) / 100,
        breadth: Math.round(Math.max(1, maxBreadth) * 100) / 100,
        height: Math.round(Math.max(1, Math.min(300, sumHeight)) * 100) / 100,
        cod: isCod ? 1 : 0
    };
}

function getOrderShippingQuoteKey(pin, params) {
    return `${String(pin || "").replace(/\D/g, "")}:${params.cod}:${params.weight}:${params.length}x${params.breadth}x${params.height}`;
}

function parseNonNegativeShippingNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
}

function getItemCustomDeliveryCharge(item) {
    if (!item) return 0;
    const prod = item.product || {};
    const rawSize = item.size || null;
    const sizeName = String(
        typeof rawSize === "object"
            ? (rawSize?.name ?? rawSize?.value ?? rawSize?.label ?? "")
            : (rawSize ?? "")
    ).trim().toLowerCase();

    const matchedSize = sizeName && Array.isArray(prod?.variants?.sizes)
        ? prod.variants.sizes.find(
            s => String(s?.name || "").trim().toLowerCase() === sizeName
        ) || null
        : null;

    const sizeObj = (rawSize && typeof rawSize === "object" ? rawSize : null) || matchedSize || null;
    const sizeCharge = parseNonNegativeShippingNumber(
        sizeObj?.deliveryCharge ?? matchedSize?.deliveryCharge
    );
    if (sizeCharge !== null) {
        return sizeCharge;
    }

    if (isProductFreeDelivery(prod)) {
        return 0;
    }

    const prodCharge = parseNonNegativeShippingNumber(
        prod?.deliveryCharge ?? prod?.shipping?.amount ?? prod?.shippingAmount
    );
    return prodCharge !== null ? prodCharge : 0;
}

function getLiveShippingDisplayText(amountValue) {
    if (calculateFreeShipping()) {
        return "FREE";
    }
    if (!integrationStatus.shiprocket) {
        if (Number(amountValue || 0) <= 0) {
            return "FREE";
        }
        return "₹" + formatMoney(amountValue);
    }
    const params = getOrderShiprocketRequestParams();
    if (!params.hasNonFree) {
        return "FREE";
    }
    if (liveShippingQuote.loading) {
        return "Calculating...";
    }
    if (!liveShippingQuote.fetched) {
        return "Enter pincode";
    }
    if (!liveShippingQuote.serviceable) {
        return "Unavailable";
    }
    if (amountValue <= 0) {
        return "FREE";
    }
    return "₹" + formatMoney(amountValue);
}

let shippingQuoteListenersAttached = false;
function setupShippingQuoteListeners() {
    if (shippingQuoteListenersAttached) return;
    shippingQuoteListenersAttached = true;

    const pinInput = document.getElementById("custPincode");
    if (!pinInput) return;

    try {
        const savedPin = localStorage.getItem("lastDeliveryPincode") || "";
        if (!pinInput.value.trim() && /^\d{6}$/.test(savedPin)) {
            pinInput.value = savedPin;
        }
    } catch {
        // ignore
    }

    const onPinChange = () => {
        const cleanPin = String(pinInput.value || "").replace(/\D/g, "").slice(0, 6);
        if (pinInput.value !== cleanPin) {
            pinInput.value = cleanPin;
        }
        if (/^\d{6}$/.test(cleanPin)) {
            fetchLiveShippingQuote({ silent: true });
        } else {
            liveShippingQuote = {
                ...liveShippingQuote,
                key: "",
                shipping: 0,
                loading: false,
                fetched: false,
                serviceable: true
            };
            recalcPrice();
            updateAdvancePaymentInfo();
        }
    };

    pinInput.addEventListener("input", onPinChange);
    pinInput.addEventListener("change", onPinChange);
}

async function fetchLiveShippingQuote({ force = false, silent = false } = {}) {
    const params = getOrderShiprocketRequestParams();
    if (!integrationStatus.shiprocket || !params.hasNonFree) {
        liveShippingQuote = {
            key: "free",
            shipping: 0,
            loading: false,
            fetched: true,
            serviceable: true,
            eta: "",
            courier: "",
            message: ""
        };
        recalcPrice();
        updateAdvancePaymentInfo();
        return 0;
    }

    const pinInput = document.getElementById("custPincode");
    const cleanPin = String(pinInput?.value || "").replace(/\D/g, "").slice(0, 6);
    if (!/^\d{6}$/.test(cleanPin)) {
        liveShippingQuote = {
            ...liveShippingQuote,
            key: "",
            shipping: 0,
            loading: false,
            fetched: false
        };
        recalcPrice();
        return 0;
    }

    const reqKey = getOrderShippingQuoteKey(cleanPin, params);
    if (!force && liveShippingQuote.fetched && liveShippingQuote.key === reqKey) {
        return liveShippingQuote.shipping;
    }

    liveShippingQuote.loading = true;
    recalcPrice();

    try {
        const qs = new URLSearchParams({
            pincode: cleanPin,
            weight: String(params.weight),
            length: String(params.length),
            breadth: String(params.breadth),
            height: String(params.height),
            cod: String(params.cod)
        });
        const resp = await fetch(`/api/shiprocket/serviceability?${qs.toString()}`, {
            method: "GET",
            headers: { "Accept": "application/json" }
        });
        const data = await resp.json().catch(() => null);

        if (resp.ok && data?.serviceable) {
            const charge = Math.max(0, Math.round(Number(data.shippingCharge || 0)));
            try {
                localStorage.setItem("lastDeliveryPincode", cleanPin);
            } catch {
                // ignore
            }
            liveShippingQuote = {
                key: reqKey,
                shipping: charge,
                loading: false,
                fetched: true,
                serviceable: true,
                eta: data.estimatedDeliveryDate || "",
                courier: data.recommendedCourier || data.fastestCourier || "",
                message: ""
            };
        } else {
            liveShippingQuote = {
                key: reqKey,
                shipping: 0,
                loading: false,
                fetched: true,
                serviceable: Boolean(data?.configured === false),
                eta: "",
                courier: "",
                message: data?.message || ""
            };
            if (!silent && data && data.configured && data.serviceable === false) {
                console.warn("Shiprocket pincode unserviceable:", data.message);
            }
        }
    } catch {
        liveShippingQuote = {
            ...liveShippingQuote,
            loading: false,
            fetched: false
        };
    }

    recalcPrice();
    updateAdvancePaymentInfo();
    return liveShippingQuote.shipping;
}


/* ======================================================
   CALCULATE ORIGINAL SHIPPING
====================================================== */

function calculateOriginalShipping() {
    if (!integrationStatus.shiprocket) {
        let totalCustomShipping = 0;
        orderItems.forEach(item => {
            const qty = Math.max(1, Number(item.quantity || 1));
            const unitCharge = getItemCustomDeliveryCharge(item);
            const itemCharge = Math.round(unitCharge * qty * 100) / 100;
            item.originalShipping = itemCharge;
            totalCustomShipping += itemCharge;
        });
        originalShipping = Math.max(0, Math.round(totalCustomShipping * 100) / 100);
        return;
    }

    const params = getOrderShiprocketRequestParams();

    if (!params.hasNonFree || !liveShippingQuote.fetched) {
        originalShipping = 0;
        orderItems.forEach(item => {
            item.originalShipping = 0;
        });
        return;
    }

    originalShipping = Math.max(0, Math.round(Number(liveShippingQuote.shipping || 0) * 100) / 100);

    const nonFreeSubtotal = orderItems.reduce((sum, item) => {
        if (isProductFreeDelivery(item.product)) return sum;
        return sum + Math.max(0, Number(item.calculatedSubtotal || 0));
    }, 0);

    const nonFreeCount = orderItems.filter(it => !isProductFreeDelivery(it.product)).length;

    orderItems.forEach(item => {
        if (isProductFreeDelivery(item.product)) {
            item.originalShipping = 0;
            return;
        }
        const share = nonFreeSubtotal > 0
            ? Math.max(0, Number(item.calculatedSubtotal || 0)) / nonFreeSubtotal
            : (nonFreeCount > 0 ? 1 / nonFreeCount : 0);
        item.originalShipping = Math.round(originalShipping * share * 100) / 100;
    });
}


/* ======================================================
   COUPON APPLIES TO ITEM
====================================================== */

function couponAppliesToItem(
    coupon,
    item
) {

    if (!coupon) {

        return false;

    }


    /*
       Global coupon
    */

    if (
        coupon.scope !==
        "product"
    ) {

        return true;

    }


    const productIds =
        Array.isArray(
            coupon.productIds
        )
            ?
            coupon.productIds
            :
            [];


    /*
       Product-specific coupon
       with no products assigned.
    */

    if (
        !productIds.length
    ) {

        return false;

    }


    return productIds.includes(
        item.product?.id
    );

}


/* ======================================================
   GET COUPON ELIGIBLE SUBTOTAL
====================================================== */

function getCouponEligibleSubtotal(
    coupon
) {

    let total = 0;


    orderItems.forEach(
        item => {

            if (
                couponAppliesToItem(
                    coupon,
                    item
                )
            ) {

                total +=
                    Number(
                        item.calculatedSubtotal ||
                        0
                    );

            }

        }
    );


    return Math.max(
        total,
        0
    );

}


/* ======================================================
   CALCULATE COUPON DISCOUNT
====================================================== */

function calculateCouponDiscount(
    coupon
) {

    if (!coupon) {

        return 0;

    }


    /*
       Free shipping coupons do not
       necessarily have a price discount.
    */

    if (
        coupon.type ===
            "free_shipping" ||
        coupon.type ===
            "shipping"
    ) {

        return 0;

    }


    const eligibleSubtotal =
        getCouponEligibleSubtotal(
            coupon
        );


    if (
        eligibleSubtotal <= 0
    ) {

        return 0;

    }


    const type =
        String(
            coupon.type ||
            ""
        )
            .toLowerCase()
            .trim();


    const value =
        Number(
            coupon.value ||
            0
        );


    let result = 0;


    /*
       PERCENT
    */

    if (
        type === "percent" ||
        type === "%" ||
        type === "percentage"
    ) {

        result =
            eligibleSubtotal *
            (
                value /
                100
            );

    }


    /*
       FLAT
    */

    else if (
        type === "flat" ||
        type === "amount" ||
        type === "fixed"
    ) {

        result =
            value;

    }


    result =
        Math.max(
            result,
            0
        );


    /*
       Coupon cannot discount more
       than its eligible products.
    */

    result =
        Math.min(
            result,
            eligibleSubtotal
        );


    return Math.round(
        result *
        100
    ) / 100;

}


/* ======================================================
   CALCULATE PAYMENT DISCOUNT
====================================================== */

function calculatePaymentDiscountForItems() {

    let total = 0;


    orderItems.forEach(
        item => {

            const product =
                item.product ||
                {};


            const settings =
                product
                    .paymentSettings
                    ?.[selectedPaymentMode] ||
                {};


            if (
                !settings.enabled
            ) {

                return;

            }


            const type =
                String(
                    settings.discountType ||
                    "none"
                )
                    .toLowerCase()
                    .trim();


            const value =
                Number(
                    settings.discountValue ||
                    0
                );


            if (
                value <= 0
            ) {

                return;

            }


            const itemSubtotal =
                Number(
                    item.calculatedSubtotal ||
                    0
                );


            let discountForItem =
                0;


            /*
               PERCENT
            */

            if (
                type === "percent" ||
                type === "%" ||
                type === "percentage"
            ) {

                discountForItem =
                    itemSubtotal *
                    (
                        value /
                        100
                    );

            }


            /*
               FLAT
            */

            else if (
                type === "flat" ||
                type === "amount" ||
                type === "fixed"
            ) {

                /*
                   Flat payment discount is
                   applied once per product line,
                   not once per quantity.
                */

                discountForItem =
                    value;

            }


            discountForItem =
                Math.max(
                    discountForItem,
                    0
                );


            discountForItem =
                Math.min(
                    discountForItem,
                    itemSubtotal
                );


            total +=
                discountForItem;

        }
    );


    return Math.round(
        total *
        100
    ) / 100;

}


/* ======================================================
   CALCULATE FREE SHIPPING
====================================================== */

function calculateFreeShipping() {

    if (!appliedCoupon) {

        return false;

    }


    /*
       New format
    */

    if (
        appliedCoupon.freeShipping ===
        true
    ) {

        return true;

    }


    /*
       Also support coupon type.
    */

    const type =
        String(
            appliedCoupon.type ||
            ""
        )
            .toLowerCase()
            .trim();


    return (
        type === "free_shipping" ||
        type === "shipping"
    );

}


/* ======================================================
   CALCULATE SHIPPING
====================================================== */

function calculateShipping() {

    calculateOriginalShipping();


    const freeShipping =
        calculateFreeShipping();


    if (
        freeShipping
    ) {

        shippingAmount = 0;

    }

    else {

        shippingAmount =
            originalShipping;

    }


    shippingAmount =
        Math.round(
            shippingAmount *
            100
        ) / 100;

}


/* ======================================================
   GET COUPON / PAYMENT DISCOUNT
   ACCORDING TO STACK RULE
====================================================== */

function calculateDiscountRule() {

    /*
       Payment discount
    */

    paymentDiscount =
        calculatePaymentDiscountForItems();


    /*
       Coupon discount
    */

    couponDiscount =
        appliedCoupon
            ?
            calculateCouponDiscount(
                appliedCoupon
            )
            :
            0;


    /*
       No coupon
    */

    if (!appliedCoupon) {

        totalDiscount =
            Math.min(
                subTotal,
                paymentDiscount
            );


        return;

    }


    const rule =
        String(
            appliedCoupon.stackRule ||
            "stack"
        )
            .toLowerCase()
            .trim();


    /* ==================================================
       STACK

       Payment discount + coupon discount
    ================================================== */

    if (
        rule === "stack"
    ) {

        totalDiscount =
            paymentDiscount +
            couponDiscount;

    }


    /* ==================================================
       REPLACE

       Coupon replaces payment discount.
    ================================================== */

    else if (
        rule === "replace"
    ) {

        totalDiscount =
            couponDiscount;

    }


    /* ==================================================
       BEST

       Whichever monetary discount is higher.
    ================================================== */

    else if (
        rule === "best"
    ) {

        totalDiscount =
            Math.max(
                paymentDiscount,
                couponDiscount
            );

    }


    /*
       Safety
    */

    totalDiscount =
        Math.max(
            totalDiscount,
            0
        );


    totalDiscount =
        Math.min(
            totalDiscount,
            subTotal
        );


    totalDiscount =
        Math.round(
            totalDiscount *
            100
        ) / 100;

}


/* ======================================================
   RECALCULATE EVERYTHING
====================================================== */

function recalcPrice() {

    /*
       Discount calculation
    */

    calculateDiscountRule();


    /*
       Shipping
    */

    calculateShipping();


    /*
       Final amount
    */

    finalAmount =
        subTotal -
        totalDiscount +
        shippingAmount;


    if (
        finalAmount < 0
    ) {

        finalAmount = 0;

    }


    finalAmount =
        Math.round(
            finalAmount *
            100
        ) / 100;


    /*
       Subtotal
    */

    const subTotalElement =
        document.getElementById(
            "subTotal"
        );


    if (subTotalElement) {

        subTotalElement.innerText =
            "₹" +
            formatMoney(
                subTotal
            );

    }


    /*
       Shipping
    */

    const shippingElement =
        document.getElementById(
            "shippingAmount"
        );


    if (shippingElement) {

        shippingElement.innerText =
            getLiveShippingDisplayText(shippingAmount);

    }


    const summaryShippingEl =
        document.getElementById(
            "summaryTotalShipping"
        );

    if (summaryShippingEl) {

        if (shippingAmount === 0 && originalShipping > 0 && calculateFreeShipping()) {
            summaryShippingEl.innerHTML =
                `<span style="text-decoration:line-through;opacity:0.6;margin-right:6px;">₹${formatMoney(originalShipping)}</span>FREE`;
        } else {
            summaryShippingEl.textContent =
                getLiveShippingDisplayText(shippingAmount);
        }

    }


    /*
       Discount rows visibility & values
    */

    const paymentDiscountRow =
        document.getElementById(
            "paymentDiscountRow"
        );

    const couponDiscountRow =
        document.getElementById(
            "couponDiscountRow"
        );

    const totalDiscountRow =
        document.getElementById(
            "totalDiscountRow"
        );

    const hasPaymentDiscount =
        paymentDiscount > 0;

    const hasCouponDiscount =
        couponDiscount > 0;

    const ruleAdjusted =
        Math.abs(totalDiscount - (paymentDiscount + couponDiscount)) > 0.001;

    const showCombinedRow =
        (hasPaymentDiscount && hasCouponDiscount) ||
        (ruleAdjusted && (hasPaymentDiscount || hasCouponDiscount));


    if (paymentDiscountRow) {
        paymentDiscountRow.style.display =
            hasPaymentDiscount ? "" : "none";
    }

    if (couponDiscountRow) {
        couponDiscountRow.style.display =
            hasCouponDiscount ? "" : "none";
    }

    if (totalDiscountRow) {
        totalDiscountRow.style.display =
            showCombinedRow ? "" : "none";
    }


    /*
       Discount
    */

    const discountElement =
        document.getElementById(
            "discountAmount"
        );


    if (discountElement) {

        discountElement.innerText =
            "-₹" +
            formatMoney(
                totalDiscount
            );

    }


    /*
       Payment discount
    */

    const paymentDiscountElement =
        document.getElementById(
            "paymentDiscountAmount"
        );


    if (
        paymentDiscountElement
    ) {

        paymentDiscountElement.innerText =
            "-₹" +
            formatMoney(
                paymentDiscount
            );

    }


    /*
       Coupon discount
    */

    const couponDiscountElement =
        document.getElementById(
            "couponDiscountAmount"
        );


    if (
        couponDiscountElement
    ) {

        couponDiscountElement.innerText =
            "-₹" +
            formatMoney(
                couponDiscount
            );

    }


    /*
       Final amount
    */

    const finalElement =
        document.getElementById(
            "finalAmount"
        );


    if (finalElement) {

        finalElement.innerText =
            "₹" +
            formatMoney(
                finalAmount
            );

    }


    /*
       Render discount explanation
    */

    renderDiscountInformation();


    updateAdvancePaymentInfo();

}


/* ======================================================
   DISCOUNT INFORMATION
====================================================== */

function renderDiscountInformation() {

    const box =
        document.getElementById(
            "discountInformation"
        );


    if (!box) {

        return;

    }


    box.textContent =
        "";

    box.style.display =
        "none";


    const couponWaivedShipping =
        Boolean(appliedCoupon) &&
        calculateFreeShipping() &&
        originalShipping > 0;


    if (
        !paymentDiscount &&
        !couponDiscount &&
        !couponWaivedShipping
    ) {

        return;

    }


    let text = "";


    if (
        appliedCoupon
    ) {

        const rule =
            String(
                appliedCoupon.stackRule ||
                "stack"
            )
                .toLowerCase();


        if (
            paymentDiscount > 0 &&
            couponDiscount > 0
        ) {

            if (rule === "stack") {
                text =
                    "Payment discount + coupon discount both applied.";
            } else if (rule === "replace") {
                text =
                    "Coupon discount replaced the payment discount.";
            } else if (rule === "best") {
                if (couponDiscount > paymentDiscount) {
                    text =
                        "Coupon discount was higher, so it was applied.";
                } else if (paymentDiscount > couponDiscount) {
                    text =
                        "Payment discount was higher, so it was applied.";
                } else {
                    text =
                        "Coupon and payment discount were equal; best discount applied.";
                }
            }

        } else if (
            paymentDiscount > 0 &&
            couponDiscount === 0 &&
            rule === "replace"
        ) {
            text =
                "Coupon replaced the payment discount.";
        }

        if (couponWaivedShipping) {
            const shipNote =
                `Free shipping saved ₹${formatMoney(originalShipping)}.`;
            text = text ? `${text} ${shipNote}` : shipNote;
        }

    }


    if (text) {

        box.textContent =
            text;

        box.style.display =
            "block";

    }

}


/* ======================================================
   RENDER ORDER SUMMARY
====================================================== */

function renderSummary() {

    const box =
        document.getElementById(
            "orderSummary"
        );


    if (!box) {

        return;

    }


    box.innerHTML =
        "";


    orderItems.forEach(
        (item, itemIndex) => {

            const product =
                item.product ||
                {};


            const quantity =
                Math.max(
                    Number(
                        item.quantity ||
                        1
                    ),
                    1
                );


            const unitPrice =
                Number(
                    item.calculatedUnitPrice ||
                    getItemUnitPrice(
                        item
                    )
                );


            const itemSubtotal =
                Number(
                    item.calculatedSubtotal ||
                    unitPrice *
                    quantity
                );


            const wrapper =
                document.createElement(
                    "div"
                );


            wrapper.className =
                "order-summary-item";


            let html = `

                <div class="order-product">

                    ${
                        product.images?.[0]
                            ?
                            `
                            <img
                                src="${escapeAttribute(
                                    product.images[0]
                                )}"
                                alt="${escapeAttribute(
                                    product.name ||
                                    "Product"
                                )}"
                                style="
                                    width:70px;
                                    height:70px;
                                    object-fit:cover;
                                    border-radius:10px;
                                    margin-bottom:8px;
                                "
                            >
                            `
                            :
                            ""
                    }

                    <div>

                        <b>
                            ${escapeHtml(
                                product.name ||
                                "Product"
                            )}
                        </b>

                    </div>

                </div>


                <div>
                    Price:
                    ₹${formatMoney(
                        unitPrice
                    )}
                </div>


                <div>
                    Quantity:
                    ${quantity}
                </div>

            `;


            /* COLOR */

            if (
                item.color
            ) {

                html += `

                    <div>

                        Color:
                        ${escapeHtml(
                            item.color.name ||
                            ""
                        )}

                    </div>

                `;

            }


            /* SIZE */

            if (
                item.size
            ) {

                html += `

                    <div>

                        Size:
                        ${escapeHtml(
                            item.size.name ||
                            ""
                        )}

                    </div>

                `;

            }


            /* CUSTOM OPTIONS */

            if (
                item.options &&
                Object.keys(
                    item.options
                ).length
            ) {

                html += `

                    <div style="margin-top:6px">

                        <b>
                            Options:
                        </b>

                    </div>

                `;


                Object
                    .keys(
                        item.options
                    )
                    .forEach(
                        index => {

                            const option =
                                product
                                    .customOptions
                                    ?.[index];


                            const label =
                                option?.label ||
                                "Option";


                            const value =
                                item
                                    .optionValues
                                    ?.[index] ||
                                "Selected";


                            html += `

                                <div>

                                    -
                                    ${escapeHtml(
                                        label
                                    )}:

                                    ${escapeHtml(
                                        value
                                    )}

                                </div>

                            `;

                        }
                    );

            }


            html += `

                <div>

                    Product Total:
                    ₹${formatMoney(
                        itemSubtotal
                    )}

                </div>


                <div>

                    Delivery:
                    ${
                        integrationStatus.shiprocket
                            ? (isProductFreeDelivery(product) ? "FREE" : "Shiprocket (by pincode)")
                            : (() => {
                                const unitDelivery = getItemCustomDeliveryCharge(item);
                                const lineDelivery = Math.round(unitDelivery * Math.max(1, Number(item.quantity || 1)) * 100) / 100;
                                return lineDelivery <= 0 ? "FREE" : "₹" + formatMoney(lineDelivery);
                            })()
                    }

                </div>

            `;


            wrapper.innerHTML =
                html;


            box.appendChild(
                wrapper
            );


            /*
               Divider
            */

            if (
                itemIndex <
                orderItems.length - 1
            ) {

                const divider =
                    document.createElement(
                        "hr"
                    );


                divider.style.margin =
                    "15px 0";


                box.appendChild(
                    divider
                );

            }

        }
    );


    /*
       Summary total shipping
    */

    const shippingSummary =
        document.createElement(
            "div"
        );


    shippingSummary.style.marginTop =
        "15px";


    shippingSummary.innerHTML = `

        <b>
            Total Shipping:
        </b>

        <span id="summaryTotalShipping">
            ${escapeHtml(getLiveShippingDisplayText(shippingAmount))}
        </span>

    `;


    box.appendChild(
        shippingSummary
    );

}


/* ======================================================
   SETUP PAYMENT MODES
====================================================== */

function setupPaymentModes() {

    /*
       Determine which payment modes are
       actually available.

       For multiple products, a mode is enabled
       when at least one item supports it.

       This preserves compatibility with
       your existing product payment settings.
    */

    const razorpayReady = Boolean(
        integrationStatus.razorpay &&
        siteSettings.razorpayKeyId
    );

    const modes = {

        online: razorpayReady && orderItems.some(
            item =>
                item.product
                    ?.paymentSettings
                    ?.online
                    ?.enabled
        ),

        cod: orderItems.some(
            item =>
                item.product
                    ?.paymentSettings
                    ?.cod
                    ?.enabled
        ),

        advance: razorpayReady && orderItems.some(
            item =>
                item.product
                    ?.paymentSettings
                    ?.advance
                    ?.enabled
        )

    };

    if (!modes.online && !modes.cod && !modes.advance) {
        modes.cod = true;
    }


    const onlineLabel =
        document.getElementById(
            "onlineOption"
        );


    const codLabel =
        document.getElementById(
            "codOption"
        );


    const advanceLabel =
        document.getElementById(
            "advanceOption"
        );


    if (onlineLabel) {

        onlineLabel.style.display =
            modes.online
                ?
                ""
                :
                "none";

    }


    if (codLabel) {

        codLabel.style.display =
            modes.cod
                ?
                ""
                :
                "none";

    }


    if (advanceLabel) {

        advanceLabel.style.display =
            modes.advance
                ?
                ""
                :
                "none";

    }


    /*
       Default mode.
    */

    if (modes.online) {

        selectedPaymentMode =
            "online";

    }

    else if (modes.cod) {

        selectedPaymentMode =
            "cod";

    }

    else if (modes.advance) {

        selectedPaymentMode =
            "advance";

    }

    else {

        selectedPaymentMode =
            "online";

    }


    const firstRadio =
        document.querySelector(
            `input[name="paymode"][value="${selectedPaymentMode}"]`
        );


    if (firstRadio) {

        firstRadio.checked =
            true;

    }


    /*
       Payment change.
    */

    document
        .querySelectorAll(
            "input[name='paymode']"
        )
        .forEach(
            radio => {

                radio.addEventListener(
                    "change",
                    async () => {

                        selectedPaymentMode =
                            radio.value;


                        /*
                           Existing coupon may
                           no longer be valid for
                           this payment mode.

                           Remove it.
                        */

                        const hadCoupon =
                            Boolean(appliedCoupon);

                        removeCoupon();

                        if (hadCoupon) {
                            showCouponMessage(
                                "Coupon cleared because payment mode changed."
                            );
                        }


                        await loadCoupons();


                        await fetchLiveShippingQuote({ silent: true });


                        recalcPrice();


                        updateAdvancePaymentInfo();

                    }
                );

            }
        );


    recalcPrice();

}


/* ======================================================
   PARSE COUPON EXPIRY DATE (SUPPORTS D1 ISO STRINGS & TIMESTAMPS)
====================================================== */

function parseExpiryDate(raw) {

    if (!raw) {
        return null;
    }

    if (typeof raw?.toDate === "function") {
        const d = raw.toDate();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }

    if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? null : raw;
    }

    if (typeof raw === "number") {
        const d = new Date(raw);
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


/* ======================================================
   LOAD COUPONS
====================================================== */

async function loadCoupons() {

    try {

        const snap =
            await getDocs(
                collection(
                    db,
                    "coupons"
                )
            );


        availableCoupons =
            [];


        const now =
            new Date();


        snap.forEach(
            d => {

                const coupon =
                    d.data();


                if (
                    coupon.active === false
                ) {

                    return;

                }


                /*
                   Expiry
                */

                const expiry =
                    parseExpiryDate(
                        coupon.expiry
                    );


                if (
                    expiry &&
                    expiry < now
                ) {

                    return;

                }


                /*
                   Minimum order.

                   Use overall subtotal.
                */

                if (
                    Number(
                        coupon.minOrder ||
                        0
                    ) >
                    subTotal
                ) {

                    return;

                }


                /*
                   Payment mode.

                   Coupon can be used only
                   with allowed modes.
                */

                if (
                    Array.isArray(
                        coupon.allowedModes
                    ) &&
                    coupon.allowedModes.length &&
                    !coupon.allowedModes.includes(
                        selectedPaymentMode
                    )
                ) {

                    return;

                }


                /*
                   Product-specific coupon.

                   At least one checkout item
                   must belong to the coupon.
                */

                if (
                    coupon.scope ===
                    "product"
                ) {

                    const hasMatchingProduct =
                        orderItems.some(
                            item =>
                                couponAppliesToItem(
                                    coupon,
                                    item
                                )
                        );


                    if (
                        !hasMatchingProduct
                    ) {

                        return;

                    }

                }


                availableCoupons.push({

                    id:
                        d.id,

                    ...coupon

                });

            }
        );


        renderCoupons();

    }

    catch (error) {

        console.error(
            "Coupon loading error:",
            error
        );

    }

}


/* ======================================================
   RENDER COUPONS
====================================================== */

function renderCoupons() {

    const list =
        document.getElementById(
            "couponListUI"
        );


    if (!list) {

        return;

    }


    list.innerHTML =
        "";


    const visibleCoupons =
        availableCoupons.filter(
            coupon => {

                const isApplied =
                    appliedCoupon &&
                    appliedCoupon.id ===
                    coupon.id;

                return (
                    !coupon.hidden ||
                    isApplied
                );

            }
        );


    if (
        !visibleCoupons.length
    ) {

        list.innerHTML = `

            <p class="no-coupon">

                No coupons available

            </p>

        `;


        return;

    }


    visibleCoupons.forEach(
        coupon => {

            const div =
                document.createElement(
                    "div"
                );


            div.className =
                "coupon-card";


            const isApplied =
                appliedCoupon &&
                appliedCoupon.id ===
                coupon.id;


            if (isApplied) {

                div.classList.add(
                    "applied"
                );

            }


            const couponType =
                String(
                    coupon.type ||
                    ""
                )
                    .toLowerCase();


            let valueText =
                "";


            if (
                coupon.freeShipping ===
                true &&
                (
                    couponType ===
                    "free_shipping" ||
                    Number(
                        coupon.value ||
                        0
                    ) === 0
                )
            ) {

                valueText =
                    "FREE SHIPPING";

            }

            else if (
                couponType ===
                "percent"
            ) {

                valueText =
                    `${coupon.value}% OFF`;

            }

            else {

                valueText =
                    `₹${coupon.value} OFF`;

            }


            if (
                coupon.freeShipping ===
                true &&
                !valueText.includes(
                    "FREE SHIPPING"
                )
            ) {

                valueText +=
                    " + FREE SHIPPING";

            }


            div.innerHTML = `

                <div>

                    <b>
                        ${escapeHtml(
                            coupon.code ||
                            ""
                        )}
                    </b>

                    <small>

                        ${escapeHtml(
                            valueText
                        )}

                    </small>

                </div>


                <button
                    type="button"
                    onclick="${
                        isApplied
                            ?
                            "removeCoupon()"
                            :
                            `applyCoupon('${escapeAttribute(
                                coupon.id
                            )}')`
                    }"
                >

                    ${
                        isApplied
                            ?
                            "Remove"
                            :
                            "Apply"
                    }

                </button>

            `;


            list.appendChild(
                div
            );

        }
    );

}


/* ======================================================
   APPLY COUPON
====================================================== */

window.applyCoupon =
function(id) {

    const coupon =
        availableCoupons.find(
            item =>
                item.id === id
        );


    if (!coupon) {

        return;

    }


    const expiry =
        parseExpiryDate(
            coupon.expiry
        );

    if (expiry && expiry < new Date()) {

        showCouponMessage(
            "This coupon has expired."
        );

        return;

    }


    /*
       Product-specific validation.
    */

    if (
        coupon.scope ===
        "product"
    ) {

        const matching =
            orderItems.some(
                item =>
                    couponAppliesToItem(
                        coupon,
                        item
                    )
            );


        if (!matching) {

            showCouponMessage(
                "This coupon does not apply to the selected products."
            );


            return;

        }

    }


    appliedCoupon =
        coupon;


    /*
       Calculate immediately.
    */

    recalcPrice();


    renderCoupons();


    showCouponMessage(
        `Coupon ${coupon.code} applied successfully.`
    );


    updateAdvancePaymentInfo();

};


/* ======================================================
   MANUAL COUPON
====================================================== */

window.applyManualCoupon =
function() {

    const input =
        document.getElementById(
            "couponInput"
        );


    const code =
        String(
            input?.value ||
            ""
        )
            .trim()
            .toUpperCase();


    if (!code) {

        showCouponMessage(
            "Please enter a coupon code."
        );


        return;

    }


    const coupon =
        availableCoupons.find(
            item =>
                String(
                    item.code ||
                    ""
                )
                    .trim()
                    .toUpperCase() ===
                code
        );


    if (!coupon) {

        showCouponMessage(
            "Invalid or unavailable coupon."
        );


        return;

    }


    applyCoupon(
        coupon.id
    );

};


/* ======================================================
   REMOVE COUPON
====================================================== */

window.removeCoupon =
function() {

    appliedCoupon =
        null;


    couponDiscount =
        0;


    const input =
        document.getElementById(
            "couponInput"
        );


    if (input) {

        input.value =
            "";

    }

    showCouponMessage("");


    renderCoupons();


    recalcPrice();


    updateAdvancePaymentInfo();

};


/* ======================================================
   COUPON MESSAGE
====================================================== */

function showCouponMessage(
    message
) {

    const element =
        document.getElementById(
            "couponMsg"
        );


    if (!element) {

        return;

    }


    element.textContent =
        message;

}


/* ======================================================
   ADVANCE PAYMENT AMOUNT
====================================================== */

function getAdvancePaymentAmount() {

    /*
       For multiple products we calculate
       advance settings per product.

       If multiple products have different
       advance settings, we calculate each
       product's proportion of the final amount.

       For a single product, this behaves
       exactly like your old system.
    */

    if (
        selectedPaymentMode !==
        "advance"
    ) {

        return finalAmount;

    }


    if (
        orderItems.length === 1
    ) {

        const settings =
            orderItems[0]
                .product
                ?.paymentSettings
                ?.advance ||
            {};


        if (
            !settings.enabled
        ) {

            return finalAmount;

        }


        const type =
            String(
                settings.type ||
                "percent"
            )
                .toLowerCase()
                .trim();


        const value =
            Number(
                settings.value ||
                0
            );


        let advanceAmount =
            0;


        if (
            type === "flat" ||
            type === "amount" ||
            type === "fixed"
        ) {

            advanceAmount =
                value;

        }

        else {

            advanceAmount =
                finalAmount *
                (
                    value /
                    100
                );

        }


        return Math.min(
            Math.max(
                advanceAmount,
                0
            ),
            finalAmount
        );

    }


    /*
       Multiple products.

       Calculate weighted advance based
       on each product's discounted
       contribution.
    */

    let advanceTotal = 0;


    const subtotalAfterDiscount =
        Math.max(
            subTotal -
            totalDiscount,
            0
        );


    orderItems.forEach(
        item => {

            const product =
                item.product ||
                {};


            const settings =
                product
                    .paymentSettings
                    ?.advance ||
                {};


            if (
                !settings.enabled
            ) {

                return;

            }


            const itemSubtotal =
                Number(
                    item.calculatedSubtotal ||
                    0
                );


            if (
                itemSubtotal <= 0
            ) {

                return;

            }


            /*
               Item's share of discounted merchandise + proportional shipping
               so multi-item advance matches single-item advance calculation.
            */

            const itemShare =
                subTotal > 0
                    ? itemSubtotal / subTotal
                    : 0;

            const itemShippingShare =
                shippingAmount > 0
                    ? (
                        originalShipping > 0
                            ? shippingAmount * (Number(item.originalShipping || 0) / originalShipping)
                            : shippingAmount * itemShare
                    )
                    : 0;

            const itemFinal =
                (
                    subtotalAfterDiscount * itemShare
                ) +
                itemShippingShare;


            const type =
                String(
                    settings.type ||
                    "percent"
                )
                    .toLowerCase()
                    .trim();


            const value =
                Number(
                    settings.value ||
                    0
                );


            if (
                type === "flat" ||
                type === "amount" ||
                type === "fixed"
            ) {

                advanceTotal +=
                    Math.min(
                        value,
                        itemFinal
                    );

            }

            else {

                advanceTotal +=
                    itemFinal *
                    (
                        value /
                        100
                    );

            }

        }
    );


    /*
       Shipping is normally payable at
       the same time as the advance unless
       your business rules say otherwise.
    */

    if (
        advanceTotal <= 0
    ) {

        return finalAmount;

    }


    return Math.min(
        Math.round(
            advanceTotal *
            100
        ) / 100,
        finalAmount
    );

}


/* ======================================================
   ADVANCE PAYMENT INFO
====================================================== */

function updateAdvancePaymentInfo() {

    const box =
        document.getElementById(
            "advancePaymentInfo"
        );


    if (!box) {

        return;

    }


    if (
        selectedPaymentMode !==
        "advance"
    ) {

        box.classList.remove(
            "show"
        );


        box.innerHTML =
            "";


        return;

    }


    const advanceAmount =
        getAdvancePaymentAmount();


    const balance =
        Math.max(
            finalAmount -
            advanceAmount,
            0
        );


    box.innerHTML = `

        <span>

            ℹ️ Pay Advance

            <span class="advance-amount">

                ₹${formatMoney(
                    advanceAmount
                )}

            </span>

            now and Balance

            <span class="balance-amount">

                ₹${formatMoney(
                    balance
                )}

            </span>

            on COD.

        </span>

    `;


    box.classList.add(
        "show"
    );

}


/* ======================================================
   RENDER CHECKOUT NOTE
====================================================== */

function renderCheckoutNote() {

    /*
       Do not require HTML manually.

       The JS creates the note below
       the price breakdown.
    */

    let note =
        document.getElementById(
            "checkoutCommonNote"
        );


    if (!note) {

        note =
            document.createElement(
                "div"
            );


        note.id =
            "checkoutCommonNote";


        note.className =
            "checkout-common-note";


        /*
           Put below the price breakdown.
        */

        const finalElement =
            document.getElementById(
                "finalAmount"
            );


        if (
            finalElement
        ) {

            const priceSection =
                finalElement.closest(
                    ".section"
                );


            if (
                priceSection
            ) {

                priceSection.appendChild(
                    note
                );

            }

            else {

                document.body.appendChild(
                    note
                );

            }

        }

        else {

            document.body.appendChild(
                note
            );

        }

    }


    note.innerHTML = `

        <div class="checkout-note-title">

            Note

        </div>

        <div class="checkout-note-text">

            ${escapeHtml(
                CHECKOUT_NOTE
            )}

        </div>

    `;

}


/* ======================================================
   GENERATE ORDER NUMBER
====================================================== */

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


    try {

        const next =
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
                                snapshot.data().current ||
                                1000
                            );

                    }


                    const nextNumber =
                        current + 1;


                    transaction.set(
                        counterRef,
                        {

                            current:
                                nextNumber

                        },
                        {

                            merge:
                                true

                        }
                    );


                    return nextNumber;

                }
            );


        return `${prefix}-${next}`;

    }

    catch (error) {

        console.error(
            "ORDER COUNTER ERROR:",
            error
        );


        throw new Error(
            "Unable to generate order number. Please try again."
        );

    }

}


/* ======================================================
   FORM VALIDATION
====================================================== */

function validateForm() {

    const name =
        document
            .getElementById(
                "custName"
            )
            ?.value
            .trim();


    const phone =
        document
            .getElementById(
                "custPhone"
            )
            ?.value
            .trim();


    const address =
        document
            .getElementById(
                "custAddress"
            )
            ?.value
            .trim();


    const pincode =
        document
            .getElementById(
                "custPincode"
            )
            ?.value
            .trim();


    if (
        !name ||
        !phone ||
        !address ||
        !pincode
    ) {

        alert(
            "Please fill all fields"
        );


        return null;

    }


    if (
        !/^[6-9]\d{9}$/.test(
            phone
        )
    ) {

        alert(
            "Please enter a valid 10-digit mobile number"
        );


        return null;

    }


    if (
        !/^\d{6}$/.test(
            pincode
        )
    ) {

        alert(
            "Please enter a valid 6-digit pincode"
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


/* ======================================================
   SAVE ORDER
====================================================== */

async function saveOrder(
    paymentMode,
    paymentStatus,
    paymentId = null
) {

    const customer =
        validateForm();


    if (!customer) {

        return null;

    }


    /*
       Order number is assigned atomically
       by /api/orders/create.
    */

    orderNumber = null;


    /*
       Final total.
    */

    const orderTotal =
        Number(
            finalAmount
        );


    /*
       Actual paid amount.
    */

    let paidAmount = 0;


    if (
        paymentStatus ===
        "paid"
    ) {

        if (
            paymentMode ===
            "advance"
        ) {

            paidAmount =
                getAdvancePaymentAmount();

        }

        else {

            paidAmount =
                orderTotal;

        }

    }


    /*
       Balance.
    */

    const balanceAmount =
        Math.max(
            orderTotal -
            paidAmount,
            0
        );


    /*
       Free shipping.
    */

    const freeShipping =
        shippingAmount === 0 &&
        originalShipping > 0;


    /*
       Save all order items.
    */

    const items =
        orderItems.map(
            item => {

                const product =
                    item.product ||
                    {};


                const itemPackageDimensions = resolveItemPackageDimensions(item);

                return {

                    productId:
                        product.id ||
                        null,


                    productName:
                        product.name ||
                        "",


                    productImage:
                        product.images?.[0] ||
                        "",


                    quantity:
                        Number(
                            item.quantity ||
                            1
                        ),


                    unitPrice:
                        Number(
                            item.calculatedUnitPrice ||
                            0
                        ),


                    subtotal:
                        Number(
                            item.calculatedSubtotal ||
                            0
                        ),


                    shipping:
                        Number(
                            item.originalShipping ||
                            0
                        ),

                    packageDimensions: itemPackageDimensions,


                    variants: {

                        color:
                            item.color ||
                            null,


                        size:
                            item.size ||
                            null

                    },


                    customOptions:
                        Object
                            .keys(
                                item.options ||
                                {}
                            )
                            .map(
                                index => {

                                    const option =
                                        product
                                            .customOptions
                                            ?.[index];


                                    return {

                                        label:
                                            option?.label ||
                                            "",


                                        value:
                                            item
                                                .optionValues
                                                ?.[index] ||
                                            "Selected",


                                        image:
                                            item
                                                .imageLinks
                                                ?.[index] ||
                                            null

                                    };

                                }
                            )

                };

            }
        );


    /*
       Keep old single-product fields
       for compatibility with existing
       admin/order pages.
    */

    const firstItem =
        items[0] ||
        {};


    const firstProduct =
        orderItems[0]?.product ||
        {};


    const paymentSettings =
        firstProduct
            ?.paymentSettings
            ?.[paymentMode] ||
        {};


    const advanceSettings =
        firstProduct
            ?.paymentSettings
            ?.advance ||
        {};


    const orderPackageDimensions = (() => {
        let totalWeight = 0;
        let hasWeight = false;
        let maxLength = 0;
        let maxBreadth = 0;
        let maxHeight = 0;
        for (const it of items) {
            const qty = Math.max(1, Number(it?.quantity || 1));
            const d = it?.packageDimensions || {};
            if (Number(d.weight) > 0) {
                totalWeight += Number(d.weight) * qty;
                hasWeight = true;
            }
            if (Number(d.length) > maxLength) maxLength = Number(d.length);
            if (Number(d.breadth) > maxBreadth) maxBreadth = Number(d.breadth);
            if (Number(d.height) > maxHeight) maxHeight = Number(d.height);
        }
        if (!hasWeight && !maxLength && !maxBreadth && !maxHeight) return null;
        return {
            weight: hasWeight ? Math.round(totalWeight * 100) / 100 : null,
            length: maxLength > 0 ? Math.round(maxLength * 100) / 100 : null,
            breadth: maxBreadth > 0 ? Math.round(maxBreadth * 100) / 100 : null,
            height: maxHeight > 0 ? Math.round(maxHeight * 100) / 100 : null
        };
    })();


    const order = {

        orderNumber:


            orderNumber,


        /*
           Multiple products
        */

        items,

        packageDimensions: orderPackageDimensions,


        /*
           Old compatibility fields
        */

        productId:
            firstProduct.id ||
            null,


        productName:
            firstProduct.name ||
            "",


        productImage:
            firstProduct.images?.[0] ||
            "",


        categoryId:
            firstProduct.categoryId ||
            null,


        tags:
            firstProduct.tags ||
            [],


        variants:
            firstItem.variants ||
            {

                color:
                    null,

                size:
                    null

            },


        customOptions:
            firstItem.customOptions ||
            [],


        /*
           PRICING
        */

        pricing: {

            subTotal:
                Number(
                    subTotal
                ),


            originalShipping:
                Number(
                    originalShipping
                ),


            shipping:
                Number(
                    shippingAmount
                ),


            freeShipping:
                Boolean(
                    freeShipping
                ),


            paymentDiscount:
                Number(
                    paymentDiscount
                ),


            couponDiscount:
                Number(
                    couponDiscount
                ),


            discount:
                Number(
                    totalDiscount
                ),


            finalAmount:
                Number(
                    orderTotal
                ),


            totalAmount:
                Number(
                    orderTotal
                )

        },


        /*
           COUPON
        */

        coupon: appliedCoupon
            ?

            {

                id:
                    appliedCoupon.id ||
                    null,


                code:
                    appliedCoupon.code ||
                    "",


                type:
                    appliedCoupon.type ||
                    "",


                value:
                    Number(
                        appliedCoupon.value ||
                        0
                    ),


                freeShipping:
                    Boolean(
                        appliedCoupon.freeShipping
                    ),


                stackRule:
                    appliedCoupon.stackRule ||
                    "stack"

            }

            :

            null,


        customer,


        payment: {

            mode:
                paymentMode,


            status:
                paymentStatus,


            paymentId:
                paymentId,


            paidAmount:
                Number(
                    paidAmount
                ),


            balanceAmount:
                Number(
                    balanceAmount
                ),


            paymentDiscountType:
                paymentSettings
                    ?.discountType ||
                null,


            paymentDiscountValue:
                Number(
                    paymentSettings
                        ?.discountValue ||
                    0
                ),


            advanceType:
                paymentMode ===
                "advance"
                    ?
                    (
                        advanceSettings.type ||
                        null
                    )
                    :
                    null,


            advanceValue:
                paymentMode ===
                "advance"
                    ?
                    Number(
                        advanceSettings.value ||
                        0
                    )
                    :
                    0

        },


        /*
           COMMON CHECKOUT NOTE
        */

        checkoutNote:
            CHECKOUT_NOTE,


        orderStatus:
            "pending",


        source:
            (
                orderData?.fromCart ||
                orderData?.source === "cart"
            )
                ?
                "cart-checkout"
                :
                "frontend",


        companyName:
            siteSettings.companyName ||
            "",


        orderPrefix:
            siteSettings.orderPrefix ||
            "IG",


        /*
           Keep first product link
           for compatibility.
        */

        productLink:
            window.location.origin +
            "/product?id=" +
            encodeURIComponent(
                firstProduct.id ||
                ""
            ),


        createdAt:
            Date.now()

    };


    /*
       SAVE ORDER VIA SHARED WORKER API
    */

    const created =
        await createStoreOrder(
            order
        );


    orderNumber =
        created.orderNumber;


    order.id =
        created.id;


    order.orderNumber =
        created.orderNumber;


    order.whatsappAutoSent =
        Boolean(created.whatsappAutoSent || whatsappApiConnected);


    if (
        orderData?.fromCart ||
        orderData?.source === "cart"
    ) {

        clearCart();

    }


    try {

        localStorage.removeItem(
            "checkoutData"
        );

    } catch (error) {

        console.error(
            "Checkout cleanup error:",
            error
        );

    }


    return order;

}


/* ======================================================
   ORDER SUCCESS
====================================================== */

function showOrderSuccess(
    order
) {

    try {
        window.__trackMetaEvent?.("Purchase", {
            content_ids: Array.isArray(order?.items)
                ? order.items.map((i) => i.productId || i.id).filter(Boolean)
                : [],
            content_type: "product",
            currency: "INR",
            value: Number(order?.pricing?.finalAmount || order?.pricing?.subtotal || 0) || 0
        }, order?.orderNumber ? `purchase_${order.orderNumber}` : "");
    } catch {}

    const autoSent = Boolean(order?.whatsappAutoSent || whatsappApiConnected);

    let message = autoSent
        ? "Thank you! Your order has been received and confirmation was sent automatically to your WhatsApp."
        : "Thank you! Your order has been received successfully.";


    if (
        order?.payment?.mode ===
        "advance"
    ) {

        message =
            `Your advance payment was received successfully. Balance ₹${formatMoney(
                order.payment.balanceAmount
            )} will be payable on COD.${autoSent ? " Confirmation details were sent automatically to your WhatsApp." : ""}`;

    }


    showOrderPopup(
        true,
        "Order Placed Successfully!",
        message,
        order?.orderNumber ||
        ""
    );

}


/* ======================================================
   ORDER FAILED
====================================================== */

function showOrderFailed(
    message
) {

    showOrderPopup(
        false,
        "Order Failed",
        message ||
        "Something went wrong. Please try again."
    );

}


/* ======================================================
   ORDER POPUP
====================================================== */

function showOrderPopup(
    success,
    title,
    message,
    orderNo = ""
) {

    const overlay =
        document.getElementById(
            "orderResultPopup"
        );


    const popup =
        overlay?.querySelector(
            ".order-popup"
        );


    const icon =
        document.getElementById(
            "orderPopupIcon"
        );


    const titleElement =
        document.getElementById(
            "orderPopupTitle"
        );


    const messageElement =
        document.getElementById(
            "orderPopupMessage"
        );


    const orderNoElement =
        document.getElementById(
            "orderPopupOrderNo"
        );


    const button =
        document.getElementById(
            "orderPopupButton"
        );


    if (!overlay) {

        alert(
            title +
            "\n\n" +
            message +
            (
                orderNo
                    ?
                    `\n\nOrder No: ${orderNo}`
                    :
                    ""
            )
        );


        if (success) {

            setTimeout(
                () => {

                    window.location.href =
                        "shop";

                },
                1000
            );

        }


        return;

    }


    if (popup) {

        popup.classList.toggle(
            "failed",
            !success
        );

    }


    if (icon) {

        icon.innerText =
            success
                ?
                "✓"
                :
                "×";

    }


    if (titleElement) {

        titleElement.innerText =
            title;

    }


    if (messageElement) {

        messageElement.innerText =
            message;

    }


    if (orderNoElement) {

        orderNoElement.innerText =
            orderNo
                ?
                `Order No: ${orderNo}`
                :
                "";

    }


    if (button) {

        button.innerText =
            success
                ?
                "Continue Shopping"
                :
                "Try Again";


        button.onclick =
            success

                ?

                function() {

                    window.location.href =
                        "shop";

                }

                :

                function() {

                    closeOrderPopup();

                };

    }


    overlay.classList.add(
        "show"
    );

}


/* ======================================================
   CLOSE POPUP
====================================================== */

window.closeOrderPopup =
function() {

    document
        .getElementById(
            "orderResultPopup"
        )
        ?.classList.remove(
            "show"
        );

};


/* ======================================================
   PLACE ORDER
====================================================== */

window.placeOrder =
async function() {

    if (
        orderSubmitting
    ) {

        return;

    }


    try {

        const auth = await requireCustomerLogin({
            subtitle: "Please sign in to place your order."
        });

        if (!auth.allowed) {
            return;
        }

        if (auth.customer) {
            prefillOrderFormFromCustomer(auth.customer);
        }

        const customer =
            validateForm();


        if (!customer) {

            return;

        }


        orderSubmitting =
            true;

        if (integrationStatus.shiprocket && getOrderShiprocketRequestParams().hasNonFree && !calculateFreeShipping()) {
            await fetchLiveShippingQuote({ force: true, silent: true });
            recalcPrice();
            updateAdvancePaymentInfo();
        }


        /*
           COD
        */

        if (
            selectedPaymentMode ===
            "cod"
        ) {

            const order =
                await saveOrder(
                    "cod",
                    "pending"
                );


            if (!order) {

                orderSubmitting =
                    false;

                return;

            }


            if (!order.whatsappAutoSent && !whatsappApiConnected) {
                sendWhatsApp(
                    order
                );
            }


            orderSubmitting =
                false;


            showOrderSuccess(
                order
            );


            return;

        }


        /*
           ADVANCE
        */

        if (
            selectedPaymentMode ===
            "advance"
        ) {

            await startPayment(
                customer,
                "advance"
            );


            return;

        }


        /*
           ONLINE
        */

        await startPayment(
            customer,
            "online"
        );

    }

    catch (error) {

        console.error(
            "Place order error:",
            error
        );


        orderSubmitting =
            false;


        showOrderFailed(
            error.message ||
            "Unable to place order."
        );

    }

};


/* ======================================================
   WHATSAPP
====================================================== */

function sendWhatsApp(
    order
) {

    const whatsappNumber =
        String(
            siteSettings.whatsapp ||
            ""
        )
            .replace(
                /\D/g,
                ""
            );


    if (!whatsappNumber) {

        console.warn(
            "WhatsApp number is not configured."
        );


        return false;

    }


    const companyName =
        siteSettings.companyName ||
        "Store";


    let message =
        `🛍 *New Order — ${companyName}*\n\n`;


    message +=
        `🧾 *Order No:* ${order.orderNumber}\n\n`;


    message +=
        `👤 *Name:* ${order.customer.name}\n`;


    message +=
        `📞 *Phone:* ${order.customer.phone}\n`;


    message +=
        `🏠 *Address:* ${order.customer.address}\n`;


    message +=
        `📮 *Pincode:* ${order.customer.pincode}\n\n`;


    /*
       PRODUCTS
    */

    message +=
        `📦 *Products:*\n`;


    order.items.forEach(
        (item, index) => {

            message +=
                `\n${index + 1}. ${item.productName}\n`;


            message +=
                `   Qty: ${item.quantity}\n`;


            message +=
                `   Price: ₹${formatMoney(
                    item.unitPrice
                )}\n`;


            if (
                item.variants?.color
            ) {

                message +=
                    `   Color: ${item.variants.color.name}\n`;

            }


            if (
                item.variants?.size
            ) {

                message +=
                    `   Size: ${item.variants.size.name}\n`;

            }


            if (
                item.customOptions?.length
            ) {

                item.customOptions.forEach(
                    option => {

                        message +=
                            `   ${option.label}: ${option.value}\n`;

                    }
                );

            }

        }
    );


    /*
       PRICE
    */

    message +=
        `\n💰 *Subtotal:* ₹${formatMoney(
            order.pricing.subTotal
        )}\n`;


    /*
       SHIPPING
    */

    if (
        order.pricing.freeShipping ||
        Number(order.pricing.shipping || 0) <= 0
    ) {

        message +=
            `🚚 *Shipping:* FREE\n`;

    }

    else {

        message +=
            `🚚 *Shipping:* ₹${formatMoney(
                order.pricing.shipping
            )}\n`;

    }


    /*
       PAYMENT DISCOUNT
    */

    if (
        order.pricing.paymentDiscount >
        0
    ) {

        message +=
            `💳 *Payment Discount:* ₹${formatMoney(
                order.pricing.paymentDiscount
            )}\n`;

    }


    /*
       COUPON
    */

    if (
        order.coupon?.code
    ) {

        message +=
            `🏷 *Coupon:* ${order.coupon.code}\n`;

    }


    if (
        order.pricing.couponDiscount >
        0
    ) {

        message +=
            `🏷 *Coupon Discount:* ₹${formatMoney(
                order.pricing.couponDiscount
            )}\n`;

    }


    /*
       TOTAL DISCOUNT
    */

    if (
        order.pricing.discount >
        0
    ) {

        message +=
            `🎁 *Total Discount:* ₹${formatMoney(
                order.pricing.discount
            )}\n`;

    }


    /*
       FINAL
    */

    message +=
        `\n💵 *Order Total:* ₹${formatMoney(
            order.pricing.finalAmount
        )}\n`;


    /*
       ADVANCE
    */

    if (
        order.payment.mode ===
        "advance"
    ) {

        message +=
            `\n💳 *Advance Paid:* ₹${formatMoney(
                order.payment.paidAmount
            )}\n`;


        message +=
            `💰 *Balance on COD:* ₹${formatMoney(
                order.payment.balanceAmount
            )}\n`;

    }


    /*
       PAYMENT
    */

    message +=
        `💳 *Payment:* ${String(
            order.payment.mode
        ).toUpperCase()}\n`;


    /*
       CHECKOUT NOTE
    */

    if (
        order.checkoutNote
    ) {

        message +=
            `\n📝 *Note:* ${order.checkoutNote}\n`;

    }


    /*
       PRODUCT LINK
    */

    if (
        order.productId
    ) {

        message +=
            `\n🔗 Product Link:\n`;


        message +=
            `${window.location.origin}/product?id=${encodeURIComponent(
                order.productId
            )}`;

    }


    const whatsappUrl =
        `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
            message
        )}`;


    try {

        window.open(
            whatsappUrl,
            "_blank"
        );


        return true;

    }

    catch (error) {

        console.error(
            "WhatsApp open error:",
            error
        );


        return false;

    }

}


/* ======================================================
   RAZORPAY SCRIPT
====================================================== */

function loadRazorpayScript() {

    return new Promise(
        (
            resolve,
            reject
        ) => {

            if (
                typeof Razorpay !==
                "undefined"
            ) {

                resolve();

                return;

            }


            const existing =
                document.querySelector(
                    'script[src*="checkout.razorpay.com"]'
                );


            if (existing) {

                existing.addEventListener(
                    "load",
                    resolve,
                    {
                        once:
                            true
                    }
                );


                existing.addEventListener(
                    "error",
                    reject,
                    {
                        once:
                            true
                    }
                );


                return;

            }


            const script =
                document.createElement(
                    "script"
                );


            script.src =
                "https://checkout.razorpay.com/v1/checkout.js";


            script.onload =
                resolve;


            script.onerror =
                () =>
                    reject(
                        new Error(
                            "Unable to load Razorpay."
                        )
                    );


            document.head.appendChild(
                script
            );

        }
    );

}


/* ======================================================
   START RAZORPAY PAYMENT
====================================================== */

async function startPayment(
    customer,
    paymentMode = "online"
) {

    try {

        const razorpayKey =
            String(
                siteSettings.razorpayKeyId ||
                ""
            )
                .trim();


        if (!razorpayKey) {

            showOrderFailed(
                "Razorpay Key ID is not configured in Site Settings."
            );


            orderSubmitting =
                false;


            return;

        }


        const paymentAmount =
            paymentMode ===
            "advance"

                ?

                getAdvancePaymentAmount()

                :

                finalAmount;


        if (
            paymentAmount <= 0
        ) {

            showOrderFailed(
                "Invalid payment amount."
            );


            orderSubmitting =
                false;


            return;

        }


        await loadRazorpayScript();


        const companyName =
            siteSettings.companyName ||
            "Store";


        const options = {

            key:
                razorpayKey,


            amount:
                Math.round(
                    paymentAmount *
                    100
                ),


            currency:
                "INR",


            name:
                companyName,


            description:
                paymentMode ===
                "advance"

                    ?

                    `Advance payment for order from ${companyName}`

                    :

                    `Order from ${companyName}`,


            handler:
                async function(
                    response
                ) {

                    try {

                        const order =
                            await saveOrder(
                                paymentMode,
                                "paid",
                                response
                                    .razorpay_payment_id
                            );


                        if (!order) {

                            showOrderFailed(
                                "Payment was successful, but the order could not be saved."
                            );


                            return;

                        }


                        if (!order.whatsappAutoSent && !whatsappApiConnected) {
                            sendWhatsApp(
                                order
                            );
                        }


                        showOrderSuccess(
                            order
                        );

                    }

                    catch (error) {

                        console.error(
                            "Payment order save error:",
                            error
                        );


                        showOrderFailed(
                            error.message ||
                            "Payment was successful, but order saving failed."
                        );

                    }

                    finally {

                        orderSubmitting =
                            false;

                    }

                },


            prefill: {

                name:
                    customer.name,

                contact:
                    customer.phone

            },


            notes: {

                company:
                    companyName,


                paymentMode:
                    paymentMode,


                orderTotal:
                    String(
                        finalAmount
                    ),


                shipping:
                    String(
                        shippingAmount
                    ),


                coupon:
                    String(
                        appliedCoupon?.code ||
                        ""
                    ),


                orderPrefix:
                    String(
                        siteSettings.orderPrefix ||
                        "IG"
                    )

            },


            theme: {

                color:
                    "#00f5ff"

            }

        };


        const rzp =
            new Razorpay(
                options
            );


        rzp.on(
            "payment.failed",
            function(response) {

                console.error(
                    "Razorpay payment failed:",
                    response
                );


                orderSubmitting =
                    false;


                const reason =
                    response
                        ?.error
                        ?.description ||
                    "Payment could not be completed. Please try again.";


                showOrderFailed(
                    reason
                );

            }
        );


        rzp.on(
            "modal.ondismiss",
            function() {

                orderSubmitting =
                    false;

            }
        );


        rzp.open();

    }

    catch (error) {

        console.error(
            "Razorpay error:",
            error
        );


        orderSubmitting =
            false;


        showOrderFailed(
            error.message ||
            "Unable to start payment."
        );

    }

}


/* ======================================================
   FORMAT MONEY
====================================================== */

function formatMoney(
    value
) {

    const number =
        Number(
            value ||
            0
        );


    if (
        Number.isInteger(
            number
        )
    ) {

        return number.toString();

    }


    return number.toFixed(
        2
    );

}


/* ======================================================
   ESCAPE HTML
====================================================== */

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


/* ======================================================
   ESCAPE ATTRIBUTE
====================================================== */

function escapeAttribute(
    value
) {

    return escapeHtml(
        value
    );

}


/* ======================================================
   START
====================================================== */

loadOrder();