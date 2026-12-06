import { stopMediaStream } from "./cameraCapture.mjs";

export const CAPTURE_STATUSES = Object.freeze({
  IDLE: "idle",
  REQUESTING: "requesting",
  PREVIEWING: "previewing",
  CAPTURED: "captured",
  FAILED: "failed",
});

export function createInitialCaptureSession({ facingMode = "environment" } = {}) {
  return {
    status: CAPTURE_STATUSES.IDLE,
    streamActive: false,
    facingMode: facingMode === "user" ? "user" : "environment",
    error: "",
    capturedImage: null,
    imageInputId: null,
    warnings: [],
  };
}

export function startCaptureRequest(session = createInitialCaptureSession()) {
  return {
    ...session,
    status: CAPTURE_STATUSES.REQUESTING,
    streamActive: false,
    error: "",
    capturedImage: null,
    imageInputId: null,
  };
}

export function startCaptureSession(session = createInitialCaptureSession(), { stream, warnings = [] } = {}) {
  return {
    ...session,
    status: CAPTURE_STATUSES.PREVIEWING,
    streamActive: Boolean(stream),
    error: "",
    capturedImage: null,
    imageInputId: null,
    warnings: [...warnings],
  };
}

export function stopCaptureSession(session = createInitialCaptureSession(), stream) {
  stopMediaStream(stream);
  return {
    ...session,
    status: CAPTURE_STATUSES.IDLE,
    streamActive: false,
    error: "",
  };
}

export function markCaptureFailed(session = createInitialCaptureSession(), error, warnings = []) {
  return {
    ...session,
    status: CAPTURE_STATUSES.FAILED,
    streamActive: false,
    error: typeof error === "string" ? error : error?.message || String(error || "摄像头启动失败。"),
    warnings: [...warnings],
  };
}

export function markFrameCaptured(session = createInitialCaptureSession(), { capturedImage, imageInputId, warnings = [] } = {}) {
  return {
    ...session,
    status: CAPTURE_STATUSES.CAPTURED,
    streamActive: false,
    error: "",
    capturedImage: capturedImage ? clonePlain(capturedImage) : null,
    imageInputId: imageInputId ?? null,
    warnings: [...warnings],
  };
}

export function resetCaptureSession(session = createInitialCaptureSession(), stream) {
  stopMediaStream(stream);
  return createInitialCaptureSession({ facingMode: session.facingMode });
}

export function toggleFacingMode(session = createInitialCaptureSession()) {
  return {
    ...session,
    facingMode: session.facingMode === "environment" ? "user" : "environment",
  };
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}
