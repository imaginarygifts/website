
/*==================================================
    ADMIN SETTINGS - CLOUDFLARE VERSION
==================================================*/

import {
    auth,
    db,
    storage,
    onAuthStateChanged,
    signOut,
    doc,
    getDoc,
    setDoc,
    ref,
    uploadBytes,
    getDownloadURL
} from "./cloudflare-api.js";


/*==================================================
    DOM
==================================================*/

const form = document.getElementById("settingsForm");
const logoInput = document.getElementById("logo");
const logoPreview = document.getElementById("logoPreview");
const logoPlaceholder = document.getElementById("logoPlaceholder");
const saveButton = document.getElementById("saveSettings");
const message = document.getElementById("settingsMessage");


/*==================================================
    SETTINGS DOCUMENT
==================================================*/

const settingsRef = doc(db, "settings", "general");


/*==================================================
    ADMIN STATE
==================================================*/

let currentUser = null;
let adminVerified = false;


/*==================================================
    INITIALIZE
==================================================*/

initSettings();


async function initSettings() {

    try {

        await onAuthStateChanged(auth, async user => {

            if (!user) {

                currentUser = null;
                adminVerified = false;

                window.location.replace("/admin/login.html");
                return;

            }

            try {

                // Cloudflare Worker has already verified
                // the administrator session.

                currentUser = user;
                adminVerified = true;

                loadCurrentAdminAccount();

                await loadSettings();

            } catch (error) {

                console.error("Settings initialization error:", error);

                showMessage(
                    "Unable to initialize settings: " + error.message,
                    "error"
                );

            }

        });

    } catch (error) {

        console.error("Authentication error:", error);

        showMessage(
            "Unable to verify your login session.",
            "error"
        );

        window.location.replace("/admin/login.html");

    }

}


/*==================================================
    LOAD SETTINGS
==================================================*/

async function loadSettings() {

    try {

        const snapshot = await getDoc(settingsRef);

        if (!snapshot.exists()) {

            setValue("companyName", "");
            setValue("whatsapp", "");
            setValue("email", "");
            setFrontendThemeValue("dark");

            setValue("orderButton", "whatsapp");
            setValue("razorpayKeyId", "");
            setValue("orderPrefix", "IG");

            setValue("aboutUs", "");
            setValue("contactUs", "");
            setValue("terms", "");
            setValue("privacyPolicy", "");
            setValue("refundPolicy", "");
            setValue("shippingPolicy", "");

            setValue("checkoutNote", "");
            setValue("productNote", "");
            setValue("homepageNote", "");

            return;

        }

        const settings = snapshot.data();

        setValue("companyName", settings.companyName);
        setValue("whatsapp", settings.whatsapp);
        setValue("email", settings.email);
        setFrontendThemeValue(settings.frontendTheme);

        setValue("orderButton", settings.orderButton || "whatsapp");
        setValue("razorpayKeyId", settings.razorpayKeyId || "");
        setValue("orderPrefix", settings.orderPrefix || "IG");

        setValue("aboutUs", settings.aboutUs);
        setValue("contactUs", settings.contactUs);
        setValue("terms", settings.terms);
        setValue("privacyPolicy", settings.privacyPolicy);
        setValue("refundPolicy", settings.refundPolicy);
        setValue("shippingPolicy", settings.shippingPolicy);

        setValue("checkoutNote", settings.checkoutNote || "");
        setValue("productNote", settings.productNote || "");
        setValue("homepageNote", settings.homepageNote || "");

        if (settings.logoUrl) {
            showLogo(settings.logoUrl);
        }

    } catch (error) {

        console.error("Settings loading error:", error);

        showMessage(
            "Unable to load settings: " + error.message,
            "error"
        );

    }

}


/*==================================================
    LOGO INPUT
==================================================*/

if (logoInput) {

    logoInput.addEventListener("change", handleLogoChange);

}


function handleLogoChange(event) {

    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {

        showMessage("Please select a valid image file.", "error");

        logoInput.value = "";
        return;

    }

    const maxSize = 5 * 1024 * 1024;

    if (file.size > maxSize) {

        showMessage("Logo must be smaller than 5 MB.", "error");

        logoInput.value = "";
        return;

    }

    const reader = new FileReader();

    reader.onload = event => {
        showLogo(event.target.result);
    };

    reader.onerror = () => {
        showMessage("Unable to preview logo.", "error");
    };

    reader.readAsDataURL(file);

}


/*==================================================
    SHOW LOGO
==================================================*/

function showLogo(url) {

    if (!logoPreview) return;

    logoPreview.src = url;
    logoPreview.style.display = "block";

    if (logoPlaceholder) {
        logoPlaceholder.style.display = "none";
    }

}


/*==================================================
    SAVE SETTINGS
==================================================*/

if (form) {

    form.addEventListener("submit", handleSave);

}


async function handleSave(event) {

    event.preventDefault();

    if (!currentUser || !adminVerified) {

        showMessage(
            "Admin authentication is required.",
            "error"
        );

        return;

    }

    try {

        setSaving(true);

        showMessage("Saving settings...", "info");

        // Use the Cloudflare authenticated user.

        const user = auth.currentUser || currentUser;

        if (!user || !user.id) {

            throw new Error("Authentication session expired.");

        }

        /*==========================================
            EXISTING SETTINGS
        ==========================================*/

        const existingSnapshot = await getDoc(settingsRef);

        const existingSettings = existingSnapshot.exists()
            ? existingSnapshot.data()
            : {};

        /*==========================================
            EXISTING LOGO
        ==========================================*/

        let logoUrl = existingSettings.logoUrl || "";

        /*==========================================
            NEW LOGO UPLOAD
        ==========================================*/

        const logoFile = logoInput?.files?.[0];

        if (logoFile) {

            showMessage("Uploading logo...", "info");

            const extension = getFileExtension(logoFile.name);

            const fileName =
                `${user.id}_${Date.now()}.${extension}`;

            const logoRef = ref(
                storage,
                `settings/logos/${fileName}`
            );

            await uploadBytes(logoRef, logoFile);

            logoUrl = await getDownloadURL(logoRef);

        }

        /*==========================================
            ORDER BUTTON
        ==========================================*/

        let orderButton = getValue("orderButton");

        if (
            orderButton !== "whatsapp" &&
            orderButton !== "buyNow"
        ) {
            orderButton = "whatsapp";
        }

        /*==========================================
            RAZORPAY KEY
        ==========================================*/

        const razorpayKeyId = getValue("razorpayKeyId");

        /*==========================================
            ORDER PREFIX
        ==========================================*/

        let orderPrefix = getValue("orderPrefix") || "IG";

        orderPrefix = orderPrefix
            .replace(/\s+/g, "")
            .toUpperCase()
            .substring(0, 10)
            .replace(/[^A-Z0-9]/g, "");

        if (!orderPrefix) {
            orderPrefix = "IG";
        }

        /*==========================================
            FRONTEND THEME
        ==========================================*/

        const frontendTheme = getFrontendThemeValue();

        /*==========================================
            COLLECT SETTINGS
        ==========================================*/

        const settings = {

            companyName: getValue("companyName"),

            whatsapp: getValue("whatsapp"),

            email: getValue("email"),

            frontendTheme,

            orderButton,

            razorpayKeyId,

            orderPrefix,

            aboutUs: getValue("aboutUs"),

            contactUs: getValue("contactUs"),

            terms: getValue("terms"),

            privacyPolicy: getValue("privacyPolicy"),

            refundPolicy: getValue("refundPolicy"),

            shippingPolicy: getValue("shippingPolicy"),

            checkoutNote: getValue("checkoutNote"),

            productNote: getValue("productNote"),

            homepageNote: getValue("homepageNote"),

            logoUrl,

            updatedAt: new Date().toISOString(),

            updatedBy: user.id

        };

        /*==========================================
            SAVE TO CLOUDFLARE D1
        ==========================================*/

        showMessage("Saving to Cloudflare...", "info");

        await setDoc(
            settingsRef,
            settings,
            { merge: true }
        );

        try {
            localStorage.setItem("ig_frontend_theme", frontendTheme);
        } catch {}

        /*==========================================
            SUCCESS
        ==========================================*/

        showMessage(
            "Settings saved successfully.",
            "success"
        );

        if (logoUrl) {
            showLogo(logoUrl);
        }

        if (logoInput) {
            logoInput.value = "";
        }

    } catch (error) {

        console.error("SETTINGS SAVE ERROR:", error);

        showMessage(
            error?.message
                ? `Unable to save settings: ${error.message}`
                : "Unable to save settings.",
            "error"
        );

    } finally {

        setSaving(false);

    }

}


/*==================================================
    GET VALUE
==================================================*/

function getValue(id) {

    const element = document.getElementById(id);

    if (!element) return "";

    return String(element.value || "").trim();

}


/*==================================================
    SET VALUE
==================================================*/

function setValue(id, value) {

    const element = document.getElementById(id);

    if (!element) return;

    element.value = value ?? "";

}


function normalizeFrontendTheme(value) {

    return String(value || "").trim().toLowerCase() === "light"
        ? "light"
        : "dark";

}


function setFrontendThemeValue(value) {

    const theme = normalizeFrontendTheme(value);

    const radios = document.querySelectorAll('input[name="frontendTheme"]');

    radios.forEach(radio => {
        radio.checked = radio.value === theme;
    });

    try {
        localStorage.setItem("ig_frontend_theme", theme);
    } catch {}

}


function getFrontendThemeValue() {

    const checked = document.querySelector(
        'input[name="frontendTheme"]:checked'
    );

    return normalizeFrontendTheme(checked?.value);

}


/*==================================================
    FILE EXTENSION
==================================================*/

function getFileExtension(filename) {

    const parts = String(filename).split(".");

    if (parts.length < 2) return "jpg";

    const extension = parts
        .pop()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    return extension || "jpg";

}


/*==================================================
    SAVING STATE
==================================================*/

function setSaving(saving) {

    if (!saveButton) return;

    saveButton.disabled = saving;

    saveButton.textContent = saving
        ? "Saving..."
        : "Save Settings";

}


/*==================================================
    MESSAGE
==================================================*/

function showMessage(text, type = "info") {

    if (!message) return;

    message.textContent = text;

    message.className = `settings-message ${type}`;

}


/*==================================================
    ADMIN ACCOUNT
==================================================*/

function loadCurrentAdminAccount() {

    const emailElement = document.getElementById(
        "currentAdminEmail"
    );

    if (!emailElement) return;

    const user = currentUser;

    if (user) {

        emailElement.textContent =
            user.email || user.username || "Admin";

    }

}


/*==================================================
    CHANGE PASSWORD
==================================================*/

const changePasswordButton = document.getElementById(
    "changePasswordButton"
);

if (changePasswordButton) {

    changePasswordButton.addEventListener(
        "click",
        changeAdminPassword
    );

}


async function changeAdminPassword() {

    const passwordMessage = document.getElementById(
        "passwordMessage"
    );

    showAdminAccountMessage(
        passwordMessage,
        "Password changing is not yet implemented in your Cloudflare Worker API.",
        "error"
    );

}


/*==================================================
    ADMIN MESSAGE
==================================================*/

function showAdminAccountMessage(element, text, type = "info") {

    if (!element) return;

    element.textContent = text;

    element.className = `admin-account-message ${type}`;

}


/*==================================================
    LOGOUT
==================================================*/

export async function logoutAdmin() {

    try {

        await signOut();

    } catch (error) {

        console.error("Logout error:", error);

    } finally {

        currentUser = null;
        adminVerified = false;

        window.location.replace("/admin/login.html");

    }

}


/*==================================================
    EXPORT
==================================================*/

export {
    loadSettings
};
