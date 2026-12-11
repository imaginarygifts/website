/*==================================================
HOMEPAGE
MOBILE FIRST
==================================================*/

import { db } from "./cloudflare-api.js";

import {
    renderYoutubeCarousel
} from "./youtube-carousel.js";

import {
    collection,
    getDocs,
    query,
    where,
    doc,
    getDoc
} from "./cloudflare-api.js";
import { buildProductUrl } from "./seo-utils.js";
import { addToCart } from "./cart.js";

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

function buildDefaultCartConfiguration(product) {
    const config = {
        color: null,
        size: null,
        options: {},
        optionValues: {},
        customOptionPrices: [],
        imageLinks: {}
    };

    const sizes = Array.isArray(product?.variants?.sizes)
        ? product.variants.sizes
        : Array.isArray(product?.sizes)
            ? product.sizes
            : [];

    if (sizes.length > 0) {
        const firstRequired = sizes.find((s) => s && s.required) || sizes[0];
        if (typeof firstRequired === "string") {
            config.size = { name: firstRequired, price: 0 };
        } else if (firstRequired && typeof firstRequired === "object") {
            config.size = {
                name: firstRequired.name || firstRequired.label || "",
                price: Number(firstRequired.price || 0) || 0,
                shippingMode: firstRequired.shippingMode || "common",
                shippingAmount: firstRequired.shippingAmount ?? null
            };
        }
    }

    const colors = Array.isArray(product?.variants?.colors)
        ? product.variants.colors
        : Array.isArray(product?.colors)
            ? product.colors
            : [];

    if (colors.length > 0) {
        const firstColor = colors[0];
        if (typeof firstColor === "string") {
            config.color = { name: firstColor };
        } else if (firstColor && typeof firstColor === "object") {
            config.color = {
                name: firstColor.name || firstColor.label || "",
                hex: firstColor.hex || firstColor.value || ""
            };
        }
    }

    return config;
}

function setupHomepageAddToCart() {
    if (!homepage || homepage.dataset.cartHandlerBound === "true") return;
    homepage.dataset.cartHandlerBound = "true";

    homepage.addEventListener("click", (event) => {
        const btn = event.target.closest(".product-add-cart-btn");
        if (!btn) return;

        event.preventDefault();
        event.stopPropagation();

        if (btn.disabled) return;

        const productId = btn.dataset.productId || "";
        const product = homepageProductLookup.get(productId);
        if (!product) return;

        const config = buildDefaultCartConfiguration(product);
        const added = addToCart(product, config, 1);

        if (added) {
            try {
                if (typeof window.igTrackAddToCart === "function") {
                    window.igTrackAddToCart(product);
                }
            } catch {}

            const originalText = btn.dataset.originalLabel || "ADD TO CART";
            btn.dataset.originalLabel = originalText;
            btn.classList.add("is-added");
            btn.textContent = "ADDED TO CART ✓";

            window.setTimeout(() => {
                btn.classList.remove("is-added");
                btn.textContent = originalText;
            }, 1400);

            if (typeof window.openCartSidebar === "function") {
                window.openCartSidebar();
            } else if (typeof window.openCart === "function") {
                window.openCart();
            }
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
                                            "Banner"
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
                    class="product-wishlist"
                    type="button"
                    onclick="
                        event.preventDefault();
                        event.stopPropagation();
                    "
                >

                    ♡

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
                                                ""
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
