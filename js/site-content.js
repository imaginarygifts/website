
/* =====================================================
   SITE CONTENT LOADER
   CLOUDFLARE D1

   Collection: settings
   Document: general
===================================================== */

import {
    db,
    doc,
    getDoc
} from "./cloudflare-api.js";


/* =====================================================
   SETTINGS REFERENCE
===================================================== */

const settingsRef = doc(
    db,
    "settings",
    "general"
);


/* =====================================================
   FRONTEND THEME
===================================================== */

function applyContentPageTheme(value) {

    const theme = String(value || "").trim().toLowerCase() === "light"
        ? "light"
        : "dark";

    document.documentElement.setAttribute("data-theme", theme);

    try {
        localStorage.setItem("ig_frontend_theme", theme);
    } catch {}

}

try {
    const cachedTheme = localStorage.getItem("ig_frontend_theme");
    if (cachedTheme === "light" || cachedTheme === "dark") {
        document.documentElement.setAttribute("data-theme", cachedTheme);
    }
} catch {}


/* =====================================================
   LOAD WEBSITE SETTINGS
===================================================== */

export async function loadSiteSettings() {

    try {

        const snapshot = await getDoc(settingsRef);

        if (!snapshot.exists()) {

            console.warn(
                "Website settings not found: settings/general"
            );

            return {};

        }

        return snapshot.data() || {};

    } catch (error) {

        console.error(
            "Unable to load website settings:",
            error
        );

        return {};

    }

}


/* =====================================================
   LOAD CONTENT PAGE
===================================================== */

export async function loadContentPage(field) {

    const allowedFields = [
        "aboutUs",
        "contactUs",
        "terms",
        "privacyPolicy",
        "refundPolicy",
        "shippingPolicy"
    ];

    if (!allowedFields.includes(field)) {

        console.warn(
            "Invalid content field:",
            field
        );

        return;

    }

    const settings = await loadSiteSettings();

    applyContentPageTheme(settings.frontendTheme);

    const content = settings[field] || "";

    const contentElement = document.getElementById(
        "pageContent"
    );

    if (!contentElement) {

        console.warn(
            "#pageContent not found."
        );

        return;

    }

    /*
     * Use innerHTML if your admin editor
     * stores formatted HTML.
     *
     * Only trusted administrator-authored
     * HTML should be stored in these fields.
     */

    contentElement.innerHTML = content;

}


/* =====================================================
   AUTO LOAD PAGE CONTENT
===================================================== */

function initializeContentPage() {

    const field = document.body?.dataset?.contentField;

    if (!field) {
        return;
    }

    loadContentPage(field);

}


/* =====================================================
   PREVIOUS PAGE BACK NAVIGATION
===================================================== */

export function goBack() {

    let sameOriginReferrer = false;

    try {
        if (document.referrer) {
            sameOriginReferrer =
                new URL(document.referrer).origin === window.location.origin;
        }
    } catch {
        sameOriginReferrer = false;
    }

    if (window.history.length > 1 && (sameOriginReferrer || !document.referrer)) {
        window.history.back();
        return;
    }

    if (sameOriginReferrer && document.referrer) {
        window.location.href = document.referrer;
        return;
    }

    window.location.href = "index";

}

window.goBack = goBack;


/* =====================================================
   INITIALIZE
===================================================== */

if (document.readyState === "loading") {

    document.addEventListener(
        "DOMContentLoaded",
        initializeContentPage,
        { once: true }
    );

} else {

    initializeContentPage();

}
