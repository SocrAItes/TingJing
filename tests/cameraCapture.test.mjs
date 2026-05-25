import assert from "node:assert/strict";
import {
  captureVideoFrameToBlob,
  createCameraConstraints,
  createImageInputFromCapturedFrame,
  getCameraSupportStatus,
  isCameraApiAvailable,
  normalizeCameraError,
  stopMediaStream,
} from "../src/mahjong/cameraCapture.mjs";
import {
  CAPTURE_STATUSES,
  createInitialCaptureSession,
  markCaptureFailed,
  markFrameCaptured,
  resetCaptureSession,
  startCaptureRequest,
  startCaptureSession,
  stopCaptureSession,
  toggleFacingMode,
} from "../src/mahjong/captureSession.mjs";
import { generateLinearTileSlots, applyImageInputToGameState } from "../src/mahjong/imageInput.mjs";
import { countsFromIds, tileIdFromShort } from "../src/mahjong/tiles.mjs";
import { analyzeStrategy } from "../src/mahjong/strategy.mjs";

const noMediaDevices = {};
const noGetUserMedia = { mediaDevices: {} };
const supportedNavigator = { mediaDevices: { getUserMedia() {} } };

assert.equal(isCameraApiAvailable(noMediaDevices), false);
assert.equal(isCameraApiAvailable(noGetUserMedia), false);
assert.equal(isCameraApiAvailable(supportedNavigator), true);

const localhostStatus = getCameraSupportStatus(supportedNavigator, { protocol: "http:", hostname: "localhost" });
assert.equal(localhostStatus.supported, true);
assert.equal(localhostStatus.requiresSecureContext, false);
assert.equal(localhostStatus.errors.length, 0);

const insecureStatus = getCameraSupportStatus(supportedNavigator, { protocol: "http:", hostname: "example.com" });
assert.equal(insecureStatus.supported, true);
assert.equal(insecureStatus.requiresSecureContext, true);
assert.ok(insecureStatus.warnings.length > 0);

assert.equal(getCameraSupportStatus(noMediaDevices, { protocol: "https:", hostname: "example.com" }).supported, false);
assert.equal(getCameraSupportStatus(noGetUserMedia, { protocol: "https:", hostname: "example.com" }).supported, false);

const defaultConstraints = createCameraConstraints();
assert.deepEqual(defaultConstraints.video.facingMode, { ideal: "environment" });
assert.deepEqual(defaultConstraints.video.width, { ideal: 1280 });
assert.deepEqual(defaultConstraints.video.height, { ideal: 720 });
assert.equal(defaultConstraints.audio, false);
const userConstraints = createCameraConstraints({ facingMode: "user", width: 640, height: 480 });
assert.deepEqual(userConstraints.video.facingMode, { ideal: "user" });
assert.deepEqual(userConstraints.video.width, { ideal: 640 });
assert.deepEqual(userConstraints.video.height, { ideal: 480 });

assert.ok(normalizeCameraError({ name: "NotAllowedError", message: "denied" }).message.includes("权限"));
assert.ok(normalizeCameraError({ name: "NotFoundError", message: "missing" }).message.includes("未找到"));
assert.ok(normalizeCameraError({ name: "NotReadableError", message: "busy" }).message.includes("占用"));
assert.ok(normalizeCameraError({ name: "UnknownError", message: "boom" }).message.includes("boom"));

let session = createInitialCaptureSession();
assert.equal(session.status, CAPTURE_STATUSES.IDLE);
session = startCaptureRequest(session);
assert.equal(session.status, CAPTURE_STATUSES.REQUESTING);
session = startCaptureSession(session, { stream: { id: "mock" }, warnings: ["mock warning"] });
assert.equal(session.status, CAPTURE_STATUSES.PREVIEWING);
assert.equal(session.streamActive, true);
assert.deepEqual(session.warnings, ["mock warning"]);
const failed = markCaptureFailed(session, "permission denied");
assert.equal(failed.status, CAPTURE_STATUSES.FAILED);
assert.equal(failed.error, "permission denied");
const captured = markFrameCaptured(session, {
  capturedImage: { objectUrl: "blob:test", imageMeta: { width: 800, height: 600, mimeType: "image/jpeg", sizeBytes: 123 } },
  imageInputId: "image-input-test",
});
assert.equal(captured.status, CAPTURE_STATUSES.CAPTURED);
assert.equal(captured.capturedImage.imageMeta.width, 800);
assert.equal(captured.imageInputId, "image-input-test");
assert.equal(toggleFacingMode(captured).facingMode, "user");
assert.equal(resetCaptureSession(captured).status, CAPTURE_STATUSES.IDLE);

let stoppedCount = 0;
const mockStream = {
  getTracks() {
    return [
      { stop() { stoppedCount += 1; } },
      { stop() { stoppedCount += 1; } },
    ];
  },
};
assert.equal(stopMediaStream(mockStream).stoppedCount, 2);
assert.equal(stoppedCount, 2);
assert.equal(stopMediaStream(null).stoppedCount, 0);
assert.equal(stopCaptureSession(captured, mockStream).status, CAPTURE_STATUSES.IDLE);

const missingVideo = await captureVideoFrameToBlob({
  videoElement: { videoWidth: 0, videoHeight: 0 },
  canvas: createMockCanvas(),
});
assert.ok(missingVideo.errors.length > 0);
const missingCanvas = await captureVideoFrameToBlob({
  videoElement: { videoWidth: 640, videoHeight: 360 },
  canvas: null,
  createObjectUrl: () => "blob:test",
});
assert.ok(missingCanvas.errors.length > 0);

const capturedFrame = await captureVideoFrameToBlob({
  videoElement: { videoWidth: 640, videoHeight: 360 },
  canvas: createMockCanvas(),
  createObjectUrl: () => "blob:test-frame",
});
assert.equal(capturedFrame.errors.length, 0);
assert.equal(capturedFrame.objectUrl, "blob:test-frame");
assert.equal(capturedFrame.imageMeta.width, 640);
assert.equal(capturedFrame.imageMeta.height, 360);
assert.equal(JSON.stringify(capturedFrame).includes("base64"), false);

const imageInput = createImageInputFromCapturedFrame({
  blob: capturedFrame.blob,
  objectUrl: capturedFrame.objectUrl,
  imageMeta: capturedFrame.imageMeta,
});
assert.equal(imageInput.source, "camera");
assert.equal(imageInput.schemaVersion, 1);
assert.equal(JSON.stringify(imageInput).includes("blob:test-frame"), false);
assert.equal(JSON.stringify(imageInput).includes("base64"), false);

const generatedSlots = generateLinearTileSlots({
  imageWidth: imageInput.imageMeta.width,
  imageHeight: imageInput.imageMeta.height,
  count: 14,
  startX: 20,
  startY: 180,
  tileWidth: 36,
  tileHeight: 54,
  gap: 4,
});
assert.equal(generatedSlots.errors.length, 0);
assert.equal(generatedSlots.slots.length, 14);
const handTiles = ["1m", "2m", "3m", "1p", "2p", "3p", "1s", "2s", "3s", "4m", "5m", "5p", "6p", "E"];
const applied = applyImageInputToGameState({
  imageInput: { ...imageInput, slots: generatedSlots.slots.map((slot, index) => ({ ...slot, tile: handTiles[index] })) },
  currentState: { concealedHand: countsFromIds([tileIdFromShort("9m")]), tableState: {} },
  mode: "replace",
});
assert.equal(applied.errors.length, 0);
assert.equal(analyzeStrategy(applied.nextState.concealedHand, { tableState: applied.nextState.tableState }).ok, true);

function createMockCanvas() {
  return {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage() {},
      };
    },
    toBlob(callback, mimeType) {
      callback({
        type: mimeType,
        size: 2048,
      });
    },
  };
}

console.log("camera capture tests passed");
