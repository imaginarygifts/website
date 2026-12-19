/* ==================================================
   PRODUCT PAGE
   SITE SETTINGS CONNECTED VERSION
================================================== */

import {
    db,
    storage
} from "./cloudflare-api.js";
import { createStoreOrder } from "./order-api.js";
import { parseYouTubeVideoUrl } from "./video-compressor.js";
import { isWishlisted, toggleWishlist } from "./wishlist.js";
import { requireCustomerLogin } from "./customer-auth.js";

import {
    doc,
    getDoc,
    setDoc,
    getDocs,
    collection,
    updateDoc,
    addDoc
} from "./cloudflare-api.js";

import {
    ref,
    uploadBytes,
    getDownloadURL
} from "./cloudflare-api.js";

/* ==================================================
   CART SYSTEM
================================================== */

import {
    addToCart,
    getConfigurationQuantity,
    setCartItemQuantity,
    getCartItemByConfiguration,
    openCart
} from "./cart.js";

import {
    slugify,
    getProductSlug,
    buildProductUrl,
    parseSlugRoute,
    mergeUniqueKeywords,
    formatTagAsKeyword,
    toAbsoluteUrl,
    truncateSeoText,
    extractFilenameKeywords,
    buildProductImageAlt
} from "./seo-utils.js";
import { getIntegrationStatus } from "./site-settings.js";


/* ==================================================
   SITE SETTINGS
================================================== */

let orderMode = null;


let siteSettings = {

    companyName: "",

    whatsapp: "",

    email: "",

    logoUrl: "",

    faviconUrl: "",

    websiteTitle: "",

    metaDescription: "",

    metaKeywords: "",

    aboutUs: "",

    contactUs: "",

    terms: "",

    privacyPolicy: "",

    refundPolicy: "",

    shippingPolicy: "",

    razorpayKeyId: "",

    orderPrefix: "IG",

    orderButton: "buyNow"

};

let seoSettings = {};
let productCategoryNames = [];
let integrationStatus = {
    shiprocket: false,
    razorpay: false,
    gemini: false,
    geminiStorefrontChat: false,
    geminiAdmin: false,
    whatsapp: false
};


/* =========================================
   LOAD PRODUCT NOTE
========================================= */

async function loadProductNote() {

    const noteElement =
        document.getElementById(
            "productNote"
        );


    if (!noteElement) {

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

            noteElement.innerText =
                "";

            return;

        }


        const settings =
            snapshot.data();


        const note =
            String(
                settings.productNote ||
                ""
            ).trim();


        if (!note) {

            noteElement.innerText =
                "";

            return;

        }


        noteElement.innerText =
            note;

    }

    catch(error) {

        console.error(
            "Product note loading error:",
            error
        );


        noteElement.innerText =
            "";

    }

}


/* ==================================================
   LOAD SITE SETTINGS
================================================== */

async function loadSiteSettings() {

    try {

        const [generalResult, seoResult, integResult] =
            await Promise.allSettled([
                getDoc(
                    doc(
                        db,
                        "settings",
                        "general"
                    )
                ),
                getDoc(
                    doc(
                        db,
                        "settings",
                        "seo"
                    )
                ),
                getIntegrationStatus()
            ]);


        if (
            integResult.status === "fulfilled" &&
            integResult.value
        ) {
            integrationStatus = integResult.value;
        }

        if (
            generalResult.status === "fulfilled" &&
            generalResult.value.exists()
        ) {

            siteSettings = {

                ...siteSettings,

                ...generalResult.value.data()

            };

        }

        if (
            seoResult.status === "fulfilled" &&
            seoResult.value.exists()
        ) {

            seoSettings =
                seoResult.value.data() || {};

        }


        console.log(
            "Product site settings loaded:",
            siteSettings
        );


        window.siteSettings =
            siteSettings;


        applySiteSettings();


        return siteSettings;

    }

    catch (error) {

        console.error(
            "Site settings error:",
            error
        );


        window.siteSettings =
            siteSettings;


        return siteSettings;

    }

}


/* ==================================================
   APPLY GENERAL SITE SETTINGS
================================================== */

function applySiteSettings() {

    const companyName =
        siteSettings.companyName ||
        "ShopCom Store";


    /* PAGE TITLE */

    if (
        siteSettings.websiteTitle
    ) {

        document.title =
            siteSettings.websiteTitle;

    }

    else {

        document.title =
            companyName;

    }


    /* LOGO */

    document
        .querySelectorAll(
            "[data-site-logo]"
        )
        .forEach(
            img => {

                if (
                    siteSettings.logoUrl
                ) {

                    img.src =
                        siteSettings.logoUrl;

                }

                img.alt =
                    companyName;

            }
        );


    /* COMPANY NAME */

    document
        .querySelectorAll(
            "[data-company-name]"
        )
        .forEach(
            el => {

                el.textContent =
                    companyName;

            }
        );


    /* FAVICON */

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


    /* DEFAULT META DESCRIPTION */

    if (
        siteSettings.metaDescription
    ) {

        const meta =
            document.querySelector(
                'meta[name="description"]'
            );


        if (meta) {

            meta.content =
                siteSettings.metaDescription;

        }

    }

}


/* ==================================================
   URL
================================================== */

const productUrlParams =
    new URLSearchParams(
        window.location.search
    );

let id =
    productUrlParams.get("id") || "";

const parsedProductRoute =
    parseSlugRoute(
        window.location.pathname
    );

const requestedProductSlug =
    (parsedProductRoute.type === "product"
        ? parsedProductRoute.slug
        : "") ||
    productUrlParams.get("slug") ||
    "";


/* ==================================================
   GLOBALS
================================================== */

let product =
    null;


let finalPrice =
    0;


let relatedProducts =
    [];


let selected = {

    color: null,

    size: null,

    options: {},

    optionValues: {},

    imageLinks: {}

};


/* ==================================================
   ESCAPE HTML
================================================== */

function escapeHtml(value) {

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


/* ==================================================
   ESCAPE ATTRIBUTE
================================================== */

function escapeAttribute(value) {

    return escapeHtml(
        value
    );

}



/* ==================================================
   REQUIRED SELECTION VALIDATION
================================================== */

function validateRequiredSelections() {

    const errors = [];

    document
        .querySelectorAll(
            ".custom-input, .custom-select"
        )
        .forEach(
            el => {

                el.classList.remove(
                    "error"
                );

            }
        );


    /* ==================================================
       COLOR
    ================================================== */

    if (
        Array.isArray(
            product?.variants?.colors
        ) &&
        product.variants.colors.length > 0
    ) {

        if (
            !selected.color
        ) {

            errors.push(
                "Please select a color"
            );

        }

    }


    /* ==================================================
       SIZE
    ================================================== */

    if (
        Array.isArray(
            product?.variants?.sizes
        ) &&
        product.variants.sizes.length > 0
    ) {

        if (
            !selected.size
        ) {

            errors.push(
                "Please select a size"
            );

        }

    }


    /* ==================================================
       CUSTOM OPTIONS
    ================================================== */

    if (
        Array.isArray(
            product?.customOptions
        ) &&
        product.customOptions.length
    ) {

        product.customOptions.forEach(
            (option, index) => {

                if (
                    !option.required
                ) {

                    return;

                }


                /* TEXT / DROPDOWN */

                if (
                    option.type === "text" ||
                    option.type === "dropdown"
                ) {

                    if (
                        !selected.optionValues[index]
                    ) {

                        errors.push(
                            `Please fill ${option.label}`
                        );

                    }

                }


                /* CHECKBOX */

                if (
                    option.type === "checkbox"
                ) {

                    if (
                        !selected.optionValues[index]
                    ) {

                        errors.push(
                            `Please select ${option.label}`
                        );

                    }

                }


                /* IMAGE */

                if (
                    option.type === "image"
                ) {

                    if (
                        !selected.imageLinks[index]
                    ) {

                        errors.push(
                            `Please upload ${option.label}`
                        );

                    }

                }

            }
        );

    }


    return errors;

}


/* ==================================================
   PRODUCT META
================================================== */

function setCanonicalLink(href) {
    if (!href) return;
    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
        link = document.createElement("link");
        link.rel = "canonical";
        document.head.appendChild(link);
    }
    link.href = href;
}

function setProductJsonLd(schemaObj) {
    if (!schemaObj) return;
    let script = document.getElementById("productJsonLd");
    if (!script) {
        script = document.createElement("script");
        script.id = "productJsonLd";
        script.type = "application/ld+json";
        document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(schemaObj);
}

function updatePageMeta() {

    if (!product) {
        return;
    }

    document.documentElement.dataset.customPageTitle = "true";
    document.documentElement.dataset.customMetaDescription = "true";

    const companyName =
        seoSettings.siteName ||
        siteSettings.companyName ||
        "ShopCom Store";

    const rawName = String(product.name || companyName).trim();
    const pageTitle = rawName;

    let rawDescription = "";
    if (typeof product.description === "string") {
        rawDescription = product.description.trim();
    } else if (Array.isArray(product.description)) {
        rawDescription = product.description
            .map(item => String(item ?? ""))
            .join(" ")
            .trim();
    } else if (product.description !== null && product.description !== undefined) {
        rawDescription = String(product.description).trim();
    }

    if (!rawDescription) {
        rawDescription = `Buy ${rawName} online from ${companyName}.`;
    }

    const description = truncateSeoText(rawDescription, 160);

    const salePrice = Number(
        finalPrice ||
        product.salePrice ||
        product.price ||
        product.basePrice ||
        0
    );
    const basePrice = Number(
        product.basePrice ||
        product.mrp ||
        product.comparePrice ||
        salePrice
    );
    const hasDiscount = basePrice > salePrice && salePrice > 0;
    const discountPct = hasDiscount
        ? Math.round(((basePrice - salePrice) / basePrice) * 100)
        : 0;

    const showPriceInShare = seoSettings.showPriceInShare !== false;
    const autoTagCategoryKeywords = seoSettings.autoTagCategoryKeywords !== false;

    let ogTitle = rawName;
    if (showPriceInShare && salePrice > 0) {
        ogTitle = hasDiscount && discountPct >= 5
            ? `${rawName} — ₹${Math.round(salePrice).toLocaleString("en-IN")} (${discountPct}% OFF)`
            : `${rawName} — ₹${Math.round(salePrice).toLocaleString("en-IN")}`;
    }

    const isOutOfStock =
        product.inStock === false ||
        product.outOfStock === true ||
        (product.stock !== undefined && product.stock !== null && product.stock !== "" && Number(product.stock) <= 0);

    const isFreeShipping =
        product.freeDelivery === true ||
        product.shipping?.freeDelivery === true;
    const metaBadges = [isOutOfStock ? "Out of Stock" : "In Stock"];
    if (isFreeShipping) metaBadges.push("Free Shipping");
    if (productCategoryNames.length) {
        metaBadges.push(productCategoryNames[0]);
    }
    const ogDescription = truncateSeoText(
        `${metaBadges.join(" · ")} — ${rawDescription}`,
        220
    );

    const canonicalOrigin =
        String(seoSettings.canonicalBaseUrl || "").trim().replace(/\/+$/, "") ||
        window.location.origin;

    let rawImage = "";
    if (Array.isArray(product.images) && product.images.length) {
        rawImage = product.images[0] || "";
    } else if (product.image || product.imageUrl || product.thumbnail) {
        rawImage = product.image || product.imageUrl || product.thumbnail;
    }
    if (!rawImage) {
        rawImage = seoSettings.defaultOgImage || siteSettings.logoUrl || "";
    }
    const image = toAbsoluteUrl(rawImage, canonicalOrigin);

    const canonicalUrl = toAbsoluteUrl(buildProductUrl(product), canonicalOrigin);

    /* DOCUMENT TITLE & CANONICAL */
    document.title = pageTitle;
    setCanonicalLink(canonicalUrl);

    /* META DESCRIPTION */
    setMeta("name", "description", description);

    /* AUTO-MERGED KEYWORDS: manual SEO keywords + tags + categories + global keywords */
    const rawTags = [];
    if (autoTagCategoryKeywords) {
        if (Array.isArray(product.tags)) {
            product.tags.forEach(t => {
                const formatted = formatTagAsKeyword(t);
                if (formatted) rawTags.push(formatted);
            });
        } else if (typeof product.tags === "string") {
            rawTags.push(...product.tags.split(",").map(formatTagAsKeyword).filter(Boolean));
        }
        if (product.tag) {
            const formatted = formatTagAsKeyword(product.tag);
            if (formatted) rawTags.push(formatted);
        }
    }

    const imageFileKeywords = Array.isArray(product.images)
        ? product.images.slice(0, 3).map(extractFilenameKeywords).filter(Boolean)
        : [];

    const mergedKeywords = mergeUniqueKeywords(
        product.seoKeywords,
        product.metaKeywords,
        rawName,
        rawTags,
        autoTagCategoryKeywords ? productCategoryNames : [],
        imageFileKeywords,
        seoSettings.globalKeywords,
        siteSettings.metaKeywords
    );

    if (mergedKeywords.length) {
        setMeta("name", "keywords", mergedKeywords.join(", "));
    }

    /* OPEN GRAPH (WHATSAPP / FACEBOOK / AMAZON-STYLE PREVIEW) */
    setMeta("property", "og:type", "product");
    setMeta("property", "og:site_name", companyName);
    setMeta("property", "og:title", ogTitle);
    setMeta("property", "og:description", ogDescription);
    setMeta("property", "og:url", canonicalUrl);

    if (image) {
        setMeta("property", "og:image", image);
        setMeta("property", "og:image:secure_url", image);
        setMeta("property", "og:image:alt", buildProductImageAlt(product, productCategoryNames, 0));
    }

    if (salePrice > 0) {
        setMeta("property", "product:price:amount", String(salePrice));
        setMeta("property", "product:price:currency", "INR");
    }
    setMeta(
        "property",
        "product:availability",
        isOutOfStock ? "out of stock" : "in stock"
    );

    /* TWITTER CARD */
    setMeta("name", "twitter:card", "summary_large_image");
    setMeta("name", "twitter:title", ogTitle);
    setMeta("name", "twitter:description", ogDescription);
    if (image) {
        setMeta("name", "twitter:image", image);
    }

    /* SCHEMA.ORG PRODUCT + IMAGE OBJECTS + BREADCRUMBS JSON-LD */
    const allAbsoluteImages = Array.isArray(product.images)
        ? product.images.map(img => toAbsoluteUrl(img, canonicalOrigin)).filter(Boolean)
        : (image ? [image] : []);

    const imageObjects = allAbsoluteImages.map((imgUrl, idx) => ({
        "@type": "ImageObject",
        contentUrl: imgUrl,
        url: imgUrl,
        name: buildProductImageAlt(product, productCategoryNames, idx),
        caption: `${rawName}${rawTags.length ? ` (${rawTags.slice(0, 3).join(", ")})` : ""}`
    }));

    const breadcrumbItems = [
        { "@type": "ListItem", position: 1, name: companyName, item: `${canonicalOrigin}/` },
        { "@type": "ListItem", position: 2, name: "Shop", item: `${canonicalOrigin}/shop` },
        { "@type": "ListItem", position: 3, name: rawName, item: canonicalUrl }
    ];

    setProductJsonLd({
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Product",
                "@id": `${canonicalUrl}#product`,
                name: rawName,
                description: truncateSeoText(rawDescription, 500),
                image: imageObjects.length ? imageObjects : undefined,
                sku: product.sku || product.id,
                mpn: product.id,
                brand: {
                    "@type": "Brand",
                    name: seoSettings.googleShoppingBrand || companyName
                },
                category: productCategoryNames.join(" > ") || undefined,
                keywords: mergedKeywords.join(", ") || undefined,
                offers: {
                    "@type": "Offer",
                    url: canonicalUrl,
                    priceCurrency: "INR",
                    price: salePrice > 0 ? String(salePrice) : "0",
                    availability: isOutOfStock
                        ? "https://schema.org/OutOfStock"
                        : "https://schema.org/InStock",
                    itemCondition: "https://schema.org/NewCondition",
                    seller: {
                        "@type": "Organization",
                        name: companyName
                    }
                }
            },
            {
                "@type": "BreadcrumbList",
                itemListElement: breadcrumbItems
            }
        ]
    });

    /* EXPOSE ACTIVE PRODUCT META FOR SHARE, PIXEL & ANALYTICS */
    window.__activeProductId = product.id;
    window.__activeProductMeta = {
        id: product.id,
        name: rawName,
        price: salePrice,
        basePrice,
        discountPct,
        url: canonicalUrl,
        image
    };

    try {
        if (typeof window.__trackMetaEvent === "function") {
            window.__trackMetaEvent("ViewContent", {
                content_ids: [product.id],
                content_name: rawName,
                content_type: "product",
                currency: "INR",
                value: Number(salePrice || 0)
            });
        }
    } catch {}
}


/* ==================================================
   META HELPER
================================================== */

function setMeta(
    attribute,
    name,
    content
) {

    let meta =
        document.querySelector(
            `meta[${attribute}="${name}"]`
        );


    if (
        !meta
    ) {

        meta =
            document.createElement(
                "meta"
            );


        meta.setAttribute(
            attribute,
            name
        );


        document.head.appendChild(
            meta
        );

    }


    meta.setAttribute(
        "content",
        content || ""
    );

}


/* ==================================================
   LOAD PRODUCT
================================================== */

async function loadProduct() {

    try {

        /* SETTINGS FIRST */

        await loadSiteSettings();


        /* PRODUCT ID OR SLUG */

        if (!id && !requestedProductSlug) {

            console.error("Product ID or slug missing");

            showProductError("Product not found.");

            return;

        }

        let resolvedProduct = null;

        if (id) {
            const snap = await getDoc(doc(db, "products", id));
            if (snap.exists()) {
                resolvedProduct = {
                    id: snap.id,
                    ...snap.data()
                };
            }
        }

        if (!resolvedProduct) {
            const lookupKey = slugify(requestedProductSlug || id);
            const allSnap = await getDocs(collection(db, "products"));
            for (const docSnap of allSnap.docs) {
                const data = docSnap.data() || {};
                const pSlug = getProductSlug({ id: docSnap.id, ...data });
                if (
                    docSnap.id === requestedProductSlug ||
                    (lookupKey && pSlug === lookupKey) ||
                    (lookupKey && slugify(data.name || "") === lookupKey)
                ) {
                    resolvedProduct = {
                        id: docSnap.id,
                        ...data
                    };
                    break;
                }
            }
        }

        if (!resolvedProduct) {

            console.error("Product not found");

            showProductError("Product not found.");

            return;

        }

        id = resolvedProduct.id;
        product = resolvedProduct;

        /* RESOLVE CATEGORY / SUBCATEGORY NAMES FOR AUTO SEO KEYWORDS */
        productCategoryNames = [];
        try {
            const catIds = [
                product.categoryId || product.category,
                product.subCategoryId || product.subcategoryId || product.subCategory
            ].filter(Boolean);

            if (catIds.length) {
                const catDocs = await Promise.allSettled(
                    catIds.map(cid => getDoc(doc(db, "categories", String(cid))))
                );
                catDocs.forEach((res, idx) => {
                    if (res.status === "fulfilled" && res.value.exists()) {
                        const cname = String(res.value.data()?.name || "").trim();
                        if (cname) productCategoryNames.push(cname);
                    } else if (typeof catIds[idx] === "string" && catIds[idx].length < 60 && !/^[a-zA-Z0-9_-]{18,}$/.test(catIds[idx])) {
                        productCategoryNames.push(catIds[idx]);
                    }
                });
            }
            if (product.categoryName) productCategoryNames.push(String(product.categoryName).trim());
            if (product.subCategoryName) productCategoryNames.push(String(product.subCategoryName).trim());
        } catch {}

        /* FINAL PRICE */

        finalPrice =
            getBasePrice();

        /* META */

        updatePageMeta();

        /* NOTIFY ANALYTICS TRACKER OF RESOLVED PRODUCT ID */
        window.dispatchEvent(
            new CustomEvent("igProductResolved", {
                detail: window.__activeProductMeta || {
                    id: product.id,
                    name: product.name || "",
                    price: finalPrice
                }
            })
        );


        /* SLIDER */

        renderSlider(
            Array.isArray(
                product.images
            )
            ?
            product.images
            :
            [],
            product.video || null
        );


        /* RELATED */

        await loadRelatedDesigns();


        /* MAIN UI */

        render();


        updateStickyOrderButton();

        updateProductCartButton();


        console.log(
            "Product loaded successfully:",
            product
        );

    }

    catch (error) {

        console.error(
            "Product loading error:",
            error
        );


        showProductError(
            "Unable to load this product."
        );

    }

}


/* ==================================================
   PRODUCT ERROR
================================================== */

function showProductError(
    message
) {

    const details =
        document.getElementById(
            "productDetails"
        );


    if (
        !details
    ) {

        return;

    }


    details.innerHTML = `

        <div class="product-error">

            ${escapeHtml(
                message
            )}

        </div>

    `;

}


/* ==================================================
   BASE PRICE
================================================== */

function getBasePrice() {

    if (
        !product
    ) {

        return 0;

    }


    const base =
        Number(
            product.basePrice || 0
        );


    const sale =
        Number(
            product.salePrice || 0
        );


    if (
        sale > 0 &&
        sale < base
    ) {

        return sale;

    }


    return base;

}


/* ==================================================
   RELATED PRODUCTS
================================================== */

async function loadRelatedDesigns() {

    relatedProducts = [];


    if (
        !product.relatedDesigns ||
        !Array.isArray(
            product.relatedDesigns
        ) ||
        !product.relatedDesigns.length
    ) {

        return;

    }


    try {

        const snap =
            await getDocs(
                collection(
                    db,
                    "products"
                )
            );


        snap.forEach(
            d => {

                if (
                    product.relatedDesigns.includes(
                        d.id
                    )
                    ||
                    d.id === id
                ) {

                    relatedProducts.push({

                        id:
                            d.id,

                        ...d.data()

                    });

                }

            }
        );

    }

    catch (error) {

        console.error(
            "Related products error:",
            error
        );

    }

}


/* ==================================================
   RENDER PRODUCT
================================================== */

function render() {

    const details =
        document.getElementById(
            "productDetails"
        );


    if (
        !details
    ) {

        return;

    }


    let discount =
        0;


    if (
        product.salePrice &&
        product.salePrice <
        product.basePrice
    ) {

        discount =
            Math.round(
                (
                    (
                        product.basePrice -
                        product.salePrice
                    )
                    /
                    product.basePrice
                ) * 100
            );

    }


    /* ==================================================
       PRICE BLOCK
    ================================================== */

    const priceHTML = `

        <div class="price-wrap">

            ${
                discount > 0

                ?

                `

                <span class="sale">

                    ₹<span id="price">${finalPrice}</span>

                </span>


                <span class="old">

                    ₹${product.basePrice}

                </span>

                <span class="price-savings">Save ${discount}%</span>

                `

                :

                `

                <span class="sale">

                    ₹<span id="price">${finalPrice}</span>

                </span>

                `

            }

        </div>

    `;


    /* ==================================================
       PRODUCT HEADER (NAME + DESCRIPTION)
    ================================================== */

    let html = `

        <div class="product-header">

            <h2>

                ${escapeHtml(
                    product.name ||
                    "Product"
                )}

            </h2>


            ${
                product.description
                ?
                `<p>${escapeHtml(product.description)}</p>`
                :
                ""
            }

        </div>

    `;


    /* ==================================================
       VARIANTS (COLORS + SIZES)
    ================================================== */

    const hasVariants =
        Boolean(product.variants?.colors?.length) ||
        Boolean(product.variants?.sizes?.length);

    if (hasVariants) {
        html += `<div class="product-variants">`;
    }

    if (
        product.variants?.colors?.length
    ) {

        html += `

            <div class="variant-group">

                <h4>
                    Colors
                </h4>

                <div class="variant-row">

        `;


        product.variants.colors.forEach(
            (color, index) => {

                html += `

                    <button

                        type="button"

                        class="btn-outline color-btn"

                        onclick="
                            selectColor(${index})
                        "

                    >

                        ${escapeHtml(
                            color.name
                        )}

                    </button>

                `;

            }
        );


        html += `

                </div>

            </div>

        `;

    }


    if (
        product.variants?.sizes?.length
    ) {

        html += `

            <div class="variant-group">

                <h4>
                    Sizes
                </h4>

                <div class="variant-row">

        `;


        product.variants.sizes.forEach(
            (size, index) => {

                html += `

                    <button

                        type="button"

                        class="btn-outline size-btn"

                        onclick="
                            selectSize(${index})
                        "

                    >

                        ${escapeHtml(
                            size.name
                        )}

                    </button>

                `;

            }
        );


        html += `

                </div>

            </div>

        `;

    }

    if (hasVariants) {
        html += `</div>`;
    }


    /* ==================================================
       PRICE (BELOW VARIANTS, ABOVE BUTTONS)
    ================================================== */

    const wishSaved = isWishlisted(product.id);
    html += priceHTML;
    html += `
        <div style="margin: 12px 0 6px;">
            <button
                type="button"
                id="pdpWishlistBtn"
                class="pdp-wishlist-btn ${wishSaved ? "active" : ""}"
                data-wishlist-product-id="${escapeAttribute(product.id)}"
                aria-pressed="${wishSaved ? "true" : "false"}"
            >
                <i class="${wishSaved ? "fa-solid" : "fa-regular"} fa-heart"></i>
                <span data-wishlist-label>${wishSaved ? "Saved in Wishlist" : "Add to Wishlist"}</span>
            </button>
        </div>
    `;


    details.innerHTML =
        html;

    document.getElementById("pdpWishlistBtn")?.addEventListener("click", () => {
        toggleWishlist(product.id);
    });

    updateCustomDeliveryChargeDisplay();


    /* ==================================================
       RELATED PRODUCTS CAROUSEL (FULL-WIDTH SECTION BELOW)
    ================================================== */

    const relatedContainer =
        document.getElementById(
            "relatedProductsSection"
        );

    let relatedHtml = "";

    if (
        relatedProducts.length > 1
    ) {

        relatedHtml += `

            <div class="design-wrap">

                <div class="design-wrap-header">

                    <h3>
                        You may also like
                    </h3>

                </div>


                <div class="design-carousel-stage">

                    <button
                        type="button"
                        class="carousel-nav-btn carousel-nav-prev is-hidden"
                        id="relatedPrevBtn"
                        aria-label="Scroll related products left"
                    >
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="15 18 9 12 15 6"></polyline>
                        </svg>
                    </button>

                    <button
                        type="button"
                        class="carousel-nav-btn carousel-nav-next is-hidden"
                        id="relatedNextBtn"
                        aria-label="Scroll related products right"
                    >
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="9 18 15 12 9 6"></polyline>
                        </svg>
                    </button>

                    <div class="design-row" id="relatedCarouselRow">

        `;


        relatedProducts.forEach(
            related => {

                const active =
                    related.id === id
                    ?
                    "active"
                    :
                    "";


                const relatedPrice =
                    related.salePrice &&
                    related.salePrice <
                    related.basePrice

                    ?

                    related.salePrice

                    :

                    related.basePrice;


                relatedHtml += `

                    <div

                        class="
                            design-card
                            ${active}
                        "

                        onclick="
                            goToDesign(
                                '${escapeAttribute(
                                    related.id
                                )}'
                            )
                        "

                    >

                        <img

                            src="${escapeAttribute(
                                related.images?.[0] ||
                                ""
                            )}"

                            alt="${escapeAttribute(
                                buildProductImageAlt(related, productCategoryNames, 0)
                            )}"

                            title="${escapeAttribute(
                                related.name ||
                                ""
                            )}"

                            loading="lazy"

                        >


                        <small>

                            ${escapeHtml(
                                related.name ||
                                ""
                            )}

                        </small>


                        <div class="price">

                            ₹${relatedPrice}

                        </div>

                    </div>

                `;

            }
        );


        relatedHtml += `

                    </div>

                </div>

            </div>

        `;

    }

    if (relatedContainer) {

        relatedContainer.innerHTML = relatedHtml;

    } else if (relatedHtml) {

        details.insertAdjacentHTML("beforeend", relatedHtml);

    }

    const carouselRow =
        document.getElementById("relatedCarouselRow");
    const relatedPrevBtn =
        document.getElementById("relatedPrevBtn");
    const relatedNextBtn =
        document.getElementById("relatedNextBtn");

    if (carouselRow && relatedPrevBtn && relatedNextBtn) {

        const scrollStep = () =>
            Math.max(240, Math.round(carouselRow.clientWidth * 0.78));

        const updateRelatedArrows = () => {
            const maxScroll = Math.max(
                0,
                carouselRow.scrollWidth - carouselRow.clientWidth
            );
            const hasOverflow = maxScroll > 4;

            relatedPrevBtn.classList.toggle("is-hidden", !hasOverflow);
            relatedNextBtn.classList.toggle("is-hidden", !hasOverflow);

            const atStart = carouselRow.scrollLeft <= 2;
            const atEnd = carouselRow.scrollLeft >= maxScroll - 2;

            relatedPrevBtn.classList.toggle("is-disabled", atStart);
            relatedPrevBtn.disabled = atStart;

            relatedNextBtn.classList.toggle("is-disabled", atEnd);
            relatedNextBtn.disabled = atEnd;
        };

        relatedPrevBtn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            carouselRow.scrollBy({
                left: -scrollStep(),
                behavior: "smooth"
            });
        };

        relatedNextBtn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            carouselRow.scrollBy({
                left: scrollStep(),
                behavior: "smooth"
            });
        };

        carouselRow.addEventListener("scroll", updateRelatedArrows, {
            passive: true
        });
        window.addEventListener("resize", updateRelatedArrows, {
            passive: true
        });

        if (typeof ResizeObserver !== "undefined") {
            const ro = new ResizeObserver(updateRelatedArrows);
            ro.observe(carouselRow);
        }

        requestAnimationFrame(updateRelatedArrows);
        setTimeout(updateRelatedArrows, 350);

    }

}


/* ==================================================
   STICKY ORDER BUTTON
================================================== */

function updateStickyOrderButton() {

    const button =
        document.getElementById(
            "productOrderButton"
        );


    if (
        !button
    ) {

        return;

    }


    /* ==================================================
       OUT OF STOCK

       ALWAYS OVERRIDES ORDER BUTTON
    ================================================== */

    if (
        product?.inStock === false
    ) {

        button.className =
            "order-btn out-of-stock-sticky";


        button.innerHTML =
            "Out of Stock";


        button.onclick =
            null;


        button.removeAttribute(
            "onclick"
        );


        button.setAttribute(
            "aria-disabled",
            "true"
        );


        return;

    }


    /* ==================================================
       WHATSAPP
    ================================================== */

    if (
        siteSettings.orderButton ===
        "whatsapp"
    ) {

        button.className =
            "order-btn whatsapp-order-btn";


        button.innerHTML =
            "Order on WhatsApp";


        button.onclick =
            window.orderNow;


        button.removeAttribute(
            "aria-disabled"
        );


        return;

    }


    /* ==================================================
       BUY NOW (ONLY WHEN RAZORPAY IS INTEGRATED)
    ================================================== */

    const razorpayReady = Boolean(
        integrationStatus.razorpay &&
        siteSettings.razorpayKeyId
    );

    if (
        siteSettings.orderButton ===
        "buyNow" &&
        razorpayReady
    ) {

        button.className =
            "order-btn buy-now-btn";


        button.innerHTML =
            "🛍 Buy Now";


        button.onclick =
            window.buyNow;


        button.removeAttribute(
            "aria-disabled"
        );


        return;

    }


    /* ==================================================
       FALLBACK
    ================================================== */

    button.className =
        "order-btn whatsapp-order-btn";


    button.innerHTML =
        "Order on WhatsApp";


    button.onclick =
        window.orderNow;

}


/* ==================================================
   PRODUCT CART CONFIGURATION
================================================== */

function getCurrentCartConfiguration() {

    return {

        color:
            selected.color ||
            null,

        size:
            selected.size ||
            null,

        options:
            selected.options ||
            {},

        optionValues:
            selected.optionValues ||
            {},

        customOptionPrices:
            Object.values(
                selected.options ||
                {}
            ),

        imageLinks:
            selected.imageLinks ||
            {}

    };

}


/* ==================================================
   PRODUCT CART QUANTITY
================================================== */

function getCurrentCartQuantity() {

    if (
        !product?.id
    ) {

        return 0;

    }


    return getConfigurationQuantity(
        product.id,
        getCurrentCartConfiguration()
    );

}


/* ==================================================
   UPDATE PRODUCT CART BUTTON
================================================== */

function updateProductCartButton() {

    const button =
        document.getElementById(
            "productCartButton"
        );


    if (
        !button
    ) {

        return;

    }


    /* ==================================================
       OUT OF STOCK
    ================================================== */

    if (
        product?.inStock === false
    ) {

        button.innerHTML = `

            <i class="fa-solid fa-ban"></i>

            <span>
                Out of Stock
            </span>

        `;

        button.disabled =
            true;

        button.classList.add(
            "out-of-stock"
        );

        button.onclick =
            null;

        return;

    }


    button.disabled =
        false;

    button.classList.remove(
        "out-of-stock"
    );


    const quantity =
        getCurrentCartQuantity();


    /* ==================================================
       ADD TO CART
    ================================================== */

    if (
        quantity <= 0
    ) {

        button.innerHTML = `

            <i class="fa-solid fa-cart-shopping"></i>

            <span>
                Add to Cart
            </span>

        `;

        button.classList.remove(
            "cart-quantity-mode"
        );

       button.onclick = function() {

    handleProductAction(
        "addToCart"
    );

};

        return;

    }


    /* ==================================================
       QUANTITY MODE
    ================================================== */

    button.classList.add(
        "cart-quantity-mode"
    );


    button.innerHTML = `

        <span
            class="cart-minus"
            aria-label="Decrease quantity"
        >
            −
        </span>

        <span
            class="cart-quantity"
        >
            ${quantity}
        </span>

        <span
            class="cart-plus"
            aria-label="Increase quantity"
        >
            +
        </span>

    `;


    button.onclick =
    function(event) {

        const target =
            event.target;


        if (
            target.closest(
                ".cart-minus"
            )
        ) {

            decreaseCurrentProductQuantity();

            return;

        }


        if (
            target.closest(
                ".cart-plus"
            )
        ) {

            increaseCurrentProductQuantity();

            return;

        }

    };

}


/* ==================================================
   ADD CURRENT PRODUCT TO CART
================================================== */

async function addCurrentProductToCart() {

    if (
        !product?.id
    ) {

        return false;

    }


    if (
        product?.inStock === false
    ) {

        return false;

    }


    /* ==================================================
       VALIDATE REQUIRED SELECTIONS
    ================================================== */

    const errors =
        validateRequiredSelections();


    if (
        errors.length
    ) {

        showErrorModal(
            errors
        );

        return false;

    }


    /* ==================================================
       REQUIRE LOGIN BEFORE PUSHING TO CART
    ================================================== */

    const auth = await requireCustomerLogin({
        subtitle: "Please sign in to add items to your cart."
    });

    if (!auth.allowed) {

        return false;

    }


    const configuration =
        getCurrentCartConfiguration();


    const added = addToCart(
        product,
        configuration,
        1
    );


    updateProductCartButton();

    if (added !== false) {

        openCart();

        return true;

    }

    return false;

}


/* ==================================================
   INCREASE CURRENT PRODUCT QUANTITY
================================================== */

function increaseCurrentProductQuantity() {

    if (
        !product?.id
    ) {

        return;

    }


    const configuration =
        getCurrentCartConfiguration();


    const item =
        getCartItemByConfiguration(
            product.id,
            configuration
        );


    if (
        !item
    ) {

        addCurrentProductToCart();

        return;

    }


    setCartItemQuantity(
        item.cartItemKey,
        Number(
            item.quantity || 0
        ) + 1
    );


    updateProductCartButton();

}


/* ==================================================
   DECREASE CURRENT PRODUCT QUANTITY
================================================== */

function decreaseCurrentProductQuantity() {

    if (
        !product?.id
    ) {

        return;

    }


    const configuration =
        getCurrentCartConfiguration();


    const item =
        getCartItemByConfiguration(
            product.id,
            configuration
        );


    if (
        !item
    ) {

        updateProductCartButton();

        return;

    }


    setCartItemQuantity(
        item.cartItemKey,
        Number(
            item.quantity || 0
        ) - 1
    );


    updateProductCartButton();

}


/* ==================================================
   CART UPDATED EVENT
================================================== */

window.addEventListener(
    "cartUpdated",
    () => {

        updateProductCartButton();

    }
);


/* ==================================================
   RELATED DESIGN NAVIGATION
================================================== */

window.goToDesign =
function(pid) {

    if (
        !pid
    ) {

        return;

    }

    const matched = Array.isArray(relatedProducts)
        ? relatedProducts.find(item => item && item.id === pid)
        : null;

    if (typeof window.__trackProductClick === "function") {
        window.__trackProductClick(pid, matched?.name || "", true);
    }

    location.href = buildProductUrl(matched || pid);

};


/* ==================================================
   PRODUCT SLIDER
================================================== */

function normalizeSliderVideo(videoData) {
    if (!videoData || (!videoData.url && !videoData.videoId)) {
        return null;
    }

    const isYoutube =
        videoData.type === "youtube" ||
        Boolean(videoData.videoId) ||
        /(?:youtube\.com|youtu\.be)/i.test(String(videoData.url || ""));

    if (isYoutube) {
        const parsed = parseYouTubeVideoUrl(
            videoData.url || (videoData.videoId ? `https://www.youtube.com/watch?v=${videoData.videoId}` : "")
        );
        if (!parsed) return null;

        const savedW = Number(videoData.width || 0);
        const savedH = Number(videoData.height || 0);
        const aspectRatio = Number(videoData.aspectRatio || 0) ||
            (savedW > 0 && savedH > 0 ? savedW / savedH : parsed.aspectRatio);
        const aspectW = savedW > 0 ? savedW : (aspectRatio < 1 ? 9 : 16);
        const aspectH = savedH > 0 ? savedH : (aspectRatio < 1 ? 16 : 9);
        const embedSep = parsed.embedUrl.includes("?") ? "&" : "?";

        return {
            type: "video",
            videoType: "youtube",
            videoId: parsed.videoId,
            embedUrl: `${parsed.embedUrl}${embedSep}enablejsapi=1`,
            posterUrl: `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
            width: aspectW,
            height: aspectH,
            aspectRatio
        };
    }

    if (videoData.url) {
        const savedW = Number(videoData.width || 0);
        const savedH = Number(videoData.height || 0);
        const savedRatio = Number(videoData.aspectRatio || 0) ||
            (savedW > 0 && savedH > 0 ? savedW / savedH : 0);

        return {
            type: "video",
            videoType: "upload",
            url: videoData.url,
            width: savedW,
            height: savedH,
            aspectRatio: savedRatio
        };
    }

    return null;
}


function renderSlider(
    images,
    videoData = null
) {

    const slider =
        document.getElementById(
            "slider"
        );


    const dotsBox =
        document.getElementById(
            "sliderDots"
        );

    const thumbsBox =
        document.getElementById(
            "sliderThumbs"
        );

    const prevBtn =
        document.getElementById(
            "sliderPrevBtn"
        );

    const nextBtn =
        document.getElementById(
            "sliderNextBtn"
        );


    if (
        !slider ||
        !dotsBox
    ) {

        return;

    }


    slider.innerHTML =
        "";
    slider.style.height = "";


    dotsBox.innerHTML =
        "";

    if (thumbsBox) {
        thumbsBox.innerHTML = "";
    }

    const cleanImages = Array.isArray(images)
        ? images.filter(Boolean)
        : [];
    const normalizedVideo = normalizeSliderVideo(videoData);

    const slides = [];
    if (cleanImages.length > 0) {
        slides.push({ type: "image", src: cleanImages[0] });
    }
    if (normalizedVideo) {
        slides.push(normalizedVideo);
    }
    if (cleanImages.length > 1) {
        cleanImages.slice(1).forEach(src => {
            slides.push({ type: "image", src });
        });
    }

    if (!slides.length) {

        if (prevBtn) prevBtn.hidden = true;
        if (nextBtn) nextBtn.hidden = true;

        return;

    }

    let currentIndex = 0;
    const slideElements = [];
    let activeVideoEl = null;
    let activeYoutubeIframe = null;
    let videoSlideIndex = -1;

    const pauseVideoMedia = () => {
        if (activeVideoEl && !activeVideoEl.paused) {
            try {
                activeVideoEl.pause();
            } catch {
                // ignore
            }
        }
        if (activeYoutubeIframe && activeYoutubeIframe.contentWindow) {
            try {
                activeYoutubeIframe.contentWindow.postMessage(
                    JSON.stringify({ event: "command", func: "pauseVideo", args: "" }),
                    "*"
                );
            } catch {
                // ignore
            }
        }
    };

    const syncSliderHeight = () => {
        const activeSlide = slideElements[currentIndex];
        if (!activeSlide) return;
        const measured = activeSlide.offsetHeight;
        if (measured > 0) {
            slider.style.height = `${measured}px`;
        }
    };

    const updateActiveIndicators = (idx) => {
        const nextIndex = Math.max(0, Math.min(slides.length - 1, idx));
        const changed = nextIndex !== currentIndex;

        if (changed && currentIndex === videoSlideIndex) {
            pauseVideoMedia();
        }

        currentIndex = nextIndex;

        [...dotsBox.children].forEach((dot, index) => {
            dot.classList.toggle("active", index === currentIndex);
        });

        if (thumbsBox) {
            [...thumbsBox.children].forEach((thumb, index) => {
                thumb.classList.toggle("active", index === currentIndex);
            });
        }

        syncSliderHeight();
    };

    const goToSlide = (idx) => {
        const clamped =
            ((idx % slides.length) + slides.length) % slides.length;

        slider.scrollTo({
            left: clamped * slider.clientWidth,
            behavior: "smooth"
        });

        updateActiveIndicators(clamped);
    };


    slides.forEach(
        (slide, index) => {

            const slideWrap = document.createElement("div");

            if (slide.type === "video") {
                videoSlideIndex = index;
                slideWrap.className = "slider-slide is-video";

                const videoBox = document.createElement("div");
                videoBox.className = "slider-video-box";

                const applyVideoRatio = (w, h) => {
                    if (w > 0 && h > 0) {
                        const ratio = w / h;
                        videoBox.style.aspectRatio = `${w} / ${h}`;
                        const isDesktop = window.innerWidth >= 900;
                        const maxH = isDesktop ? "540px" : "74vh";
                        videoBox.style.maxHeight = maxH;
                        if (ratio < 1) {
                            videoBox.style.maxWidth = `min(100%, calc(${maxH} * ${ratio.toFixed(4)}))`;
                        } else {
                            videoBox.style.maxWidth = "100%";
                        }
                        if (currentIndex === index) {
                            requestAnimationFrame(syncSliderHeight);
                        }
                    }
                };

                if (slide.videoType === "youtube") {
                    applyVideoRatio(slide.width, slide.height);

                    const iframe = document.createElement("iframe");
                    iframe.className = "slider-video-iframe";
                    iframe.src = slide.embedUrl;
                    iframe.title = `${product?.name || "Product"} Video`;
                    iframe.loading = "lazy";
                    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
                    iframe.allowFullscreen = true;

                    activeYoutubeIframe = iframe;
                    videoBox.appendChild(iframe);
                } else {
                    videoBox.classList.add("is-native");
                    if (slide.width > 0 && slide.height > 0) {
                        applyVideoRatio(slide.width, slide.height);
                    } else if (slide.aspectRatio > 0) {
                        applyVideoRatio(Math.round(slide.aspectRatio * 1000), 1000);
                    }

                    const videoEl = document.createElement("video");
                    videoEl.className = "slider-video-player";
                    videoEl.src = slide.url;
                    videoEl.controls = true;
                    videoEl.playsInline = true;
                    videoEl.preload = "metadata";
                    videoEl.setAttribute("controlsList", "nodownload");
                    if (cleanImages[0]) {
                        videoEl.poster = cleanImages[0];
                    }

                    videoEl.addEventListener("loadedmetadata", () => {
                        if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
                            slide.width = videoEl.videoWidth;
                            slide.height = videoEl.videoHeight;
                            slide.aspectRatio = videoEl.videoWidth / videoEl.videoHeight;
                            applyVideoRatio(videoEl.videoWidth, videoEl.videoHeight);
                        }
                    });

                    activeVideoEl = videoEl;
                    videoBox.appendChild(videoEl);
                }

                slideWrap.dataset.videoRatioW = String(slide.width || "");
                slideWrap.dataset.videoRatioH = String(slide.height || "");
                slideWrap.appendChild(videoBox);
                slideWrap._applyVideoRatio = () => {
                    if (slide.width > 0 && slide.height > 0) {
                        applyVideoRatio(slide.width, slide.height);
                    } else if (slide.aspectRatio > 0) {
                        applyVideoRatio(Math.round(slide.aspectRatio * 1000), 1000);
                    }
                };
            } else {
                slideWrap.className = "slider-slide is-image";

                const image =
                    document.createElement(
                        "img"
                    );

                image.src =
                    slide.src;

                const slideImgAlt = buildProductImageAlt(
                    product,
                    productCategoryNames,
                    index
                );
                image.alt = slideImgAlt;
                image.title = product?.name || slideImgAlt;

                image.loading =
                    index === 0 ? "eager" : "lazy";

                image.addEventListener("load", () => {
                    if (currentIndex === index) {
                        syncSliderHeight();
                    }
                });

                slideWrap.appendChild(
                    image
                );
            }

            slider.appendChild(slideWrap);
            slideElements.push(slideWrap);


            const dot =
                document.createElement(
                    "span"
                );

            if (slide.type === "video") {
                dot.classList.add("dot-video");
                dot.setAttribute("title", "Product Video");
                dot.setAttribute("aria-label", "Watch product video");
                dot.innerHTML = `<i class="fa-solid fa-play"></i>`;
            }

            if (
                index === 0
            ) {

                dot.classList.add(
                    "active"
                );

            }

            dot.onclick = () => goToSlide(index);


            dotsBox.appendChild(
                dot
            );

            if (thumbsBox && slides.length > 1) {

                const thumbBtn = document.createElement("button");
                thumbBtn.type = "button";
                thumbBtn.className =
                    `${index === 0 ? "slider-thumb active" : "slider-thumb"}${slide.type === "video" ? " is-video" : ""}`;
                thumbBtn.setAttribute(
                    "aria-label",
                    slide.type === "video" ? "Watch product video" : `View image ${index + 1}`
                );

                if (slide.type === "video") {
                    const thumbSrc = slide.posterUrl || cleanImages[0] || "";
                    if (thumbSrc) {
                        const thumbImg = document.createElement("img");
                        thumbImg.src = thumbSrc;
                        thumbImg.alt = `${product?.name || "Product"} video`;
                        thumbImg.loading = "lazy";
                        thumbBtn.appendChild(thumbImg);
                    }
                    const badge = document.createElement("span");
                    badge.className = "slider-thumb-play";
                    badge.innerHTML = `<i class="fa-solid fa-play"></i>`;
                    thumbBtn.appendChild(badge);
                } else {
                    const thumbImg = document.createElement("img");
                    thumbImg.src = slide.src;
                    thumbImg.alt = `${product?.name || "Product"} thumbnail ${index + 1}`;
                    thumbImg.loading = "lazy";
                    thumbBtn.appendChild(thumbImg);
                }

                thumbBtn.onclick = () => goToSlide(index);

                thumbsBox.appendChild(thumbBtn);

            }

        }
    );

    const hasMultiple = slides.length > 1;

    if (prevBtn) {
        prevBtn.hidden = !hasMultiple;
        prevBtn.onclick = () => goToSlide(currentIndex - 1);
    }

    if (nextBtn) {
        nextBtn.hidden = !hasMultiple;
        nextBtn.onclick = () => goToSlide(currentIndex + 1);
    }


    slider.onscroll =
    function() {

        if (
            !slider.clientWidth
        ) {

            return;

        }


        const i =
            Math.round(
                slider.scrollLeft /
                slider.clientWidth
            );

        updateActiveIndicators(i);

    };

    if (slider._resizeHandler) {
        window.removeEventListener("resize", slider._resizeHandler);
    }
    slider._resizeHandler = () => {
        if (videoSlideIndex >= 0 && slideElements[videoSlideIndex]?._applyVideoRatio) {
            slideElements[videoSlideIndex]._applyVideoRatio();
        }
        syncSliderHeight();
    };
    window.addEventListener("resize", slider._resizeHandler);

    requestAnimationFrame(syncSliderHeight);

}


/* ==================================================
   COLOR
================================================== */

window.selectColor =
function(index) {

    document
        .querySelectorAll(
            ".color-btn"
        )
        .forEach(
            button => {

                button.classList.remove(
                    "active"
                );

            }
        );


    const buttons =
        document.querySelectorAll(
            ".color-btn"
        );


    buttons[index]
        ?.classList.add(
            "active"
        );


    selected.color =
        product?.variants?.colors?.[index] ||
        null;


    recalcPrice();

    updateProductCartButton();

};


/* ==================================================
   SIZE
================================================== */

window.selectSize =
function(index) {

    document
        .querySelectorAll(
            ".size-btn"
        )
        .forEach(
            button => {

                button.classList.remove(
                    "active"
                );

            }
        );


    const buttons =
        document.querySelectorAll(
            ".size-btn"
        );


    buttons[index]
        ?.classList.add(
            "active"
        );


    selected.size =
        product?.variants?.sizes?.[index] ||
        null;


    recalcPrice();

    updateProductCartButton();

    updateCustomDeliveryChargeDisplay();

    if (typeof window.__recheckProductPincode === "function") {
        window.__recheckProductPincode();
    }

};


/* ==================================================
   TEXT OPTION
================================================== */

window.addTextOption =
function(
    index,
    value
) {

    if (
        !value
    ) {

        delete selected.options[index];

        delete selected.optionValues[index];

        recalcPrice();

        updateProductCartButton();

        return;

    }


    selected.options[index] =
        product.customOptions[index].price;


    selected.optionValues[index] =
        value;


    recalcPrice();

    updateProductCartButton();

};


/* ==================================================
   CHECKBOX
================================================== */

window.toggleCheckbox =
function(
    index,
    checked
) {

    if (
        checked
    ) {

        selected.options[index] =
            product.customOptions[index].price;


        selected.optionValues[index] =
            "Yes";

    }

    else {

        delete selected.options[index];

        delete selected.optionValues[index];

    }


    recalcPrice();

    updateProductCartButton();

};


/* ==================================================
   DROPDOWN HELPERS
================================================== */

/*
   Supports both:

   OLD DATA:
   choices: [
       "Design 1",
       "Design 2"
   ]

   NEW DATA:
   choices: [
       {
           name: "Design 1",
           price: 100
       },
       {
           name: "Design 2",
           price: 200
       }
   ]
*/

function normalizeDropdownChoice(choice) {

    /* NEW OBJECT FORMAT */

    if (
        choice &&
        typeof choice === "object"
    ) {

        return {

            name:
                String(
                    choice.name ??
                    choice.label ??
                    choice.value ??
                    ""
                ).trim(),

            price:
                Number(
                    choice.price || 0
                )

        };

    }


    /* OLD STRING FORMAT */

    return {

        name:
            String(
                choice ?? ""
            ).trim(),

        price:
            0

    };

}


/* ==================================================
   GET SELECTED DROPDOWN CHOICE
================================================== */

function getDropdownChoice(
    option,
    value
) {

    if (
        !option ||
        !Array.isArray(
            option.choices
        )
    ) {

        return null;

    }


    const selectedValue =
        String(
            value ?? ""
        ).trim();


    if (
        !selectedValue
    ) {

        return null;

    }


    return (

        option.choices
            .map(
                normalizeDropdownChoice
            )
            .find(
                choice =>
                    choice.name ===
                    selectedValue
            )

        ||

        null

    );

}


/* ==================================================
   DROPDOWN
================================================== */

window.addDropdownOption =
function(
    index,
    value
) {

    const option =
        product?.customOptions?.[index];


    if (
        !option
    ) {

        return;

    }


    /* ==================================================
       NOTHING SELECTED
    ================================================== */

    if (
        !value
    ) {

        delete selected.options[index];

        delete selected.optionValues[index];

        recalcPrice();

        updateProductCartButton();

        return;

    }


    /* ==================================================
       FIND SELECTED CHOICE
    ================================================== */

    const choice =
        getDropdownChoice(
            option,
            value
        );


    if (
        !choice
    ) {

        delete selected.options[index];

        delete selected.optionValues[index];

        recalcPrice();

        updateProductCartButton();

        return;

    }


    /* ==================================================
       SAVE CHOICE PRICE
    ================================================== */

    selected.options[index] =
        Number(
            choice.price || 0
        );


    /* ==================================================
       SAVE CHOICE NAME
    ================================================== */

    selected.optionValues[index] =
        choice.name;


    /* ==================================================
       RECALCULATE
    ================================================== */

    recalcPrice();

    updateProductCartButton();

};


/* ==================================================
   IMAGE UPLOAD
================================================== */

window.uploadCustomImage =
async function(
    index,
    file
) {

    if (
        !file
    ) {

        return;

    }


    const status =
        document.getElementById(
            `uploadStatus${index}`
        );


    if (
        status
    ) {

        status.innerHTML = `

            <div class="uploading">

                ⏳ Uploading

                <b>

                    ${escapeHtml(
                        file.name
                    )}

                </b>...

            </div>

        `;

    }


    try {

        const storageRef =
            ref(
                storage,
                `custom-images/${Date.now()}-${file.name}`
            );


        await uploadBytes(
            storageRef,
            file
        );


        const url =
            await getDownloadURL(
                storageRef
            );


        selected.options[index] =
            product.customOptions[index].price;


        selected.optionValues[index] =
            file.name;


        selected.imageLinks[index] =
            url;


        if (
            status
        ) {

            status.innerHTML = `

                <div class="upload-success">

                    ✅ Uploaded Successfully

                    <br>

                    <small>

                        ${escapeHtml(
                            file.name
                        )}

                    </small>

                </div>

            `;

        }


        recalcPrice();

        updateProductCartButton();

    }

    catch (error) {

        console.error(
            "Image upload error:",
            error
        );


        if (
            status
        ) {

            status.innerHTML = `

                <div class="upload-error">

                    ❌ Upload Failed

                </div>

            `;

        }


        alert(
            error.message ||
            "Image upload failed."
        );

    }

};


/* ==================================================
   PRICE CALCULATION
================================================== */

function recalcPrice() {

    const base =
        getBasePrice();


    finalPrice =
        Number(
            base || 0
        );


    /* COLOR */

    if (
        selected.color
    ) {

        finalPrice +=
            Number(
                selected.color.price ||
                0
            );

    }


    /* SIZE */

    if (
        selected.size
    ) {

        finalPrice +=
            Number(
                selected.size.price ||
                0
            );

    }


    /* CUSTOM OPTIONS */

    Object
        .values(
            selected.options
        )
        .forEach(
            price => {

                finalPrice +=
                    Number(
                        price || 0
                    );

            }
        );


    /* PAGE PRICE */

    const pagePrice =
        document.getElementById(
            "price"
        );


    if (
        pagePrice
    ) {

        pagePrice.innerText =
            finalPrice;

    }


    /* POPUP PRICE */

    const popupPrice =
        document.getElementById(
            "popupPrice"
        );


    if (
        popupPrice
    ) {

        popupPrice.innerText =
            "₹" +
            finalPrice;

    }

}


/* ==================================================
   CUSTOMIZE POPUP
================================================== */

function renderCustomizePopup() {

    const container =
        document.getElementById(
            "customOptionsContainer"
        );


    if (
        !container
    ) {

        return;

    }


    container.innerHTML =
        "";


    const popupPrice =
        document.getElementById(
            "popupPrice"
        );


    if (
        popupPrice
    ) {

        popupPrice.innerText =
            "₹" +
            finalPrice;

    }


    /* ==================================================
       NO CUSTOMIZATION
    ================================================== */

    if (
        !Array.isArray(
            product?.customOptions
        ) ||
        product.customOptions.length === 0
    ) {

        return;

    }


    /* ==================================================
       RENDER CUSTOM OPTIONS
    ================================================== */

    product.customOptions.forEach(
        (option, index) => {

            const wrap =
                document.createElement(
                    "div"
                );


            wrap.className =
                "custom-option";


            /* LABEL */

            const label =
                document.createElement(
                    "label"
                );


            label.innerHTML =
                escapeHtml(
                    option.label
                ) +
                (
                    option.required
                    ?
                    ' <span style="color:red">*</span>'
                    :
                    ""
                );


            wrap.appendChild(
                label
            );


            /* ==================================================
               TEXT
            ================================================== */

            if (
                option.type === "text"
            ) {

                wrap.innerHTML += `

                    <input

                        type="text"

                        class="custom-input"

                        placeholder="${escapeAttribute(
                            option.label
                        )}"

                        value="${escapeAttribute(
                            selected.optionValues[index] ||
                            ""
                        )}"

                        oninput="
                            addTextOption(
                                ${index},
                                this.value
                            )
                        "

                    >

                `;

            }


            /* ==================================================
               CHECKBOX
            ================================================== */

            else if (
                option.type === "checkbox"
            ) {

                wrap.innerHTML += `

                    <div class="option-row">

                        <input

                            type="checkbox"

                            ${
                                selected.optionValues[index]
                                ?
                                "checked"
                                :
                                ""
                            }

                            onchange="
                                toggleCheckbox(
                                    ${index},
                                    this.checked
                                )
                            "

                        >

                        <span>

                            ${escapeHtml(
                                option.label
                            )}

                            ${
                                Number(
                                    option.price || 0
                                ) > 0

                                ?

                                `(+₹${escapeHtml(
                                    option.price
                                )})`

                                :

                                ""

                            }

                        </span>

                    </div>

                `;

            }


            /* ==================================================
   DROPDOWN
================================================== */

else if (
    option.type === "dropdown"
) {

    let optionsHTML = `

        <option value="">

            Select
            ${escapeHtml(
                option.label
            )}

        </option>

    `;


    /* ==================================================
       NORMALIZE ALL CHOICES
    ================================================== */

    const choices =
        Array.isArray(
            option.choices
        )

        ?

        option.choices.map(
            normalizeDropdownChoice
        )

        :

        [];


    /* ==================================================
       RENDER CHOICES
    ================================================== */

    choices.forEach(
        choice => {

            if (
                !choice.name
            ) {

                return;

            }


            const choicePrice =
                Number(
                    choice.price || 0
                );


            const isSelected =
                String(
                    selected.optionValues[index] ??
                    ""
                ) ===
                choice.name;


            optionsHTML += `

                <option

                    value="${escapeAttribute(
                        choice.name
                    )}"

                    data-price="${choicePrice}"

                    ${
                        isSelected
                        ?
                        "selected"
                        :
                        ""
                    }

                >

                    ${escapeHtml(
                        choice.name
                    )}

                    ${
                        choicePrice > 0

                        ?

                        ` (+₹${choicePrice})`

                        :

                        ""

                    }

                </option>

            `;

        }
    );


    /* ==================================================
       SELECT
    ================================================== */

    wrap.innerHTML += `

        <select

            class="custom-select"

            onchange="
                addDropdownOption(
                    ${index},
                    this.value
                )
            "

        >

            ${optionsHTML}

        </select>

    `;

}


            /* ==================================================
               IMAGE
            ================================================== */

            else if (
                option.type === "image"
            ) {

                wrap.innerHTML += `

                    <div class="upload-box">

                        <input

                            type="file"

                            accept="image/*"

                            onchange="
                                uploadCustomImage(
                                    ${index},
                                    this.files[0]
                                )
                            "

                        >


                        <small
                            id="uploadStatus${index}"
                        >

                            ${
                                selected.imageLinks[index]

                                ?

                                `

                                ✅
                                ${escapeHtml(
                                    selected.optionValues[index]
                                )}

                                `

                                :

                                ""

                            }

                        </small>

                    </div>

                `;

            }


            container.appendChild(
                wrap
            );

        }
    );


    recalcPrice();

    updateProductCartButton();

}


/* ==================================================
   OPEN CUSTOMIZE
================================================== */

window.openCustomizePopup =
function() {

    if (
        !Array.isArray(
            product?.customOptions
        ) ||
        product.customOptions.length === 0
    ) {

        return;

    }


    renderCustomizePopup();


    document
        .getElementById(
            "customizeOverlay"
        )
        ?.classList.remove(
            "hidden"
        );

};


/* ==================================================
   CLOSE CUSTOMIZE
================================================== */

window.closeCustomizePopup =
function() {

    document
        .getElementById(
            "customizeOverlay"
        )
        ?.classList.add(
            "hidden"
        );

};


/* ==================================================
   NEXT TO ADDRESS / CHECKOUT
================================================== */

window.nextToAddress =
async function() {

    /* ==================================================
       VALIDATE EVERYTHING
    ================================================== */

    const errors =
        validateRequiredSelections();

    if (
        errors.length
    ) {

        showErrorModal(
            errors
        );

        return;

    }


    /* ==================================================
       ADD TO CART
    ================================================== */

    if (
        orderMode === "addToCart"
    ) {

        const added = await addCurrentProductToCart();

        if (added) {
            closeCustomizePopup();
        }

        return;

    }


    /* ==================================================
       BUY NOW
    ================================================== */

    if (
        orderMode === "buyNow"
    ) {

        closeCustomizePopup();

        saveCheckoutAndGo();

        return;

    }


    /* ==================================================
       WHATSAPP
    ================================================== */

    if (
        orderMode === "whatsapp"
    ) {

        closeCustomizePopup();

        const waPinEl = document.getElementById("custPincode");
        if (waPinEl && !waPinEl.value.trim()) {
            const checkerPin = (document.getElementById("pincodeInput")?.value || localStorage.getItem("lastDeliveryPincode") || "").replace(/\D/g, "").slice(0, 6);
            if (/^\d{6}$/.test(checkerPin)) {
                waPinEl.value = checkerPin;
            }
        }

        document
            .getElementById(
                "waFormOverlay"
            )
            ?.classList.remove(
                "hidden"
            );

        return;

    }

};


/* ==================================================
   BACK TO CUSTOMIZE
================================================== */

window.backToCustomize =
function() {

    document
        .getElementById(
            "waFormOverlay"
        )
        ?.classList.add(
            "hidden"
        );


    document
        .getElementById(
            "customizeOverlay"
        )
        ?.classList.remove(
            "hidden"
        );

};






/* ==================================================
   PRODUCT ACTION HELPERS
================================================== */

function hasVariants() {

    return (

        (
            Array.isArray(
                product?.variants?.colors
            ) &&
            product.variants.colors.length > 0
        )

        ||

        (
            Array.isArray(
                product?.variants?.sizes
            ) &&
            product.variants.sizes.length > 0
        )

    );

}


function hasCustomOptions() {

    return (
        Array.isArray(
            product?.customOptions
        ) &&
        product.customOptions.length > 0
    );

}


/* ==================================================
   PRODUCT ACTION FLOW
================================================== */

function handleProductAction(mode) {

    if (
        !product ||
        product.inStock === false
    ) {

        return;

    }


    orderMode = mode;


    /* ==================================================
       STEP 1 — VARIANTS
    ================================================== */

    if (
        hasVariants()
    ) {

        const variantErrors =
            validateVariantSelections();

        if (
            variantErrors.length
        ) {

            showErrorModal(
                variantErrors
            );

            return;

        }

    }


    /* ==================================================
       STEP 2 — CUSTOM OPTIONS
    ================================================== */

    if (
        hasCustomOptions()
    ) {

        renderCustomizePopup();

        document
            .getElementById(
                "customizeOverlay"
            )
            ?.classList.remove(
                "hidden"
            );

        return;

    }


    /* ==================================================
       STEP 3 — NO CUSTOM OPTIONS
    ================================================== */

    if (
        mode === "addToCart"
    ) {

        addCurrentProductToCart();

        return;

    }


    if (
        mode === "buyNow"
    ) {

        saveCheckoutAndGo();

        return;

    }


    if (
        mode === "whatsapp"
    ) {

        const waPinEl = document.getElementById("custPincode");
        if (waPinEl && !waPinEl.value.trim()) {
            const checkerPin = (document.getElementById("pincodeInput")?.value || localStorage.getItem("lastDeliveryPincode") || "").replace(/\D/g, "").slice(0, 6);
            if (/^\d{6}$/.test(checkerPin)) {
                waPinEl.value = checkerPin;
            }
        }

        document
            .getElementById(
                "waFormOverlay"
            )
            ?.classList.remove(
                "hidden"
            );

        return;

    }

}


/* ==================================================
   VARIANT ONLY VALIDATION
================================================== */

function validateVariantSelections() {

    const errors = [];


    /* COLOR */

    if (
        Array.isArray(
            product?.variants?.colors
        ) &&
        product.variants.colors.length > 0
    ) {

        if (
            !selected.color
        ) {

            errors.push(
                "Please select a color"
            );

        }

    }


    /* SIZE */

    if (
        Array.isArray(
            product?.variants?.sizes
        ) &&
        product.variants.sizes.length > 0
    ) {

        if (
            !selected.size
        ) {

            errors.push(
                "Please select a size"
            );

        }

    }


    return errors;

}


/* ==================================================
   ORDER NOW / WHATSAPP
================================================== */

function prefillProductOrderModalFromCustomer(customer) {
    if (!customer) return;
    const nameEl = document.getElementById("custName");
    const phoneEl = document.getElementById("custPhone");
    const addrEl = document.getElementById("custAddress");
    const pinEl = document.getElementById("custPincode");
    if (nameEl && !nameEl.value.trim() && customer.name) {
        nameEl.value = customer.name;
    }
    if (phoneEl && !phoneEl.value.trim() && customer.phone) {
        const digits = String(customer.phone).replace(/\D/g, "");
        phoneEl.value = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    }
    const addr = customer.address || {};
    const fullAddress = [addr.line1, addr.line2, addr.city, addr.state].filter(Boolean).join(", ");
    if (addrEl && !addrEl.value.trim() && fullAddress) {
        addrEl.value = fullAddress;
    }
    if (pinEl && !pinEl.value.trim() && addr.pincode) {
        pinEl.value = addr.pincode;
    }
}

window.orderNow = async function() {

    const auth = await requireCustomerLogin({
        subtitle: "Please sign in to place your order."
    });

    if (!auth.allowed) {
        return;
    }

    if (auth.customer) {
        prefillProductOrderModalFromCustomer(auth.customer);
    }

    handleProductAction(
        "whatsapp"
    );

};


  


/* ==================================================
   WHATSAPP ORDER SUCCESS POPUP
================================================== */

function isProductFreeDelivery(prod = product) {
    return Boolean(prod?.freeDelivery === true || prod?.shipping?.freeDelivery === true);
}

function parseOptionalNonNegativeDelivery(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
}

function getProductCustomDeliveryCharge(prod = product, sizeOverride = selected?.size) {
    if (!prod) return 0;

    const rawSize = sizeOverride || null;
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
    const sizeCharge = parseOptionalNonNegativeDelivery(
        sizeObj?.deliveryCharge ?? matchedSize?.deliveryCharge
    );
    if (sizeCharge !== null) {
        return sizeCharge;
    }

    if (isProductFreeDelivery(prod)) {
        return 0;
    }

    const prodCharge = parseOptionalNonNegativeDelivery(
        prod?.deliveryCharge ?? prod?.shipping?.amount ?? prod?.shippingAmount
    );
    return prodCharge !== null ? prodCharge : 0;
}

function updateCustomDeliveryChargeDisplay() {
    const infoEl = document.getElementById("deliveryChargeInfo");
    if (!infoEl) return;

    if (!product || integrationStatus.shiprocket) {
        infoEl.classList.add("hidden");
        infoEl.innerHTML = "";
        return;
    }

    const charge = getProductCustomDeliveryCharge(product, selected?.size);
    const hasSizeSpecificDelivery =
        Array.isArray(product?.variants?.sizes) &&
        product.variants.sizes.some(
            s => parseOptionalNonNegativeDelivery(s?.deliveryCharge) !== null
        );

    infoEl.classList.remove("hidden");
    infoEl.classList.toggle("is-free", charge <= 0);

    if (charge <= 0) {
        infoEl.innerHTML = `
            <i class="fa-solid fa-truck-fast" aria-hidden="true"></i>
            <span>Free Delivery${selected?.size?.name && hasSizeSpecificDelivery ? ` (${escapeHtml(selected.size.name)})` : ""}</span>
        `;
    } else {
        infoEl.innerHTML = `
            <i class="fa-solid fa-truck" aria-hidden="true"></i>
            <span>Delivery Charge: <strong>₹${charge}</strong>${selected?.size?.name && hasSizeSpecificDelivery ? ` (${escapeHtml(selected.size.name)})` : ""}</span>
        `;
    }
}

function getProductPackageDimensions(prod = product, sizeOverride = selected?.size) {
    const prodDims =
        prod?.packageDimensions && typeof prod.packageDimensions === "object"
            ? prod.packageDimensions
            : {};

    const rawSize = sizeOverride || null;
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
    const sizeDims =
        sizeObj?.packageDimensions && typeof sizeObj.packageDimensions === "object"
            ? sizeObj.packageDimensions
            : {};

    const toPos = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };

    return {
        weight: toPos(sizeDims.weight ?? sizeObj?.weight ?? matchedSize?.weight ?? matchedSize?.packageDimensions?.weight ?? prodDims.weight ?? prod?.packageWeight),
        length: toPos(sizeDims.length ?? sizeObj?.length ?? matchedSize?.length ?? matchedSize?.packageDimensions?.length ?? prodDims.length ?? prod?.packageLength),
        breadth: toPos(sizeDims.breadth ?? sizeObj?.breadth ?? matchedSize?.breadth ?? matchedSize?.packageDimensions?.breadth ?? prodDims.breadth ?? prod?.packageBreadth),
        height: toPos(sizeDims.height ?? sizeObj?.height ?? matchedSize?.height ?? matchedSize?.packageDimensions?.height ?? prodDims.height ?? prod?.packageHeight)
    };
}

function hasAnyPackageDim(d) {
    return Boolean(d && (d.weight || d.length || d.breadth || d.height));
}

let lastShiprocketProductRate = { key: "", charge: 0 };

function getShiprocketRateCacheKey(pin, prod = product, sizeObj = selected?.size) {
    const sizeName = String(typeof sizeObj === "object" ? (sizeObj?.name || "") : (sizeObj || "")).trim();
    return `${prod?.id || id || ""}|${sizeName}|${String(pin || "").replace(/\D/g, "")}`;
}

async function fetchShiprocketRateForProduct(pin, prod = product, sizeObj = selected?.size) {
    if (!integrationStatus.shiprocket || isProductFreeDelivery(prod)) {
        return { charge: 0, data: null };
    }
    const cleanPin = String(pin || "").replace(/\D/g, "").slice(0, 6);
    if (!/^\d{6}$/.test(cleanPin)) {
        return { charge: 0, data: null };
    }
    const dims = getProductPackageDimensions(prod, sizeObj);
    const qs = new URLSearchParams({
        pincode: cleanPin,
        weight: String(dims.weight || 0.5),
        length: String(dims.length || 15),
        breadth: String(dims.breadth || 12),
        height: String(dims.height || 10),
        cod: "0"
    });
    const resp = await fetch(`/api/shiprocket/serviceability?${qs.toString()}`, {
        method: "GET",
        headers: { "Accept": "application/json" }
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.serviceable) {
        const charge = Math.max(0, Math.round(Number(data.shippingCharge || 0)));
        lastShiprocketProductRate = {
            key: getShiprocketRateCacheKey(cleanPin, prod, sizeObj),
            charge
        };
        return { charge, data };
    }
    return { charge: 0, data };
}

let cachedWaApiConnected = null;
async function isWhatsappApiConnected() {
    if (cachedWaApiConnected !== null) {
        return cachedWaApiConnected;
    }
    try {
        const resp = await fetch("/api/whatsapp/status", {
            method: "GET",
            cache: "no-store"
        });
        const data = await resp.json().catch(() => null);
        cachedWaApiConnected = Boolean(resp.ok && data?.connected);
        return cachedWaApiConnected;
    } catch {
        return false;
    }
}

function showWhatsAppOrderSuccess(orderNumber, autoSent = false) {

    /* ==================================================
       REMOVE EXISTING POPUP
    ================================================== */

    document
        .getElementById("waSuccessOverlay")
        ?.remove();


    /* ==================================================
       CREATE OVERLAY
    ================================================== */

    const overlay =
        document.createElement("div");

    overlay.id =
        "waSuccessOverlay";

    const statusCopy = autoSent
        ? "Thank you! Your order confirmation has been sent automatically to your WhatsApp."
        : "Thank you! Your order has been received successfully.";

    overlay.innerHTML = `

        <div class="wa-success-box">

            <!-- SUCCESS ICON -->

            <div class="wa-success-icon">

                ✓

            </div>


            <!-- TITLE -->

            <h2>

                Order Placed Successfully!

            </h2>


            <!-- MESSAGE -->

            <p>

                ${escapeHtml(statusCopy)}

            </p>


            <!-- ORDER NUMBER -->

            <div class="wa-success-order">

                Order No:

                <strong>

                    ${escapeHtml(orderNumber)}

                </strong>

            </div>


            <!-- BUTTON -->

            <button
                type="button"
                id="waContinueShopping"
            >

                Continue Shopping

            </button>

        </div>

    `;


    /* ==================================================
       ADD CSS
    ================================================== */

    const style =
        document.createElement("style");


    style.id =
        "waSuccessPopupStyles";


    style.textContent = `

        #waSuccessOverlay {

            position: fixed;

            inset: 0;

            z-index: 999999;

            display: flex;

            align-items: center;

            justify-content: center;

            padding: 20px;

            background:
                rgba(0, 0, 0, 0.72);

            backdrop-filter:
                blur(5px);

            -webkit-backdrop-filter:
                blur(5px);

        }


        .wa-success-box {

            width: min(
                380px,
                100%
            );

            padding: 30px 24px;

            border-radius: 20px;

            background:
                #1b1b1f;

            color: #ffffff;

            text-align: center;

            box-shadow:
                0 20px 60px
                rgba(0,0,0,0.45);

            animation:
                waSuccessPopupIn
                0.25s
                ease-out;

        }


        .wa-success-icon {

            width: 70px;

            height: 70px;

            margin: 0 auto 18px;

            display: flex;

            align-items: center;

            justify-content: center;

            border-radius: 50%;

            background:
                #20d879;

            color: #ffffff;

            font-size: 48px;

            font-weight: 700;

            line-height: 1;

        }


        .wa-success-box h2 {

            margin: 0 0 12px;

            font-size: 23px;

            font-weight: 700;

            color: #ffffff;

        }


        .wa-success-box p {

            margin: 0 auto 20px;

            max-width: 300px;

            color: #c9c9ce;

            font-size: 16px;

            line-height: 1.45;

        }


        .wa-success-order {

            margin-bottom: 24px;

            font-size: 16px;

            color: #dddddf;

        }


        .wa-success-order strong {

            color: #ffffff;

            font-weight: 700;

        }


        #waContinueShopping {

            width: 100%;

            height: 48px;

            border: none;

            border-radius: 12px;

            background:
                #20d879;

            color: #ffffff;

            font-size: 16px;

            font-weight: 700;

            cursor: pointer;

            transition:
                transform 0.15s ease,
                opacity 0.15s ease;

        }


        #waContinueShopping:hover {

            opacity: 0.92;

        }


        #waContinueShopping:active {

            transform:
                scale(0.98);

        }


        @keyframes waSuccessPopupIn {

            from {

                opacity: 0;

                transform:
                    scale(0.92)
                    translateY(10px);

            }

            to {

                opacity: 1;

                transform:
                    scale(1)
                    translateY(0);

            }

        }


        @media (max-width: 480px) {

            .wa-success-box {

                padding:
                    26px 20px;

                border-radius:
                    18px;

            }


            .wa-success-icon {

                width: 64px;

                height: 64px;

                font-size: 42px;

            }


            .wa-success-box h2 {

                font-size: 21px;

            }

        }

    `;


    document.head.appendChild(
        style
    );


    document.body.appendChild(
        overlay
    );


    /* ==================================================
       CONTINUE SHOPPING
    ================================================== */

    document
        .getElementById(
            "waContinueShopping"
        )
        ?.addEventListener(
            "click",
            () => {

                window.location.href =
                    "shop";

            }
        );

}


/* ==================================================
   WHATSAPP ORDER
================================================== */

window.submitWaOrder =
async function() {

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


    /* ==================================================
       VALIDATION
    ================================================== */

    if (
        !name ||
        !phone ||
        !address ||
        !pincode
    ) {

        alert(
            "⚠ Please fill all customer details"
        );

        return;

    }


    if (
        !/^[6-9]\d{9}$/.test(
            phone
        )
    ) {

        alert(
            "⚠ Enter valid 10-digit mobile number"
        );

        return;

    }


    if (
        !/^\d{6}$/.test(
            pincode
        )
    ) {

        alert(
            "⚠ Enter valid 6-digit pincode"
        );

        return;

    }


    const waConnected = await isWhatsappApiConnected();

    /* ==================================================
       WHATSAPP NUMBER (required only for manual redirect)
    ================================================== */

    const whatsappNumber =
        String(
            siteSettings.whatsapp ||
            ""
        )
            .replace(
                /\D/g,
                ""
            );


    if (
        !waConnected &&
        !whatsappNumber
    ) {

        alert(
            "WhatsApp number is not configured in Site Settings."
        );

        return;

    }


    try {

        /* ==================================================
           ORDER PREFIX
        ================================================== */

        const prefix =
            String(
                siteSettings.orderPrefix ||
                "IG"
            )
                .replace(
                    /\s+/g,
                    ""
                )
                .toUpperCase() || "IG";


        /* ==================================================
           SAVE ORDER VIA SERVER API
        ================================================== */

        let shippingAmount = 0;
        if (integrationStatus.shiprocket) {
            if (!isProductFreeDelivery(product)) {
                const cachedKey = getShiprocketRateCacheKey(pincode, product, selected?.size);
                if (lastShiprocketProductRate.key === cachedKey) {
                    shippingAmount = lastShiprocketProductRate.charge;
                } else {
                    try {
                        const quote = await fetchShiprocketRateForProduct(pincode, product, selected?.size);
                        shippingAmount = quote.charge || 0;
                    } catch {
                        shippingAmount = 0;
                    }
                }
            }
        } else {
            shippingAmount = getProductCustomDeliveryCharge(product, selected?.size);
        }

        const subTotalAmount =
            Math.max(
                0,
                Number(finalPrice || 0)
            );

        const grandTotalAmount =
            Math.round(
                (subTotalAmount + shippingAmount) * 100
            ) / 100;

        const rawPkgDims = getProductPackageDimensions(product, selected?.size);
        const pkgDims = hasAnyPackageDim(rawPkgDims) ? rawPkgDims : null;
        const mappedCustomOptions = Object
            .keys(
                selected.optionValues ||
                {}
            )
            .map(
                index => ({

                    label:
                        product
                            .customOptions?.[index]
                            ?.label ||
                        "",


                    value:
                        selected
                            .optionValues?.[index] ||
                        "",


                    image:
                        selected
                            .imageLinks?.[index] ||
                        null

                })
            );

        const orderPayload = {

            customer: {

                name,

                phone,

                address,

                pincode

            },


            productId:
                id,


            productName:
                product.name,


            productImage:
                product.images?.[0] ||
                "",


            categoryId:
                product.categoryId ||
                null,


            tags:
                product.tags ||
                [],


            variants: {

                color:
                    selected.color ||
                    null,

                size:
                    selected.size ||
                    null

            },


            customOptions: mappedCustomOptions,

            items: [
                {
                    productId: id,
                    productName: product.name,
                    productImage: product.images?.[0] || "",
                    quantity: 1,
                    unitPrice: subTotalAmount,
                    subtotal: subTotalAmount,
                    shipping: shippingAmount,
                    variants: {
                        color: selected.color || null,
                        size: selected.size || null
                    },
                    customOptions: mappedCustomOptions,
                    packageDimensions: pkgDims
                }
            ],

            packageDimensions: pkgDims,


            pricing: {

                subTotal:
                    subTotalAmount,

                originalShipping:
                    shippingAmount,

                shipping:
                    shippingAmount,

                freeShipping:
                    shippingAmount <= 0,

                discount:
                    0,

                finalAmount:
                    grandTotalAmount,

                totalAmount:
                    grandTotalAmount

            },


            payment: {

                mode:
                    "whatsapp",

                status:
                    "pending",

                paidAmount:
                    0

            },


            orderStatus:
                "pending",


            source:
                "product-whatsapp",


            companyName:
                siteSettings.companyName ||
                "",


            orderPrefix: prefix,


            productLink:
                location.href,


            createdAt:
                Date.now()

        };


        const created = await createStoreOrder(orderPayload);
        const orderNumber = created.orderNumber;
        const autoSent = Boolean(created.whatsappAutoSent || waConnected);


        /* ==================================================
           MANUAL WHATSAPP REDIRECT ONLY WHEN API NOT CONNECTED
        ================================================== */

        if (!autoSent && whatsappNumber) {

            const companyName =
                siteSettings.companyName ||
                "Store";


            let message =
                `🛍 *New Order — ${companyName}*\n\n`;


            message +=
                `🧾 *Order No:* ${orderNumber}\n\n`;


            message +=
                `👤 *Name:* ${name}\n`;


            message +=
                `📞 *Mobile:* ${phone}\n`;


            message +=
                `🏠 *Address:* ${address}\n`;


            message +=
                `📮 *Pincode:* ${pincode}\n\n`;


            message +=
                `📦 *Product:* ${product.name}\n`;


            if (
                selected.color
            ) {

                message +=
                    `🎨 Color: ${selected.color.name}\n`;

            }


            if (
                selected.size
            ) {

                message +=
                    `📏 Size: ${selected.size.name}\n`;

            }


            if (
                Object.keys(
                    selected.optionValues
                ).length
            ) {

                message +=
                    `\n⚙ *Options:*\n`;


                Object
                    .keys(
                        selected.optionValues
                    )
                    .forEach(
                        index => {

                            const option =
                                product
                                    .customOptions?.[index];


                            if (
                                !option
                            ) {

                                return;

                            }


                            message +=
                                `- ${option.label}: ${selected.optionValues[index]}\n`;


                            if (
                                selected.imageLinks[index]
                            ) {

                                message +=
                                    `  Image: ${selected.imageLinks[index]}\n`;

                            }

                        }
                    );

            }


            message +=
                `\n💰 *Subtotal:* ₹${subTotalAmount}\n`;

            message +=
                `🚚 *Shipping:* ${shippingAmount <= 0 ? "FREE" : `₹${shippingAmount}`}\n`;

            message +=
                `💵 *Total:* ₹${grandTotalAmount}\n`;


            message +=
                `🔗 Product Link:\n${location.href}`;


            const whatsappUrl =
                `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
                    message
                )}`;


            window.open(
                whatsappUrl,
                "_blank"
            );

        }


        /* ==================================================
           CLOSE WHATSAPP FORM
        ================================================== */

        document
            .getElementById(
                "waFormOverlay"
            )
            ?.classList.add(
                "hidden"
            );


        /* ==================================================
           SHOW SUCCESS POPUP
        ================================================== */

        showWhatsAppOrderSuccess(
            orderNumber,
            autoSent
        );

    }

    catch (error) {

        console.error(
            "WhatsApp order error:",
            error
        );


        alert(
            "Order failed: " +
            (
                error.message ||
                "Unknown error"
            )
        );

    }

};


function getSelectedProductShipping() {
    if (isProductFreeDelivery(product)) {
        return 0;
    }
    const pin = String(
        document.getElementById("custPincode")?.value ||
        document.getElementById("pincodeInput")?.value ||
        ""
    ).replace(/\D/g, "");
    if (/^\d{6}$/.test(pin)) {
        const key = getShiprocketRateCacheKey(pin, product, selected?.size);
        if (lastShiprocketProductRate.key === key) {
            return lastShiprocketProductRate.charge;
        }
    }
    return 0;
}


/* ==================================================
   CLOSE WHATSAPP FORM
================================================== */

window.closeWaForm =
function() {

    document
        .getElementById(
            "waFormOverlay"
        )
        ?.classList.add(
            "hidden"
        );

};


/* ==================================================
   BUY NOW
================================================== */

window.buyNow = async function() {

    const auth = await requireCustomerLogin({
        subtitle: "Please sign in to continue with Buy Now."
    });

    if (!auth.allowed) {
        return;
    }

    if (auth.customer) {
        prefillProductOrderModalFromCustomer(auth.customer);
    }

    if (!integrationStatus.razorpay || !siteSettings.razorpayKeyId) {
        handleProductAction("whatsapp");
        return;
    }

    handleProductAction(
        "buyNow"
    );

};


 


/* ==================================================
   SAVE CHECKOUT AND GO
================================================== */

function saveCheckoutAndGo() {

    /* ==================================================
       FINAL VALIDATION
    ================================================== */

    const errors =
        validateRequiredSelections();


    if (
        errors.length
    ) {

        showErrorModal(
            errors
        );

        return;

    }


    /* ==================================================
       CHECKOUT DATA
    ================================================== */

    const checkoutData = {

        product,

        finalPrice,

        color:
            selected.color,

        size:
            selected.size,

        options:
            selected.options,

        optionValues:
            selected.optionValues,

        imageLinks:
            selected.imageLinks,


        /* ==================================================
           SITE SETTINGS
        ================================================== */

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


    /* ==================================================
       SAVE CHECKOUT DATA
    ================================================== */

    try {

        localStorage.setItem(
            "checkoutData",
            JSON.stringify(
                checkoutData
            )
        );

    }

    catch (error) {

        console.error(
            "Checkout data save error:",
            error
        );


        alert(
            "Unable to prepare checkout. Please try again."
        );


        return;

    }


    /* ==================================================
       GO TO CHECKOUT
================================================== */

    location.href =
        "order";

}


/* ==================================================
   ERROR MODAL
================================================== */

function showErrorModal(
    errors
) {

    const modal =
        document.getElementById(
            "errorModal"
        );


    const list =
        document.getElementById(
            "errorList"
        );


    if (
        !modal ||
        !list
    ) {

        alert(
            errors.join(
                "\n"
            )
        );

        return;

    }


    list.innerHTML =
        "";


    errors.forEach(
        error => {

            const li =
                document.createElement(
                    "li"
                );


            li.textContent =
                error;


            list.appendChild(
                li
            );

        }
    );


    modal.classList.remove(
        "hidden"
    );

}


/* ==================================================
   CLOSE ERROR
================================================== */

window.closeErrorModal =
function() {

    document
        .getElementById(
            "errorModal"
        )
        ?.classList.add(
            "hidden"
        );

};


/* ==================================================
   PINCODE DELIVERY TIME CHECKER (SHIPROCKET)
================================================== */

async function initPincodeDeliveryChecker() {
    const card = document.getElementById("pincodeDeliveryCard");
    const form = document.getElementById("pincodeCheckForm");
    const input = document.getElementById("pincodeInput");
    const btn = document.getElementById("pincodeCheckBtn");
    const resultEl = document.getElementById("pincodeResult");
    if (!form || !input || !btn || !resultEl) return;

    if (card) card.classList.add("hidden");
    const status = await getIntegrationStatus();
    integrationStatus = status;
    updateCustomDeliveryChargeDisplay();
    if (!status.shiprocket) {
        return;
    }
    if (card) card.classList.remove("hidden");

    const showResult = (type, titleText, detailLines = []) => {
        resultEl.innerHTML = "";
        resultEl.className = `pincode-result${type === "ok" ? " is-ok" : type === "error" ? " is-error" : ""}`;

        const titleDiv = document.createElement("div");
        titleDiv.className = "pincode-result-title";
        titleDiv.textContent = titleText;
        resultEl.appendChild(titleDiv);

        if (detailLines.length) {
            const metaDiv = document.createElement("div");
            metaDiv.className = "pincode-result-meta";
            detailLines.forEach(line => {
                const span = document.createElement("span");
                span.textContent = line;
                metaDiv.appendChild(span);
            });
            resultEl.appendChild(metaDiv);
        }
    };

    const runCheck = async (rawPin) => {
        const pin = String(rawPin || "").replace(/\D/g, "").slice(0, 6);
        input.value = pin;

        if (!/^\d{6}$/.test(pin)) {
            showResult("error", "Please enter a valid 6-digit pincode.");
            return;
        }

        btn.disabled = true;
        btn.textContent = "Checking...";
        showResult("info", `Checking delivery time for ${pin}...`);

        try {
            const pkgDims = getProductPackageDimensions(product, selected?.size);
            const qs = new URLSearchParams({
                pincode: pin,
                weight: String(pkgDims.weight || 0.5),
                length: String(pkgDims.length || 15),
                breadth: String(pkgDims.breadth || 12),
                height: String(pkgDims.height || 10),
                cod: "0"
            });
            const resp = await fetch(`/api/shiprocket/serviceability?${qs.toString()}`, {
                method: "GET",
                headers: { "Accept": "application/json" }
            });
            const data = await resp.json().catch(() => null);

            if (!resp.ok) {
                showResult("error", data?.error || data?.message || "Could not check delivery time right now.");
                return;
            }

            if (!data?.configured) {
                showResult("info", "Delivery time estimate is not available right now.");
                return;
            }

            if (!data.serviceable) {
                showResult("error", data?.message || `Sorry, delivery is not currently available for pincode ${pin}.`);
                return;
            }

            try {
                localStorage.setItem("lastDeliveryPincode", pin);
            } catch {
                // ignore storage errors
            }

            const srCharge = Math.max(0, Math.round(Number(data.shippingCharge || 0)));
            lastShiprocketProductRate = {
                key: getShiprocketRateCacheKey(pin, product, selected?.size),
                charge: isProductFreeDelivery(product) ? 0 : srCharge
            };

            let etaTitle = "Delivery available to your pincode";
            if (data.estimatedDeliveryDate) {
                const daysSuffix =
                    data.estimatedDaysMin && data.estimatedDaysMax && data.estimatedDaysMax > data.estimatedDaysMin
                        ? ` (${data.estimatedDaysMin}–${data.estimatedDaysMax} days)`
                        : data.estimatedDaysMin
                            ? ` (${data.estimatedDaysMin} day${data.estimatedDaysMin === 1 ? "" : "s"})`
                            : "";
                etaTitle = `Estimated delivery by ${data.estimatedDeliveryDate}${daysSuffix}`;
            } else if (data.estimatedDaysMin) {
                etaTitle =
                    data.estimatedDaysMax && data.estimatedDaysMax > data.estimatedDaysMin
                        ? `Estimated delivery in ${data.estimatedDaysMin}–${data.estimatedDaysMax} days`
                        : `Estimated delivery in ${data.estimatedDaysMin} day${data.estimatedDaysMin === 1 ? "" : "s"}`;
            }

            const details = [];
            const place = [data.city, data.state].filter(Boolean).join(", ");
            details.push(place ? `Delivering to ${place} (${pin})` : `Pincode ${pin} serviceable`);
            if (isProductFreeDelivery(product)) {
                details.push("Free Delivery");
            } else if (srCharge > 0) {
                details.push(`Estimated shipping: ₹${srCharge}`);
            }
            details.push(data.codAvailable ? "Cash on Delivery available" : "Prepaid delivery available");

            showResult("ok", etaTitle, details);
        } catch {
            showResult("error", "Unable to check delivery availability right now. Please try again.");
        } finally {
            btn.disabled = false;
            btn.textContent = "Check";
        }
    };

    window.__recheckProductPincode = () => {
        if (!integrationStatus.shiprocket) return;
        const pin = String(input.value || "").replace(/\D/g, "");
        if (/^\d{6}$/.test(pin)) {
            runCheck(pin);
        }
    };

    input.addEventListener("input", () => {
        input.value = input.value.replace(/\D/g, "").slice(0, 6);
    });

    form.addEventListener("submit", e => {
        e.preventDefault();
        runCheck(input.value);
    });

    try {
        const savedPin = localStorage.getItem("lastDeliveryPincode") || "";
        if (/^\d{6}$/.test(savedPin)) {
            input.value = savedPin;
        }
    } catch {
        // ignore
    }
}

/* ==================================================
   START PRODUCT LOAD
================================================== */

loadProduct();
loadProductNote();
initPincodeDeliveryChecker();


/* ==================================================
   EXPORT
================================================== */

export {

    loadProduct,

    loadSiteSettings

};

