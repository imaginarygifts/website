
/*==================================================
    SITE SETTINGS
    PUBLIC WEBSITE SETTINGS

    CLOUDFLARE D1:

    Collection: settings
    Document: general

    Full path: settings/general

    Fields:

    logoUrl
    companyName
    whatsapp
    email

    siteTitle
    metaDescription

    razorpayKeyId
    orderButton

    aboutUs
    contactUs
    terms
    privacyPolicy
    refundPolicy
    shippingPolicy
==================================================*/

import {
    db,
    doc,
    getDoc
} from "./cloudflare-api.js";
import {
    mergeUniqueKeywords,
    toAbsoluteUrl
} from "./seo-utils.js";
import { getIntegrationStatus } from "./integration-status.js";
import "./storefront-tracker.js";
import "./storefront-chat.js";
import { renderStorefrontFooter } from "./storefront-footer.js";


/*==================================================
    CACHE
==================================================*/

let siteSettings = null;

let settingsPromise = null;


/*==================================================
    DEFAULT SETTINGS
==================================================*/

const DEFAULT_SETTINGS = {

    logoUrl: "",

    companyName: "ShopCom Store",

    whatsapp: "",

    email: "",

    siteTitle: "ShopCom Store — Online Shopping",

    metaDescription: "Shop quality products online with fast delivery. Powered by ShopCom.",

    frontendTheme: "dark",

    /* RAZORPAY */

    razorpayKeyId: "",

    /*
        Only Razorpay Key ID / Public Key.

        Example:
        rzp_test_xxxxxxxxx

        NEVER store Razorpay Key Secret here.
    */

    /* ORDER BUTTON */

    /*
        Supported values:

        whatsapp
        razorpay
        buyNow
    */

    orderButton: "whatsapp",

    /* PAGE CONTENT */

    aboutUs: "",

    contactUs: "",

    terms: "",

    privacyPolicy: "",

    refundPolicy: "",

    shippingPolicy: ""

};


/*==================================================
    LOAD SETTINGS
==================================================*/

async function loadSiteSettings() {

    /* RETURN CACHE */

    if (siteSettings) {
        return siteSettings;
    }

    /* PREVENT DUPLICATE REQUESTS */

    if (settingsPromise) {
        return settingsPromise;
    }

    settingsPromise = (async function () {

        try {

            /*==================================
                CLOUDFLARE D1
            ==================================*/

            const [generalResult, seoResult] =
                await Promise.allSettled([
                    getDoc(doc(db, "settings", "general")),
                    getDoc(doc(db, "settings", "seo"))
                ]);

            const snapshot =
                generalResult.status === "fulfilled"
                    ? generalResult.value
                    : null;

            const seoData =
                seoResult.status === "fulfilled" && seoResult.value.exists()
                    ? seoResult.value.data() || {}
                    : {};

            /*==================================
                SETTINGS EXIST
            ==================================*/

            if (snapshot && snapshot.exists()) {

                siteSettings = {

                    ...DEFAULT_SETTINGS,

                    ...snapshot.data(),

                    seo: seoData

                };

            } else {

                console.warn(
                    "settings/general does not exist. Using default settings."
                );

                siteSettings = {
                    ...DEFAULT_SETTINGS,
                    seo: seoData
                };

            }

            /*==================================
                NORMALIZE COMPANY DETAILS
            ==================================*/

            siteSettings.companyName = String(
                siteSettings.companyName || ""
            ).trim();

            siteSettings.siteTitle = String(
                siteSettings.siteTitle || ""
            ).trim();

            siteSettings.metaDescription = String(
                siteSettings.metaDescription || ""
            ).trim();

            siteSettings.email = String(
                siteSettings.email || ""
            ).trim();

            siteSettings.logoUrl = String(
                siteSettings.logoUrl || ""
            ).trim();

            siteSettings.whatsapp =
                normalizeWhatsAppNumber(
                    siteSettings.whatsapp
                );

            /*==================================
                RAZORPAY KEY
            ==================================*/

            siteSettings.razorpayKeyId = String(
                siteSettings.razorpayKeyId || ""
            ).trim();

            /*==================================
                FRONTEND THEME
            ==================================*/

            siteSettings.frontendTheme =
                normalizeFrontendTheme(
                    siteSettings.frontendTheme
                );

            /*==================================
                ORDER BUTTON
            ==================================*/

            siteSettings.orderButton =
                normalizeOrderButton(
                    siteSettings.orderButton
                );

            /*==================================
                PAGE CONTENT NORMALIZATION
            ==================================*/

            siteSettings.aboutUs = String(
                siteSettings.aboutUs || ""
            );

            siteSettings.contactUs = String(
                siteSettings.contactUs || ""
            );

            siteSettings.terms = String(
                siteSettings.terms || ""
            );

            siteSettings.privacyPolicy = String(
                siteSettings.privacyPolicy || ""
            );

            siteSettings.refundPolicy = String(
                siteSettings.refundPolicy || ""
            );

            siteSettings.shippingPolicy = String(
                siteSettings.shippingPolicy || ""
            );

            /*==================================
                APPLY SETTINGS
            ==================================*/

            applySiteSettings(siteSettings);

            console.log(
                "Site settings loaded successfully."
            );

            return siteSettings;

        } catch (error) {

            console.error(
                "Site settings loading error:",
                error
            );

            /*
                Keep the website functional.

                Do not permanently cache default
                settings after a network/API error.
                A future request can retry.
            */

            siteSettings = null;

            settingsPromise = null;

            const fallbackSettings = {
                ...DEFAULT_SETTINGS
            };

            applySiteSettings(fallbackSettings);

            return fallbackSettings;

        }

    })();

    return settingsPromise;

}


/*==================================================
    GET SETTINGS
==================================================*/

async function getSiteSettings() {

    return await loadSiteSettings();

}


/*==================================================
    APPLY SETTINGS
==================================================*/

function applySiteSettings(settings) {

    if (!settings) {
        return;
    }


    /*==============================================
        LOGO
    ==============================================*/

    const logoElements = document.querySelectorAll(
        "#siteLogo, [data-site-logo]"
    );

    logoElements.forEach(logo => {

        if (settings.logoUrl) {

            logo.src = settings.logoUrl;

            logo.style.display = "";

        }

        logo.alt =
            settings.companyName ||
            "Company Logo";

    });


    /*==============================================
        COMPANY NAME
    ==============================================*/

    const companyNameElements =
        document.querySelectorAll(
            "[data-company-name]"
        );

    companyNameElements.forEach(element => {

        element.textContent =
            settings.companyName || "";

    });


    /*==============================================
        LOGO LINK
    ==============================================*/

    const logoLinks = document.querySelectorAll(
        "#logoLink, [data-logo-link]"
    );

    logoLinks.forEach(link => {

        link.href = getHomeUrl();

    });


    /*==============================================
        HOME LINK
    ==============================================*/

    const homeLinks = document.querySelectorAll(
        "#homeLink, [data-home-link]"
    );

    homeLinks.forEach(link => {

        link.href = getHomeUrl();

    });


    /*==============================================
        EMAIL TEXT
    ==============================================*/

    const emailElements = document.querySelectorAll(
        "[data-site-email]"
    );

    emailElements.forEach(element => {

        element.textContent =
            settings.email || "";

    });


    /*==============================================
        EMAIL LINK
    ==============================================*/

    const emailLinks = document.querySelectorAll(
        "[data-email-link]"
    );

    emailLinks.forEach(link => {

        if (settings.email) {

            link.href =
                `mailto:${settings.email}`;

        } else {

            link.removeAttribute("href");

        }

    });


    /*==============================================
        WHATSAPP LINK
    ==============================================*/

    const whatsappLinks =
        document.querySelectorAll(
            "[data-whatsapp-link]"
        );

    whatsappLinks.forEach(link => {

        if (settings.whatsapp) {

            link.href =
                `https://wa.me/${settings.whatsapp}`;

        } else {

            link.removeAttribute("href");

        }

    });


    /*==============================================
        SEO & SOCIAL META TAGS (HOMEPAGE / SHOP / GLOBAL)
    ==============================================*/

    const upsertMeta = (attr, key, content) => {
        if (!content) return;
        let el = document.querySelector(`meta[${attr}="${key}"]`);
        if (!el) {
            el = document.createElement("meta");
            el.setAttribute(attr, key);
            document.head.appendChild(el);
        }
        el.setAttribute("content", content);
    };

    const seo = settings.seo || {};
    const pathLower = String(window.location.pathname || "/").toLowerCase();
    const isProductPage = pathLower.startsWith("/product");
    const isBlogPage = pathLower === "/blog" || pathLower === "/blog.html" || pathLower.startsWith("/blog/");
    const isShopOrCatPage = pathLower.startsWith("/shop") || pathLower.startsWith("/category");
    const isHomePage = pathLower === "/" || pathLower === "/index.html" || pathLower === "/index";

    const pageUsesCustomTitle =
        document.documentElement.dataset.customPageTitle === "true" || isProductPage || isBlogPage;

    const pageUsesCustomDescription =
        document.documentElement.dataset.customMetaDescription === "true" || isProductPage || isBlogPage;

    const brandName = seo.siteName || settings.companyName || "ShopCom Store";

    const resolvedTitle = isShopOrCatPage
        ? (seo.shopTitle || settings.siteTitle || `Shop | ${brandName}`)
        : (seo.homeTitle || settings.siteTitle || brandName);

    const resolvedDesc = isShopOrCatPage
        ? (seo.shopDescription || settings.metaDescription || "")
        : (seo.homeDescription || settings.metaDescription || "");

    const canonicalOrigin =
        String(seo.canonicalBaseUrl || "").trim().replace(/\/+$/, "") ||
        window.location.origin;

    const resolvedImage = toAbsoluteUrl(
        (isShopOrCatPage ? seo.shopOgImage : seo.homeOgImage) ||
        seo.defaultOgImage ||
        settings.logoUrl ||
        "",
        canonicalOrigin
    );

    const resolvedKeywords = mergeUniqueKeywords(
        isShopOrCatPage ? seo.shopKeywords : seo.homeKeywords,
        seo.globalKeywords,
        settings.metaKeywords
    );

    if (!pageUsesCustomTitle && resolvedTitle) {
        document.title = resolvedTitle;
        upsertMeta("property", "og:title", resolvedTitle);
        upsertMeta("name", "twitter:title", resolvedTitle);
    }

    if (!pageUsesCustomDescription && resolvedDesc) {
        upsertMeta("name", "description", resolvedDesc);
        upsertMeta("property", "og:description", resolvedDesc);
        upsertMeta("name", "twitter:description", resolvedDesc);
    }

    if (!isProductPage && resolvedKeywords.length && !document.documentElement.dataset.customPageTitle) {
        upsertMeta("name", "keywords", resolvedKeywords.join(", "));
    }

    upsertMeta("property", "og:site_name", brandName);
    upsertMeta("name", "twitter:card", "summary_large_image");

    if (!isProductPage) {
        upsertMeta("property", "og:type", "website");
        upsertMeta("property", "og:url", window.location.href);
        if (resolvedImage) {
            upsertMeta("property", "og:image", resolvedImage);
            upsertMeta("property", "og:image:secure_url", resolvedImage);
            upsertMeta("name", "twitter:image", resolvedImage);
        }
        if (isHomePage) {
            let canonical = document.querySelector('link[rel="canonical"]');
            if (!canonical) {
                canonical = document.createElement("link");
                canonical.rel = "canonical";
                document.head.appendChild(canonical);
            }
            canonical.href = window.location.origin + "/";
        }
    }


    /*==============================================
        HTML COMPANY ATTRIBUTE
    ==============================================*/

    document.documentElement.setAttribute(
        "data-company",
        settings.companyName || ""
    );


    /*==============================================
        HTML ORDER BUTTON ATTRIBUTE
    ==============================================*/

    document.documentElement.setAttribute(
        "data-order-button",
        settings.orderButton || "whatsapp"
    );


    /*==============================================
        FRONTEND THEME
    ==============================================*/

    applyFrontendTheme(settings.frontendTheme);


    /*==============================================
        STOREFRONT FOOTER
    ==============================================*/

    renderStorefrontFooter(settings);

}


/*==================================================
    HOME URL
==================================================*/

function getHomeUrl() {

    return window.location.origin + "/";

}


/*==================================================
    WHATSAPP NORMALIZATION
==================================================*/

function normalizeWhatsAppNumber(value) {

    if (
        value === null ||
        value === undefined
    ) {

        return "";

    }

    return String(value).replace(/\D/g, "");

}


/*==================================================
    ORDER BUTTON NORMALIZATION
==================================================*/

function normalizeOrderButton(value) {

    const button = String(value || "")
        .trim()
        .toLowerCase();

    if (button === "razorpay") {
        return "razorpay";
    }

    if (button === "buynow") {
        return "buyNow";
    }

    return "whatsapp";

}


/*==================================================
    FRONTEND THEME NORMALIZATION & APPLY
==================================================*/

function normalizeFrontendTheme(value) {

    return String(value || "")
        .trim()
        .toLowerCase() === "light"
        ? "light"
        : "dark";

}

function applyFrontendTheme(value) {

    const theme = normalizeFrontendTheme(value);

    document.documentElement.setAttribute(
        "data-theme",
        theme
    );

    try {
        localStorage.setItem("ig_frontend_theme", theme);
    } catch {}

    return theme;

}

async function getFrontendTheme() {

    const settings = await loadSiteSettings();

    return normalizeFrontendTheme(settings.frontendTheme);

}


/*==================================================
    GET WHATSAPP
==================================================*/

async function getWhatsAppNumber() {

    const settings = await loadSiteSettings();

    return settings.whatsapp || "";

}


/*==================================================
    GET COMPANY NAME
==================================================*/

async function getCompanyName() {

    const settings = await loadSiteSettings();

    return settings.companyName || "";

}


/*==================================================
    GET COMPANY LOGO
==================================================*/

async function getCompanyLogo() {

    const settings = await loadSiteSettings();

    return settings.logoUrl || "";

}


/*==================================================
    GET EMAIL
==================================================*/

async function getCompanyEmail() {

    const settings = await loadSiteSettings();

    return settings.email || "";

}


/*==================================================
    GET WEBSITE TITLE
==================================================*/

async function getSiteTitle() {

    const settings = await loadSiteSettings();

    return settings.siteTitle || "";

}


/*==================================================
    GET META DESCRIPTION
==================================================*/

async function getMetaDescription() {

    const settings = await loadSiteSettings();

    return settings.metaDescription || "";

}


/*==================================================
    GET RAZORPAY KEY
==================================================*/

async function getRazorpayKeyId() {

    const settings = await loadSiteSettings();

    return settings.razorpayKeyId || "";

}


/*==================================================
    GET ORDER BUTTON
==================================================*/

async function getOrderButton() {

    const settings = await loadSiteSettings();

    return settings.orderButton || "whatsapp";

}


/*==================================================
    GET PAGE CONTENT
==================================================*/

async function getPageContent(page) {

    const settings = await loadSiteSettings();

    switch (page) {

        case "about":
            return settings.aboutUs || "";

        case "contact":
            return settings.contactUs || "";

        case "terms":
            return settings.terms || "";

        case "privacy":
            return settings.privacyPolicy || "";

        case "refund":
            return settings.refundPolicy || "";

        case "shipping":
            return settings.shippingPolicy || "";

        default:
            return "";

    }

}


/*==================================================
    REFRESH SETTINGS
==================================================*/

async function refreshSiteSettings() {

    siteSettings = null;

    settingsPromise = null;

    return await loadSiteSettings();

}


/*==================================================
    AUTO INITIALIZE
==================================================*/

function initializeSiteSettings() {

    try {
        const cachedTheme = localStorage.getItem("ig_frontend_theme");
        if (cachedTheme === "light" || cachedTheme === "dark") {
            document.documentElement.setAttribute("data-theme", cachedTheme);
        }
    } catch {}

    loadSiteSettings().catch(error => {

        console.error(
            "Site settings initialization failed:",
            error
        );

    });

}

if (document.readyState === "loading") {

    document.addEventListener(
        "DOMContentLoaded",
        initializeSiteSettings,
        { once: true }
    );

} else {

    initializeSiteSettings();

}


/*==================================================
    EXPORT
==================================================*/

export {

    loadSiteSettings,

    getSiteSettings,

    applySiteSettings,

    applyFrontendTheme,

    getFrontendTheme,

    getWhatsAppNumber,

    getCompanyName,

    getCompanyLogo,

    getCompanyEmail,

    getSiteTitle,

    getMetaDescription,

    getRazorpayKeyId,

    getOrderButton,

    getPageContent,

    refreshSiteSettings,

    getIntegrationStatus

};
