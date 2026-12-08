/*==================================================
    YOUTUBE CAROUSEL
    Independent Homepage Component

    BEHAVIOR:
    - NO automatic playback on page load
    - Swipe/scroll -> centered video plays WITH SOUND
    - Tap video -> plays WITH SOUND
    - Only one video plays at a time
==================================================*/


import {
    db,
    collection,
    getDocs
} from "./cloudflare-api.js";

/*==================================================
    YOUTUBE IFRAME API & PRODUCT CACHE
==================================================*/

let youtubeApiPromise = null;
let youtubeProductsMapPromise = null;

function getYoutubeProductsMap(){

    if(!youtubeProductsMapPromise){

        youtubeProductsMapPromise = getDocs(
            collection(db, "products")
        )
        .then(snap => {
            const map = new Map();
            snap.forEach(docSnap => {
                const data = docSnap.data() || {};
                const name = data.name || data.title || data.productName || "Product";
                let image = "";
                if(Array.isArray(data.images) && data.images.length){
                    const first = data.images[0];
                    image = typeof first === "string" ? first : (first?.url || first?.src || "");
                } else {
                    image = data.image || data.imageUrl || data.thumbnail || "";
                }
                const basePrice = Number(data.basePrice || data.price || 0);
                const salePrice = Number(data.salePrice || basePrice || 0);
                map.set(docSnap.id, {
                    id: docSnap.id,
                    name,
                    image,
                    salePrice,
                    basePrice
                });
            });
            return map;
        })
        .catch(err => {
            console.warn("Unable to hydrate YouTube product cards:", err);
            youtubeProductsMapPromise = null;
            return new Map();
        });

    }

    return youtubeProductsMapPromise;

}


function loadYouTubeAPI(){

    if(
        window.YT &&
        window.YT.Player
    ){

        return Promise.resolve(
            window.YT
        );

    }


    if(youtubeApiPromise){

        return youtubeApiPromise;

    }


    youtubeApiPromise =
        new Promise(
            resolve => {

                const previousCallback =
                    window.onYouTubeIframeAPIReady;


                window.onYouTubeIframeAPIReady =
                    () => {

                        if(
                            typeof previousCallback ===
                            "function"
                        ){

                            previousCallback();

                        }


                        resolve(
                            window.YT
                        );

                    };


                const existing =
                    document.querySelector(
                        'script[src="https://www.youtube.com/iframe_api"]'
                    );


                if(existing){

                    return;

                }


                const script =
                    document.createElement(
                        "script"
                    );


                script.src =
                    "https://www.youtube.com/iframe_api";


                script.async = true;


                document.head.appendChild(
                    script
                );

            }
        );


    return youtubeApiPromise;

}


/*==================================================
    RENDER YOUTUBE CAROUSEL
==================================================*/

async function renderYoutubeCarousel(
    container,
    section
){

    const videos =
        Array.isArray(
            section.videos
        )
            ? section.videos
            : [];


    /*==================================================
        REMOVE EMPTY SECTION
    ==================================================*/

    if(!videos.length){

        container.remove();

        return;

    }


    /*==================================================
        VALID VIDEOS
    ==================================================*/

    const validVideos =
        videos
            .map(
                video => {

                    const videoId =
                        getYoutubeVideoId(
                            video.url
                        );


                    if(!videoId){

                        return null;

                    }


                    return {

                        ...video,

                        videoId

                    };

                }
            )
            .filter(
                Boolean
            );


    if(!validVideos.length){

        container.remove();

        return;

    }


    /*==================================================
        HYDRATE LINKED PRODUCTS
    ==================================================*/

    const hasLinkedProducts = validVideos.some(v => Boolean(v.productId));
    let productsMap = new Map();

    if(hasLinkedProducts){
        productsMap = await getYoutubeProductsMap();
    }


    /*==================================================
        HTML
    ==================================================*/

    container.innerHTML = `

        <div class="home-container">

            ${renderYoutubeSectionHeading(
                section
            )}


            <div class="carousel-stage">

                <button
                    type="button"
                    class="carousel-arrow carousel-arrow-prev is-hidden"
                    aria-label="Scroll videos left"
                >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="15 18 9 12 15 6"></polyline>
                    </svg>
                </button>

                <button
                    type="button"
                    class="carousel-arrow carousel-arrow-next is-hidden"
                    aria-label="Scroll videos right"
                >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="9 18 15 12 9 6"></polyline>
                    </svg>
                </button>

                <div
                    class="youtube-carousel"
                    data-youtube-carousel
                >

                ${
                    validVideos.map(
                        video => {

                            const thumbnail =
                                getYoutubeThumbnail(
                                    video.videoId
                                );

                            const liveProduct = video.productId
                                ? productsMap.get(video.productId)
                                : null;

                            const linkedId = video.productId || "";
                            const linkedName = liveProduct?.name || video.productName || "";
                            const linkedImage = liveProduct?.image || video.productImage || "";
                            const linkedSalePrice = Number(liveProduct?.salePrice || video.productPrice || 0);
                            const linkedBasePrice = Number(liveProduct?.basePrice || video.productOldPrice || 0);
                            const showOldPrice = linkedBasePrice > linkedSalePrice && linkedSalePrice > 0;

                            const productCardHtml = linkedId
                                ? `
                                    <a
                                        class="youtube-product-card"
                                        href="product.html?id=${encodeURIComponent(linkedId)}"
                                        aria-label="View ${escapeAttribute(linkedName || "product")}"
                                    >
                                        ${
                                            linkedImage
                                            ? `<img class="youtube-product-thumb" src="${escapeAttribute(linkedImage)}" alt="${escapeAttribute(linkedName || "Product")}" loading="lazy">`
                                            : `<div class="youtube-product-thumb youtube-product-thumb-empty"></div>`
                                        }
                                        <div class="youtube-product-meta">
                                            <div class="youtube-product-name">${escapeHtml(linkedName || "View Product")}</div>
                                            ${
                                                linkedSalePrice > 0
                                                ? `
                                                    <div class="youtube-product-price">
                                                        <span>₹${linkedSalePrice.toLocaleString("en-IN")}</span>
                                                        ${showOldPrice ? `<del>₹${linkedBasePrice.toLocaleString("en-IN")}</del>` : ""}
                                                    </div>
                                                `
                                                : `<div class="youtube-product-cta">Shop Now</div>`
                                            }
                                        </div>
                                        <span class="youtube-product-arrow" aria-hidden="true">&#8250;</span>
                                    </a>
                                `
                                : "";


                            return `

                                <div
                                    class="youtube-item ${linkedId ? "has-product" : ""}"
                                    data-video-id="${escapeAttribute(
                                        video.videoId
                                    )}"
                                >

                                    <!-- THUMBNAIL -->

                                    <div
                                        class="youtube-thumbnail"
                                        style="
                                            background-image:url(
                                                '${escapeAttribute(
                                                    thumbnail
                                                )}'
                                            );
                                        "
                                        aria-label="Play video"
                                        role="button"
                                        tabindex="0"
                                    ></div>


                                    <!-- PLAY ICON -->

                                    <div
                                        class="youtube-play-indicator"
                                        aria-hidden="true"
                                    ></div>

                                    ${productCardHtml}

                                </div>

                            `;

                        }
                    ).join("")
                }

                </div>

            </div>


            <div class="carousel-dots">

                ${
                    validVideos.map(
                        (_,index) => `

                            <span
                                class="${
                                    index === 0
                                    ? "active"
                                    : ""
                                }"
                            ></span>

                        `
                    ).join("")
                }

            </div>

        </div>

    `;


    initYoutubeCarousel(
        container,
        section
    );

}


/*==================================================
    YOUTUBE SECTION HEADING
==================================================*/

function renderYoutubeSectionHeading(
    section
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

        <div class="carousel-heading">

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
    YOUTUBE CAROUSEL CONTROLLER
==================================================*/

async function initYoutubeCarousel(
    container,
    section
){

    const carousel =
        container.querySelector(
            "[data-youtube-carousel]"
        );


    if(!carousel){

        return;

    }


    const slides =
        Array.from(
            carousel.querySelectorAll(
                ".youtube-item"
            )
        );


    if(!slides.length){

        return;

    }


    /*==================================================
        DESKTOP CORNER ARROWS & DOTS SYNC
    ==================================================*/

    const stage =
        carousel.closest(".carousel-stage") ||
        container;

    const prevBtn =
        stage.querySelector(".carousel-arrow-prev");

    const nextBtn =
        stage.querySelector(".carousel-arrow-next");

    const dots =
        container.querySelectorAll(".carousel-dots span");

    const updateYoutubeNavState = () => {

        const maxScroll =
            Math.max(
                0,
                carousel.scrollWidth - carousel.clientWidth
            );

        if(prevBtn && nextBtn){

            const hasOverflow =
                maxScroll > 4;

            prevBtn.classList.toggle("is-hidden", !hasOverflow);
            nextBtn.classList.toggle("is-hidden", !hasOverflow);

            const atStart = carousel.scrollLeft <= 2;
            const atEnd = carousel.scrollLeft >= maxScroll - 2;

            prevBtn.classList.toggle("is-disabled", atStart);
            prevBtn.disabled = atStart;

            nextBtn.classList.toggle("is-disabled", atEnd);
            nextBtn.disabled = atEnd;

        }

        if(dots.length && maxScroll > 0){

            const progress = carousel.scrollLeft / maxScroll;
            const activeDot = Math.round(progress * (dots.length - 1));

            dots.forEach((dot, idx) => {
                dot.classList.toggle("active", idx === activeDot);
            });

        }

    };

    const getScrollStep = () =>
        Math.max(
            240,
            Math.round(carousel.clientWidth * 0.72)
        );

    if(prevBtn && nextBtn){

        prevBtn.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            carousel.scrollBy({
                left: -getScrollStep(),
                behavior: "smooth"
            });
        });

        nextBtn.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            carousel.scrollBy({
                left: getScrollStep(),
                behavior: "smooth"
            });
        });

        window.addEventListener(
            "resize",
            updateYoutubeNavState,
            { passive: true }
        );

        if(typeof ResizeObserver !== "undefined"){
            const ro = new ResizeObserver(updateYoutubeNavState);
            ro.observe(carousel);
        }

    }

    carousel.addEventListener(
        "scroll",
        updateYoutubeNavState,
        { passive: true }
    );

    requestAnimationFrame(updateYoutubeNavState);
    setTimeout(updateYoutubeNavState, 350);


    /*==================================================
        PLAYER STORAGE
    ==================================================*/

    const players =
        new Array(
            slides.length
        ).fill(null);


    const playerReady =
        new Array(
            slides.length
        ).fill(false);


    let activeIndex =
        -1;


    let scrollTimer =
        null;


    let readyCount =
        0;


    /*==================================================
        LOAD API
    ==================================================*/

    try{

        await loadYouTubeAPI();

    }

    catch(error){

        console.error(
            "YouTube API failed:",
            error
        );

        return;

    }


    /*==================================================
        CREATE PLAYERS
    ==================================================*/

    slides.forEach(
        (slide,index) => {

            const videoId =
                slide.dataset.videoId;


            if(!videoId){

                return;

            }


            const iframe =
                document.createElement(
                    "iframe"
                );


            /*
                Keep iframe hidden until
                user starts a video.
            */

            iframe.style.display =
                "none";


            iframe.src =
                `https://www.youtube.com/embed/${encodeURIComponent(
                    videoId
                )}?enablejsapi=1&playsinline=1&controls=0&rel=0&autoplay=0&fs=0&iv_load_policy=3&disablekb=1&modestbranding=1`;


            iframe.title =
                "Product Video";


            iframe.setAttribute(
                "frameborder",
                "0"
            );


            iframe.setAttribute(
                "allow",
                "autoplay; encrypted-media; picture-in-picture"
            );


            iframe.setAttribute(
                "allowfullscreen",
                ""
            );


            slide.appendChild(
                iframe
            );


            /*==================================================
                CREATE YOUTUBE PLAYER
            ==================================================*/

            const player =
                new YT.Player(
                    iframe,
                    {

                        events: {

                            /*======================================
                                READY
                            ======================================*/

                            onReady:
                                event => {

                                    players[index] =
                                        event.target;


                                    playerReady[index] =
                                        true;


                                    readyCount++;


                                    /*
                                        IMPORTANT:

                                        We DO NOT call mute().
                                        We DO NOT call playVideo().

                                        The video stays stopped until
                                        the user interacts.
                                    */

                                },


                            /*======================================
                                STATE CHANGE
                            ======================================*/

                            onStateChange:
                                event => {

                                    if(
                                        event.data ===
                                        YT.PlayerState.ENDED
                                    ){

                                        resetVideo(
                                            index
                                        );

                                    }

                                },


                            /*======================================
                                ERROR
                            ======================================*/

                            onError:
                                event => {

                                    console.warn(
                                        "YouTube error:",
                                        event.data
                                    );


                                    resetVideo(
                                        index
                                    );

                                }

                        }

                    }
                );


            players[index] =
                player;

        }
    );


    /*==================================================
        PLAY VIDEO
        USER ACTION ONLY
    ==================================================*/

    function playVideo(
        index
    ){

        if(
            index < 0 ||
            index >= slides.length
        ){

            return;

        }


        /*==============================================
            STOP ALL OTHER VIDEOS
        ==============================================*/

        slides.forEach(
            (_,i) => {

                if(i !== index){

                    resetVideo(
                        i
                    );

                }

            }
        );


        /*==============================================
            PLAYER NOT READY
        ==============================================*/

        if(
            !playerReady[index] ||
            !players[index]
        ){

            /*
                The YouTube player may still be loading.

                Do NOT automatically play it later.

                This is important because we only want
                playback as a result of user interaction.
            */

            console.warn(
                "YouTube player is not ready yet."
            );

            return;

        }


        activateVideo(
            index
        );

    }


    /*==================================================
        ACTIVATE VIDEO
    ==================================================*/

    function activateVideo(
        index
    ){

        const player =
            players[index];


        const slide =
            slides[index];


        if(
            !player ||
            !slide
        ){

            return;

        }


        /*==================================================
            STOP OTHER PLAYERS
        ==================================================*/

        slides.forEach(
            (_,i) => {

                if(i === index){

                    return;

                }


                const otherPlayer =
                    players[i];


                if(
                    otherPlayer &&
                    playerReady[i]
                ){

                    try{

                        otherPlayer.pauseVideo();

                    }

                    catch(error){}

                }


                slides[i]
                    .classList
                    .remove(
                        "is-playing"
                    );


                const otherIframe =
                    slides[i]
                        .querySelector(
                            "iframe"
                        );


                if(otherIframe){

                    otherIframe.style.display =
                        "none";

                }

            }
        );


        /*==================================================
            ACTIVE SLIDE
        ==================================================*/

        activeIndex =
            index;


        slide.classList.add(
            "is-playing"
        );


        const iframe =
            slide.querySelector(
                "iframe"
            );


        if(iframe){

            iframe.style.display =
                "block";

        }


        updateYoutubeDots(
            carousel,
            index
        );


        /*==================================================
            SOUND
        ==================================================*/

        /*
            This playback is triggered by the user's
            click/touch/swipe interaction.

            Therefore we explicitly enable sound.
        */

        try{

            player.unMute();

            player.setVolume(
                100
            );

        }

        catch(error){

            console.warn(
                "Unable to enable YouTube sound:",
                error
            );

        }


        /*==================================================
            PLAY
        ==================================================*/

        try{

            player.playVideo();

        }

        catch(error){

            console.warn(
                "Unable to play YouTube video:",
                error
            );

        }

    }


    /*==================================================
        RESET VIDEO
    ==================================================*/

    function resetVideo(
        index
    ){

        if(
            index < 0 ||
            index >= slides.length
        ){

            return;

        }


        const player =
            players[index];


        if(
            player &&
            playerReady[index]
        ){

            try{

                player.pauseVideo();

            }

            catch(error){}

        }


        const slide =
            slides[index];


        slide.classList.remove(
            "is-playing"
        );


        const iframe =
            slide.querySelector(
                "iframe"
            );


        if(iframe){

            iframe.style.display =
                "none";

        }


        if(
            activeIndex === index
        ){

            activeIndex =
                -1;

        }

    }


    /*==================================================
        STOP ALL
    ==================================================*/

    function stopAll(){

        slides.forEach(
            (_,index) => {

                resetVideo(
                    index
                );

            }
        );

    }


    /*==================================================
        CENTER SLIDE
    ==================================================*/

    function getCenterSlide(){

        const carouselRect =
            carousel.getBoundingClientRect();


        const carouselCenter =
            carouselRect.left +
            (
                carouselRect.width /
                2
            );


        let closestIndex =
            -1;


        let closestDistance =
            Infinity;


        slides.forEach(
            (slide,index) => {

                const rect =
                    slide.getBoundingClientRect();


                const slideCenter =
                    rect.left +
                    (
                        rect.width /
                        2
                    );


                const distance =
                    Math.abs(
                        carouselCenter -
                        slideCenter
                    );


                if(
                    distance <
                    closestDistance
                ){

                    closestDistance =
                        distance;


                    closestIndex =
                        index;

                }

            }
        );


        return closestIndex;

    }


    /*==================================================
        HORIZONTAL SWIPE / SCROLL
    ==================================================*/

    carousel.addEventListener(
        "scroll",
        () => {

            clearTimeout(
                scrollTimer
            );


            /*==========================================
                STOP CURRENT VIDEO WHEN IT MOVES AWAY
            ==========================================*/

            if(
                activeIndex >= 0
            ){

                const currentSlide =
                    slides[
                        activeIndex
                    ];


                if(currentSlide){

                    const rect =
                        currentSlide.getBoundingClientRect();


                    const carouselRect =
                        carousel.getBoundingClientRect();


                    const carouselCenter =
                        carouselRect.left +
                        (
                            carouselRect.width /
                            2
                        );


                    const currentCenter =
                        rect.left +
                        (
                            rect.width /
                            2
                        );


                    if(
                        Math.abs(
                            currentCenter -
                            carouselCenter
                        ) >
                        rect.width * 0.35
                    ){

                        resetVideo(
                            activeIndex
                        );

                    }

                }

            }


            /*==========================================
                AFTER USER FINISHES SWIPING
            ==========================================*/

            scrollTimer =
                setTimeout(
                    () => {

                        const centerIndex =
                            getCenterSlide();


                        if(
                            centerIndex < 0
                        ){

                            return;

                        }


                        /*
                            IMPORTANT:

                            This playback happens after
                            a USER SCROLL/TOUCH gesture.

                            Sound is therefore requested.
                        */

                        playVideo(
                            centerIndex
                        );

                    },
                    180
                );

        },
        {
            passive:true
        }
    );


    /*==================================================
        CLICK / TOUCH VIDEO
    ==================================================*/

    carousel.addEventListener(
        "click",
        event => {

            if(
                event.target.closest(
                    ".youtube-product-card"
                )
            ){

                return;

            }


            const slide =
                event.target.closest(
                    ".youtube-item"
                );


            if(!slide){

                return;

            }


            const index =
                slides.indexOf(
                    slide
                );


            if(index < 0){

                return;

            }


            /*
                Direct user click.

                Video plays with sound.
            */

            playVideo(
                index
            );

        }
    );


    /*==================================================
        KEYBOARD
    ==================================================*/

    carousel.addEventListener(
        "keydown",
        event => {

            const thumbnail =
                event.target.closest(
                    ".youtube-thumbnail"
                );


            if(!thumbnail){

                return;

            }


            if(
                event.key !== "Enter" &&
                event.key !== " "
            ){

                return;

            }


            event.preventDefault();


            const slide =
                thumbnail.closest(
                    ".youtube-item"
                );


            if(!slide){

                return;

            }


            const index =
                slides.indexOf(
                    slide
                );


            if(index < 0){

                return;

            }


            playVideo(
                index
            );

        }
    );


    /*==================================================
        VISIBILITY
    ==================================================*/

    const visibilityObserver =
        new IntersectionObserver(
            entries => {

                entries.forEach(
                    entry => {

                        if(
                            entry.target !==
                            carousel
                        ){

                            return;

                        }


                        if(
                            !entry.isIntersecting
                        ){

                            stopAll();

                        }

                    }
                );

            },
            {
                threshold:0.05
            }
        );


    visibilityObserver.observe(
        carousel
    );


    /*==================================================
        PAGE VISIBILITY
    ==================================================*/

    document.addEventListener(
        "visibilitychange",
        () => {

            if(
                document.hidden
            ){

                stopAll();

            }

        }
    );

}


/*==================================================
    GET YOUTUBE VIDEO ID
==================================================*/

function getYoutubeVideoId(
    url
){

    if(!url){

        return "";

    }


    const value =
        String(url).trim();


    /*==============================================
        DIRECT VIDEO ID
    ==============================================*/

    if(
        /^[a-zA-Z0-9_-]{11}$/.test(
            value
        )
    ){

        return value;

    }


    try{

        const parsed =
            new URL(value);


        const hostname =
            parsed.hostname
                .toLowerCase()
                .replace(
                    "www.",
                    ""
                );


        /*==========================================
            SHORTS
        ==========================================*/

        if(
            hostname ===
            "youtube.com" &&
            parsed.pathname.startsWith(
                "/shorts/"
            )
        ){

            return parsed.pathname
                .split("/shorts/")[1]
                .split("/")[0]
                .split("?")[0];

        }


        /*==========================================
            NORMAL WATCH
        ==========================================*/

        if(
            hostname ===
            "youtube.com"
        ){

            const id =
                parsed.searchParams.get(
                    "v"
                );


            if(id){

                return id;

            }

        }


        /*==========================================
            YOUTU.BE
        ==========================================*/

        if(
            hostname ===
            "youtu.be"
        ){

            return parsed.pathname
                .replace(
                    "/",
                    ""
                )
                .split("?")[0];

        }

    }

    catch(error){

        console.warn(
            "Invalid YouTube URL:",
            url
        );

    }


    return "";

}


/*==================================================
    THUMBNAIL
==================================================*/

function getYoutubeThumbnail(
    videoId
){

    if(!videoId){

        return "";

    }


    return `https://img.youtube.com/vi/${encodeURIComponent(
        videoId
    )}/hqdefault.jpg`;

}


/*==================================================
    DOTS
==================================================*/

function updateYoutubeDots(
    carousel,
    index
){

    const container =
        carousel.closest(
            ".home-section"
        );


    if(!container){

        return;

    }


    const dots =
        container.querySelectorAll(
            ".carousel-dots span"
        );


    dots.forEach(
        (dot,i) => {

            dot.classList.toggle(
                "active",
                i === index
            );

        }
    );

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

    renderYoutubeCarousel,

    initYoutubeCarousel,

    getYoutubeVideoId,

    getYoutubeThumbnail

};