import { db } from "./cloudflare-api.js";

import {
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    orderBy
} from "./cloudflare-api.js";

import {
    slugify,
    getCategorySlug,
    buildProductUrl,
    buildCategoryUrl,
    parseSlugRoute,
    mergeUniqueKeywords,
    formatTagAsKeyword,
    toAbsoluteUrl,
    truncateSeoText,
    buildProductImageAlt
} from "./seo-utils.js";
import {
    isWishlisted,
    toggleWishlist
} from "./wishlist.js";



/*==================================================
    ELEMENTS
==================================================*/

const grid =
    document.getElementById("productGrid");

const categoryBar =
    document.getElementById("categoryBar");

const subCategoryBar =
    document.getElementById("subCategoryBar");

const tagRow =
    document.getElementById("tagFilterRow");



/*==================================================
    STATE
==================================================*/

let visibleCount = 30;

const LOAD_STEP = 30;

let allProducts = [];

let allCategories = [];

let mainCategories = [];

let subCategories = [];


/*==================================================
    ACTIVE FILTERS
==================================================*/

let activeCategory = "all";

let activeSubCategory = "all";

let activeTag = "all";

let searchQuery = "";

let pendingCategorySlug = "";

let pendingSubCategorySlug = "";

let storeSeoSettings = {};

let storeGeneralSettings = {};



/*==================================================
    URL FILTER SYSTEM
==================================================*/

/*
    Example:

    index?category=abc
    index?category=abc&sub=xyz
    index?tag=bestseller
    index?search=keychain

*/


/*==================================================
    READ FILTERS FROM URL
==================================================*/

function applyFiltersFromURL(){

    const route = parseSlugRoute(window.location.pathname);
    if(route.type === "category"){
        pendingCategorySlug = route.categorySlug || "";
        pendingSubCategorySlug = route.subCategorySlug || "";
    }

    const params =
        new URLSearchParams(
            window.location.search
        );

    const category =
        params.get("category");

    const sub =
        params.get("sub");

    const tag =
        params.get("tag");

    const search =
        params.get("search");

    if(category){
        activeCategory = category;
    }

    if(sub){
        activeSubCategory = sub;
    }

    if(tag){
        activeTag = tag.toLowerCase();
    }

    if(search){
        searchQuery = search.toLowerCase().trim();
    }

}

function resolveCategorySlugs(){

    if(pendingCategorySlug){
        const target = slugify(pendingCategorySlug);
        const match =
            mainCategories.find(c =>
                c.id === pendingCategorySlug ||
                getCategorySlug(c) === target ||
                slugify(c.name || "") === target
            ) ||
            allCategories.find(c =>
                c.id === pendingCategorySlug ||
                getCategorySlug(c) === target ||
                slugify(c.name || "") === target
            );

        if(match){
            if(match.parentId){
                activeCategory = match.parentId;
                activeSubCategory = match.id;
            } else {
                activeCategory = match.id;
            }
        }
    } else if(activeCategory && activeCategory !== "all"){
        const direct = allCategories.find(c => c.id === activeCategory);
        if(!direct){
            const target = slugify(activeCategory);
            const bySlug = allCategories.find(c =>
                getCategorySlug(c) === target ||
                slugify(c.name || "") === target
            );
            if(bySlug){
                activeCategory = bySlug.id;
            }
        }
    }

    if(pendingSubCategorySlug){
        const targetSub = slugify(pendingSubCategorySlug);
        const scoped = subCategories.filter(c =>
            activeCategory === "all" || c.parentId === activeCategory
        );
        const subMatch =
            scoped.find(c =>
                c.id === pendingSubCategorySlug ||
                getCategorySlug(c) === targetSub ||
                slugify(c.name || "") === targetSub
            ) ||
            subCategories.find(c =>
                c.id === pendingSubCategorySlug ||
                getCategorySlug(c) === targetSub ||
                slugify(c.name || "") === targetSub
            );
        if(subMatch){
            activeSubCategory = subMatch.id;
            if(activeCategory === "all" && subMatch.parentId){
                activeCategory = subMatch.parentId;
            }
        }
    } else if(activeSubCategory && activeSubCategory !== "all"){
        const directSub = subCategories.find(c => c.id === activeSubCategory);
        if(!directSub){
            const targetSub = slugify(activeSubCategory);
            const bySlugSub = subCategories.find(c =>
                (activeCategory === "all" || c.parentId === activeCategory) &&
                (getCategorySlug(c) === targetSub || slugify(c.name || "") === targetSub)
            );
            if(bySlugSub){
                activeSubCategory = bySlugSub.id;
            }
        }
    }

}

function setStoreMetaTag(attribute, key, content){
    let el = document.querySelector(`meta[${attribute}="${key}"]`);
    if(!el){
        el = document.createElement("meta");
        el.setAttribute(attribute, key);
        document.head.appendChild(el);
    }
    el.setAttribute("content", content || "");
}

function updateStorePageMeta(catObj = null, subObj = null){
    const brandName =
        storeSeoSettings.siteName ||
        storeGeneralSettings.companyName ||
        "ShopCom Store";

    const shopDefaultTitle =
        storeSeoSettings.shopTitle ||
        `Shop All Products | ${brandName}`;

    const shopDefaultDesc =
        storeSeoSettings.shopDescription ||
        storeGeneralSettings.metaDescription ||
        `Browse customized gifts and products at ${brandName}.`;

    let pageTitle = shopDefaultTitle;
    let pageDesc = shopDefaultDesc;

    if(subObj && catObj){
        pageTitle = `${subObj.name} - ${catObj.name} | ${brandName}`;
        pageDesc = truncateSeoText(
            `Explore ${subObj.name} under ${catObj.name} at ${brandName}. ${shopDefaultDesc}`,
            160
        );
    } else if(catObj){
        pageTitle = `${catObj.name} | ${brandName}`;
        pageDesc = truncateSeoText(
            `Shop ${catObj.name} customized gifts and products at ${brandName}. ${shopDefaultDesc}`,
            160
        );
    } else if(activeTag && activeTag !== "all"){
        const tagLabel = formatTagAsKeyword(activeTag);
        pageTitle = `${tagLabel} | Shop | ${brandName}`;
        pageDesc = truncateSeoText(
            `Discover ${tagLabel} gifts and trending products at ${brandName}.`,
            160
        );
    }

    const matchingProducts = allProducts
        .filter((p) => {
            if (catObj && p.categoryId !== catObj.id) return false;
            if (subObj && p.subCategoryId !== subObj.id && p.categoryId !== subObj.id) return false;
            return true;
        })
        .slice(0, 18);

    const catKeywordsAll = allCategories.slice(0, 12).map(c => c.name).filter(Boolean);
    const prodKeywords = matchingProducts
        .slice(0, 10)
        .flatMap((p) => [p.name, ...(Array.isArray(p.tags) ? p.tags.slice(0, 2).map(formatTagAsKeyword) : [])])
        .filter(Boolean);

    const keywords = mergeUniqueKeywords(
        catObj?.name,
        subObj?.name,
        activeTag !== "all" ? formatTagAsKeyword(activeTag) : "",
        storeSeoSettings.shopKeywords,
        catKeywordsAll,
        prodKeywords,
        storeSeoSettings.globalKeywords
    );

    const canonicalOrigin =
        String(storeSeoSettings.canonicalBaseUrl || "").trim().replace(/\/+$/, "") ||
        window.location.origin;

    const shareImage = toAbsoluteUrl(
        catObj?.image ||
        subObj?.image ||
        storeSeoSettings.shopOgImage ||
        storeSeoSettings.defaultOgImage ||
        storeGeneralSettings.logoUrl ||
        "",
        canonicalOrigin
    );

    const canonicalPath = catObj
        ? buildCategoryUrl(catObj, subObj || null)
        : "/shop";
    const canonicalUrl = toAbsoluteUrl(canonicalPath, canonicalOrigin);

    document.documentElement.dataset.customPageTitle = "true";
    document.documentElement.dataset.customMetaDescription = "true";

    document.title = pageTitle;
    setStoreMetaTag("name", "description", pageDesc);
    if(keywords.length){
        setStoreMetaTag("name", "keywords", keywords.join(", "));
    }
    setStoreMetaTag("property", "og:type", "website");
    setStoreMetaTag("property", "og:site_name", brandName);
    setStoreMetaTag("property", "og:title", pageTitle);
    setStoreMetaTag("property", "og:description", pageDesc);
    setStoreMetaTag("property", "og:url", canonicalUrl);
    if(shareImage){
        setStoreMetaTag("property", "og:image", shareImage);
        setStoreMetaTag("property", "og:image:secure_url", shareImage);
    }
    setStoreMetaTag("name", "twitter:card", "summary_large_image");
    setStoreMetaTag("name", "twitter:title", pageTitle);
    setStoreMetaTag("name", "twitter:description", pageDesc);
    if(shareImage){
        setStoreMetaTag("name", "twitter:image", shareImage);
    }

    let canonical = document.querySelector('link[rel="canonical"]');
    if(!canonical){
        canonical = document.createElement("link");
        canonical.rel = "canonical";
        document.head.appendChild(canonical);
    }
    canonical.href = canonicalUrl;

    /* SCHEMA.ORG COLLECTIONPAGE + ITEMLIST + BREADCRUMB */
    let jsonLdScript = document.getElementById("storeCollectionJsonLd");
    if (!jsonLdScript) {
        jsonLdScript = document.createElement("script");
        jsonLdScript.id = "storeCollectionJsonLd";
        jsonLdScript.type = "application/ld+json";
        document.head.appendChild(jsonLdScript);
    }
    const breadcrumbs = [
        { "@type": "ListItem", position: 1, name: brandName, item: `${canonicalOrigin}/` },
        { "@type": "ListItem", position: 2, name: "Shop", item: `${canonicalOrigin}/shop` }
    ];
    if (catObj) {
        breadcrumbs.push({
            "@type": "ListItem",
            position: 3,
            name: catObj.name,
            item: toAbsoluteUrl(buildCategoryUrl(catObj), canonicalOrigin)
        });
    }
    if (subObj && catObj) {
        breadcrumbs.push({
            "@type": "ListItem",
            position: 4,
            name: subObj.name,
            item: canonicalUrl
        });
    }
    jsonLdScript.textContent = JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "CollectionPage",
                name: pageTitle,
                description: pageDesc,
                url: canonicalUrl,
                ...(keywords.length ? { keywords: keywords.join(", ") } : {}),
                mainEntity: {
                    "@type": "ItemList",
                    numberOfItems: matchingProducts.length,
                    itemListElement: matchingProducts.map((p, idx) => ({
                        "@type": "ListItem",
                        position: idx + 1,
                        name: String(p.name || "Product").trim(),
                        url: toAbsoluteUrl(buildProductUrl(p), canonicalOrigin)
                    }))
                }
            },
            {
                "@type": "BreadcrumbList",
                itemListElement: breadcrumbs
            }
        ]
    });
}

async function loadStoreSeoSettings(){
    try{
        const [genRes, seoRes] = await Promise.allSettled([
            getDoc(doc(db, "settings", "general")),
            getDoc(doc(db, "settings", "seo"))
        ]);
        if(genRes.status === "fulfilled" && genRes.value.exists()){
            storeGeneralSettings = genRes.value.data() || {};
        }
        if(seoRes.status === "fulfilled" && seoRes.value.exists()){
            storeSeoSettings = seoRes.value.data() || {};
        }
    } catch {}
}


/*==================================================
    UPDATE URL
==================================================*/

function updateURL(){

    const catObj =
        activeCategory !== "all"
            ? allCategories.find(c => c.id === activeCategory)
            : null;

    const subObj =
        activeSubCategory !== "all"
            ? allCategories.find(c => c.id === activeSubCategory)
            : null;

    const basePath = catObj
        ? buildCategoryUrl(catObj, subObj || null)
        : "/shop";

    const params = new URLSearchParams();

    if(!catObj && activeCategory !== "all"){
        params.set("category", activeCategory);
    }

    if(!subObj && activeSubCategory !== "all"){
        params.set("sub", activeSubCategory);
    }

    if(activeTag !== "all"){
        params.set("tag", activeTag);
    }

    if(searchQuery){
        params.set("search", searchQuery);
    }

    const qs = params.toString();
    const nextUrl = qs ? `${basePath}?${qs}` : basePath;

    try{
        window.history.replaceState({}, "", nextUrl);
    } catch {}

    updateStorePageMeta(catObj, subObj);

}



/*==================================================
    LOAD PRODUCTS
==================================================*/

async function loadProducts(){

    try{

        const [snapshot, analyticsSnap] =
            await Promise.all([
                getDocs(
                    collection(
                        db,
                        "products"
                    )
                ),
                getDocs(
                    collection(
                        db,
                        "productAnalytics"
                    )
                ).catch(() => null)
            ]);


        const analyticsMap = new Map();

        if(analyticsSnap && analyticsSnap.docs){

            analyticsSnap.docs.forEach(docSnap => {

                analyticsMap.set(
                    docSnap.id,
                    docSnap.data() || {}
                );

            });

        }


        const toCreatedMs = (value) => {

            if(!value) return 0;

            if(typeof value === "number"){
                return value < 1000000000000 ? value * 1000 : value;
            }

            if(typeof value?.toMillis === "function"){
                return value.toMillis();
            }

            if(typeof value === "object" && typeof value.seconds === "number"){
                return value.seconds * 1000;
            }

            const parsed = Date.parse(String(value));
            return Number.isNaN(parsed) ? 0 : parsed;

        };


        allProducts =
            snapshot.docs.map(
                docSnap => {

                    const data = docSnap.data() || {};
                    const stats = analyticsMap.get(docSnap.id) || {};

                    return {

                        id:
                            docSnap.id,

                        ...data,

                        _clicks: Number(stats.clicks || 0) || 0,
                        _buys: Number(stats.buys || 0) || 0,
                        _shares: Number(stats.shares || 0) || 0,
                        _totalTimeMs: Number(stats.totalTimeMs || 0) || 0

                    };

                }
            );


        allProducts.sort((a, b) => {

            if(b._clicks !== a._clicks){
                return b._clicks - a._clicks;
            }

            if(b._buys !== a._buys){
                return b._buys - a._buys;
            }

            return toCreatedMs(b.createdAt) - toCreatedMs(a.createdAt);

        });


        console.log(
            "Products loaded (ranked by clicks):",
            allProducts.length
        );

    }

    catch(error){

        console.error(
            "Error loading products:",
            error
        );


        allProducts = [];

    }

}



/*==================================================
    LOAD CATEGORIES
==================================================*/

async function loadCategories(){

    try{

        const snapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "categories"
                    ),
                    orderBy(
                        "order"
                    )
                )
            );


        allCategories =
            snapshot.docs.map(
                docSnap => ({

                    id:
                        docSnap.id,

                    ...docSnap.data()

                })
            );


        /*------------------------------------------
            MAIN CATEGORIES
        ------------------------------------------*/

        mainCategories =
            allCategories.filter(
                category =>
                    !category.parentId
            );


        /*------------------------------------------
            SUB CATEGORIES
        ------------------------------------------*/

        subCategories =
            allCategories.filter(
                category =>
                    category.parentId
            );


        console.log(
            "Categories loaded:",
            allCategories.length
        );

    }

    catch(error){

        console.error(
            "Error loading categories:",
            error
        );


        allCategories = [];

        mainCategories = [];

        subCategories = [];

    }

}



/*==================================================
    LOAD TAGS
==================================================*/

async function loadTags(){

    if(!tagRow){

        return;

    }


    try{

        const snapshot =
            await getDocs(
                collection(
                    db,
                    "tags"
                )
            );


        const tags =
            snapshot.docs.map(
                docSnap => ({

                    id:
                        docSnap.id,

                    ...docSnap.data()

                })
            );

        tags.sort((a, b) => {
            const ao = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.MAX_SAFE_INTEGER;
            const bo = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.MAX_SAFE_INTEGER;
            if (ao !== bo) return ao - bo;
            return String(a.name || a.slug || "").localeCompare(String(b.name || b.slug || ""));
        });


        renderTags(tags);

    }

    catch(error){

        console.error(
            "Error loading tags:",
            error
        );


        tagRow.innerHTML = "";

    }

}



/*==================================================
    MAIN CATEGORY BAR
==================================================*/

function renderMainCategories(){

    if(!categoryBar){

        return;

    }


    categoryBar.innerHTML = "";


    if(subCategoryBar){

        subCategoryBar.innerHTML = "";

    }


    /*----------------------------------------------
        ALL
    ----------------------------------------------*/

    categoryBar.appendChild(
        createMainCategoryButton(
            "All",
            "all"
        )
    );


    /*----------------------------------------------
        CATEGORIES
    ----------------------------------------------*/

    mainCategories.forEach(
        category => {

            categoryBar.appendChild(
                createMainCategoryButton(
                    category.name,
                    category.id
                )
            );

        }
    );

}



/*==================================================
    CREATE MAIN CATEGORY BUTTON
==================================================*/

function createMainCategoryButton(
    label,
    id
){

    const button =
        document.createElement(
            "div"
        );


    button.className =
        "category-pill";


    if(
        activeCategory ===
        id
    ){

        button.classList.add(
            "active"
        );

    }


    button.innerText =
        label;


    button.addEventListener(
        "click",
        () => {

            /*--------------------------------------
                CHANGE CATEGORY
            --------------------------------------*/

            activeCategory =
                id;


            /*--------------------------------------
                RESET SUBCATEGORY
            --------------------------------------*/

            activeSubCategory =
                "all";


            /*--------------------------------------
                RESET PAGINATION
            --------------------------------------*/

            visibleCount =
                30;


            /*--------------------------------------
                UPDATE UI
            --------------------------------------*/

            updateMainCategoryUI(
                button
            );


            renderSubCategories();

            renderProducts();

            updateURL();

        }
    );


    return button;

}



/*==================================================
    UPDATE MAIN CATEGORY UI
==================================================*/

function updateMainCategoryUI(
    activeButton
){

    if(!categoryBar){

        return;

    }


    categoryBar
        .querySelectorAll(
            ".category-pill"
        )
        .forEach(
            button => {

                button.classList.remove(
                    "active"
                );

            }
        );


    activeButton.classList.add(
        "active"
    );

}



/*==================================================
    SUBCATEGORY BAR
==================================================*/

function renderSubCategories(){

    if(!subCategoryBar){

        return;

    }


    subCategoryBar.innerHTML = "";


    /*----------------------------------------------
        ALL CATEGORIES
    ----------------------------------------------*/

    if(
        activeCategory ===
        "all"
    ){

        return;

    }


    const subs =
        subCategories.filter(
            subCategory =>
                subCategory.parentId ===
                activeCategory
        );


    if(!subs.length){

        return;

    }


    /*----------------------------------------------
        ALL
    ----------------------------------------------*/

    subCategoryBar.appendChild(
        createSubCategoryButton(
            "All",
            "all"
        )
    );


    /*----------------------------------------------
        SUBCATEGORIES
    ----------------------------------------------*/

    subs.forEach(
        subCategory => {

            subCategoryBar.appendChild(
                createSubCategoryButton(
                    subCategory.name,
                    subCategory.id
                )
            );

        }
    );

}



/*==================================================
    CREATE SUBCATEGORY BUTTON
==================================================*/

function createSubCategoryButton(
    label,
    id
){

    const button =
        document.createElement(
            "div"
        );


    button.className =
        "subcategory-pill";


    if(
        activeSubCategory ===
        id
    ){

        button.classList.add(
            "active"
        );

    }


    button.innerText =
        label;


    button.addEventListener(
        "click",
        () => {

            activeSubCategory =
                id;


            visibleCount =
                30;


            updateSubCategoryUI(
                button
            );


            renderProducts();

            updateURL();

        }
    );


    return button;

}



/*==================================================
    UPDATE SUBCATEGORY UI
==================================================*/

function updateSubCategoryUI(
    activeButton
){

    if(!subCategoryBar){

        return;

    }


    subCategoryBar
        .querySelectorAll(
            ".subcategory-pill"
        )
        .forEach(
            button => {

                button.classList.remove(
                    "active"
                );

            }
        );


    activeButton.classList.add(
        "active"
    );

}



/*==================================================
    TAGS
==================================================*/

function renderTags(
    tags
){

    if(!tagRow){

        return;

    }


    tagRow.innerHTML = "";


    /*----------------------------------------------
        ALL TAG
    ----------------------------------------------*/

    const allChip =
        document.createElement(
            "div"
        );


    allChip.className =
        "tag-chip";


    if(
        activeTag ===
        "all"
    ){

        allChip.classList.add(
            "active"
        );

    }


    allChip.innerText =
        "All";


    allChip.addEventListener(
        "click",
        () => {

            activeTag =
                "all";


            visibleCount =
                30;


            updateTagUI();

            renderProducts();

            updateURL();

        }
    );


    tagRow.appendChild(
        allChip
    );


    /*----------------------------------------------
        TAG LIST
    ----------------------------------------------*/

    tags.forEach(
        tag => {

            if(!tag){

                return;

            }


            const slug =
                String(
                    tag.slug ||
                    tag.name ||
                    ""
                )
                .toLowerCase();


            if(!slug){

                return;

            }


            const chip =
                document.createElement(
                    "div"
                );


            chip.className =
                "tag-chip";


            if(
                activeTag ===
                slug
            ){

                chip.classList.add(
                    "active"
                );

            }


            chip.innerText =
                tag.name ||
                tag.slug;


            chip.addEventListener(
                "click",
                () => {

                    activeTag =
                        slug;


                    visibleCount =
                        30;


                    updateTagUI();

                    renderProducts();

                    updateURL();

                }
            );


            tagRow.appendChild(
                chip
            );

        }
    );

}



/*==================================================
    UPDATE TAG UI
==================================================*/

function updateTagUI(){

    if(!tagRow){

        return;

    }


    tagRow
        .querySelectorAll(
            ".tag-chip"
        )
        .forEach(
            chip => {

                chip.classList.remove(
                    "active"
                );

            }
        );


    const chips =
        tagRow.querySelectorAll(
            ".tag-chip"
        );


    chips.forEach(
        chip => {

            const text =
                chip.innerText
                    .trim()
                    .toLowerCase();


            if(
                activeTag ===
                text
            ){

                chip.classList.add(
                    "active"
                );

            }

        }
    );


    /*----------------------------------------------
        ALL
    ----------------------------------------------*/

    if(
        activeTag ===
        "all"
    ){

        chips[0]?.classList.add(
            "active"
        );

    }

}



/*==================================================
    PRODUCT FILTERING
==================================================*/

function getFilteredProducts(){

    return allProducts.filter(
        product => {

            /*--------------------------------------
                CATEGORY
            --------------------------------------*/

            if(
                activeCategory !==
                "all"
            ){

                const matchesCategory =

                    product.categoryId ===
                    activeCategory

                    ||

                    product.category?.id ===
                    activeCategory;


                if(!matchesCategory){

                    return false;

                }

            }


            /*--------------------------------------
                SUBCATEGORY
            --------------------------------------*/

            if(
                activeSubCategory !==
                "all"
            ){

                const matchesSubCategory =

                    product.subCategoryId ===
                    activeSubCategory

                    ||

                    product.subcategoryId ===
                    activeSubCategory

                    ||

                    product.subCategory?.id ===
                    activeSubCategory;


                if(!matchesSubCategory){

                    return false;

                }

            }


            /*--------------------------------------
                TAG
            --------------------------------------*/

            if(
                activeTag !==
                "all"
            ){

                const productTags =
                    getProductTags(
                        product
                    );


                if(
                    !productTags.includes(
                        activeTag
                    )
                ){

                    return false;

                }

            }


            /*--------------------------------------
                SEARCH
            --------------------------------------*/

            if(searchQuery){

                const searchableText = [

                    product.name,

                    product.title,

                    product.productName,

                    product.description,

                    product.shortDescription,

                    product.categoryName,

                    product.category?.name,

                    ...getProductTags(
                        product
                    )

                ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();


                if(
                    !searchableText.includes(
                        searchQuery
                    )
                ){

                    return false;

                }

            }


            return true;

        }
    );

}



/*==================================================
    RENDER PRODUCTS
==================================================*/

function renderProducts(){

    if(!grid){

        return;

    }


    grid.innerHTML = "";


    const filtered =
        getFilteredProducts();


    /*----------------------------------------------
        EMPTY
    ----------------------------------------------*/

    if(
        !filtered.length
    ){

        grid.innerHTML = `

            <div class="store-empty">

                <p>
                    No products found
                </p>

            </div>

        `;


        removeLoadMoreButton();

        return;

    }


    /*----------------------------------------------
        VISIBLE PRODUCTS
    ----------------------------------------------*/

    const visibleProducts =
        filtered.slice(
            0,
            visibleCount
        );


    visibleProducts.forEach(
        product => {

            const card =
                createProductCard(
                    product
                );


            grid.appendChild(
                card
            );

        }
    );


    /*----------------------------------------------
        LOAD MORE
    ----------------------------------------------*/

    renderLoadMore(
        filtered.length
    );

}



/*==================================================
    CREATE PRODUCT CARD
==================================================*/

function createProductCard(
    product
){

    const card =
        document.createElement(
            "article"
        );


    card.className =
        "product-card";


    /*----------------------------------------------
        PRODUCT IMAGE
    ----------------------------------------------*/

    const image =
        getProductImage(
            product
        );


    /*----------------------------------------------
        PRODUCT NAME
    ----------------------------------------------*/

    const name =
        product.name ||
        product.title ||
        "Product";


    /*----------------------------------------------
        BASE PRICE
    ----------------------------------------------*/

    const basePrice =
        product.basePrice ??
        product.originalPrice ??
        product.mrp ??
        product.pricing?.basePrice ??
        product.pricing?.mrp ??
        "";


    /*----------------------------------------------
        SALE PRICE
    ----------------------------------------------*/

    const salePrice =
        product.salePrice ??
        product.price ??
        product.pricing?.salePrice ??
        product.pricing?.price ??
        "";


    /*----------------------------------------------
        BESTSELLER
    ----------------------------------------------*/

    const productTags =
        getProductTags(
            product
        );


    const isBestseller =

        product.isBestseller === true

        ||

        product.bestseller === true

        ||

        product.bestSeller === true

        ||

        productTags.includes(
            "bestseller"
        );


    /*----------------------------------------------
        OUT OF STOCK
    ----------------------------------------------*/

    const outOfStock =
        product.inStock === false;


    /*----------------------------------------------
        DISCOUNT
    ----------------------------------------------*/

    let discount =
        0;


    if(
        basePrice !== ""
        &&
        salePrice !== ""
        &&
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


    /*----------------------------------------------
        BADGES
    ----------------------------------------------*/

    let badges = "";


    if(isBestseller){

        badges += `

            <span
                class="badge bestseller"
            >
                🔥 Bestseller
            </span>

        `;

    }


    if(discount > 0){

        badges += `

            <span
                class="badge discount"
            >
                -${discount}%
            </span>

        `;

    }


    if(outOfStock){

        badges += `

            <span
                class="badge stock"
            >
                Out of Stock
            </span>

        `;

    }


    /*----------------------------------------------
        CARD HTML
    ----------------------------------------------*/

    const wishActive = isWishlisted(product.id);

    card.innerHTML = `

        <div class="img-wrap">

            ${badges}

            <button
                type="button"
                class="store-wishlist-btn ${wishActive ? "active" : ""}"
                data-wishlist-product-id="${escapeAttribute(product.id)}"
                aria-pressed="${wishActive ? "true" : "false"}"
                aria-label="${wishActive ? "Remove from wishlist" : "Add to wishlist"}"
            >
                <i class="${wishActive ? "fa-solid" : "fa-regular"} fa-heart"></i>
            </button>


            ${
                image

                ?

                `
                <img
                    loading="lazy"
                    src="${escapeAttribute(
                        image
                    )}"
                    alt="${escapeAttribute(
                        buildProductImageAlt(
                            product,
                            allCategories.find(c => c.id === product.categoryId)?.name || "",
                            0
                        )
                    )}"
                    title="${escapeAttribute(
                        name
                    )}"
                >
                `

                :

                `
                <div class="product-no-image">

                    No Image

                </div>
                `
            }

        </div>


        <div class="product-card-info">

            <h4>

                ${escapeHtml(
                    name
                )}

            </h4>


            <div class="price-wrap">

                ${
                    salePrice !== ""
                    &&
                    basePrice !== ""
                    &&
                    Number(salePrice) <
                    Number(basePrice)

                    ?

                    `
                    <span class="sale">

                        ₹${escapeHtml(
                            String(
                                salePrice
                            )
                        )}

                    </span>

                    <span class="old">

                        ₹${escapeHtml(
                            String(
                                basePrice
                            )
                        )}

                    </span>
                    `

                    :

                    salePrice !== ""

                    ?

                    `
                    <span class="sale">

                        ₹${escapeHtml(
                            String(
                                salePrice
                            )
                        )}

                    </span>
                    `

                    :

                    basePrice !== ""

                    ?

                    `
                    <span class="sale">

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

        </div>

    `;


    /*----------------------------------------------
        WISHLIST BUTTON CLICK
    ----------------------------------------------*/

    const wishBtn = card.querySelector(".store-wishlist-btn");
    if (wishBtn) {
        wishBtn.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleWishlist(product.id);
        });
    }

    /*----------------------------------------------
        CARD CLICK
    ----------------------------------------------*/

    card.addEventListener(
        "click",
        (event) => {

            if (event.target.closest(".store-wishlist-btn")) return;

            if (typeof window.__trackProductClick === "function") {
                window.__trackProductClick(product.id, product.name || "", true);
            }

            window.location.href = buildProductUrl(product);

        }
    );


    return card;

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


        if(
            typeof first ===
            "object"
        ){

            return (

                first?.url ||

                first?.src ||

                ""

            );

        }

    }


    return (

        product.image ||

        product.imageUrl ||

        product.thumbnail ||

        ""

    );

}



/*==================================================
    PRODUCT TAGS
==================================================*/

function getProductTags(
    product
){

    const tags = [];


    /*----------------------------------------------
        tags: []
    ----------------------------------------------*/

    if(
        Array.isArray(
            product.tags
        )
    ){

        tags.push(
            ...product.tags
        );

    }


    /*----------------------------------------------
        tag
    ----------------------------------------------*/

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


    /*----------------------------------------------
        NORMALIZE
    ----------------------------------------------*/

    return tags
        .map(
            tag => {

                if(
                    typeof tag ===
                    "object"
                ){

                    return String(

                        tag.slug ||

                        tag.name ||

                        ""

                    )
                    .toLowerCase()
                    .trim();

                }


                return String(
                    tag
                )
                .toLowerCase()
                .trim();

            }
        )
        .filter(Boolean);

}



/*==================================================
    LOAD MORE
==================================================*/

function renderLoadMore(
    total
){

    removeLoadMoreButton();


    if(
        visibleCount >=
        total
    ){

        return;

    }


    const button =
        document.createElement(
            "button"
        );


    button.id =
        "loadMoreBtn";


    button.className =
        "load-more-btn";


    button.type =
        "button";


    button.innerText =
        "Load More";


    button.addEventListener(
        "click",
        () => {

            visibleCount +=
                LOAD_STEP;


            renderProducts();

        }
    );


    grid.after(
        button
    );

}



/*==================================================
    REMOVE LOAD MORE
==================================================*/

function removeLoadMoreButton(){

    const button =
        document.getElementById(
            "loadMoreBtn"
        );


    if(button){

        button.remove();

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
    INITIALIZE STORE
==================================================*/

async function initStore(){

    console.log(
        "✅ Store page initializing..."
    );


    /*----------------------------------------------
        READ URL FIRST
    ----------------------------------------------*/

    applyFiltersFromURL();


    /*----------------------------------------------
        LOAD DATA
    ----------------------------------------------*/

    await Promise.all([

        loadProducts(),

        loadCategories(),

        loadTags(),

        loadStoreSeoSettings()

    ]);


    /*----------------------------------------------
        RESOLVE CATEGORY SLUGS & SEO
    ----------------------------------------------*/

    resolveCategorySlugs();

    const initialCat = activeCategory !== "all"
        ? allCategories.find(c => c.id === activeCategory)
        : null;
    const initialSub = activeSubCategory !== "all"
        ? allCategories.find(c => c.id === activeSubCategory)
        : null;
    updateStorePageMeta(initialCat, initialSub);


    /*----------------------------------------------
        RENDER FILTERS
    ----------------------------------------------*/

    renderMainCategories();

    renderSubCategories();


    /*----------------------------------------------
        RENDER PRODUCTS
    ----------------------------------------------*/

    renderProducts();


    console.log(
        "✅ Store page loaded"
    );

}



/*==================================================
    START
==================================================*/

if(
    document.readyState ===
    "loading"
){

    document.addEventListener(
        "DOMContentLoaded",
        initStore
    );

}
else{

    initStore();

}



/*==================================================
    EXPORT
==================================================*/

export {

    initStore,

    renderProducts,

    renderMainCategories,

    renderSubCategories

};