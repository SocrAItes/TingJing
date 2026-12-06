import { createImageInputState, validateImageFileMeta } from "./imageInput.mjs";

export const DEFAULT_CAMERA_WIDTH = 1280;
export const DEFAULT_CAMERA_HEIGHT = 720;
export const DEFAULT_CAMERA_MIME_TYPE = "image/jpeg";
export const DEFAULT_CAMERA_QUALITY = 0.9;

export function isCameraApiAvailable(navigatorLike = getNavigator()) {
  return Boolean(navigatorLike?.mediaDevices && typeof navigatorLike.mediaDevices.getUserMedia === "function");
}

export function getCameraSupportStatus(navigatorLike = getNavigator(), locationLike = getLocation()) {
  const errors = [];
  const warnings = [];
  const canUseGetUserMedia = isCameraApiAvailable(navigatorLike);
  const requiresSecureContext = !isSecureCameraContext(locationLike);

  if (!navigatorLike?.mediaDevices) errors.push("当前浏览器不支持 mediaDevices 摄像头 API。");
  else if (typeof navigatorLike.mediaDevices.getUserMedia !== "function") errors.push("当前浏览器不支持 getUserMedia。");

  if (requiresSecureContext) {
    const message = "摄像头通常需要 HTTPS 或 localhost 安全上下文。";
    if (canUseGetUserMedia) warnings.push(message);
    else errors.push(message);
  }

  return {
    supported: canUseGetUserMedia && errors.length === 0,
    requiresSecureContext,
    canUseGetUserMedia,
    warnings,
    errors,
  };
}

export function createCameraConstraints({
  facingMode = "environment",
  width = DEFAULT_CAMERA_WIDTH,
  height = DEFAULT_CAMERA_HEIGHT,
} = {}) {
  return {
    video: {
      facingMode: { ideal: facingMode === "user" ? "user" : "environment" },
      width: { ideal: Number(width) || DEFAULT_CAMERA_WIDTH },
      height: { ideal: Number(height) || DEFAULT_CAMERA_HEIGHT },
    },
    audio: false,
  };
}

export function normalizeCameraError(error) {
  const name = error?.name || "CameraError";
  const rawMessage = error?.message || String(error || "摄像头启动失败。");
  const messageByName = {
    NotAllowedError: "摄像头权限被拒绝，请允许浏览器使用摄像头后重试。",
    SecurityError: "当前页面没有摄像头访问权限，请检查浏览器安全设置。",
    NotFoundError: "未找到可用摄像头设备。",
    DevicesNotFoundError: "未找到可用摄像头设备。",
    NotReadableError: "摄像头可能被其他应用占用，请关闭占用后重试。",
    TrackStartError: "摄像头可能被其他应用占用，请关闭占用后重试。",
    OverconstrainedError: "摄像头不支持当前采集参数，请尝试切换前后摄像头。",
  };
  return {
    name,
    message: messageByName[name] ?? `摄像头启动失败：${rawMessage}`,
    rawMessage,
  };
}

export function stopMediaStream(stream) {
  const tracks = typeof stream?.getTracks === "function" ? stream.getTracks() : [];
  tracks.forEach((track) => {
    if (typeof track?.stop === "function") track.stop();
  });
  return { stoppedCount: tracks.length };
}

export async function captureVideoFrameToBlob({
  videoElement,
  canvas,
  mimeType = DEFAULT_CAMERA_MIME_TYPE,
  quality = DEFAULT_CAMERA_QUALITY,
  createObjectUrl = createObjectUrlDefault,
} = {}) {
  const errors = [];
  const warnings = [];
  const width = Number(videoElement?.videoWidth || videoElement?.naturalWidth || videoElement?.width || 0);
  const height = Number(videoElement?.videoHeight || videoElement?.naturalHeight || videoElement?.height || 0);

  if (!videoElement) errors.push("缺少 videoElement。");
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    errors.push("摄像头画面尚未准备好，无法拍照。");
  }

  const workCanvas = canvas ?? createCanvas(width, height);
  if (!workCanvas) errors.push("当前浏览器不支持 canvas 截图。");
  if (errors.length) return { blob: null, objectUrl: "", imageMeta: null, errors, warnings };

  workCanvas.width = width;
  workCanvas.height = height;
  const context = typeof workCanvas.getContext === "function" ? workCanvas.getContext("2d") : null;
  if (!context || typeof context.drawImage !== "function") {
    return { blob: null, objectUrl: "", imageMeta: null, errors: ["canvas 2D context 不可用。"], warnings };
  }
  context.drawImage(videoElement, 0, 0, width, height);

  const blob = await canvasToBlob(workCanvas, mimeType, quality);
  if (!blob) return { blob: null, objectUrl: "", imageMeta: null, errors: ["摄像头截图生成失败。"], warnings };

  let objectUrl = "";
  try {
    objectUrl = createObjectUrl ? createObjectUrl(blob) : "";
  } catch {
    warnings.push("截图已生成，但浏览器无法创建本地预览 URL。");
  }

  return {
    blob,
    objectUrl,
    imageMeta: {
      width,
      height,
      mimeType: blob.type || mimeType,
      sizeBytes: Number(blob.size ?? 0),
    },
    errors,
    warnings,
  };
}

export function createImageInputFromCapturedFrame({
  blob,
  objectUrl,
  imageMeta,
  source = "camera",
} = {}) {
  const meta = {
    width: Number(imageMeta?.width ?? 0),
    height: Number(imageMeta?.height ?? 0),
    mimeType: imageMeta?.mimeType || blob?.type || DEFAULT_CAMERA_MIME_TYPE,
    sizeBytes: Number(imageMeta?.sizeBytes ?? blob?.size ?? 0),
  };
  const validation = validateImageFileMeta(meta);
  return createImageInputState({
    source,
    fileName: "camera-capture.jpg",
    imageMeta: meta,
    warnings: validation.warnings,
    errors: validation.errors,
    slots: [],
    ...(objectUrl ? {} : {}),
  });
}

function isSecureCameraContext(locationLike = {}) {
  const protocol = String(locationLike?.protocol ?? "").toLowerCase();
  const hostname = String(locationLike?.hostname ?? "").toLowerCase();
  if (protocol === "https:") return true;
  if (protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(hostname)) return true;
  return false;
}

function createCanvas(width, height) {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas, mimeType, quality) {
  if (typeof canvas.toBlob === "function") {
    return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
  }
  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  return Promise.resolve(null);
}

function createObjectUrlDefault(blob) {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return "";
  return URL.createObjectURL(blob);
}

function getNavigator() {
  return typeof navigator === "undefined" ? null : navigator;
}

function getLocation() {
  return typeof location === "undefined" ? null : location;
}
