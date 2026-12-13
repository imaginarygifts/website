/* ============================================================================
   PRODUCT VIDEO UTILITY & 480P WHATSAPP-QUALITY COMPRESSOR
   Supports:
   - Client-side 480p compression preserving exact original aspect ratio
   - YouTube URL / Shorts parsing & aspect-ratio detection
   - Shared Admin Product Video Editor controller (Add & Edit Product)
============================================================================ */

export function formatVideoBytes(bytes = 0) {
  const value = Number(bytes || 0);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let idx = 0;
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024;
    idx += 1;
  }
  return `${size >= 10 || idx === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[idx]}`;
}

export function parseYouTubeVideoUrl(rawUrl = "") {
  const input = String(rawUrl || "").trim();
  if (!input) return null;

  let videoId = "";
  let isShorts = false;

  try {
    const normalized = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const parsed = new URL(normalized);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parsed.searchParams.get("v")) {
        videoId = parsed.searchParams.get("v") || "";
      } else if (parts[0] === "shorts" && parts[1]) {
        videoId = parts[1];
        isShorts = true;
      } else if ((parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") && parts[1]) {
        videoId = parts[1];
      }
    }
  } catch {
    // fallback regex below
  }

  if (!videoId) {
    const m = input.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    if (m) {
      videoId = m[1];
      isShorts = /\/shorts\//i.test(input);
    }
  }

  videoId = String(videoId || "").replace(/[^A-Za-z0-9_-]/g, "");
  if (videoId.length !== 11) {
    return null;
  }

  const defaultWidth = isShorts ? 9 : 16;
  const defaultHeight = isShorts ? 16 : 9;

  return {
    type: "youtube",
    videoId,
    isShorts,
    url: isShorts
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1`,
    width: defaultWidth,
    height: defaultHeight,
    aspectRatio: defaultWidth / defaultHeight
  };
}

export async function fetchYouTubeAspectRatio(rawUrl, fallback = { width: 16, height: 9, aspectRatio: 16 / 9 }) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const data = await res.json();
    const w = Number(data?.width || 0);
    const h = Number(data?.height || 0);
    if (w > 0 && h > 0) {
      return { width: w, height: h, aspectRatio: w / h };
    }
  } catch {
    // ignore oEmbed network/CORS failures and use fallback
  }
  return fallback;
}

function pickSupportedVideoMime() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp8",
    "video/webm"
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // continue
    }
  }
  return "";
}

function readVideoMetadata(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.playsInline = true;
    video.muted = true;
    video.src = objectUrl;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
    };

    video.onloadedmetadata = () => {
      cleanup();
      resolve({
        video,
        objectUrl,
        width: video.videoWidth || 640,
        height: video.videoHeight || 480,
        duration: Number.isFinite(video.duration) ? video.duration : 0
      });
    };

    video.onerror = () => {
      cleanup();
      URL.revokeObjectURL(objectUrl);
      reject(new Error("This video format cannot be decoded by your browser."));
    };
  });
}

function compute480pDimensions(naturalWidth, naturalHeight) {
  const w = Math.max(2, Number(naturalWidth || 640));
  const h = Math.max(2, Number(naturalHeight || 480));
  const shortSide = Math.min(w, h);
  const longSide = Math.max(w, h);

  // WhatsApp-like 480p: short side <= 480px, long side <= 854px, never upscale
  const scale = Math.min(1, 480 / shortSide, 854 / longSide);
  const targetWidth = Math.max(2, Math.round((w * scale) / 2) * 2);
  const targetHeight = Math.max(2, Math.round((h * scale) / 2) * 2);

  return {
    targetWidth,
    targetHeight,
    scale,
    aspectRatio: w / h
  };
}

/**
 * Compress a video file to WhatsApp-like 480p quality (~650 kbps video + 64 kbps audio)
 * preserving its exact original aspect ratio.
 */
export async function compressVideoTo480p(file, onProgress = () => {}) {
  if (!file) {
    throw new Error("No video file selected.");
  }

  const MAX_FINAL_BYTES = 24 * 1024 * 1024; // stay safely under 32MB upload limit
  const baseName = String(file.name || "product-video")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .slice(0, 60) || "product-video";

  onProgress(2, "Reading video info...");
  const { video, objectUrl, width, height, duration } = await readVideoMetadata(file);
  const { targetWidth, targetHeight, scale, aspectRatio } = compute480pDimensions(width, height);

  const isWebPlayable = /^(video\/mp4|video\/webm)$/i.test(file.type || "");
  const alreadyCompact = scale >= 0.99 && file.size <= 3 * 1024 * 1024 && isWebPlayable;

  if (alreadyCompact) {
    URL.revokeObjectURL(objectUrl);
    onProgress(100, `Already optimized (${width}x${height}, ${formatVideoBytes(file.size)})`);
    return {
      file,
      width,
      height,
      aspectRatio,
      duration,
      originalSize: file.size,
      compressedSize: file.size,
      skipped: true
    };
  }

  const mimeType = pickSupportedVideoMime();
  const canCanvasStream = typeof HTMLCanvasElement !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";

  if (!mimeType || !canCanvasStream) {
    URL.revokeObjectURL(objectUrl);
    if (file.size <= MAX_FINAL_BYTES) {
      onProgress(100, "Browser does not support video compression — using original file.");
      return {
        file,
        width,
        height,
        aspectRatio,
        duration,
        originalSize: file.size,
        compressedSize: file.size,
        skipped: true
      };
    }
    throw new Error("Video is too large and this browser does not support automatic 480p compression.");
  }

  let audioCtx = null;
  let combinedStream = null;
  let frameHandle = null;
  let rafMode = "raf";

  try {
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d", { alpha: false });

    const canvasStream = canvas.captureStream(24);
    combinedStream = new MediaStream();
    canvasStream.getVideoTracks().forEach(track => combinedStream.addTrack(track));

    // Route audio silently into MediaRecorder (no loud speaker playback)
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCtor) {
        audioCtx = new AudioContextCtor();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume().catch(() => {});
        }
        video.muted = false;
        video.volume = 1;
        const sourceNode = audioCtx.createMediaElementSource(video);
        const destNode = audioCtx.createMediaStreamDestination();
        sourceNode.connect(destNode);
        destNode.stream.getAudioTracks().forEach(track => combinedStream.addTrack(track));
      }
    } catch {
      video.muted = true;
    }

    const recorderOptions = {
      mimeType,
      videoBitsPerSecond: 650_000,
      audioBitsPerSecond: 64_000
    };

    const recorder = new MediaRecorder(combinedStream, recorderOptions);
    const chunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const recordingDone = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (ev) => reject(ev?.error || new Error("Video compression failed."));
    });

    const drawFrame = () => {
      if (video.readyState >= 2) {
        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      }
      if (duration > 0) {
        const pct = Math.min(98, Math.max(5, Math.round((video.currentTime / duration) * 96) + 2));
        onProgress(pct, `Compressing to 480p (${targetWidth}×${targetHeight})... ${pct}%`);
      }
    };

    const scheduleNextFrame = () => {
      if (video.paused || video.ended) return;
      if (typeof video.requestVideoFrameCallback === "function") {
        rafMode = "rvfc";
        frameHandle = video.requestVideoFrameCallback(() => {
          drawFrame();
          scheduleNextFrame();
        });
      } else {
        rafMode = "raf";
        frameHandle = requestAnimationFrame(() => {
          drawFrame();
          scheduleNextFrame();
        });
      }
    };

    video.currentTime = 0;
    onProgress(5, `Compressing to 480p (${targetWidth}×${targetHeight})...`);
    recorder.start(250);

    await video.play();
    drawFrame();
    scheduleNextFrame();

    await new Promise((resolve, reject) => {
      video.onended = () => resolve();
      video.onerror = () => reject(new Error("Error while reading video frames."));
    });

    drawFrame();
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
    await recordingDone;

    const cleanMime = mimeType.split(";")[0] || "video/webm";
    const ext = cleanMime.includes("mp4") ? "mp4" : "webm";
    const compressedBlob = new Blob(chunks, { type: cleanMime });

    // If compressed output is empty or larger than a small web-playable original, keep original
    if (compressedBlob.size < 1024 || (compressedBlob.size >= file.size && isWebPlayable && scale >= 0.99)) {
      if (file.size > MAX_FINAL_BYTES) {
        throw new Error(`Video exceeds the ${formatVideoBytes(MAX_FINAL_BYTES)} upload limit.`);
      }
      onProgress(100, `Ready (${width}×${height}, ${formatVideoBytes(file.size)})`);
      return {
        file,
        width,
        height,
        aspectRatio,
        duration,
        originalSize: file.size,
        compressedSize: file.size,
        skipped: true
      };
    }

    if (compressedBlob.size > MAX_FINAL_BYTES) {
      throw new Error(
        `Compressed video is still ${formatVideoBytes(compressedBlob.size)} (max ${formatVideoBytes(MAX_FINAL_BYTES)}). Try a shorter video or use a YouTube link.`
      );
    }

    const outFile = new File([compressedBlob], `${baseName}-480p.${ext}`, {
      type: cleanMime,
      lastModified: Date.now()
    });

    const savedPct = file.size > 0
      ? Math.max(0, Math.round(((file.size - outFile.size) / file.size) * 100))
      : 0;

    onProgress(
      100,
      `Compressed to 480p (${targetWidth}×${targetHeight}): ${formatVideoBytes(file.size)} → ${formatVideoBytes(outFile.size)}${savedPct > 0 ? ` (${savedPct}% smaller)` : ""}`
    );

    return {
      file: outFile,
      width: targetWidth,
      height: targetHeight,
      aspectRatio,
      duration,
      originalSize: file.size,
      compressedSize: outFile.size,
      skipped: false
    };
  } finally {
    try {
      video.pause();
      if (frameHandle != null) {
        if (rafMode === "rvfc" && typeof video.cancelVideoFrameCallback === "function") {
          video.cancelVideoFrameCallback(frameHandle);
        } else {
          cancelAnimationFrame(frameHandle);
        }
      }
      combinedStream?.getTracks().forEach(t => t.stop());
      if (audioCtx && audioCtx.state !== "closed") {
        audioCtx.close().catch(() => {});
      }
    } catch {
      // ignore cleanup errors
    }
    URL.revokeObjectURL(objectUrl);
  }
}

/* ============================================================================
   SHARED ADMIN PRODUCT VIDEO EDITOR CONTROLLER
============================================================================ */

export function createProductVideoController() {
  const modeUploadBtn = document.getElementById("videoModeUploadBtn");
  const modeYoutubeBtn = document.getElementById("videoModeYoutubeBtn");
  const uploadPanel = document.getElementById("videoUploadPanel");
  const youtubePanel = document.getElementById("videoYoutubePanel");
  const fileInput = document.getElementById("productVideoFile");
  const youtubeInput = document.getElementById("productVideoYoutubeUrl");
  const applyYoutubeBtn = document.getElementById("applyYoutubeVideoBtn");
  const progressBox = document.getElementById("videoCompressProgress");
  const progressFill = document.getElementById("videoCompressBarFill");
  const statusEl = document.getElementById("videoStatusText");
  const previewWrap = document.getElementById("productVideoPreviewWrap");
  const previewStage = document.getElementById("productVideoPreviewStage");
  const previewMeta = document.getElementById("productVideoPreviewMeta");
  const removeBtn = document.getElementById("removeProductVideoBtn");

  let activeMode = "upload";
  let videoState = null; // { type: "upload"|"youtube", url, videoId?, width, height, aspectRatio, isShorts?, file?, previewObjectUrl?, size? }
  let isCompressing = false;

  function setStatus(message = "", tone = "neutral") {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.className = `video-status-text${tone ? ` is-${tone}` : ""}`;
    statusEl.style.display = message ? "block" : "none";
  }

  function setProgress(pct, show = true) {
    if (!progressBox || !progressFill) return;
    progressBox.style.display = show ? "block" : "none";
    progressFill.style.width = `${Math.max(0, Math.min(100, Number(pct || 0)))}%`;
  }

  function revokePreviewUrl() {
    if (videoState?.previewObjectUrl) {
      try {
        URL.revokeObjectURL(videoState.previewObjectUrl);
      } catch {
        // ignore
      }
    }
  }

  function setMode(mode) {
    activeMode = mode === "youtube" ? "youtube" : "upload";
    modeUploadBtn?.classList.toggle("active", activeMode === "upload");
    modeYoutubeBtn?.classList.toggle("active", activeMode === "youtube");
    if (uploadPanel) uploadPanel.style.display = activeMode === "upload" ? "block" : "none";
    if (youtubePanel) youtubePanel.style.display = activeMode === "youtube" ? "block" : "none";
  }

  function renderPreview() {
    if (!previewWrap || !previewStage) return;

    if (!videoState) {
      previewWrap.style.display = "none";
      previewStage.innerHTML = "";
      if (previewMeta) previewMeta.textContent = "";
      return;
    }

    previewWrap.style.display = "block";
    previewStage.innerHTML = "";

    const ratio = Number(videoState.aspectRatio) || (
      videoState.width && videoState.height ? videoState.width / videoState.height : 16 / 9
    );

    const frame = document.createElement("div");
    frame.className = "video-preview-aspect-box";
    frame.style.aspectRatio = `${videoState.width || Math.round(ratio * 100)} / ${videoState.height || 100}`;
    if (ratio < 1) {
      frame.style.maxWidth = "280px";
    } else {
      frame.style.maxWidth = "100%";
    }

    if (videoState.type === "youtube") {
      const iframe = document.createElement("iframe");
      iframe.src = videoState.embedUrl || `https://www.youtube.com/embed/${videoState.videoId}?rel=0&modestbranding=1&playsinline=1`;
      iframe.title = "Product YouTube Video Preview";
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
      iframe.allowFullscreen = true;
      frame.appendChild(iframe);

      if (previewMeta) {
        const ratioLabel = ratio < 0.9 ? "Vertical (Original Aspect Ratio)" : (ratio > 1.1 ? "Landscape (Original Aspect Ratio)" : "Square (1:1)");
        previewMeta.textContent = `YouTube Video • ${ratioLabel}`;
      }
    } else {
      const videoEl = document.createElement("video");
      videoEl.src = videoState.previewObjectUrl || videoState.url;
      videoEl.controls = true;
      videoEl.playsInline = true;
      videoEl.preload = "metadata";
      videoEl.onloadedmetadata = () => {
        if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          videoState.width = videoEl.videoWidth;
          videoState.height = videoEl.videoHeight;
          videoState.aspectRatio = videoEl.videoWidth / videoEl.videoHeight;
          frame.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
          frame.style.maxWidth = videoState.aspectRatio < 1 ? "280px" : "100%";
        }
      };
      frame.appendChild(videoEl);

      if (previewMeta) {
        const dims = videoState.width && videoState.height ? `${videoState.width}×${videoState.height}` : "Original ratio";
        const sizeLabel = videoState.size ? ` • ${formatVideoBytes(videoState.size)}` : "";
        previewMeta.textContent = `Uploaded Video (480p) • ${dims}${sizeLabel}`;
      }
    }

    previewStage.appendChild(frame);
  }

  async function handleFileSelect(file) {
    if (!file) return;
    if (!String(file.type || "").startsWith("video/") && !/\.(mp4|mov|webm|m4v|mkv|ogv|3gp)$/i.test(file.name || "")) {
      setStatus("Please choose a valid video file (MP4, MOV, WebM).", "error");
      return;
    }

    isCompressing = true;
    setProgress(4, true);
    setStatus("Preparing 480p video compression...", "info");

    try {
      const result = await compressVideoTo480p(file, (pct, msg) => {
        setProgress(pct, true);
        setStatus(msg, "info");
      });

      revokePreviewUrl();
      const previewObjectUrl = URL.createObjectURL(result.file);

      videoState = {
        type: "upload",
        url: "",
        file: result.file,
        previewObjectUrl,
        width: result.width,
        height: result.height,
        aspectRatio: result.aspectRatio,
        duration: result.duration,
        size: result.compressedSize
      };

      if (youtubeInput) youtubeInput.value = "";
      setMode("upload");
      setProgress(100, false);
      setStatus(
        result.skipped
          ? `Ready to upload (${result.width}×${result.height}, ${formatVideoBytes(result.compressedSize)})`
          : `Compressed to 480p: ${formatVideoBytes(result.originalSize)} → ${formatVideoBytes(result.compressedSize)}`,
        "success"
      );
      renderPreview();
    } catch (err) {
      console.error("Video compression failed:", err);
      setProgress(0, false);
      setStatus(err?.message || "Failed to process video file.", "error");
    } finally {
      isCompressing = false;
      if (fileInput) fileInput.value = "";
    }
  }

  async function handleYoutubeApply() {
    const raw = String(youtubeInput?.value || "").trim();
    if (!raw) {
      setStatus("Enter a YouTube video or Shorts link.", "error");
      return;
    }

    const parsed = parseYouTubeVideoUrl(raw);
    if (!parsed) {
      setStatus("Invalid YouTube URL. Paste a youtube.com/watch, youtu.be, or youtube.com/shorts link.", "error");
      return;
    }

    setStatus("Checking video aspect ratio...", "info");
    const ratioData = await fetchYouTubeAspectRatio(parsed.url, {
      width: parsed.width,
      height: parsed.height,
      aspectRatio: parsed.aspectRatio
    });

    revokePreviewUrl();
    videoState = {
      type: "youtube",
      url: parsed.url,
      videoId: parsed.videoId,
      embedUrl: parsed.embedUrl,
      isShorts: parsed.isShorts || ratioData.aspectRatio < 0.9,
      width: ratioData.width,
      height: ratioData.height,
      aspectRatio: ratioData.aspectRatio
    };

    setMode("youtube");
    setProgress(0, false);
    setStatus("YouTube video linked (original aspect ratio preserved).", "success");
    renderPreview();
  }

  function clearVideo() {
    revokePreviewUrl();
    videoState = null;
    if (fileInput) fileInput.value = "";
    if (youtubeInput) youtubeInput.value = "";
    setProgress(0, false);
    setStatus("", "neutral");
    renderPreview();
  }

  function setExistingVideo(existing) {
    revokePreviewUrl();
    if (!existing || (!existing.url && !existing.videoId)) {
      videoState = null;
      renderPreview();
      return;
    }

    if (existing.type === "youtube" || existing.videoId) {
      const parsed = parseYouTubeVideoUrl(existing.url || (existing.videoId ? `https://www.youtube.com/watch?v=${existing.videoId}` : ""));
      if (!parsed) {
        videoState = null;
        renderPreview();
        return;
      }
      const width = Number(existing.width || parsed.width);
      const height = Number(existing.height || parsed.height);
      const aspectRatio = Number(existing.aspectRatio || (width / height));
      videoState = {
        type: "youtube",
        url: existing.url || parsed.url,
        videoId: existing.videoId || parsed.videoId,
        embedUrl: parsed.embedUrl,
        isShorts: Boolean(existing.isShorts || parsed.isShorts || aspectRatio < 0.9),
        width,
        height,
        aspectRatio
      };
      if (youtubeInput) youtubeInput.value = videoState.url;
      setMode("youtube");
    } else if (existing.url) {
      const width = Number(existing.width || 0);
      const height = Number(existing.height || 0);
      const aspectRatio = Number(existing.aspectRatio || (width && height ? width / height : 16 / 9));
      videoState = {
        type: "upload",
        url: existing.url,
        width,
        height,
        aspectRatio,
        size: Number(existing.size || 0)
      };
      setMode("upload");
    } else {
      videoState = null;
    }

    renderPreview();
  }

  async function resolveForSave(uploadFileFn, onProgressPopup = () => {}) {
    if (isCompressing) {
      throw new Error("Please wait for video compression to finish before saving.");
    }

    // If user typed a YouTube link without clicking Apply, auto-apply it
    if (activeMode === "youtube" && !videoState && youtubeInput?.value?.trim()) {
      await handleYoutubeApply();
    }

    if (!videoState) {
      return null;
    }

    if (videoState.type === "youtube") {
      return {
        type: "youtube",
        url: videoState.url,
        videoId: videoState.videoId,
        isShorts: Boolean(videoState.isShorts),
        width: Number(videoState.width || (videoState.isShorts ? 9 : 16)),
        height: Number(videoState.height || (videoState.isShorts ? 16 : 9)),
        aspectRatio: Number(videoState.aspectRatio || (videoState.isShorts ? 9 / 16 : 16 / 9))
      };
    }

    let finalUrl = videoState.url || "";
    if (videoState.file) {
      onProgressPopup("Uploading compressed 480p video...");
      finalUrl = await uploadFileFn(videoState.file);
      videoState.url = finalUrl;
      videoState.file = null;
    }

    if (!finalUrl) return null;

    return {
      type: "upload",
      url: finalUrl,
      width: Number(videoState.width || 0) || null,
      height: Number(videoState.height || 0) || null,
      aspectRatio: Number(videoState.aspectRatio || 0) || null,
      size: Number(videoState.size || 0) || null
    };
  }

  // Bind UI events
  modeUploadBtn?.addEventListener("click", () => setMode("upload"));
  modeYoutubeBtn?.addEventListener("click", () => setMode("youtube"));
  fileInput?.addEventListener("change", (e) => {
    const file = e.target?.files?.[0];
    if (file) handleFileSelect(file);
  });
  applyYoutubeBtn?.addEventListener("click", handleYoutubeApply);
  youtubeInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleYoutubeApply();
    }
  });
  removeBtn?.addEventListener("click", clearVideo);

  setMode("upload");

  return {
    setExistingVideo,
    clearVideo,
    resolveForSave,
    isCompressing: () => isCompressing
  };
}
