import { formatShanten, validateHand } from "./mahjong/engine.mjs";
import {
  compareUserDecision,
  createReviewSnapshot,
} from "./mahjong/review.mjs";
import {
  createTrainingQuestionFromSnapshot,
  gradeTrainingAnswer,
} from "./mahjong/training.mjs";
import {
  deleteReviewSnapshot,
  deleteCustomRulePack,
  deleteTrainingQuestion,
  exportReviewData,
  importReviewData,
  loadCustomRulePacks,
  loadReviewSnapshots,
  loadTrainingQuestions,
  loadUiPreferences,
  saveCustomRulePack,
  saveReviewSnapshot,
  saveTrainingQuestion,
  saveUiPreferences,
} from "./mahjong/storage.mjs";
import {
  DATA_DOMAINS,
  clearAllLocalUserData,
  clearLocalDataDomain,
  collectLocalDataSummary,
  exportAllLocalData,
  importAllLocalData,
} from "./mahjong/dataCenter.mjs";
import {
  getOnlineStatus,
  getPwaSupportStatus,
  registerTingJingServiceWorker,
  sendServiceWorkerMessage,
} from "./mahjong/pwa.mjs";
import {
  appendSessionEvent,
  createSession,
  createSessionEvent,
  deleteSession,
  exportSessions,
  importSessions,
  loadSessions,
  saveSession,
  undoSessionEvent,
  redoSessionEvent,
} from "./mahjong/sessionLog.mjs";
import {
  createReviewSnapshotFromSessionStep,
  createTrainingQuestionFromSessionStep,
  getCurrentSessionState,
  rebuildStateAtEvent,
} from "./mahjong/sessionReplay.mjs";
import { analyzeSessionStats } from "./mahjong/sessionStats.mjs";
import {
  PRODUCT_UI_MODES,
  getCollapsedSectionsForMode,
  getGuideStep,
  getProductModeConfig,
  normalizeUiMode,
} from "./mahjong/productMode.mjs";
import {
  getExampleScenarioById,
  getExampleScenarios,
  materializeExampleScenario,
} from "./mahjong/exampleScenarios.mjs";
import {
  applyImageInputToGameState,
  createImageInputState,
  generateLinearTileSlots,
  validateImageFileMeta,
} from "./mahjong/imageInput.mjs";
import {
  captureVideoFrameToBlob,
  createCameraConstraints,
  createImageInputFromCapturedFrame,
  getCameraSupportStatus,
  normalizeCameraError,
} from "./mahjong/cameraCapture.mjs";
import {
  createInitialCaptureSession,
  markCaptureFailed,
  markFrameCaptured,
  resetCaptureSession,
  startCaptureRequest,
  startCaptureSession,
  stopCaptureSession,
  toggleFacingMode,
} from "./mahjong/captureSession.mjs";
import { createFingerprintFromSlot } from "./mahjong/imageCanvasAdapter.mjs";
import {
  applyRecognitionResultsToSlots,
  classifySlots,
} from "./mahjong/imageRecognition.mjs";
import {
  clearSlotTile,
  removeSlot,
  setSlotTile,
  validateAnnotatedSlots,
} from "./mahjong/tileCorrection.mjs";
import {
  clearVisionTemplates,
  createTemplateFromCorrectedSlot,
  exportVisionTemplates,
  getVisionTemplateStats,
  importVisionTemplates,
  loadVisionTemplates,
  saveVisionTemplate,
} from "./mahjong/visionTemplates.mjs";
import {
  DEFAULT_RULE_PACK_ID,
  createCustomRulePack,
  createRuleConfigFromPack,
  getAllRulePacks,
  getRulePackById,
  validateRulePack,
} from "./mahjong/rulePacks.mjs";
import {
  DEFAULT_RULE_CONFIG,
  STRATEGY_LABELS,
  STRATEGY_MODES,
  analyzeStrategy,
  mergeRuleConfig,
} from "./mahjong/strategy.mjs";
import {
  createEmptyTableState,
  normalizeTableState,
  validateTableState,
} from "./mahjong/table.mjs";
import {
  formatMeld,
  getReadyConcealedTileCount,
  getWinningConcealedTileCount,
  isConcealedHand,
  validateMeld,
} from "./mahjong/melds.mjs";
import {
  TILE_TYPES,
  addTile,
  countTiles,
  createEmptyCounts,
  expandCounts,
  removeTile,
  tileIdFromShort,
  tileShort,
} from "./mahjong/tiles.mjs";
import {
  runSimulationAsync,
  cancelActiveSimulation,
  isWorkerSupported,
  clearSimulationCache,
  getSimulationCache,
} from "./mahjong/simulationAsync.mjs";
import { simulateDiscardOptions } from "./mahjong/simulation.mjs";
import { APP_VERSION } from "./mahjong/version.mjs";

const TABLE_TARGETS = {
  myDiscards: { label: "我的弃牌", rack: "myDiscardRack" },
  leftDiscards: { label: "上家弃牌", rack: "leftDiscardRack", opponentId: "left" },
  oppositeDiscards: { label: "对家弃牌", rack: "oppositeDiscardRack", opponentId: "opposite" },
  rightDiscards: { label: "下家弃牌", rack: "rightDiscardRack", opponentId: "right" },
};

const OWNER_LABELS = {
  self: "我",
  left: "上家",
  opposite: "对家",
  right: "下家",
};

const DATA_DOMAIN_LABELS = {
  [DATA_DOMAINS.REVIEWS]: "复盘",
  [DATA_DOMAINS.TRAINING]: "训练题",
  [DATA_DOMAINS.RULE_PACKS]: "自定义规则包",
  [DATA_DOMAINS.VISION_TEMPLATES]: "本地模板",
  [DATA_DOMAINS.SESSIONS]: "牌局时间线",
  [DATA_DOMAINS.UI_SETTINGS]: "界面设置",
};

const state = {
  handCounts: createEmptyCounts(),
  tableState: createEmptyTableState(),
  rules: mergeRuleConfig(DEFAULT_RULE_CONFIG),
  activeRulePackId: DEFAULT_RULE_PACK_ID,
  customRulePacks: [],
  uiMode: PRODUCT_UI_MODES.BEGINNER,
  collapsedSections: new Set(getCollapsedSectionsForMode(PRODUCT_UI_MODES.BEGINNER)),
  examples: getExampleScenarios(),
  imageInput: null,
  imagePreviewUrl: "",
  cameraSession: createInitialCaptureSession(),
  cameraStream: null,
  cameraCapturedUrl: "",
  visionTemplates: [],
  recognitionResults: [],
  ruleChangedSinceCalculate: false,
  inputTarget: "hand",
  meldDraft: [],
  lastAnalysis: null,
  reviews: [],
  trainingQuestions: [],
  sessions: [],
  activeSession: null,
  activeSessionStep: 0,
  pwaSupport: null,
  pwaRegistration: null,
  pwaCacheStatus: null,
  pwaInstallPrompt: null,
  activeQuestion: null,
  lastComparison: null,
  simulationRunning: false,
  simulationAbortController: null,
  simulationRequestId: null,
};

const els = {
  palette: document.querySelector("#tile-palette"),
  inputTarget: document.querySelector("#input-target"),
  handRack: document.querySelector("#hand-rack"),
  handCount: document.querySelector("#hand-count"),
  shantenValue: document.querySelector("#shanten-value"),
  effectiveCount: document.querySelector("#effective-count"),
  validityPill: document.querySelector("#validity-pill"),
  calculateButton: document.querySelector("#calculate-button"),
  clearButton: document.querySelector("#clear-button"),
  clearTableButton: document.querySelector("#clear-table-button"),
  tableErrors: document.querySelector("#table-errors"),
  concealedStatePill: document.querySelector("#concealed-state-pill"),
  meldOwner: document.querySelector("#meld-owner"),
  meldType: document.querySelector("#meld-type"),
  kongType: document.querySelector("#kong-type"),
  meldDraftRack: document.querySelector("#meld-draft-rack"),
  addMeldButton: document.querySelector("#add-meld-button"),
  clearMeldDraftButton: document.querySelector("#clear-meld-draft-button"),
  selfMeldRack: document.querySelector("#self-meld-rack"),
  leftMeldRack: document.querySelector("#left-meld-rack"),
  oppositeMeldRack: document.querySelector("#opposite-meld-rack"),
  rightMeldRack: document.querySelector("#right-meld-rack"),
  myDiscardRack: document.querySelector("#my-discard-rack"),
  leftDiscardRack: document.querySelector("#left-discard-rack"),
  oppositeDiscardRack: document.querySelector("#opposite-discard-rack"),
  rightDiscardRack: document.querySelector("#right-discard-rack"),
  recommendTitle: document.querySelector("#recommend-title"),
  recommendCopy: document.querySelector("#recommend-copy"),
  routeTotal: document.querySelector("#route-total"),
  routeGrid: document.querySelector("#route-grid"),
  efficiencyStatusPill: document.querySelector("#efficiency-status-pill"),
  efficiencyDetail: document.querySelector("#efficiency-detail"),
  intentTotal: document.querySelector("#intent-total"),
  opponentIntents: document.querySelector("#opponent-intents"),
  winStatusPill: document.querySelector("#win-status-pill"),
  winLegality: document.querySelector("#win-legality"),
  fanSummary: document.querySelector("#fan-summary"),
  waitStatusPill: document.querySelector("#wait-status-pill"),
  waitDetail: document.querySelector("#wait-detail"),
  drawTotal: document.querySelector("#draw-total"),
  effectiveDraws: document.querySelector("#effective-draws"),
  candidateTotal: document.querySelector("#candidate-total"),
  candidateBody: document.querySelector("#candidate-body"),
  simulationStatusPill: document.querySelector("#simulation-status-pill"),
  simulationTrials: document.querySelector("#simulation-trials"),
  simulationDraws: document.querySelector("#simulation-draws"),
  simulationPolicy: document.querySelector("#simulation-policy"),
  simulationSeed: document.querySelector("#simulation-seed"),
  runSimulationButton: document.querySelector("#run-simulation-button"),
  cancelSimulationButton: document.querySelector("#cancel-simulation-button"),
  simulationProgress: document.querySelector("#simulation-progress"),
  simulationProgressText: document.querySelector("#simulation-progress-text"),
  simulationProgressPercent: document.querySelector("#simulation-progress-percent"),
  simulationMode: document.querySelector("#simulation-mode"),
  simulationDiagnostics: document.querySelector("#simulation-diagnostics"),
  simulationSummary: document.querySelector("#simulation-summary"),
  reviewTitle: document.querySelector("#review-title"),
  reviewTags: document.querySelector("#review-tags"),
  reviewNote: document.querySelector("#review-note"),
  saveReviewButton: document.querySelector("#save-review-button"),
  reviewSaveStatus: document.querySelector("#review-save-status"),
  userDiscardSelect: document.querySelector("#user-discard-select"),
  userModeSelect: document.querySelector("#user-mode-select"),
  userReason: document.querySelector("#user-reason"),
  generateReviewButton: document.querySelector("#generate-review-button"),
  reviewResult: document.querySelector("#review-result"),
  reviewList: document.querySelector("#review-list"),
  trainingList: document.querySelector("#training-list"),
  trainingPanel: document.querySelector("#training-panel"),
  trainingAnswerSelect: document.querySelector("#training-answer-select"),
  submitTrainingAnswer: document.querySelector("#submit-training-answer"),
  trainingResult: document.querySelector("#training-result"),
  exportDataButton: document.querySelector("#export-data-button"),
  importDataButton: document.querySelector("#import-data-button"),
  reviewJsonText: document.querySelector("#review-json-text"),
  dataIoStatus: document.querySelector("#data-io-status"),
  sessionStatus: document.querySelector("#session-status"),
  sessionTitle: document.querySelector("#session-title"),
  sessionSelect: document.querySelector("#session-select"),
  newSessionButton: document.querySelector("#new-session-button"),
  saveSessionButton: document.querySelector("#save-session-button"),
  openSessionButton: document.querySelector("#open-session-button"),
  deleteSessionButton: document.querySelector("#delete-session-button"),
  exportSessionButton: document.querySelector("#export-session-button"),
  importSessionButton: document.querySelector("#import-session-button"),
  sessionJsonText: document.querySelector("#session-json-text"),
  sessionActorSelect: document.querySelector("#session-actor-select"),
  sessionTileSelect: document.querySelector("#session-tile-select"),
  recordSelfDiscardButton: document.querySelector("#record-self-discard-button"),
  recordOpponentDiscardButton: document.querySelector("#record-opponent-discard-button"),
  recordAnalysisButton: document.querySelector("#record-analysis-button"),
  undoSessionButton: document.querySelector("#undo-session-button"),
  redoSessionButton: document.querySelector("#redo-session-button"),
  sessionTimelineList: document.querySelector("#session-timeline-list"),
  sessionStatsPanel: document.querySelector("#session-stats-panel"),
  pwaStatus: document.querySelector("#pwa-status"),
  appVersionBadge: document.querySelector("#app-version-badge"),
  pwaOnlineStatus: document.querySelector("#pwa-online-status"),
  pwaSwStatus: document.querySelector("#pwa-sw-status"),
  pwaCacheStatus: document.querySelector("#pwa-cache-status"),
  pwaInstallButton: document.querySelector("#pwa-install-button"),
  pwaClearCacheButton: document.querySelector("#pwa-clear-cache-button"),
  localDataSummary: document.querySelector("#local-data-summary"),
  exportAllDataButton: document.querySelector("#export-all-data-button"),
  importAllDataButton: document.querySelector("#import-all-data-button"),
  dataCenterJsonText: document.querySelector("#data-center-json-text"),
  dataCenterStatus: document.querySelector("#data-center-status"),
  clearDataDomainSelect: document.querySelector("#clear-data-domain-select"),
  clearDataDomainButton: document.querySelector("#clear-data-domain-button"),
  clearAllLocalDataButton: document.querySelector("#clear-all-local-data-button"),
  uiModeBeginner: document.querySelector("#ui-mode-beginner"),
  uiModeExpert: document.querySelector("#ui-mode-expert"),
  workflowGuide: document.querySelector("#workflow-guide"),
  exampleScenarioSelect: document.querySelector("#example-scenario-select"),
  loadExampleButton: document.querySelector("#load-example-button"),
  exampleScenarioDescription: document.querySelector("#example-scenario-description"),
  imageFileInput: document.querySelector("#image-file-input"),
  imagePreviewFrame: document.querySelector("#image-preview-frame"),
  imagePreview: document.querySelector("#image-preview"),
  imageMeta: document.querySelector("#image-meta"),
  imageSlotCount: document.querySelector("#image-slot-count"),
  imageSlotTarget: document.querySelector("#image-slot-target"),
  imageApplyMode: document.querySelector("#image-apply-mode"),
  imageGenerateSlotsButton: document.querySelector("#image-generate-slots-button"),
  imageApplyButton: document.querySelector("#image-apply-button"),
  imageClearButton: document.querySelector("#image-clear-button"),
  imageInputStatus: document.querySelector("#image-input-status"),
  imageInputErrors: document.querySelector("#image-input-errors"),
  imageSlotList: document.querySelector("#image-slot-list"),
  cameraSupportStatus: document.querySelector("#camera-support-status"),
  cameraFacingMode: document.querySelector("#camera-facing-mode"),
  openCameraButton: document.querySelector("#open-camera-button"),
  switchCameraButton: document.querySelector("#switch-camera-button"),
  capturePhotoButton: document.querySelector("#capture-photo-button"),
  useCameraPhotoButton: document.querySelector("#use-camera-photo-button"),
  retakePhotoButton: document.querySelector("#retake-photo-button"),
  stopCameraButton: document.querySelector("#stop-camera-button"),
  cameraVideo: document.querySelector("#camera-video"),
  cameraCapturedPreview: document.querySelector("#camera-captured-preview"),
  cameraStatus: document.querySelector("#camera-status"),
  cameraMeta: document.querySelector("#camera-meta"),
  visionTemplateSummary: document.querySelector("#vision-template-summary"),
  addAllTemplatesButton: document.querySelector("#add-all-templates-button"),
  recognizeImageSlotsButton: document.querySelector("#recognize-image-slots-button"),
  applyHighConfidenceButton: document.querySelector("#apply-high-confidence-button"),
  clearVisionTemplatesButton: document.querySelector("#clear-vision-templates-button"),
  exportVisionTemplatesButton: document.querySelector("#export-vision-templates-button"),
  importVisionTemplatesButton: document.querySelector("#import-vision-templates-button"),
  visionTemplateJson: document.querySelector("#vision-template-json"),
  visionTemplateStatus: document.querySelector("#vision-template-status"),
  rulePackSelect: document.querySelector("#rule-pack-select"),
  rulePackSummary: document.querySelector("#rule-pack-summary"),
  customRuleLabel: document.querySelector("#custom-rule-label"),
  customRuleDescription: document.querySelector("#custom-rule-description"),
  saveRulePackButton: document.querySelector("#save-rule-pack-button"),
  deleteRulePackButton: document.querySelector("#delete-rule-pack-button"),
  rulePackStatus: document.querySelector("#rule-pack-status"),
  allowChicken: document.querySelector("#allow-chicken"),
  allowSevenPairs: document.querySelector("#allow-seven-pairs"),
  allowThirteen: document.querySelector("#allow-thirteen"),
  quadAsPairs: document.querySelector("#quad-as-pairs"),
  selfDrawAddsFan: document.querySelector("#self-draw-adds-fan"),
  concealedAddsFan: document.querySelector("#concealed-adds-fan"),
  minFan: document.querySelector("#min-fan"),
};

function init() {
  const uiPreferences = loadUiPreferences();
  state.uiMode = normalizeUiMode(uiPreferences.uiMode);
  state.collapsedSections = new Set(
    uiPreferences.collapsedSections.length
      ? uiPreferences.collapsedSections
      : getCollapsedSectionsForMode(state.uiMode),
  );
  if (uiPreferences.lastSelectedRulePackId) state.activeRulePackId = uiPreferences.lastSelectedRulePackId;
  state.reviews = loadReviewSnapshots();
  state.trainingQuestions = loadTrainingQuestions();
  state.sessions = loadSessions();
  state.customRulePacks = loadCustomRulePacks();
  state.visionTemplates = loadVisionTemplates();
  const rememberedPack = getRulePackById(state.activeRulePackId, state.customRulePacks);
  if (rememberedPack) state.rules = createRuleConfigFromPack(rememberedPack);
  renderPalette();
  renderHand();
  renderTableState();
  renderMeldDraft();
  renderEmptyResult();
  renderReviewTraining();
  renderRulePackControls();
  renderExampleControls();
  renderImageInput();
  renderCameraCapture();
  ensureActiveSession();
  renderSessionPanel();
  renderPwaDataCenter();
  renderProductMode();
  initializePwa();

  els.inputTarget.addEventListener("change", () => {
    state.inputTarget = els.inputTarget.value;
    renderPalette();
  });
  els.uiModeBeginner.addEventListener("click", () => setUiMode(PRODUCT_UI_MODES.BEGINNER));
  els.uiModeExpert.addEventListener("click", () => setUiMode(PRODUCT_UI_MODES.EXPERT));
  els.exampleScenarioSelect.addEventListener("change", renderExampleControls);
  els.loadExampleButton.addEventListener("click", loadSelectedExampleScenario);
  els.imageFileInput.addEventListener("change", handleImageFileChange);
  els.imageGenerateSlotsButton.addEventListener("click", generateImageSlotsFromUi);
  els.imageApplyButton.addEventListener("click", applyImageInputFromUi);
  els.imageClearButton.addEventListener("click", clearImageInput);
  els.openCameraButton?.addEventListener("click", openCamera);
  els.switchCameraButton?.addEventListener("click", switchCamera);
  els.capturePhotoButton?.addEventListener("click", captureCameraPhoto);
  els.useCameraPhotoButton?.addEventListener("click", useCameraPhoto);
  els.retakePhotoButton?.addEventListener("click", retakeCameraPhoto);
  els.stopCameraButton?.addEventListener("click", stopCamera);
  els.addAllTemplatesButton?.addEventListener("click", addAllCorrectedSlotsToTemplates);
  els.recognizeImageSlotsButton?.addEventListener("click", recognizeImageSlotsFromUi);
  els.applyHighConfidenceButton?.addEventListener("click", applyHighConfidenceRecognition);
  els.clearVisionTemplatesButton?.addEventListener("click", clearVisionTemplateLibrary);
  els.exportVisionTemplatesButton?.addEventListener("click", exportVisionTemplateLibrary);
  els.importVisionTemplatesButton?.addEventListener("click", importVisionTemplateLibrary);
  els.meldType.addEventListener("change", () => {
    els.kongType.disabled = els.meldType.value !== "kong";
  });
  els.calculateButton.addEventListener("click", () => calculate());
  els.runSimulationButton.addEventListener("click", runSimulation);
  els.cancelSimulationButton.addEventListener("click", cancelSimulation);
  els.saveReviewButton.addEventListener("click", saveCurrentReview);
  els.generateReviewButton.addEventListener("click", generateDecisionReview);
  els.submitTrainingAnswer.addEventListener("click", submitTrainingAnswer);
  els.exportDataButton.addEventListener("click", exportReviewTrainingData);
  els.importDataButton.addEventListener("click", importReviewTrainingData);
  els.newSessionButton?.addEventListener("click", createNewSessionFromCurrent);
  els.saveSessionButton?.addEventListener("click", saveActiveSession);
  els.openSessionButton?.addEventListener("click", openSelectedSession);
  els.deleteSessionButton?.addEventListener("click", deleteSelectedSession);
  els.exportSessionButton?.addEventListener("click", exportSessionData);
  els.importSessionButton?.addEventListener("click", importSessionData);
  els.recordSelfDiscardButton?.addEventListener("click", recordSelfDiscardEvent);
  els.recordOpponentDiscardButton?.addEventListener("click", recordOpponentDiscardEvent);
  els.recordAnalysisButton?.addEventListener("click", recordAnalysisEvent);
  els.undoSessionButton?.addEventListener("click", undoActiveSessionEvent);
  els.redoSessionButton?.addEventListener("click", redoActiveSessionEvent);
  els.pwaInstallButton?.addEventListener("click", promptPwaInstall);
  els.pwaClearCacheButton?.addEventListener("click", clearOfflineCache);
  els.exportAllDataButton?.addEventListener("click", exportAllLocalDataFromUi);
  els.importAllDataButton?.addEventListener("click", importAllLocalDataFromUi);
  els.clearDataDomainButton?.addEventListener("click", clearSelectedLocalDataDomain);
  els.clearAllLocalDataButton?.addEventListener("click", clearAllLocalDataFromUi);
  els.rulePackSelect.addEventListener("change", selectRulePack);
  els.saveRulePackButton.addEventListener("click", saveCurrentRulePack);
  els.deleteRulePackButton.addEventListener("click", deleteSelectedRulePack);
  els.clearButton.addEventListener("click", clearHand);
  els.clearTableButton.addEventListener("click", clearTable);
  els.addMeldButton.addEventListener("click", addDraftMeld);
  els.clearMeldDraftButton.addEventListener("click", () => {
    state.meldDraft = [];
    renderMeldDraft();
  });

  [els.allowChicken, els.allowSevenPairs, els.allowThirteen, els.quadAsPairs, els.selfDrawAddsFan, els.concealedAddsFan, els.minFan].forEach((control) => {
    control.addEventListener("change", () => {
      state.rules = readRules();
      state.activeRulePackId = "manual";
      persistUiPreferences();
      resetSimulationForRuleChange();
      renderRulePackControls();
      if (state.lastAnalysis) calculate();
    });
  });
}

function initializePwa() {
  state.pwaSupport = getPwaSupportStatus({ navigatorLike: navigator, locationLike: window.location });
  window.addEventListener("online", renderPwaDataCenter);
  window.addEventListener("offline", renderPwaDataCenter);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.pwaInstallPrompt = event;
    renderPwaDataCenter();
  });
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      refreshPwaCacheStatus();
      renderPwaDataCenter();
    });
  }
  registerTingJingServiceWorker({ navigatorLike: navigator, locationLike: window.location, scriptUrl: "./sw.js" })
    .then((result) => {
      state.pwaSupport = result.support;
      state.pwaRegistration = result.registration;
      if (result.registration) {
        result.registration.addEventListener?.("updatefound", () => {
          setDataCenterStatus("发现离线应用更新，刷新页面后生效。", "warn");
          renderPwaDataCenter();
        });
      }
      if (!result.ok && result.errors.length) setDataCenterStatus(result.errors.join(" "), "warn");
      return refreshPwaCacheStatus();
    })
    .then(renderPwaDataCenter)
    .catch((error) => {
      setDataCenterStatus(`PWA 初始化失败：${error.message}`, "bad");
      renderPwaDataCenter();
    });
}

async function refreshPwaCacheStatus() {
  const message = await sendServiceWorkerMessage({
    navigatorLike: navigator,
    message: { type: "GET_CACHE_STATUS" },
    timeoutMs: 1500,
  });
  if (message.ok) state.pwaCacheStatus = message.response;
  return message;
}

async function promptPwaInstall() {
  if (!state.pwaInstallPrompt) {
    setDataCenterStatus("当前浏览器尚未提供安装提示，可使用浏览器菜单中的安装应用。", "neutral");
    return;
  }
  try {
    await state.pwaInstallPrompt.prompt();
    const choice = await state.pwaInstallPrompt.userChoice;
    setDataCenterStatus(choice?.outcome === "accepted" ? "安装提示已接受。" : "安装提示已关闭。", "neutral");
    state.pwaInstallPrompt = null;
    renderPwaDataCenter();
  } catch (error) {
    setDataCenterStatus(`安装提示失败：${error.message}`, "bad");
  }
}

async function clearOfflineCache() {
  const result = await sendServiceWorkerMessage({
    navigatorLike: navigator,
    message: { type: "CLEAR_TINGJING_CACHES" },
    timeoutMs: 2500,
  });
  if (!result.ok && window.caches) {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("tingjing-")).map((name) => caches.delete(name)));
    state.pwaCacheStatus = { ok: true, cacheNames: [], fallback: "window.caches" };
    setDataCenterStatus("离线缓存已清理，本地数据未删除。", "good");
  } else if (result.ok) {
    state.pwaCacheStatus = result.response;
    setDataCenterStatus("离线缓存已清理，本地数据未删除。", "good");
  } else {
    setDataCenterStatus(result.error || "离线缓存清理失败。", "bad");
  }
  renderPwaDataCenter();
}

function exportAllLocalDataFromUi() {
  els.dataCenterJsonText.value = exportAllLocalData();
  setDataCenterStatus("已导出全部本地数据备份。", "good");
  renderPwaDataCenter();
}

function importAllLocalDataFromUi() {
  const result = importAllLocalData(els.dataCenterJsonText.value);
  reloadLocalCollections();
  setDataCenterStatus(
    result.ok
      ? `导入完成，跳过 ${result.skipped} 项。${result.errors.join(" ")}`
      : result.errors.join(" "),
    result.ok ? "good" : "bad",
  );
  renderAfterDataCenterChange();
}

function clearSelectedLocalDataDomain() {
  const domain = els.clearDataDomainSelect?.value;
  if (!domain) return;
  if (!confirm(`确认清理${DATA_DOMAIN_LABELS[domain] ?? domain}？此操作只影响本机浏览器。`)) return;
  const result = clearLocalDataDomain(domain);
  reloadLocalCollections();
  setDataCenterStatus(result.ok ? `已清理${DATA_DOMAIN_LABELS[domain] ?? domain}。` : result.error, result.ok ? "good" : "bad");
  renderAfterDataCenterChange();
}

function clearAllLocalDataFromUi() {
  if (!confirm("确认清理全部本地用户数据？离线缓存不会被删除，复盘、训练题、规则包、模板和牌局时间线会清空。")) return;
  const result = clearAllLocalUserData();
  reloadLocalCollections();
  state.activeQuestion = null;
  state.activeSession = null;
  ensureActiveSession();
  setDataCenterStatus(result.ok ? "全部本地用户数据已清理。离线缓存未删除。" : result.errors.join(" "), result.ok ? "good" : "bad");
  renderAfterDataCenterChange();
}

function reloadLocalCollections() {
  const preferences = loadUiPreferences();
  state.reviews = loadReviewSnapshots();
  state.trainingQuestions = loadTrainingQuestions();
  state.sessions = loadSessions();
  state.customRulePacks = loadCustomRulePacks();
  state.visionTemplates = loadVisionTemplates();
  state.uiMode = normalizeUiMode(preferences.uiMode);
  state.collapsedSections = new Set(
    preferences.collapsedSections.length ? preferences.collapsedSections : getCollapsedSectionsForMode(state.uiMode),
  );
  if (preferences.lastSelectedRulePackId) state.activeRulePackId = preferences.lastSelectedRulePackId;
}

function renderAfterDataCenterChange() {
  renderReviewTraining();
  renderRulePackControls();
  renderVisionTemplateSummary();
  renderSessionPanel();
  renderPwaDataCenter();
  renderProductMode();
}

function readRules() {
  return mergeRuleConfig({
    allowChickenHand: els.allowChicken.checked,
    allowSevenPairs: els.allowSevenPairs.checked,
    allowThirteenOrphans: els.allowThirteen.checked,
    sevenPairsAllowsQuadAsTwoPairs: els.quadAsPairs.checked,
    selfDrawAddsFan: els.selfDrawAddsFan.checked,
    concealedAddsFan: els.concealedAddsFan.checked,
    minFan: Number(els.minFan.value),
  });
}

function writeRules(rules, rulePackId = state.activeRulePackId) {
  const next = mergeRuleConfig(rules);
  els.allowChicken.checked = next.allowChickenHand;
  els.allowSevenPairs.checked = next.allowSevenPairs;
  els.allowThirteen.checked = next.allowThirteenOrphans;
  els.quadAsPairs.checked = next.sevenPairsAllowsQuadAsTwoPairs;
  els.selfDrawAddsFan.checked = next.selfDrawAddsFan;
  els.concealedAddsFan.checked = next.concealedAddsFan;
  els.minFan.value = String(next.minFan);
  state.rules = next;
  state.activeRulePackId = rulePackId;
  persistUiPreferences();
  renderRulePackControls();
}

function setUiMode(mode) {
  state.uiMode = normalizeUiMode(mode);
  state.collapsedSections = new Set(getCollapsedSectionsForMode(state.uiMode));
  persistUiPreferences();
  renderProductMode();
}

function persistUiPreferences() {
  saveUiPreferences({
    uiMode: state.uiMode,
    lastSelectedRulePackId: state.activeRulePackId,
    collapsedSections: [...state.collapsedSections],
  });
}

function renderProductMode() {
  const config = getProductModeConfig(state.uiMode);
  document.body.dataset.uiMode = config.id;
  els.uiModeBeginner.classList.toggle("active", config.id === PRODUCT_UI_MODES.BEGINNER);
  els.uiModeExpert.classList.toggle("active", config.id === PRODUCT_UI_MODES.EXPERT);
  els.uiModeBeginner.setAttribute("aria-pressed", String(config.id === PRODUCT_UI_MODES.BEGINNER));
  els.uiModeExpert.setAttribute("aria-pressed", String(config.id === PRODUCT_UI_MODES.EXPERT));

  document.querySelectorAll("[data-product-section]").forEach((section) => {
    const sectionId = section.dataset.productSection;
    ensureSectionToggle(section, sectionId);
    const collapsed = state.collapsedSections.has(sectionId);
    section.classList.toggle("is-collapsed", collapsed);
    const button = section.querySelector("[data-section-toggle]");
    if (button) {
      button.textContent = collapsed ? "展开" : "收起";
      button.setAttribute("aria-expanded", String(!collapsed));
    }
  });

  renderWorkflowGuide();
}

function ensureSectionToggle(section, sectionId) {
  const head = section.querySelector(".panel-head");
  if (!head || head.querySelector("[data-section-toggle]")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-action section-toggle";
  button.dataset.sectionToggle = sectionId;
  button.addEventListener("click", () => {
    if (state.collapsedSections.has(sectionId)) {
      state.collapsedSections.delete(sectionId);
    } else {
      state.collapsedSections.add(sectionId);
    }
    persistUiPreferences();
    renderProductMode();
  });
  head.append(button);
}

function renderWorkflowGuide() {
  const waitAnalysis =
    state.lastAnalysis?.current?.waitAnalysis ??
    state.lastAnalysis?.routes?.[STRATEGY_MODES.BALANCED]?.candidate?.waitAnalysis ??
    null;
  const guide = getGuideStep({
    handCounts: state.handCounts,
    readyTileCount: getReadyHandTiles(),
    winningTileCount: getMaxHandTiles(),
    hasAnalysis: Boolean(state.lastAnalysis?.ok),
    hasRecommendation: Boolean(state.lastAnalysis?.candidates?.length),
    hasLegalWaits: (waitAnalysis?.legalWaitCount ?? 0) > 0,
    simulationStatus: els.simulationDiagnostics?.dataset.status ?? "idle",
    ruleChanged: state.ruleChangedSinceCalculate,
  });
  els.workflowGuide.className = `workflow-guide ${guide.tone}`;
  els.workflowGuide.dataset.guideStep = guide.id;
  els.workflowGuide.innerHTML = `
    <strong>${escapeHtml(guide.title)}</strong>
    <span>${escapeHtml(guide.message)}</span>
    <small>${escapeHtml(guide.actionLabel)}</small>
  `;
}

function renderExampleControls() {
  const currentId = els.exampleScenarioSelect.value || state.examples[0]?.id;
  els.exampleScenarioSelect.innerHTML = state.examples
    .map((scenario) => `<option value="${escapeHtml(scenario.id)}">${escapeHtml(scenario.label)}</option>`)
    .join("");
  const selected = getExampleScenarioById(currentId) ?? state.examples[0];
  if (selected) {
    els.exampleScenarioSelect.value = selected.id;
    els.exampleScenarioDescription.textContent = selected.description;
  }
}

function loadSelectedExampleScenario() {
  const selected = getExampleScenarioById(els.exampleScenarioSelect.value);
  if (!selected) return;
  const scenario = materializeExampleScenario(selected);
  const pack = getRulePackById(scenario.rulePackId, state.customRulePacks);
  if (pack) writeRules(createRuleConfigFromPack(pack), pack.id);
  state.handCounts = scenario.concealedCounts;
  state.tableState = scenario.tableState;
  state.inputTarget = "hand";
  els.inputTarget.value = "hand";
  if (scenario.selectedMode) {
    els.userModeSelect.value = scenario.selectedMode;
    els.simulationPolicy.value = scenario.selectedMode;
  }
  state.meldDraft = [];
  state.lastAnalysis = null;
  state.lastComparison = null;
  resetSimulationForRuleChange();
  state.ruleChangedSinceCalculate = false;
  renderAllInputs();
  calculate({ source: "example" });
  setRulePackStatus(`已加载示例：${selected.label}`, "good");
  renderProductMode();
}

async function handleImageFileChange() {
  const file = els.imageFileInput.files?.[0];
  if (!file) return;

  if (state.imagePreviewUrl) URL.revokeObjectURL(state.imagePreviewUrl);
  state.imagePreviewUrl = "";
  state.imageInput = null;
  clearRecognitionPreview();
  renderImageInput();

  const basicMeta = {
    mimeType: file.type,
    sizeBytes: file.size,
    width: 1,
    height: 1,
  };
  const basicValidation = validateImageFileMeta(basicMeta);
  if (!basicValidation.isValid) {
    state.imageInput = createImageInputState({
      fileName: file.name,
      imageMeta: basicMeta,
      errors: basicValidation.errors,
      warnings: basicValidation.warnings,
    });
    renderImageInput();
    return;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const dimensions = await readImageDimensions(objectUrl);
    const meta = {
      width: dimensions.width,
      height: dimensions.height,
      mimeType: file.type,
      sizeBytes: file.size,
    };
    const validation = validateImageFileMeta(meta);
    state.imagePreviewUrl = objectUrl;
    state.imageInput = createImageInputState({
      fileName: file.name,
      imageMeta: meta,
      errors: validation.errors,
      warnings: validation.warnings,
    });
    renderImageInput();
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    state.imageInput = createImageInputState({
      fileName: file.name,
      imageMeta: basicMeta,
      errors: [`图片读取失败：${error.message || String(error)}`],
    });
    renderImageInput();
  }
}

function readImageDimensions(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("浏览器无法解码该图片。"));
    image.src = src;
  });
}

async function openCamera() {
  const support = getCameraSupportStatus(navigator, location);
  if (!support.canUseGetUserMedia) {
    state.cameraSession = markCaptureFailed(state.cameraSession, support.errors.join(" ") || "当前浏览器不支持摄像头。", support.warnings);
    renderCameraCapture();
    return;
  }

  stopCameraStreamOnly();
  state.cameraSession = startCaptureRequest(state.cameraSession);
  renderCameraCapture();

  try {
    const constraints = createCameraConstraints({ facingMode: state.cameraSession.facingMode });
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    state.cameraStream = stream;
    if (els.cameraVideo) {
      els.cameraVideo.srcObject = stream;
      const playPromise = els.cameraVideo.play?.();
      if (playPromise?.catch) playPromise.catch(() => {});
    }
    state.cameraSession = startCaptureSession(state.cameraSession, { stream, warnings: support.warnings });
  } catch (error) {
    const normalized = normalizeCameraError(error);
    state.cameraSession = markCaptureFailed(state.cameraSession, normalized.message, support.warnings);
  }
  renderCameraCapture();
}

async function switchCamera() {
  state.cameraSession = toggleFacingMode(state.cameraSession);
  if (state.cameraSession.status === "previewing" || state.cameraSession.status === "requesting") {
    await openCamera();
  } else {
    renderCameraCapture();
  }
}

async function captureCameraPhoto() {
  const hook = globalThis.__TINGJING_CAMERA_TEST_CAPTURE_FRAME;
  const result = typeof hook === "function"
    ? await hook()
    : await captureVideoFrameToBlob({
        videoElement: els.cameraVideo,
        canvas: document.createElement("canvas"),
      });
  if (result.errors?.length) {
    state.cameraSession = markCaptureFailed(state.cameraSession, result.errors.join(" "), result.warnings ?? []);
    renderCameraCapture();
    return;
  }

  if (state.cameraCapturedUrl && state.cameraCapturedUrl !== result.objectUrl) URL.revokeObjectURL(state.cameraCapturedUrl);
  state.cameraCapturedUrl = result.objectUrl;
  stopCameraStreamOnly();
  state.cameraSession = markFrameCaptured(state.cameraSession, {
    capturedImage: {
      objectUrl: result.objectUrl,
      imageMeta: result.imageMeta,
    },
    warnings: result.warnings ?? [],
  });
  renderCameraCapture();
}

function useCameraPhoto() {
  const captured = state.cameraSession.capturedImage;
  if (!captured?.objectUrl || !captured?.imageMeta) {
    state.cameraSession = markCaptureFailed(state.cameraSession, "请先拍照，再使用照片。");
    renderCameraCapture();
    return;
  }
  if (state.imagePreviewUrl && state.imagePreviewUrl !== captured.objectUrl) URL.revokeObjectURL(state.imagePreviewUrl);
  state.imagePreviewUrl = captured.objectUrl;
  state.cameraCapturedUrl = "";
  state.imageInput = createImageInputFromCapturedFrame({
    objectUrl: captured.objectUrl,
    imageMeta: captured.imageMeta,
  });
  state.cameraSession = markFrameCaptured(state.cameraSession, {
    capturedImage: captured,
    imageInputId: state.imageInput.id,
    warnings: state.imageInput.warnings,
  });
  clearRecognitionPreview();
  resetSimulationForInputChange("摄像头照片已载入图片录牌，旧模拟结果已清空。");
  renderImageInput();
  renderCameraCapture();
  setImageInputStatus("已使用摄像头照片", "good");
}

async function retakeCameraPhoto() {
  if (state.cameraCapturedUrl) URL.revokeObjectURL(state.cameraCapturedUrl);
  state.cameraCapturedUrl = "";
  state.cameraSession = resetCaptureSession(state.cameraSession);
  await openCamera();
}

function stopCamera() {
  stopCameraStreamOnly();
  if (state.cameraCapturedUrl) URL.revokeObjectURL(state.cameraCapturedUrl);
  state.cameraCapturedUrl = "";
  state.cameraSession = resetCaptureSession(state.cameraSession);
  renderCameraCapture();
}

function stopCameraStreamOnly() {
  if (state.cameraStream) {
    state.cameraSession = stopCaptureSession(state.cameraSession, state.cameraStream);
    state.cameraStream = null;
  }
  if (els.cameraVideo) els.cameraVideo.srcObject = null;
}

function renderCameraCapture() {
  if (!els.cameraSupportStatus) return;
  const support = getCameraSupportStatus(navigator, location);
  const session = state.cameraSession;
  const statusTone = session.status === "failed" || support.errors.length ? "bad" : session.status === "captured" ? "good" : "neutral";
  setPill(els.cameraSupportStatus, support.canUseGetUserMedia ? "摄像头可用" : "摄像头不可用", support.canUseGetUserMedia ? "good" : "bad");
  setPill(els.cameraStatus, cameraStatusText(session), statusTone);
  if (els.cameraStatus) {
    els.cameraStatus.dataset.status = session.status;
    els.cameraStatus.dataset.error = session.error || "";
  }
  if (els.cameraFacingMode) els.cameraFacingMode.textContent = session.facingMode === "environment" ? "后置优先" : "前置优先";

  if (els.cameraCapturedPreview) {
    if (session.capturedImage?.objectUrl) {
      els.cameraCapturedPreview.src = session.capturedImage.objectUrl;
      els.cameraCapturedPreview.hidden = false;
    } else {
      els.cameraCapturedPreview.hidden = true;
      els.cameraCapturedPreview.removeAttribute("src");
    }
  }
  if (els.cameraVideo) els.cameraVideo.hidden = session.status !== "previewing";

  if (els.cameraMeta) {
    const meta = session.capturedImage?.imageMeta;
    const details = [
      `状态：${session.status}`,
      `画面：${session.streamActive ? "预览中" : "未打开"}`,
      meta ? `照片：${meta.width}×${meta.height} · ${meta.mimeType} · ${formatBytes(meta.sizeBytes)}` : "",
      session.error,
      ...support.errors,
      ...support.warnings,
      ...session.warnings,
    ].filter(Boolean);
    els.cameraMeta.textContent = details.join(" ");
  }

  const isPreviewing = session.status === "previewing";
  const isRequesting = session.status === "requesting";
  const hasCapture = Boolean(session.capturedImage?.objectUrl);
  if (els.openCameraButton) els.openCameraButton.disabled = isRequesting;
  if (els.switchCameraButton) els.switchCameraButton.disabled = isRequesting;
  if (els.capturePhotoButton) els.capturePhotoButton.disabled = !isPreviewing;
  if (els.useCameraPhotoButton) els.useCameraPhotoButton.disabled = !hasCapture;
  if (els.retakePhotoButton) els.retakePhotoButton.disabled = isRequesting;
  if (els.stopCameraButton) els.stopCameraButton.disabled = !isPreviewing && !hasCapture;
}

function cameraStatusText(session) {
  return {
    idle: "等待开启",
    requesting: "请求权限中",
    previewing: "预览中",
    captured: "已拍照",
    failed: "摄像头错误",
  }[session.status] ?? "未知状态";
}

function clearRecognitionPreview() {
  state.recognitionResults = [];
}

function getRecognitionForSlot(slotId) {
  return state.recognitionResults.find((result) => result.slotId === slotId) ?? null;
}

async function createFingerprintForSlot(slot) {
  if (!els.imagePreview || els.imagePreview.hidden || !(els.imagePreview.naturalWidth || els.imagePreview.width)) {
    return { ok: false, error: "图片尚未完成预览加载。" };
  }
  try {
    const result = createFingerprintFromSlot({
      imageElement: els.imagePreview,
      slot,
    });
    if (result.errors?.length) return { ok: false, error: result.errors.join(" "), warnings: result.warnings ?? [] };
    return { ok: true, fingerprint: result.fingerprint, warnings: result.warnings ?? [] };
  } catch (error) {
    return { ok: false, error: `无法读取该牌槽图像：${error.message || String(error)}` };
  }
}

async function addImageSlotTemplate(slotId) {
  const slot = state.imageInput?.slots?.find((item) => item.id === slotId);
  if (!slot) {
    setVisionTemplateStatus("找不到该牌槽。", "bad");
    return;
  }
  if (!slot.tile) {
    setVisionTemplateStatus("请先校正牌面，再加入模板库。", "bad");
    return;
  }
  const fingerprintResult = await createFingerprintForSlot(slot);
  if (!fingerprintResult.ok) {
    setVisionTemplateStatus(fingerprintResult.error || "模板创建失败。", "bad");
    return;
  }
  const template = createTemplateFromCorrectedSlot({
    imageInput: state.imageInput,
    slot,
    fingerprint: fingerprintResult.fingerprint,
  });
  const saved = saveVisionTemplate(template);
  state.visionTemplates = saved.templates ?? loadVisionTemplates();
  renderVisionTemplateSummary();
  setVisionTemplateStatus(
    saved.ok ? `已学习 ${slot.tile} 模板。` : saved.error || "模板保存失败。",
    saved.ok ? "good" : "bad",
  );
}

async function addAllCorrectedSlotsToTemplates() {
  const correctedSlots = (state.imageInput?.slots ?? []).filter((slot) => slot.tile);
  if (!correctedSlots.length) {
    setVisionTemplateStatus("没有已校正的牌槽可加入模板库。", "bad");
    return;
  }
  let added = 0;
  const errors = [];
  for (const slot of correctedSlots) {
    const fingerprintResult = await createFingerprintForSlot(slot);
    if (!fingerprintResult.ok) {
      errors.push(`#${slot.id}: ${fingerprintResult.error || "读取失败"}`);
      continue;
    }
    const template = createTemplateFromCorrectedSlot({
      imageInput: state.imageInput,
      slot,
      fingerprint: fingerprintResult.fingerprint,
    });
    const saved = saveVisionTemplate(template);
    state.visionTemplates = saved.templates ?? loadVisionTemplates();
    if (saved.ok) added += 1;
    else errors.push(saved.error || `${slot.tile} 模板保存失败`);
  }
  renderVisionTemplateSummary();
  setVisionTemplateStatus(
    errors.length ? `已学习 ${added} 个模板，${errors.length} 个失败：${errors.slice(0, 2).join(" ")}` : `已学习 ${added} 个模板。`,
    errors.length ? "warn" : "good",
  );
}

async function recognizeImageSlotsFromUi() {
  const slots = state.imageInput?.slots ?? [];
  if (!slots.length) {
    setVisionTemplateStatus("请先生成牌槽。", "bad");
    return;
  }
  if (!state.visionTemplates.length) {
    setVisionTemplateStatus("当前没有本地模板，请先手动校正几张牌并加入模板库。", "warn");
    return;
  }

  const fingerprintsBySlotId = {};
  const errors = [];
  for (const slot of slots) {
    const fingerprintResult = await createFingerprintForSlot(slot);
    if (!fingerprintResult.ok) errors.push(`#${slot.id}: ${fingerprintResult.error || "读取失败"}`);
    else fingerprintsBySlotId[slot.id] = fingerprintResult.fingerprint;
  }

  const recognition = classifySlots({
    slots,
    fingerprintsBySlotId,
    templates: state.visionTemplates,
  });
  state.recognitionResults = recognition.results;
  renderImageInput();
  setVisionTemplateStatus(
    errors.length
      ? `识别完成，但 ${errors.length} 个槽位读取失败。`
      : `识别完成：高置信度 ${recognition.results.filter((item) => item.confidenceLevel === "high").length} 个。`,
    errors.length ? "warn" : "good",
  );
}

function applyHighConfidenceRecognition() {
  const slots = state.imageInput?.slots ?? [];
  if (!slots.length || !state.recognitionResults.length) {
    setVisionTemplateStatus("请先识别当前牌槽。", "bad");
    return;
  }
  const result = applyRecognitionResultsToSlots({
    slots,
    recognitionResults: state.recognitionResults,
    mode: "highOnly",
  });
  if (result.errors.length) {
    renderImageInputMessages(result.errors, [], "bad");
    setVisionTemplateStatus("高置信度结果未应用。", "bad");
    return;
  }
  state.imageInput = createImageInputState({ ...state.imageInput, slots: result.slots });
  renderImageInput();
  setVisionTemplateStatus(`已应用 ${result.appliedCount} 个高置信度结果。`, result.appliedCount ? "good" : "warn");
}

function clearVisionTemplateLibrary() {
  const result = clearVisionTemplates();
  state.visionTemplates = [];
  clearRecognitionPreview();
  renderImageInput();
  setVisionTemplateStatus(result.ok ? "本地模板库已清空。" : result.error || "模板库清空失败。", result.ok ? "good" : "bad");
}

function exportVisionTemplateLibrary() {
  const json = exportVisionTemplates();
  if (els.visionTemplateJson) els.visionTemplateJson.value = json;
  setVisionTemplateStatus("模板库 JSON 已导出到文本框。", "good");
}

function importVisionTemplateLibrary() {
  const json = els.visionTemplateJson?.value ?? "";
  const result = importVisionTemplates(json);
  state.visionTemplates = loadVisionTemplates();
  renderVisionTemplateSummary();
  setVisionTemplateStatus(
    result.ok
      ? `导入 ${result.imported} 个模板，跳过 ${result.skipped} 个。`
      : `导入失败：${result.errors.join(" ")}`,
    result.ok ? (result.errors.length ? "warn" : "good") : "bad",
  );
}

function generateImageSlotsFromUi() {
  const meta = state.imageInput?.imageMeta;
  if (!meta?.width || !meta?.height) {
    setImageInputStatus("请先上传图片。", "bad");
    return;
  }
  const count = Number(els.imageSlotCount.value);
  const margin = Math.max(10, Math.round(meta.width * 0.05));
  const gap = Math.max(3, Math.round(meta.width * 0.006));
  const availableWidth = Math.max(80, meta.width - margin * 2);
  const tileWidth = Math.max(22, Math.floor((availableWidth - gap * (count - 1)) / count));
  const tileHeight = Math.max(32, Math.min(Math.round(tileWidth * 1.45), Math.round(meta.height * 0.42)));
  const startY = Math.max(0, Math.min(Math.round(meta.height * 0.58), meta.height - tileHeight - margin));
  const result = generateLinearTileSlots({
    imageWidth: meta.width,
    imageHeight: meta.height,
    count,
    startX: margin,
    startY,
    tileWidth,
    tileHeight,
    gap,
    target: els.imageSlotTarget.value,
  });
  state.imageInput = createImageInputState({
    ...state.imageInput,
    slots: result.slots,
    errors: result.errors,
    warnings: result.warnings,
  });
  clearRecognitionPreview();
  renderImageInput();
}

function applyImageInputFromUi() {
  if (!state.imageInput) {
    setImageInputStatus("请先上传图片并校正牌槽。", "bad");
    return;
  }
  const result = applyImageInputToGameState({
    imageInput: state.imageInput,
    currentState: {
      concealedHand: state.handCounts,
      selfMelds: getSelfMelds(),
      tableState: state.tableState,
    },
    mode: els.imageApplyMode.value,
  });
  if (result.errors.length) {
    renderImageInputMessages(result.errors, result.warnings, "bad");
    setImageInputStatus("图片标注未应用", "bad");
    return;
  }

  state.handCounts = result.nextState.concealedHand;
  state.tableState = result.nextState.tableState;
  state.lastAnalysis = null;
  state.lastComparison = null;
  resetSimulationForInputChange("图片录入已应用，旧模拟结果已清空。");
  renderAllInputs();
  renderImageInputMessages([], result.warnings, result.warnings.length ? "warn" : "good");
  setImageInputStatus(`已应用 ${Object.values(result.appliedCounts).reduce((sum, count) => sum + count, 0)} 张`, "good");
  calculate({ source: "imageInput" });
}

function clearImageInput() {
  if (state.imagePreviewUrl) URL.revokeObjectURL(state.imagePreviewUrl);
  state.imagePreviewUrl = "";
  state.imageInput = null;
  clearRecognitionPreview();
  els.imageFileInput.value = "";
  renderImageInput();
}

function renderImageInput() {
  const imageInput = state.imageInput;
  const meta = imageInput?.imageMeta;
  const messages = [...(imageInput?.errors ?? []), ...(imageInput?.warnings ?? [])];

  if (!imageInput) {
    setImageInputStatus("等待图片", "neutral");
    els.imagePreview.hidden = true;
    els.imagePreview.removeAttribute("src");
    els.imagePreviewFrame.classList.add("empty");
    els.imageMeta.className = "image-meta empty";
    els.imageMeta.textContent = "支持 PNG / JPEG / WebP，单张不超过 8MB。";
    els.imageSlotList.className = "image-slot-list empty";
    els.imageSlotList.textContent = "暂无牌槽。";
    renderImageInputMessages([], [], "neutral");
    renderVisionTemplateSummary();
    return;
  }

  if (state.imagePreviewUrl) {
    if (els.imagePreview.src !== state.imagePreviewUrl) els.imagePreview.src = state.imagePreviewUrl;
    els.imagePreview.hidden = false;
    els.imagePreviewFrame.classList.remove("empty");
  } else {
    els.imagePreview.hidden = true;
    els.imagePreviewFrame.classList.add("empty");
  }

  els.imageMeta.className = "image-meta";
  els.imageMeta.textContent = `${imageInput.fileName || "未命名图片"} · ${meta?.width ?? 0}×${meta?.height ?? 0} · ${meta?.mimeType ?? "unknown"} · ${formatBytes(meta?.sizeBytes ?? 0)}`;
  setImageInputStatus(imageInput.errors?.length ? "图片不可用" : imageInput.slots?.length ? `${imageInput.slots.length} 个槽位` : "图片已载入", imageInput.errors?.length ? "bad" : "good");
  renderImageInputMessages(imageInput.errors ?? [], imageInput.warnings ?? [], imageInput.errors?.length ? "bad" : messages.length ? "warn" : "neutral");
  renderImageSlots();
  renderVisionTemplateSummary();
}

function renderImageSlots() {
  const slots = state.imageInput?.slots ?? [];
  if (!slots.length) {
    els.imageSlotList.className = "image-slot-list empty";
    els.imageSlotList.textContent = "暂无牌槽。";
    return;
  }

  els.imageSlotList.className = "image-slot-list";
  els.imageSlotList.innerHTML = slots.map((slot, index) => renderImageSlotRow(slot, index)).join("");
  els.imageSlotList.querySelectorAll("[data-image-slot-tile]").forEach((select) => {
    select.addEventListener("change", () => {
      const result = select.value
        ? setSlotTile(state.imageInput.slots, select.dataset.imageSlotTile, select.value)
        : clearSlotTile(state.imageInput.slots, select.dataset.imageSlotTile);
      state.imageInput = createImageInputState({ ...state.imageInput, slots: result.slots, errors: result.errors });
      clearRecognitionPreview();
      renderImageInput();
    });
  });
  els.imageSlotList.querySelectorAll("[data-image-slot-target]").forEach((select) => {
    select.addEventListener("change", () => {
      state.imageInput = createImageInputState({
        ...state.imageInput,
        slots: state.imageInput.slots.map((slot) =>
          slot.id === select.dataset.imageSlotTarget ? { ...slot, target: select.value } : slot,
        ),
      });
      clearRecognitionPreview();
      renderImageInput();
    });
  });
  els.imageSlotList.querySelectorAll("[data-clear-image-slot]").forEach((button) => {
    button.addEventListener("click", () => {
      const result = clearSlotTile(state.imageInput.slots, button.dataset.clearImageSlot);
      state.imageInput = createImageInputState({ ...state.imageInput, slots: result.slots, errors: result.errors });
      clearRecognitionPreview();
      renderImageInput();
    });
  });
  els.imageSlotList.querySelectorAll("[data-delete-image-slot]").forEach((button) => {
    button.addEventListener("click", () => {
      const result = removeSlot(state.imageInput.slots, button.dataset.deleteImageSlot);
      state.imageInput = createImageInputState({ ...state.imageInput, slots: result.slots, errors: result.errors });
      clearRecognitionPreview();
      renderImageInput();
    });
  });
  els.imageSlotList.querySelectorAll("[data-add-template-slot]").forEach((button) => {
    button.addEventListener("click", () => addImageSlotTemplate(button.dataset.addTemplateSlot));
  });

  const validation = validateAnnotatedSlots(slots);
  if (!validation.isValid || validation.warnings.length) {
    renderImageInputMessages(validation.errors, validation.warnings, validation.isValid ? "warn" : "bad");
  }
}

function renderImageSlotRow(slot, index) {
  const recognition = getRecognitionForSlot(slot.id);
  const recognitionClass = recognition ? ` confidence-${recognition.confidenceLevel}` : "";
  const recognitionText = recognition
    ? `${recognition.bestTile || "未识别"} · ${Math.round((recognition.confidence ?? 0) * 100)}%${recognition.needsReview ? " · 待确认" : ""}`
    : "未识别";
  return `
    <div class="image-slot-row" data-slot-id="${escapeHtml(slot.id)}">
      <strong>#${index + 1}</strong>
      <select data-image-slot-tile="${escapeHtml(slot.id)}" aria-label="校正第 ${index + 1} 张牌">
        <option value="">未填写</option>
        ${TILE_TYPES.map(
          (tile) => `<option value="${tile.short}"${slot.tile === tile.short ? " selected" : ""}>${tile.label}</option>`,
        ).join("")}
      </select>
      <select class="expert-only" data-image-slot-target="${escapeHtml(slot.id)}" aria-label="第 ${index + 1} 张应用目标">
        ${renderImageTargetOptions(slot.target)}
      </select>
      <span class="recognition-chip${recognitionClass}" title="${escapeHtml(recognition?.explanation ?? "尚未识别")}">${escapeHtml(recognitionText)}</span>
      <small class="expert-only">${Math.round(slot.x)}, ${Math.round(slot.y)} · ${Math.round(slot.width)}×${Math.round(slot.height)}</small>
      <button class="text-action" type="button" data-add-template-slot="${escapeHtml(slot.id)}">加入模板</button>
      <button class="text-action" type="button" data-clear-image-slot="${escapeHtml(slot.id)}">清空</button>
      <button class="text-action expert-only" type="button" data-delete-image-slot="${escapeHtml(slot.id)}">删除</button>
    </div>
  `;
}

function renderImageTargetOptions(currentTarget = "concealedHand") {
  const options = [
    ["concealedHand", "我的暗手"],
    ["myDiscards", "我的弃牌"],
    ["leftDiscards", "上家弃牌"],
    ["oppositeDiscards", "对家弃牌"],
    ["rightDiscards", "下家弃牌"],
  ];
  return options
    .map(([value, label]) => `<option value="${value}"${currentTarget === value ? " selected" : ""}>${label}</option>`)
    .join("");
}

function renderImageInputMessages(errors = [], warnings = [], tone = "neutral") {
  const messages = [...errors, ...warnings];
  els.imageInputErrors.className = `table-errors ${messages.length ? tone : "empty"}`;
  els.imageInputErrors.textContent = messages.length
    ? messages.join(" ")
    : "上传图片后可生成 13 / 14 个横向牌槽。";
}

function setImageInputStatus(message, tone) {
  setPill(els.imageInputStatus, message, tone);
}

function renderVisionTemplateSummary() {
  if (!els.visionTemplateSummary) return;
  const stats = getVisionTemplateStats(state.visionTemplates);
  els.visionTemplateSummary.textContent = `本地模板：${stats.templateCount} 个，覆盖 ${stats.tileCoverageCount} 种牌。`;
  renderPwaDataCenter();
}

function setVisionTemplateStatus(message, tone = "neutral") {
  if (!els.visionTemplateStatus) return;
  els.visionTemplateStatus.className = `table-errors ${tone}`;
  els.visionTemplateStatus.textContent = message;
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

function renderRulePackControls() {
  if (!els.rulePackSelect) return;
  const packs = getAllRulePacks(state.customRulePacks);
  const currentPack = getRulePackById(state.activeRulePackId, state.customRulePacks);
  const isManual = !currentPack || state.activeRulePackId === "manual";
  els.rulePackSelect.innerHTML = [
    `<option value="manual"${isManual ? " selected" : ""}>当前手动配置</option>`,
    ...packs.map(
      (pack) =>
        `<option value="${escapeHtml(pack.id)}"${pack.id === state.activeRulePackId ? " selected" : ""}>${escapeHtml(pack.label)}</option>`,
    ),
  ].join("");

  const summaryRules = currentPack ? createRuleConfigFromPack(currentPack) : state.rules;
  const validation = currentPack ? validateRulePack(currentPack) : { warnings: ["当前配置尚未保存为规则包。"] };
  els.rulePackSummary.innerHTML = `
    <strong>${escapeHtml(currentPack?.label ?? "当前手动配置")}</strong>
    <span>${escapeHtml(currentPack?.description ?? "直接编辑下方规则开关后，可另存为自定义规则包。")}</span>
    <div class="review-chips">
      <span class="score-chip">最低 ${summaryRules.minFan} Fan</span>
      <span class="score-chip">${summaryRules.allowChickenHand ? "允许鸡糊" : "禁用鸡糊"}</span>
      <span class="score-chip">${summaryRules.allowSevenPairs ? "七对开" : "七对关"}</span>
      <span class="score-chip">${summaryRules.allowThirteenOrphans ? "十三幺开" : "十三幺关"}</span>
      <span class="score-chip">${summaryRules.selfDrawAddsFan ? "自摸加番" : "自摸不加番"}</span>
      <span class="score-chip">${summaryRules.concealedAddsFan ? "门清加番" : "门清不加番"}</span>
    </div>
    ${(validation.warnings ?? []).map((warning) => `<span class="hint">${escapeHtml(warning)}</span>`).join("")}
  `;
  els.deleteRulePackButton.disabled = !currentPack || currentPack.category !== "custom";
  renderPwaDataCenter();
}

function selectRulePack() {
  const id = els.rulePackSelect.value;
  if (id === "manual") {
    state.activeRulePackId = "manual";
    persistUiPreferences();
    setRulePackStatus("当前为手动配置。", "neutral");
    renderRulePackControls();
    return;
  }
  const pack = getRulePackById(id, state.customRulePacks);
  const validation = validateRulePack(pack);
  if (!pack || !validation.isValid) {
    setRulePackStatus(validation.errors.join(" ") || "规则包无效。", "bad");
    return;
  }
  writeRules(createRuleConfigFromPack(pack), pack.id);
  resetSimulationForRuleChange();
  state.lastAnalysis = null;
  renderEmptyResult();
  setRulePackStatus(`已切换到 ${pack.label}。`, "good");
  if (countTiles(state.handCounts) > 0) calculate();
}

function saveCurrentRulePack() {
  const label = els.customRuleLabel.value.trim();
  if (!label) {
    setRulePackStatus("请先填写自定义规则包名称。", "bad");
    return;
  }
  const pack = createCustomRulePack({
    basePackId: state.activeRulePackId && state.activeRulePackId !== "manual" ? state.activeRulePackId : DEFAULT_RULE_PACK_ID,
    label,
    description: els.customRuleDescription.value.trim(),
    overrides: state.rules,
  });
  const result = saveCustomRulePack(pack);
  if (!result.ok) {
    setRulePackStatus(result.error ?? "规则包保存失败。", "bad");
    return;
  }
  state.customRulePacks = loadCustomRulePacks();
  writeRules(pack.config, pack.id);
  els.customRuleLabel.value = "";
  els.customRuleDescription.value = "";
  setRulePackStatus("自定义规则包已保存。", "good");
}

function deleteSelectedRulePack() {
  const pack = getRulePackById(state.activeRulePackId, state.customRulePacks);
  if (!pack || pack.category !== "custom") {
    setRulePackStatus("只能删除自定义规则包。", "bad");
    return;
  }
  const result = deleteCustomRulePack(pack.id);
  if (!result.ok) {
    setRulePackStatus(result.error ?? "规则包删除失败。", "bad");
    return;
  }
  state.customRulePacks = loadCustomRulePacks();
  const defaultPack = getRulePackById(DEFAULT_RULE_PACK_ID);
  writeRules(createRuleConfigFromPack(defaultPack), defaultPack.id);
  resetSimulationForRuleChange();
  setRulePackStatus("自定义规则包已删除，已切回默认规则。", "neutral");
}

function readSimulationConfig() {
  const forceMode = (typeof window !== "undefined" && window.__TINGJING_FORCE_SIMULATION_MODE) || "auto";
  const cacheMode = (typeof window !== "undefined" && window.__TINGJING_SIMULATION_CACHE_MODE) || "auto";
  return {
    enabled: true,
    trials: Number(els.simulationTrials.value),
    maxSelfDraws: Number(els.simulationDraws.value),
    discardPolicy: els.simulationPolicy.value,
    seed: Number(els.simulationSeed.value),
    includeRiskAdjustment: true,
    includeFanEstimate: true,
    forceExecutionMode: forceMode,
    cacheMode: cacheMode,
  };
}

function getSelfMelds() {
  return state.tableState.melds ?? [];
}

function getMaxHandTiles() {
  return getWinningConcealedTileCount(getSelfMelds());
}

function getReadyHandTiles() {
  return getReadyConcealedTileCount(getSelfMelds());
}

function clearHand() {
  state.handCounts = createEmptyCounts();
  state.lastAnalysis = null;
  state.lastComparison = null;
  renderAllInputs();
  renderEmptyResult();
}

function clearTable() {
  state.tableState = createEmptyTableState();
  state.meldDraft = [];
  state.lastAnalysis = null;
  state.lastComparison = null;
  renderAllInputs();
  renderEmptyResult();
}

function renderAllInputs() {
  renderPalette();
  renderHand();
  renderTableState();
  renderMeldDraft();
}

function renderPalette() {
  const groups = [
    ["万", TILE_TYPES.filter((tile) => tile.suit === "wan")],
    ["筒", TILE_TYPES.filter((tile) => tile.suit === "tong")],
    ["索", TILE_TYPES.filter((tile) => tile.suit === "suo")],
    ["风", TILE_TYPES.filter((tile) => tile.suit === "wind")],
    ["箭", TILE_TYPES.filter((tile) => tile.suit === "dragon")],
  ];

  els.palette.innerHTML = groups
    .map(
      ([label, tiles]) => `
        <div class="tile-group">
          <div class="tile-group-label">${label}</div>
          <div class="tile-row">
            ${tiles.map(renderPaletteTile).join("")}
          </div>
        </div>
      `,
    )
    .join("");

  els.palette.querySelectorAll("[data-tile-id]").forEach((button) => {
    button.addEventListener("click", () => addTileToTarget(Number(button.dataset.tileId)));
  });
}

function renderPaletteTile(tile) {
  const handMode = state.inputTarget === "hand";
  const draftMode = state.inputTarget === "meldDraft";
  const disabled =
    (handMode && (state.handCounts[tile.id] >= 4 || countTiles(state.handCounts) >= getMaxHandTiles())) ||
    (draftMode && state.meldDraft.length >= 4);
  return `
    <button class="tile-button" type="button" data-tile-id="${tile.id}" data-suit="${tile.suit}" ${disabled ? "disabled" : ""} aria-label="选择 ${tile.label}">
      ${tile.label}
      ${state.handCounts[tile.id] ? `<span class="tile-count">${state.handCounts[tile.id]}</span>` : ""}
    </button>
  `;
}

function addTileToTarget(id) {
  if (state.inputTarget === "hand") {
    if (state.handCounts[id] >= 4 || countTiles(state.handCounts) >= getMaxHandTiles()) return;
    state.handCounts = addTile(state.handCounts, id);
  } else if (state.inputTarget === "meldDraft") {
    if (state.meldDraft.length >= 4) return;
    state.meldDraft.push(id);
  } else if (state.inputTarget === "myDiscards") {
    state.tableState.myDiscards.push(id);
  } else {
    const target = TABLE_TARGETS[state.inputTarget];
    const opponent = state.tableState.opponents.find((item) => item.id === target.opponentId);
    opponent.discards.push(id);
  }
  state.lastAnalysis = null;
  renderAllInputs();
  renderEmptyResult();
}

function renderHand() {
  const tileIds = expandCounts(state.handCounts);
  const validation = validateCurrentHand();
  els.handCount.textContent = validation.total;
  els.shantenValue.textContent = state.lastAnalysis?.current ? formatShanten(state.lastAnalysis.current.shanten) : "-";
  els.effectiveCount.textContent = state.lastAnalysis?.current ? state.lastAnalysis.current.effectiveDraws.remainingCount : "-";

  if (validation.total === 0) {
    setPill(els.validityPill, "等待录入", "neutral");
  } else if (validation.ok) {
    setPill(els.validityPill, validation.total === getReadyHandTiles() ? "可听牌计算" : "可胡牌计算", "good");
  } else {
    setPill(els.validityPill, validation.message, "warn");
  }

  els.handRack.classList.toggle("empty", tileIds.length === 0);
  els.handRack.innerHTML = tileIds.length ? tileIds.map(renderHandTile).join("") : "请选择暗手牌";
  els.handRack.querySelectorAll("[data-remove-tile]").forEach((button) => {
    button.addEventListener("click", () => {
      state.handCounts = removeTile(state.handCounts, Number(button.dataset.removeTile));
      state.lastAnalysis = null;
      renderAllInputs();
      renderEmptyResult();
    });
  });
}

function validateCurrentHand() {
  const total = countTiles(state.handCounts);
  const selfMelds = getSelfMelds();
  if (!selfMelds.length) {
    const validation = validateHand(state.handCounts);
    return {
      ok: validation.ok,
      total,
      message: total < 13 ? "未满 13 张" : "牌数不合法",
    };
  }

  const ready = getReadyHandTiles();
  const winning = getMaxHandTiles();
  const overFour = state.handCounts.find((count) => count > 4);
  return {
    ok: !overFour && (total === ready || total === winning),
    total,
    message: `副露后暗手应为 ${ready} 或 ${winning} 张`,
  };
}

function renderHandTile(id) {
  const tile = TILE_TYPES[id];
  return `
    <button class="hand-tile" type="button" data-remove-tile="${id}" data-suit="${tile.suit}" aria-label="移除 ${tile.label}">
      ${tile.label}
    </button>
  `;
}

function renderTableState() {
  renderDiscardRack("myDiscards", state.tableState.myDiscards);
  state.tableState.opponents.forEach((opponent) => {
    renderDiscardRack(`${opponent.id}Discards`, opponent.discards);
  });
  renderMeldRacks();
  renderConcealedState();

  const validation = validateTableState(state.handCounts, state.tableState);
  if (validation.isValid) {
    els.tableErrors.className = "table-errors empty";
    els.tableErrors.textContent = "桌面状态合法，已用于修正剩余进张、胡牌听口和弃牌危险度。";
  } else {
    els.tableErrors.className = "table-errors bad";
    els.tableErrors.textContent = validation.errors.join(" ");
  }
}

function renderDiscardRack(target, tiles) {
  const targetInfo = TABLE_TARGETS[target];
  const rack = els[targetInfo.rack];
  rack.classList.toggle("empty", tiles.length === 0);
  rack.innerHTML = tiles.length ? tiles.map((id, index) => renderTableTile(id, target, index)).join("") : "暂无";
  rack.querySelectorAll("[data-remove-table-tile]").forEach((button) => {
    button.addEventListener("click", () => removeTableTile(button.dataset.tableTarget, Number(button.dataset.tableIndex)));
  });
}

function renderTableTile(id, target, index) {
  const tile = TILE_TYPES[id];
  return `
    <button class="mini-tile" type="button" data-remove-table-tile="${id}" data-table-target="${target}" data-table-index="${index}" data-suit="${tile.suit}" aria-label="移除 ${tile.label}">
      ${tile.label}
    </button>
  `;
}

function removeTableTile(target, index) {
  if (target === "myDiscards") {
    state.tableState.myDiscards.splice(index, 1);
  } else {
    const targetInfo = TABLE_TARGETS[target];
    const opponent = state.tableState.opponents.find((item) => item.id === targetInfo.opponentId);
    opponent.discards.splice(index, 1);
  }
  state.lastAnalysis = null;
  renderAllInputs();
  renderEmptyResult();
}

function renderMeldDraft() {
  els.kongType.disabled = els.meldType.value !== "kong";
  els.meldDraftRack.classList.toggle("empty", state.meldDraft.length === 0);
  els.meldDraftRack.innerHTML = state.meldDraft.length
    ? state.meldDraft.map((id, index) => renderDraftTile(id, index)).join("")
    : "切到“副露暂存”后点击 3 或 4 张牌";
  els.meldDraftRack.querySelectorAll("[data-remove-draft-tile]").forEach((button) => {
    button.addEventListener("click", () => {
      state.meldDraft.splice(Number(button.dataset.draftIndex), 1);
      renderMeldDraft();
      renderPalette();
    });
  });
}

function renderDraftTile(id, index) {
  const tile = TILE_TYPES[id];
  return `
    <button class="mini-tile" type="button" data-remove-draft-tile="${id}" data-draft-index="${index}" data-suit="${tile.suit}" aria-label="移除暂存 ${tile.label}">
      ${tile.label}
    </button>
  `;
}

function addDraftMeld() {
  const owner = els.meldOwner.value;
  const type = els.meldType.value;
  const kongType = type === "kong" ? els.kongType.value : null;
  const meld = {
    owner,
    type,
    tiles: [...state.meldDraft],
    open: type === "kong" ? kongType !== "concealed" : true,
    kongType,
    fromPlayer: null,
  };
  const validation = validateMeld(meld);
  if (!validation.isValid) {
    els.tableErrors.className = "table-errors bad";
    els.tableErrors.textContent = validation.errors.join(" ");
    return;
  }

  if (owner === "self") {
    state.tableState.melds.push(meld);
  } else {
    const opponent = state.tableState.opponents.find((item) => item.id === owner);
    opponent.melds.push(meld);
  }
  state.meldDraft = [];
  state.lastAnalysis = null;
  renderAllInputs();
  renderEmptyResult();
}

function renderMeldRacks() {
  renderMeldRack("self", state.tableState.melds, els.selfMeldRack);
  state.tableState.opponents.forEach((opponent) => {
    renderMeldRack(opponent.id, opponent.melds, els[`${opponent.id}MeldRack`]);
  });
}

function renderMeldRack(owner, melds, rack) {
  rack.classList.toggle("empty", melds.length === 0);
  rack.innerHTML = melds.length ? melds.map((meld, index) => renderMeldCard(meld, owner, index)).join("") : "暂无";
  rack.querySelectorAll("[data-remove-meld]").forEach((button) => {
    button.addEventListener("click", () => removeMeld(button.dataset.meldOwner, Number(button.dataset.meldIndex)));
  });
}

function renderMeldCard(meld, owner, index) {
  return `
    <button class="meld-card" type="button" data-remove-meld data-meld-owner="${owner}" data-meld-index="${index}" aria-label="移除 ${OWNER_LABELS[owner]} ${formatMeld(meld)}">
      <span>${formatMeld(meld)}</span>
      <small>${meld.open ? "开门" : "暗杠"}</small>
    </button>
  `;
}

function removeMeld(owner, index) {
  if (owner === "self") {
    state.tableState.melds.splice(index, 1);
  } else {
    const opponent = state.tableState.opponents.find((item) => item.id === owner);
    opponent.melds.splice(index, 1);
  }
  state.lastAnalysis = null;
  renderAllInputs();
  renderEmptyResult();
}

function renderConcealedState() {
  const concealed = isConcealedHand({ melds: state.tableState.melds });
  setPill(els.concealedStatePill, concealed.isConcealed ? "门清" : "已开门", concealed.isConcealed ? "good" : "warn");
}

function calculate(options = {}) {
  state.rules = readRules();
  const analysis = analyzeStrategy(state.handCounts, {
    rules: state.rules,
    tableState: state.tableState,
  });
  state.lastAnalysis = analysis;
  state.ruleChangedSinceCalculate = false;
  renderHand();
  renderTableState();

  if (!analysis.ok) {
    renderErrors(analysis.errors);
    renderProductMode();
    return;
  }

  renderEffectiveDraws(analysis.current.effectiveDraws);
  renderEfficiency(analysis);
  renderWinLegality(analysis);
  renderFanSummary(analysis);
  renderRoutes(analysis);
  renderOpponentIntents(analysis);
  renderWaitDetail(analysis);
  renderCandidates(analysis);
  renderSimulationSummary(analysis);
  renderReviewTraining();

  if (analysis.validation.total === getReadyHandTiles()) {
    els.recommendTitle.textContent = `${formatShanten(analysis.current.shanten)}，等待摸牌`;
    els.recommendCopy.textContent = "当前暗手张数处于听牌分析状态，已按副露和全局可见牌修正剩余胡牌张数。";
    renderProductMode();
    return;
  }

  const balanced = analysis.routes[STRATEGY_MODES.BALANCED]?.candidate;
  if (balanced) {
    els.recommendTitle.textContent = `平衡建议打 ${balanced.discardLabel}`;
    els.recommendCopy.textContent = balanced.explanations[STRATEGY_MODES.BALANCED];
  }
  renderProductMode();
}

function applySimulationResult(simulation) {
  if (!state.lastAnalysis) return;
  const byDiscard = new Map(simulation.results.map((r) => [r.discard, r]));
  state.lastAnalysis.candidates.forEach((candidate) => {
    const result = byDiscard.get(candidate.discardId);
    if (!result) return;
    candidate.simulation = result;
    candidate.winRate = result.winRate;
    candidate.averageDrawsToWin = result.averageDrawsToWin;
    candidate.averageFanOnWin = result.averageFanOnWin;
    candidate.riskAdjustedValue = result.riskAdjustedValue;
    candidate.simulationRank = result.simulationRank;
  });

  const ruleBest = state.lastAnalysis.candidates[0]?.discardId ?? null;
  const simBest = simulation.bestByRiskAdjustedValue;
  const ruleLabel = ruleBest === null ? "无" : tileShort(ruleBest);
  const simLabel = simBest === null ? "无" : tileShort(simBest);

  state.lastAnalysis.simulation = {
    ...simulation,
    ruleRecommendation: ruleBest,
    simulationRecommendation: simBest,
    isSameRecommendation: ruleBest !== null && ruleBest === simBest,
    explanation:
      ruleBest === simBest
        ? `规则推荐与模拟推荐一致，均倾向打 ${simLabel}。`
        : `规则推荐偏向打 ${ruleLabel}；模拟结果按未来自摸抽样与风险修正后更倾向打 ${simLabel}。`,
  };
}

async function runSimulation() {
  if (state.simulationRunning) return;

  if (!state.lastAnalysis?.ok || !state.lastAnalysis.candidates.length) {
    calculate();
    if (!state.lastAnalysis?.ok || !state.lastAnalysis.candidates.length) {
      renderSimulationSummary(state.lastAnalysis);
      return;
    }
  }

  const config = readSimulationConfig();
  const requestId = "ui-" + Date.now().toString(36);

  state.simulationRunning = true;
  state.simulationRequestId = requestId;
  state.simulationAbortController = new AbortController();

  els.runSimulationButton.disabled = true;
  els.runSimulationButton.textContent = "模拟中...";
  els.cancelSimulationButton.style.display = "";
  els.cancelSimulationButton.disabled = false;
  els.simulationProgress.style.display = "";
  setProgressWidth(0);
  els.simulationProgressText.textContent = "0%";
  els.simulationProgressPercent.textContent = "";
  setPill(els.simulationStatusPill, "模拟中", "warn");
  updateDiagnostics({ status: "running", executionMode: "", completedTrials: 0, totalTrials: 0, percent: 0, durationMs: 0, trialsPerSecond: 0, error: "", fallbackReason: "", cacheHit: false, cacheMode: config.cacheMode || "auto", requestId });

  try {
    const result = await runSimulationAsync({
      concealedHand: state.handCounts,
      selfMelds: getSelfMelds(),
      tableState: state.tableState,
      ruleConfig: state.rules,
      candidates: state.lastAnalysis.candidates.map((c) => ({
        discardId: c.discardId,
        riskScore: c.riskScore,
        legalWaitCount: c.legalWaitCount,
      })),
      simulationConfig: config,
      useWorker: true,
      forceExecutionMode: config.forceExecutionMode,
      cacheMode: config.cacheMode,
      signal: state.simulationAbortController.signal,
      onProgress: (info) => {
        if (state.simulationRequestId !== requestId) return;
        setProgressWidth(info.percent);
        els.simulationProgressText.textContent = `${info.percent}%`;
        els.simulationProgressPercent.textContent =
          `${info.completedTrials} / ${info.totalTrials}` +
          (info.usedWorker ? " (Worker)" : " (主线程)");
        updateDiagnostics({
          status: "running",
          completedTrials: info.completedTrials,
          totalTrials: info.totalTrials,
          percent: info.percent,
          requestId,
        });
      },
    });

    if (state.simulationRequestId !== requestId) return;

    if (result.cancelled) {
      setPill(els.simulationStatusPill, "已取消", "warn");
      els.simulationSummary.className = "legality-card empty";
      els.simulationSummary.textContent = "模拟已取消。";
      updateDiagnostics({
        status: "cancelled",
        executionMode: result.executionMode || "",
        cacheHit: false,
        requestId,
      });
    } else if (result.ok && result.result) {
      applySimulationResult(result.result);
      renderCandidates(state.lastAnalysis);
      renderSimulationSummary(state.lastAnalysis);

      if (result.result.fromCache) {
        setPill(els.simulationStatusPill, `${config.trials} 次(缓存)`, "good");
      }

      const perfInfo = result.result.durationMs
        ? `\n耗时 ${(result.result.durationMs / 1000).toFixed(1)}s`
        : "";
      const modeLabel = result.executionMode === "cache" ? "缓存" : result.executionMode === "worker" ? "Worker" : "主线程";
      els.simulationMode.textContent = `执行方式：${modeLabel}${perfInfo}`;

      const durationMs = result.result.durationMs || result.durationMs || 0;
      const totalTrials = config.trials * (state.lastAnalysis.candidates.length || 1);
      const tps = durationMs > 0 ? Math.round(totalTrials / (durationMs / 1000)) : 0;
      updateDiagnostics({
        status: "completed",
        executionMode: result.executionMode,
        completedTrials: totalTrials,
        totalTrials,
        percent: 100,
        durationMs,
        trialsPerSecond: tps,
        fallbackReason: result.fallbackReason || "",
        cacheHit: result.cacheHit === true,
        cacheMode: config.cacheMode || "auto",
        requestId,
      });
    } else {
      setPill(els.simulationStatusPill, "模拟失败", "bad");
      els.simulationSummary.className = "legality-card";
      els.simulationSummary.innerHTML = `<strong>模拟失败</strong><p>${(result.errors || []).join(" ")}</p>`;
      updateDiagnostics({ status: "failed", error: (result.errors || []).join(" "), requestId });
    }
  } catch (err) {
    if (state.simulationRequestId !== requestId) return;
    setPill(els.simulationStatusPill, "模拟失败", "bad");
    els.simulationSummary.className = "legality-card";
    els.simulationSummary.innerHTML = `<strong>模拟异常</strong><p>${err.message || String(err)}</p>`;
    updateDiagnostics({ status: "failed", error: err.message || String(err), requestId });
  } finally {
    if (state.simulationRequestId === requestId) {
      state.simulationRunning = false;
      state.simulationAbortController = null;
      state.simulationRequestId = null;
      els.runSimulationButton.disabled = false;
      els.runSimulationButton.textContent = "运行模拟";
      els.cancelSimulationButton.style.display = "none";
      els.simulationProgress.style.display = "none";
      renderProductMode();
    }
  }
}

function cancelSimulation() {
  if (!state.simulationRunning) return;
  if (state.simulationAbortController) {
    state.simulationAbortController.abort();
  }
  cancelActiveSimulation();
}

function setProgressWidth(percent) {
  const bar = els.simulationProgressText.parentElement;
  if (bar) {
    bar.style.setProperty("--progress", `${percent}%`);
  }
}

function updateDiagnostics(fields) {
  if (!els.simulationDiagnostics) return;
  const el = els.simulationDiagnostics;
  if (fields.status !== undefined) el.dataset.status = fields.status;
  if (fields.executionMode !== undefined) el.dataset.executionMode = fields.executionMode;
  if (fields.completedTrials !== undefined) el.dataset.completedTrials = String(fields.completedTrials);
  if (fields.totalTrials !== undefined) el.dataset.totalTrials = String(fields.totalTrials);
  if (fields.percent !== undefined) el.dataset.percent = String(fields.percent);
  if (fields.durationMs !== undefined) el.dataset.durationMs = String(fields.durationMs);
  if (fields.trialsPerSecond !== undefined) el.dataset.trialsPerSecond = String(fields.trialsPerSecond);
  if (fields.error !== undefined) el.dataset.error = fields.error;
  if (fields.fallbackReason !== undefined) el.dataset.fallbackReason = fields.fallbackReason;
  if (fields.cacheHit !== undefined) el.dataset.cacheHit = String(fields.cacheHit);
  if (fields.cacheMode !== undefined) el.dataset.cacheMode = fields.cacheMode;
  if (fields.requestId !== undefined) el.dataset.requestId = fields.requestId;
}

function renderWinLegality(analysis) {
  const win = analysis.winAnalysis;
  const concealed = analysis.table?.concealedState ?? isConcealedHand({ melds: state.tableState.melds });
  const meta = `
    <span>暗手 ${analysis.validation.total} 张，副露 ${state.tableState.melds.length} 组，${concealed.isConcealed ? "门清" : "已开门"}</span>
  `;

  if (!win?.isWinning) {
    setPill(els.winStatusPill, "当前不可胡", "warn");
    els.winLegality.className = "legality-card";
    els.winLegality.innerHTML = `
      <strong>当前暗手未成胡</strong>
      ${meta}
      <p>${win?.legalityReason ?? "当前暗手张数与副露数量未形成可胡结构，可参考四路线弃牌或听牌详情。"}</p>
    `;
    return;
  }

  setPill(els.winStatusPill, win.isLegalWin ? "当前可胡" : "当前不可胡", win.isLegalWin ? "good" : "bad");
  els.winLegality.className = "legality-card";
  els.winLegality.innerHTML = `
    <strong>${win.winTypeLabel}，${win.totalFan} Fan</strong>
    ${meta}
    <span>${win.patterns.map((pattern) => pattern.label).join("、")}</span>
    <p>${win.legalityReason}</p>
  `;
}

function renderEfficiency(analysis) {
  const phase = analysis.table?.phaseInfo;
  const meldCount = state.tableState.melds.length;
  setPill(els.efficiencyStatusPill, "副露牌效精确", "good");
  els.efficiencyDetail.className = "legality-card";
  els.efficiencyDetail.innerHTML = `
    <strong>标准向听：${formatShanten(analysis.current.shanten)}</strong>
    <span>副露 ${meldCount} 组，当前暗手 ${analysis.validation.total} 张，阶段：${phase?.phaseLabel ?? "已校验"}</span>
    <p>副露向听已支持 0-4 组固定面子的标准牌型精确计算；候选弃牌只从暗手枚举，进张和听口按副露后的暗手张数计算。</p>
  `;
}

function renderRoutes(analysis) {
  const available = Object.values(STRATEGY_MODES).map((mode) => analysis.routes[mode]).filter(Boolean);
  els.routeTotal.textContent = `${available.length} 条`;
  els.routeTotal.className = `pill ${available.length ? "good" : "neutral"}`;

  if (!available.length) {
    els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
      .map((mode) => `<article class="route-card empty">${STRATEGY_LABELS[mode]}等待可弃牌暗手</article>`)
      .join("");
    return;
  }

  els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
    .map((mode) => {
      const route = analysis.routes[mode];
      if (!route) return `<article class="route-card empty">${STRATEGY_LABELS[mode]}等待可弃牌暗手</article>`;
      const candidate = route.candidate;
      return `
        <article class="route-card" data-mode="${mode}">
          <span class="route-kicker">${route.label}</span>
          <h3>打 ${candidate.discardLabel}</h3>
          <p>${route.summary}</p>
          <div class="score-row">
            <span>总分 ${candidate.routeScores[mode]}</span>
            <span>向听 ${formatShanten(candidate.shantenAfter)}</span>
            <span>危险度 ${candidate.riskScore}</span>
            ${candidate.simulation ? `<span>模拟胡率 ${formatPercent(candidate.simulation.winRate)}</span>` : ""}
          </div>
        </article>
      `;
    })
    .join("");
}

function renderOpponentIntents(analysis) {
  const intents = analysis.table?.opponentIntents ?? [];
  const meaningful = intents.filter((intent) => intent.likelyPatterns.length > 0);
  els.intentTotal.textContent = `${meaningful.length} 项`;
  els.intentTotal.className = `pill ${meaningful.length ? "warn" : "neutral"}`;
  els.opponentIntents.className = `intent-grid ${intents.length ? "" : "empty"}`;
  els.opponentIntents.innerHTML = intents.length
    ? intents
        .map(
          (intent) => `
            <article class="intent-card">
              <strong>${intent.label}</strong>
              <span class="pill ${intent.riskLevel === "high" ? "bad" : intent.riskLevel === "medium" ? "warn" : "neutral"}">${intent.riskLabel}</span>
              <p>${intent.explanation}</p>
            </article>
          `,
        )
        .join("")
    : "暂无对手倾向。";
}

function renderFanSummary(analysis) {
  if (analysis.fanResult.isWinning) {
    els.fanSummary.className = "fan-summary";
    els.fanSummary.innerHTML = `
      <strong>${analysis.fanResult.names.join("、")}</strong>
      <span>${analysis.fanResult.fan} Fan，${analysis.fanResult.legal ? "当前规则可胡" : "当前规则不可胡"}</span>
      <p>${analysis.fanResult.reason}</p>
    `;
    return;
  }

  const potential = analysis.fanResult.potential;
  els.fanSummary.className = "fan-summary";
  els.fanSummary.innerHTML = `
    <strong>${potential.labels.join("、")}</strong>
    <span>番型潜力 ${potential.score}</span>
    <p>${potential.notes.join(" ")}</p>
  `;
}

function renderWaitDetail(analysis) {
  const waitAnalysis =
    analysis.current.waitAnalysis ??
    analysis.routes[STRATEGY_MODES.BALANCED]?.candidate?.waitAnalysis ??
    null;

  if (!waitAnalysis?.waits?.length) {
    setPill(els.waitStatusPill, "0 口", "neutral");
    els.waitDetail.className = "wait-detail empty";
    els.waitDetail.textContent = "当前没有可展示的胡牌听口。";
    return;
  }

  setPill(
    els.waitStatusPill,
    `合法 ${waitAnalysis.legalWaitCount} / 非法 ${waitAnalysis.illegalWaitCount}`,
    waitAnalysis.legalWaitCount > 0 ? "good" : "bad",
  );
  els.waitDetail.className = "wait-detail";
  els.waitDetail.innerHTML = waitAnalysis.waits
    .map(
      (wait) => `
        <div class="wait-row ${wait.isLegalWin ? "legal" : "illegal"}">
          <strong>${wait.label}</strong>
          <span>剩 ${wait.remaining} 张，${wait.winTypeLabel}，${wait.totalFan} Fan</span>
          <span class="pill ${wait.isLegalWin ? "good" : "bad"}">${wait.isLegalWin ? "可胡" : "不可胡"}</span>
          <p>${wait.reason}</p>
        </div>
      `,
    )
    .join("");
}

function renderEffectiveDraws(effectiveDraws) {
  els.drawTotal.textContent = `${effectiveDraws.remainingCount} 张`;
  els.drawTotal.className = `pill ${effectiveDraws.remainingCount > 0 ? "good" : "neutral"}`;
  els.effectiveDraws.classList.toggle("empty", effectiveDraws.draws.length === 0);
  els.effectiveDraws.innerHTML = effectiveDraws.draws.length
    ? effectiveDraws.draws
        .map(
          (draw) => `
            <span class="draw-tile" data-suit="${TILE_TYPES[draw.id].suit}">
              ${draw.label}<small>剩 ${draw.remainingCount}</small>
            </span>
          `,
        )
        .join("")
    : "没有能降低当前向听的进张。";
}

function renderCandidates(analysis) {
  if (!analysis.candidates.length) {
    els.candidateTotal.textContent = "0 项";
    els.candidateTotal.className = "pill neutral";
    els.candidateBody.innerHTML = `<tr><td colspan="8" class="empty-cell">可弃牌暗手张数时显示候选弃牌评分</td></tr>`;
    return;
  }

  const concealed = analysis.table?.concealedState;
  els.candidateTotal.textContent = `${analysis.candidates.length} 项`;
  els.candidateTotal.className = "pill good";
  els.candidateBody.innerHTML = analysis.candidates
    .map(
      (candidate) => `
        <tr>
          <td><strong>${candidate.discardLabel}</strong><br><span class="muted">${formatShanten(candidate.shantenAfter)}</span></td>
          <td>${renderRouteScores(candidate)}</td>
          <td><span class="pill ${riskTone(candidate.riskLevel)}">${candidate.riskLabel}</span><br><span class="muted">${candidate.riskScore} / 100</span></td>
          <td>${candidate.riskTags.map((tag) => `<span class="score-chip">${tag}</span>`).join("")}</td>
          <td>${renderWaitStats(candidate.waitAnalysis)}</td>
          <td>${renderSimulationStats(candidate)}</td>
          <td>${candidate.ruleState}<br><span class="muted">副露向听 ${formatShanten(candidate.shantenAfter)}；精确进张 ${candidate.actualRemainingCount}</span><br><span class="muted">${concealed?.isConcealed ? "门清保留" : "副露已开门"}；防守分 ${candidate.defenseScore}</span></td>
          <td>${candidate.explanations[STRATEGY_MODES.DEFENSE]}<br><span class="muted">${candidate.explanations[STRATEGY_MODES.BALANCED]}</span></td>
        </tr>
      `,
    )
    .join("");
}

function renderSimulationSummary(analysis) {
  if (!analysis?.ok) {
    setPill(els.simulationStatusPill, "未运行", "neutral");
    els.runSimulationButton.disabled = true;
    els.simulationSummary.className = "legality-card empty";
    els.simulationSummary.textContent = "牌局合法并生成候选弃牌后，可运行自家牌效抽样模拟。";
    els.simulationMode.textContent = "";
    return;
  }

  if (!analysis.candidates.length) {
    setPill(els.simulationStatusPill, "无候选", "neutral");
    els.runSimulationButton.disabled = true;
    els.simulationSummary.className = "legality-card empty";
    els.simulationSummary.textContent = "当前暗手张数不是待弃牌状态，没有可模拟的候选弃牌。";
    els.simulationMode.textContent = "";
    return;
  }

  els.runSimulationButton.disabled = false;
  if (!analysis.simulation) {
    setPill(els.simulationStatusPill, "待运行", "neutral");
    els.simulationSummary.className = "legality-card empty";
    els.simulationSummary.textContent = "当前模拟为自家牌效抽样，不包含完整四家博弈和真实对手策略。点击运行后会为每个候选弃牌估算未来自摸胡率、平均摸数、平均番数和风险修正 EV。";
    els.simulationMode.textContent = "";
    return;
  }

  const simulation = analysis.simulation;
  const best = analysis.candidates.find((candidate) => candidate.discardId === simulation.bestByRiskAdjustedValue);
  if (!best?.simulation) {
    setPill(els.simulationStatusPill, "模拟失败", "bad");
    els.simulationSummary.className = "legality-card";
    els.simulationSummary.innerHTML = `<strong>模拟未产出有效结果</strong><p>${simulation.errors.join(" ") || "请检查候选弃牌与桌面录入。"}</p>`;
    els.simulationMode.textContent = "";
    return;
  }

  setPill(els.simulationStatusPill, `${simulation.config.trials} 次`, "good");

  const durationInfo = simulation.durationMs ? `，耗时 ${(simulation.durationMs / 1000).toFixed(1)}s` : "";
  const cacheInfo = simulation.fromCache ? "，本次结果来自缓存" : "";
  const candidatesCount = simulation.results?.length ?? 0;
  const trialsPerSecond = simulation.durationMs > 0
    ? Math.round((simulation.config.trials * candidatesCount) / (simulation.durationMs / 1000))
    : null;

  els.simulationSummary.className = "legality-card";
  els.simulationSummary.innerHTML = `
    <strong>模拟推荐：打 ${best.discardLabel}</strong>
    <span>${simulation.config.trials} 次模拟，未来 ${simulation.config.maxSelfDraws} 摸内合法胡率 ${formatPercent(best.simulation.winRate)}，平均 ${best.simulation.averageDrawsToWin.toFixed(2)} 摸成胡。</span>
    <span>平均番数 ${best.simulation.averageFanOnWin.toFixed(2)}，风险修正 EV ${best.simulation.riskAdjustedValue.toFixed(3)}，排名 #${best.simulation.simulationRank}。</span>
    ${trialsPerSecond ? `<span>性能：${trialsPerSecond} trials/s，候选 ${candidatesCount} 项${durationInfo}${cacheInfo}</span>` : ""}
    <p>${simulation.explanation} 当前模拟为自家牌效抽样，不包含完整四家博弈。</p>
  `;
}

function renderSimulationStats(candidate) {
  if (!candidate.simulation) {
    return `<span class="muted">未模拟</span>`;
  }
  return `
    <span class="score-chip">胡率 ${formatPercent(candidate.simulation.winRate)}</span>
    <span class="score-chip">均摸 ${candidate.simulation.averageDrawsToWin.toFixed(2)}</span>
    <span class="score-chip">均番 ${candidate.simulation.averageFanOnWin.toFixed(2)}</span>
    <span class="score-chip">EV ${candidate.simulation.riskAdjustedValue.toFixed(3)}</span>
    <span class="score-chip">#${candidate.simulation.simulationRank}</span>
  `;
}

function renderWaitStats(waitAnalysis) {
  if (!waitAnalysis.waits.length) return `<span class="muted">0 口</span>`;
  return `
    <span class="score-chip">合法 ${waitAnalysis.legalWaitCount}</span>
    <span class="score-chip">剩余 ${waitAnalysis.totalRemainingLegal}</span>
    <span class="score-chip">非法 ${waitAnalysis.illegalWaitCount}</span>
  `;
}

function renderRouteScores(candidate) {
  return Object.values(STRATEGY_MODES)
    .map((mode) => `<span class="score-chip">${STRATEGY_LABELS[mode]} ${candidate.routeScores[mode]}</span>`)
    .join("");
}

function renderErrors(errors) {
  els.recommendTitle.textContent = "牌局校验未通过";
  els.recommendCopy.textContent = errors.join(" ");
  els.routeTotal.textContent = "0 条";
  els.routeTotal.className = "pill bad";
  els.routeGrid.innerHTML = `<article class="route-card empty">请先修正暗手、副露或桌面录入错误</article>`;
  els.intentTotal.textContent = "0 项";
  els.intentTotal.className = "pill bad";
  els.opponentIntents.className = "intent-grid empty";
  els.opponentIntents.textContent = "牌局合法后显示对手倾向。";
  setPill(els.winStatusPill, "未通过", "bad");
  setPill(els.efficiencyStatusPill, "张数不匹配", "bad");
  els.efficiencyDetail.className = "legality-card empty";
  els.efficiencyDetail.textContent = errors.join(" ");
  els.winLegality.className = "legality-card empty";
  els.winLegality.textContent = "牌局合法后显示胡牌合法性。";
  els.fanSummary.className = "fan-summary empty";
  els.fanSummary.textContent = "规则与番型将在牌局合法后显示。";
  setPill(els.waitStatusPill, "0 口", "bad");
  els.waitDetail.className = "wait-detail empty";
  els.waitDetail.textContent = "牌局合法后显示听牌详情。";
  els.drawTotal.textContent = "0 张";
  els.drawTotal.className = "pill bad";
  els.effectiveDraws.className = "tile-list empty";
  els.effectiveDraws.textContent = "请先修正暗手数量、单牌数量或桌面可见牌数量。";
  renderCandidates({ candidates: [] });
  renderSimulationSummary(null);
  renderReviewTraining();
  renderProductMode();
}

function renderEmptyResult() {
  els.recommendTitle.textContent = "录入暗手后点击计算";
  els.recommendCopy.textContent = "有副露时，系统会按副露组数校验暗手数量，并把副露纳入番型、门清、可见牌和防守风险。";
  els.routeTotal.textContent = "0 条";
  els.routeTotal.className = "pill neutral";
  els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
    .map((mode) => `<article class="route-card empty">${STRATEGY_LABELS[mode]}路线等待计算</article>`)
    .join("");
  els.intentTotal.textContent = "0 项";
  els.intentTotal.className = "pill neutral";
  els.opponentIntents.className = "intent-grid empty";
  els.opponentIntents.textContent = "录入对手弃牌或副露后显示基础倾向。";
  setPill(els.winStatusPill, "未计算", "neutral");
  setPill(els.efficiencyStatusPill, "未计算", "neutral");
  els.efficiencyDetail.className = "legality-card empty";
  els.efficiencyDetail.textContent = "点击计算后显示副露数量、当前暗手张数、阶段、标准向听与精确牌效状态。";
  els.winLegality.className = "legality-card empty";
  els.winLegality.textContent = "点击计算后显示暗手张数、副露组数、门清状态、胡牌类型、番型和规则原因。";
  els.fanSummary.className = "fan-summary empty";
  els.fanSummary.textContent = "点击计算后显示当前番型或潜力。";
  setPill(els.waitStatusPill, "0 口", "neutral");
  els.waitDetail.className = "wait-detail empty";
  els.waitDetail.textContent = "听牌或候选弃牌进入听牌后，显示每张胡牌是否合法。";
  els.drawTotal.textContent = "0 张";
  els.drawTotal.className = "pill neutral";
  els.effectiveDraws.className = "tile-list empty";
  els.effectiveDraws.textContent = "点击计算后显示扣除全局可见牌后的进张。";
  renderCandidates({ candidates: [] });
  renderSimulationSummary(null);
  renderReviewTraining();
  renderProductMode();
}

function riskTone(level) {
  return {
    safe: "good",
    low: "neutral",
    medium: "warn",
    high: "bad",
  }[level] ?? "neutral";
}

function setPill(el, text, tone) {
  el.textContent = text;
  el.className = `pill ${tone}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatPercent(value) {
  return `${Math.round(Number(value ?? 0) * 1000) / 10}%`;
}

function buildSnapshotFromCurrent(overrides = {}) {
  const analysis = state.lastAnalysis;
  return createReviewSnapshot({
    concealedHand: state.handCounts,
    selfMelds: getSelfMelds(),
    tableState: state.tableState,
    rulePackId: state.activeRulePackId,
    ruleConfig: state.rules,
    simulationConfig: readSimulationConfig(),
    strategyResult: analysis,
    simulationResult: analysis?.simulation ?? null,
    selectedMode: overrides.selectedMode ?? els.userModeSelect.value,
    title: overrides.title ?? els.reviewTitle.value,
    tags: overrides.tags ?? els.reviewTags.value,
    note: overrides.note ?? els.reviewNote.value,
  });
}

function buildSessionStateFromCurrent() {
  return {
    concealedHand: [...state.handCounts],
    selfMelds: getSelfMelds(),
    tableState: state.tableState,
    rulePackId: state.activeRulePackId,
    ruleConfig: state.rules,
  };
}

function ensureActiveSession() {
  if (state.activeSession) return state.activeSession;
  state.activeSession = createSession({
    initialState: buildSessionStateFromCurrent(),
    title: "练习局",
    tags: ["训练"],
  });
  state.activeSessionStep = state.activeSession.events.length;
  return state.activeSession;
}

function createNewSessionFromCurrent() {
  state.activeSession = createSession({
    initialState: buildSessionStateFromCurrent(),
    title: els.sessionTitle?.value || "练习局",
    tags: ["训练"],
  });
  state.activeSessionStep = 0;
  setSessionStatus("已从当前局面新建牌局时间线。", "good");
  renderSessionPanel();
}

function refreshActiveSessionInitialStateIfEmpty() {
  ensureActiveSession();
  if (state.activeSession.events.length === 0) {
    state.activeSession = {
      ...state.activeSession,
      title: els.sessionTitle?.value || state.activeSession.title,
      initialState: buildSessionStateFromCurrent(),
      updatedAt: new Date().toISOString(),
    };
  }
}

function saveActiveSession() {
  ensureActiveSession();
  const sessionToSave = {
    ...state.activeSession,
    title: els.sessionTitle?.value || state.activeSession.title,
    updatedAt: new Date().toISOString(),
  };
  const result = saveSession(sessionToSave);
  if (!result.ok) {
    setSessionStatus(result.error ?? "牌局保存失败。", "bad");
    return;
  }
  state.activeSession = sessionToSave;
  state.sessions = loadSessions();
  setSessionStatus("牌局已保存到本地。", "good");
  renderSessionPanel();
}

function persistActiveSessionQuietly() {
  if (!state.activeSession) return;
  saveSession(state.activeSession);
  state.sessions = loadSessions();
}

function openSelectedSession() {
  const id = els.sessionSelect?.value;
  const session = state.sessions.find((item) => item.id === id);
  if (!session) {
    setSessionStatus("请选择一个已保存牌局。", "bad");
    return;
  }
  state.activeSession = session;
  state.activeSessionStep = session.events.length;
  const replay = getCurrentSessionState(session);
  if (replay.ok) applySessionStateToApp(replay.state);
  setSessionStatus("牌局已打开。", replay.ok ? "good" : "bad");
  renderSessionPanel();
}

function deleteSelectedSession() {
  const id = els.sessionSelect?.value;
  if (!id) return;
  const result = deleteSession(id);
  state.sessions = loadSessions();
  if (state.activeSession?.id === id) {
    state.activeSession = null;
    ensureActiveSession();
  }
  setSessionStatus(result.ok ? "牌局已删除。" : result.error ?? "删除失败。", result.ok ? "neutral" : "bad");
  renderSessionPanel();
}

function exportSessionData() {
  els.sessionJsonText.value = exportSessions();
  setSessionStatus("牌局 JSON 已导出。", "good");
}

function importSessionData() {
  const result = importSessions(els.sessionJsonText.value);
  state.sessions = loadSessions();
  if (result.imported > 0 && !state.activeSession) state.activeSession = state.sessions[0] ?? null;
  setSessionStatus(
    result.ok
      ? `导入 ${result.imported} 局，跳过 ${result.skipped} 项。${result.errors.join(" ")}`
      : result.errors.join(" "),
    result.ok ? "good" : "bad",
  );
  renderSessionPanel();
}

function recordSelfDiscardEvent() {
  refreshActiveSessionInitialStateIfEmpty();
  const tile = els.sessionTileSelect.value;
  const event = createSessionEvent({
    type: "discard",
    actor: "self",
    tile,
    userDecision: {
      discard: tile,
      mode: els.userModeSelect?.value ?? STRATEGY_MODES.BALANCED,
    },
    analysisSnapshot: summarizeCurrentAnalysis(),
  });
  appendAndReplayEvent(event, "已记录我打出一张牌。");
}

function recordOpponentDiscardEvent() {
  refreshActiveSessionInitialStateIfEmpty();
  const actor = els.sessionActorSelect.value === "self" ? "left" : els.sessionActorSelect.value;
  const event = createSessionEvent({
    type: "discard",
    actor,
    tile: els.sessionTileSelect.value,
  });
  appendAndReplayEvent(event, "已记录对手弃牌。");
}

function recordAnalysisEvent() {
  refreshActiveSessionInitialStateIfEmpty();
  if (!state.lastAnalysis?.ok) calculate();
  if (!state.lastAnalysis?.ok) {
    setSessionStatus("当前没有可记录的系统分析。", "bad");
    return;
  }
  const event = createSessionEvent({
    type: "analysis",
    actor: "self",
    analysisSnapshot: summarizeCurrentAnalysis(),
  });
  appendAndReplayEvent(event, "已记录当前分析结果。");
}

function appendAndReplayEvent(event, successMessage) {
  const appended = appendSessionEvent(ensureActiveSession(), event);
  if (!appended.ok) {
    setSessionStatus(appended.errors.join(" "), "bad");
    return;
  }
  const replay = getCurrentSessionState(appended.session);
  if (!replay.ok) {
    setSessionStatus(replay.errors.join(" "), "bad");
    return;
  }
  state.activeSession = appended.session;
  state.activeSessionStep = state.activeSession.events.length;
  applySessionStateToApp(replay.state);
  persistActiveSessionQuietly();
  setSessionStatus(successMessage, "good");
  renderSessionPanel();
}

function undoActiveSessionEvent() {
  const result = undoSessionEvent(ensureActiveSession());
  if (!result.ok) {
    setSessionStatus(result.errors.join(" "), "bad");
    return;
  }
  const replay = getCurrentSessionState(result.session);
  state.activeSession = result.session;
  state.activeSessionStep = state.activeSession.events.length;
  if (replay.ok) applySessionStateToApp(replay.state);
  persistActiveSessionQuietly();
  setSessionStatus("已撤销最近一步。", replay.ok ? "neutral" : "bad");
  renderSessionPanel();
}

function redoActiveSessionEvent() {
  const result = redoSessionEvent(ensureActiveSession());
  if (!result.ok) {
    setSessionStatus(result.errors.join(" "), "bad");
    return;
  }
  const replay = getCurrentSessionState(result.session);
  state.activeSession = result.session;
  state.activeSessionStep = state.activeSession.events.length;
  if (replay.ok) applySessionStateToApp(replay.state);
  persistActiveSessionQuietly();
  setSessionStatus("已重做一步。", replay.ok ? "neutral" : "bad");
  renderSessionPanel();
}

function openSessionStep(step) {
  const replay = rebuildStateAtEvent(ensureActiveSession(), step);
  if (!replay.ok) {
    setSessionStatus(replay.errors.join(" "), "bad");
    return;
  }
  state.activeSessionStep = step;
  applySessionStateToApp(replay.state);
  setSessionStatus(`已回放到第 ${step} 步。`, "good");
  renderSessionPanel();
}

function saveSessionStepReview(step) {
  const replay = rebuildStateAtEvent(ensureActiveSession(), step);
  if (!replay.ok) {
    setSessionStatus(replay.errors.join(" "), "bad");
    return;
  }
  const analysis = analyzeStrategy(replay.state.concealedHand, {
    rules: replay.state.ruleConfig,
    tableState: replay.state.tableState,
  });
  const review = createReviewSnapshotFromSessionStep(state.activeSession, step, {
    strategyResult: analysis,
    selectedMode: STRATEGY_MODES.BALANCED,
    title: `${state.activeSession.title} 第 ${step} 步`,
  });
  if (!review.ok) {
    setSessionStatus(review.errors.join(" "), "bad");
    return;
  }
  const result = saveReviewSnapshot(review.snapshot);
  state.reviews = loadReviewSnapshots();
  setSessionStatus(result.ok ? "已从时间线保存复盘。" : result.error ?? "保存复盘失败。", result.ok ? "good" : "bad");
  renderReviewTraining();
  renderSessionPanel();
}

function createTrainingFromSessionStep(step) {
  const replay = rebuildStateAtEvent(ensureActiveSession(), step);
  if (!replay.ok) {
    setSessionStatus(replay.errors.join(" "), "bad");
    return;
  }
  const analysis = analyzeStrategy(replay.state.concealedHand, {
    rules: replay.state.ruleConfig,
    tableState: replay.state.tableState,
  });
  const training = createTrainingQuestionFromSessionStep(state.activeSession, step, {
    strategyResult: analysis,
    selectedMode: STRATEGY_MODES.BALANCED,
  });
  if (!training.ok) {
    setSessionStatus(training.errors.join(" "), "bad");
    return;
  }
  const result = saveTrainingQuestion(training.question);
  state.trainingQuestions = loadTrainingQuestions();
  setSessionStatus(result.ok ? "已从时间线生成训练题。" : result.error ?? "生成训练题失败。", result.ok ? "good" : "bad");
  renderReviewTraining();
  renderSessionPanel();
}

function applySessionStateToApp(nextState) {
  state.handCounts = [...nextState.concealedHand];
  state.tableState = normalizeTableState({
    ...(nextState.tableState ?? createEmptyTableState()),
    melds: nextState.selfMelds ?? nextState.tableState?.melds ?? [],
  });
  writeRules(nextState.ruleConfig ?? state.rules, nextState.rulePackId ?? "manual");
  state.lastAnalysis = null;
  state.lastComparison = null;
  state.meldDraft = [];
  resetSimulationForInputChange("时间线回放后，旧模拟结果已清空。");
  renderAllInputs();
  renderEmptyResult();
}

function summarizeCurrentAnalysis() {
  const analysis = state.lastAnalysis;
  const mode = els.userModeSelect?.value ?? STRATEGY_MODES.BALANCED;
  const candidate =
    analysis?.routes?.[mode]?.candidate ??
    analysis?.routes?.[STRATEGY_MODES.BALANCED]?.candidate ??
    analysis?.candidates?.[0] ??
    null;
  if (!candidate) {
    return {
      selectedMode: mode,
      recommendedDiscard: null,
      ok: false,
    };
  }
  return {
    selectedMode: mode,
    recommendedDiscard: tileShort(candidate.discardId),
    discard: tileShort(candidate.discardId),
    riskScore: candidate.riskScore ?? null,
    riskAdjustedValue: candidate.simulation?.riskAdjustedValue ?? candidate.riskAdjustedValue ?? null,
    ev: candidate.simulation?.riskAdjustedValue ?? candidate.riskAdjustedValue ?? null,
    shantenAfter: candidate.shantenAfter,
    actualRemainingCount: candidate.actualRemainingCount,
    legalWaitRemaining: candidate.legalWaitRemaining,
    winRate: candidate.simulation?.winRate ?? null,
  };
}

function renderSessionPanel() {
  if (!els.sessionStatus) return;
  ensureActiveSession();
  if (els.sessionTitle && document.activeElement !== els.sessionTitle) {
    els.sessionTitle.value = state.activeSession.title ?? "";
  }
  renderSessionTileSelect();
  renderSavedSessionSelect();
  renderSessionTimeline();
  renderSessionStats();
  els.undoSessionButton.disabled = !state.activeSession.events.length;
  els.redoSessionButton.disabled = !state.activeSession.undoneEvents.length;
  renderPwaDataCenter();
}

function renderSessionTileSelect() {
  if (!els.sessionTileSelect || els.sessionTileSelect.options.length) return;
  els.sessionTileSelect.innerHTML = TILE_TYPES.map((tile) => `<option value="${tile.short}">${tile.label}</option>`).join("");
}

function renderSavedSessionSelect() {
  if (!els.sessionSelect) return;
  els.sessionSelect.innerHTML = state.sessions.length
    ? state.sessions.map((session) => `<option value="${session.id}">${escapeHtml(session.title)} · ${formatDate(session.updatedAt)}</option>`).join("")
    : `<option value="">暂无已保存牌局</option>`;
  if (state.activeSession?.id) els.sessionSelect.value = state.activeSession.id;
}

function renderSessionTimeline() {
  if (!els.sessionTimelineList) return;
  const session = ensureActiveSession();
  const rows = [
    {
      step: 0,
      title: "初始局面",
      meta: `${formatDate(session.createdAt)} · ${countTiles(session.initialState.concealedHand)} 张暗手`,
    },
    ...session.events.map((event, index) => ({
      step: index + 1,
      title: describeSessionEvent(event),
      meta: `${formatDate(event.createdAt)} · ${event.actor}`,
    })),
  ];
  els.sessionTimelineList.className = "history-list session-timeline-list";
  els.sessionTimelineList.innerHTML = rows
    .map(
      (row) => `
        <article class="history-item session-timeline-item ${state.activeSessionStep === row.step ? "active" : ""}">
          <div>
            <strong>#${row.step} ${escapeHtml(row.title)}</strong>
            <span>${escapeHtml(row.meta)}</span>
          </div>
          <div class="history-actions">
            <button class="text-action" type="button" data-open-session-step="${row.step}">回放</button>
            <button class="text-action" type="button" data-review-session-step="${row.step}">存复盘</button>
            <button class="text-action" type="button" data-training-session-step="${row.step}">训练题</button>
          </div>
        </article>
      `,
    )
    .join("");
  els.sessionTimelineList.querySelectorAll("[data-open-session-step]").forEach((button) => {
    button.addEventListener("click", () => openSessionStep(Number(button.dataset.openSessionStep)));
  });
  els.sessionTimelineList.querySelectorAll("[data-review-session-step]").forEach((button) => {
    button.addEventListener("click", () => saveSessionStepReview(Number(button.dataset.reviewSessionStep)));
  });
  els.sessionTimelineList.querySelectorAll("[data-training-session-step]").forEach((button) => {
    button.addEventListener("click", () => createTrainingFromSessionStep(Number(button.dataset.trainingSessionStep)));
  });
}

function renderSessionStats() {
  if (!els.sessionStatsPanel) return;
  const stats = analyzeSessionStats(ensureActiveSession());
  const rate = stats.recommendationMatchRate === null ? "数据不足" : formatPercent(stats.recommendationMatchRate);
  const avgRisk = stats.averageRiskScore === null ? "数据不足" : Math.round(stats.averageRiskScore);
  const avgEv = stats.averageEv === null ? "数据不足" : Number(stats.averageEv).toFixed(3);
  els.sessionStatsPanel.className = "session-stats-panel";
  els.sessionStatsPanel.innerHTML = `
    <div class="stat-grid">
      <span><strong>${stats.eventCount}</strong><small>事件</small></span>
      <span><strong>${stats.decisionCount}</strong><small>决策</small></span>
      <span><strong>${avgRisk}</strong><small>平均风险</small></span>
      <span><strong>${rate}</strong><small>推荐一致率</small></span>
      <span><strong>${avgEv}</strong><small>平均 EV</small></span>
    </div>
    <div class="session-mode-bars">
      ${Object.entries(stats.modeUsage)
        .map(([mode, count]) => `<span class="score-chip">${STRATEGY_LABELS[mode] ?? mode}: ${count}</span>`)
        .join("")}
    </div>
    ${stats.warnings.length ? `<p class="hint">${stats.warnings.join(" ")}</p>` : ""}
  `;
}

function describeSessionEvent(event) {
  if (event.type === "discard") return `${OWNER_LABELS[event.actor] ?? event.actor} 打出 ${event.tile}`;
  if (event.type === "draw") return `摸入 ${event.tile}`;
  if (event.type === "analysis") return "记录分析结果";
  if (event.type === "rule-change") return "规则切换";
  if (event.type === "image-input") return "图片录牌应用";
  if (event.type === "camera-input") return "摄像头录牌应用";
  if (event.type === "manual-edit") return "手动修正局面";
  if (event.type === "meld" || event.type === "kong") return `${OWNER_LABELS[event.actor] ?? event.actor} 副露`;
  if (event.type === "win") return `${OWNER_LABELS[event.actor] ?? event.actor} 胡牌`;
  return event.type;
}

function setSessionStatus(message, tone) {
  if (!els.sessionStatus) return;
  els.sessionStatus.textContent = message;
  els.sessionStatus.className = `pill ${tone}`;
}

function saveCurrentReview() {
  if (!state.lastAnalysis?.ok) calculate();
  if (!state.lastAnalysis?.ok) {
    setReviewStatus("请先得到合法牌局分析后再保存。", "bad");
    return;
  }
  const snapshot = buildSnapshotFromCurrent();
  const result = saveReviewSnapshot(snapshot);
  if (!result.ok) {
    setReviewStatus(result.error ?? "保存失败。", "bad");
    return;
  }
  state.reviews = loadReviewSnapshots();
  setReviewStatus("已保存到复盘列表。", "good");
  renderReviewTraining();
}

function generateDecisionReview() {
  if (!state.lastAnalysis?.ok) calculate();
  if (!state.lastAnalysis?.ok || !state.lastAnalysis.candidates.length) {
    setReviewStatus("当前没有可对比的候选弃牌。", "bad");
    return;
  }
  const discard = els.userDiscardSelect.value;
  const mode = els.userModeSelect.value;
  const snapshot = buildSnapshotFromCurrent({ selectedMode: mode });
  const comparison = compareUserDecision(snapshot, {
    discard,
    mode,
    reason: els.userReason.value,
  });
  snapshot.userDecision = {
    discard,
    reason: els.userReason.value,
    mode,
  };
  snapshot.review = {
    grade: comparison.grade,
    score: comparison.score,
    summary: comparison.summary,
    differences: comparison.differences,
    missedOpportunities: comparison.missedOpportunities,
    riskWarnings: comparison.riskWarnings,
  };
  const result = saveReviewSnapshot(snapshot);
  if (!result.ok) {
    setReviewStatus(result.error ?? "复盘保存失败。", "bad");
    return;
  }
  state.lastComparison = comparison;
  state.reviews = loadReviewSnapshots();
  setReviewStatus("已生成复盘并保存。", comparison.grade === "mistake" ? "warn" : "good");
  renderReviewTraining();
}

function openReview(id) {
  const snapshot = state.reviews.find((item) => item.id === id);
  if (!snapshot) return;
  state.handCounts = [...snapshot.state.concealedHand];
  state.tableState = snapshot.state.tableState;
  writeRules(snapshot.state.ruleConfig, snapshot.state.rulePackId ?? "manual");
  state.lastComparison = snapshot.review?.score !== null ? snapshot.review : null;
  renderAllInputs();
  calculate();
  setReviewStatus("已还原复盘场景。", "good");
}

function removeReview(id) {
  const result = deleteReviewSnapshot(id);
  state.reviews = loadReviewSnapshots();
  if (result.ok) setReviewStatus("复盘已删除。", "neutral");
  renderReviewTraining();
}

function createTrainingFromReview(id) {
  const snapshot = state.reviews.find((item) => item.id === id);
  if (!snapshot) return;
  const question = createTrainingQuestionFromSnapshot(snapshot, {
    mode: snapshot.userDecision?.mode ?? snapshot.analysis?.selectedMode ?? STRATEGY_MODES.BALANCED,
    includeSimulation: true,
    allowMultipleAcceptedAnswers: true,
  });
  if (question.errors?.length) {
    setReviewStatus(question.errors.join(" "), "bad");
    return;
  }
  const result = saveTrainingQuestion(question);
  if (!result.ok) {
    setReviewStatus(result.error ?? "训练题保存失败。", "bad");
    return;
  }
  state.trainingQuestions = loadTrainingQuestions();
  setReviewStatus("已从复盘生成训练题。", "good");
  renderReviewTraining();
}

function openTrainingQuestion(id) {
  state.activeQuestion = state.trainingQuestions.find((item) => item.id === id) ?? null;
  renderReviewTraining();
}

function removeTrainingQuestion(id) {
  const result = deleteTrainingQuestion(id);
  state.trainingQuestions = loadTrainingQuestions();
  if (state.activeQuestion?.id === id) state.activeQuestion = null;
  if (result.ok) setDataIoStatus("训练题已删除。", "neutral");
  renderReviewTraining();
}

function submitTrainingAnswer() {
  if (!state.activeQuestion) return;
  const graded = gradeTrainingAnswer(state.activeQuestion, els.trainingAnswerSelect.value);
  els.trainingResult.className = `legality-card ${graded.grade === "wrong" ? "" : "empty"}`;
  els.trainingResult.innerHTML = `
    <strong>${graded.grade === "correct" ? "正确" : graded.grade === "acceptable" ? "可接受" : "需要复盘"}，${graded.score} 分</strong>
    <p>${graded.explanation}</p>
  `;
}

function exportReviewTrainingData() {
  els.reviewJsonText.value = exportReviewData();
  setDataIoStatus("已导出复盘和训练题 JSON。", "good");
}

function importReviewTrainingData() {
  const result = importReviewData(els.reviewJsonText.value);
  state.reviews = loadReviewSnapshots();
  state.trainingQuestions = loadTrainingQuestions();
  state.customRulePacks = loadCustomRulePacks();
  const tone = result.ok ? "good" : "bad";
  setDataIoStatus(
    result.ok
      ? `导入复盘 ${result.importedReviews} 条，训练题 ${result.importedTrainingQuestions} 道，跳过 ${result.skipped} 项。${result.errors.join(" ")}`
      : result.errors.join(" "),
    tone,
  );
  renderRulePackControls();
  renderReviewTraining();
}

function renderReviewTraining() {
  renderDecisionControls();
  renderReviewResult();
  renderReviewList();
  renderTrainingList();
  renderTrainingPanel();
  renderPwaDataCenter();
}

function renderDecisionControls() {
  const candidates = state.lastAnalysis?.candidates ?? [];
  els.saveReviewButton.disabled = !state.lastAnalysis?.ok;
  els.generateReviewButton.disabled = !state.lastAnalysis?.ok || !candidates.length;
  els.userDiscardSelect.innerHTML = candidates.length
    ? candidates
        .map((candidate) => `<option value="${tileShort(candidate.discardId)}">${candidate.discardLabel}</option>`)
        .join("")
    : `<option value="">等待候选弃牌</option>`;
}

function renderReviewResult() {
  const comparison = state.lastComparison;
  if (!comparison) {
    els.reviewResult.className = "legality-card empty";
    els.reviewResult.textContent = "选择实际弃牌并生成复盘后，这里会显示评分、差异、风险提醒和错过机会。";
    return;
  }
  const grade = comparison.grade ?? "unknown";
  const score = comparison.score ?? "-";
  const differences = comparison.differences ?? [];
  const warnings = comparison.riskWarnings ?? [];
  const misses = comparison.missedOpportunities ?? [];
  els.reviewResult.className = "legality-card";
  els.reviewResult.innerHTML = `
    <strong id="review-score-pill">${reviewGradeLabel(grade)}，${score} 分</strong>
    <p>${comparison.summary}</p>
    <div class="review-chips">
      ${differences.map((item) => `<span class="score-chip">${item.label}: ${item.explanation}</span>`).join("")}
      ${warnings.map((item) => `<span class="score-chip">${item}</span>`).join("")}
      ${misses.map((item) => `<span class="score-chip">${item}</span>`).join("")}
    </div>
  `;
}

function renderReviewList() {
  if (!state.reviews.length) {
    els.reviewList.className = "history-list empty";
    els.reviewList.textContent = "还没有复盘。保存当前场景后会出现在这里。";
    return;
  }
  els.reviewList.className = "history-list";
  els.reviewList.innerHTML = state.reviews
    .slice(0, 12)
    .map(
      (review) => `
        <article class="history-item">
          <div>
            <strong>${review.title}</strong>
            <span>${formatDate(review.createdAt)} · ${review.review?.score ?? "未评分"} 分</span>
            <div>${(review.tags ?? []).map((tag) => `<span class="score-chip">${tag}</span>`).join("")}</div>
          </div>
          <div class="history-actions">
            <button class="text-action" type="button" data-open-review="${review.id}">打开</button>
            <button class="text-action" type="button" data-create-training="${review.id}">生成训练题</button>
            <button class="text-action" type="button" data-delete-review="${review.id}">删除</button>
          </div>
        </article>
      `,
    )
    .join("");
  els.reviewList.querySelectorAll("[data-open-review]").forEach((button) => {
    button.addEventListener("click", () => openReview(button.dataset.openReview));
  });
  els.reviewList.querySelectorAll("[data-create-training]").forEach((button) => {
    button.addEventListener("click", () => createTrainingFromReview(button.dataset.createTraining));
  });
  els.reviewList.querySelectorAll("[data-delete-review]").forEach((button) => {
    button.addEventListener("click", () => removeReview(button.dataset.deleteReview));
  });
}

function renderTrainingList() {
  if (!state.trainingQuestions.length) {
    els.trainingList.className = "history-list empty";
    els.trainingList.textContent = "还没有训练题。可以从复盘历史生成。";
    return;
  }
  els.trainingList.className = "history-list";
  els.trainingList.innerHTML = state.trainingQuestions
    .slice(0, 12)
    .map(
      (question) => `
        <article class="history-item">
          <div>
            <strong>${question.prompt}</strong>
            <span>${formatDate(question.createdAt)} · ${difficultyLabel(question.difficulty)}</span>
            <div>${(question.tags ?? []).slice(0, 5).map((tag) => `<span class="score-chip">${tag}</span>`).join("")}</div>
          </div>
          <div class="history-actions">
            <button class="text-action" type="button" data-open-training="${question.id}">开始练习</button>
            <button class="text-action" type="button" data-delete-training="${question.id}">删除</button>
          </div>
        </article>
      `,
    )
    .join("");
  els.trainingList.querySelectorAll("[data-open-training]").forEach((button) => {
    button.addEventListener("click", () => openTrainingQuestion(button.dataset.openTraining));
  });
  els.trainingList.querySelectorAll("[data-delete-training]").forEach((button) => {
    button.addEventListener("click", () => removeTrainingQuestion(button.dataset.deleteTraining));
  });
}

function renderTrainingPanel() {
  const question = state.activeQuestion;
  if (!question) {
    els.trainingPanel.className = "training-panel empty";
    els.trainingPanel.innerHTML = "从训练题库选择一道题后开始练习。";
    els.trainingAnswerSelect.innerHTML = `<option value="">暂无题目</option>`;
    els.submitTrainingAnswer.disabled = true;
    els.trainingResult.className = "legality-card empty";
    els.trainingResult.textContent = "提交答案后显示解析。";
    return;
  }
  const tileIds = expandCounts(question.state.concealedHand);
  const uniqueTiles = [...new Set(tileIds)];
  els.trainingPanel.className = "training-panel";
  els.trainingPanel.innerHTML = `
    <strong>${question.prompt}</strong>
    <div class="mini-rack">${tileIds.map(renderStaticTile).join("")}</div>
    <p>${difficultyLabel(question.difficulty)} · ${(question.tags ?? []).slice(0, 5).join(" / ")}</p>
  `;
  els.trainingAnswerSelect.innerHTML = uniqueTiles
    .map((id) => `<option value="${tileShort(id)}">${TILE_TYPES[id].label}</option>`)
    .join("");
  els.submitTrainingAnswer.disabled = false;
  els.trainingResult.className = "legality-card empty";
  els.trainingResult.textContent = "选择一张暗手牌提交后，再显示答案解析。";
}

function renderStaticTile(id) {
  const tile = TILE_TYPES[id];
  return `<span class="mini-tile" data-suit="${tile.suit}">${tile.label}</span>`;
}

function setReviewStatus(message, tone) {
  els.reviewSaveStatus.textContent = message;
  els.reviewSaveStatus.className = `pill ${tone}`;
}

function setRulePackStatus(message, tone) {
  els.rulePackStatus.textContent = message;
  els.rulePackStatus.className = `pill ${tone}`;
}

function resetSimulationForRuleChange() {
  state.ruleChangedSinceCalculate = true;
  clearSimulationCache();
  updateDiagnostics({
    status: "idle",
    executionMode: "",
    completedTrials: 0,
    totalTrials: 0,
    percent: 0,
    durationMs: 0,
    trialsPerSecond: 0,
    error: "",
    fallbackReason: "",
    cacheHit: false,
    cacheMode: "auto",
    requestId: "",
  });
  setPill(els.simulationStatusPill, "规则已变更", "neutral");
  els.simulationMode.textContent = "";
  renderProductMode();
}

function resetSimulationForInputChange(message = "输入已变化，旧模拟结果已清空。") {
  state.ruleChangedSinceCalculate = false;
  clearSimulationCache();
  updateDiagnostics({
    status: "idle",
    executionMode: "",
    completedTrials: 0,
    totalTrials: 0,
    percent: 0,
    durationMs: 0,
    trialsPerSecond: 0,
    error: "",
    fallbackReason: "",
    cacheHit: false,
    cacheMode: "auto",
    requestId: "",
  });
  setPill(els.simulationStatusPill, message, "neutral");
  els.simulationMode.textContent = "";
  els.simulationSummary.className = "legality-card empty";
  els.simulationSummary.textContent = "当前输入已变化，旧模拟结果已清空。先计算候选弃牌，再运行模拟。";
  renderProductMode();
}

function setDataIoStatus(message, tone) {
  els.dataIoStatus.textContent = message;
  els.dataIoStatus.className = `pill ${tone}`;
}

function renderPwaDataCenter() {
  if (!els.localDataSummary) return;
  if (els.appVersionBadge) els.appVersionBadge.textContent = `v${APP_VERSION}`;
  const support = state.pwaSupport ?? getPwaSupportStatus({ navigatorLike: navigator, locationLike: window.location });
  const online = getOnlineStatus(navigator);
  const swState = state.pwaRegistration
    ? state.pwaRegistration.waiting
      ? "有更新等待"
      : state.pwaRegistration.active
        ? "已注册"
        : "注册中"
    : support.canRegister
      ? "注册中"
      : "不可用";
  const cacheNames = state.pwaCacheStatus?.cacheNames ?? [];
  const summary = collectLocalDataSummary();

  setPill(els.pwaStatus, support.supported ? "PWA 可用" : "PWA 受限", support.supported ? "good" : "warn");
  setPill(els.pwaOnlineStatus, online.online ? "在线" : "离线", online.online ? "good" : "warn");
  setPill(els.pwaSwStatus, swState, state.pwaRegistration?.active ? "good" : support.supported ? "neutral" : "warn");
  setPill(els.pwaCacheStatus, cacheNames.length ? `${cacheNames.length} 个缓存` : "暂无缓存信息", cacheNames.length ? "good" : "neutral");

  if (els.pwaInstallButton) {
    els.pwaInstallButton.disabled = !state.pwaInstallPrompt;
    els.pwaInstallButton.textContent = state.pwaInstallPrompt ? "安装到本机" : "浏览器菜单安装";
  }

  if (els.clearDataDomainSelect && !els.clearDataDomainSelect.options.length) {
    els.clearDataDomainSelect.innerHTML = Object.entries(DATA_DOMAIN_LABELS)
      .map(([domain, label]) => `<option value="${domain}">${label}</option>`)
      .join("");
  }

  els.localDataSummary.className = "local-data-summary";
  els.localDataSummary.innerHTML = `
    <div class="stat-grid">
      ${Object.entries(summary.domains)
        .map(([domain, item]) => `
          <span class="${item.corrupted ? "bad-domain" : ""}">
            <strong>${item.count}</strong>
            <small>${DATA_DOMAIN_LABELS[domain] ?? domain}</small>
            <em>${formatBytes(item.bytesApprox)}${item.corrupted ? " · 损坏" : ""}</em>
          </span>
        `)
        .join("")}
    </div>
    <p class="hint">本地数据约 ${formatBytes(summary.totalBytesApprox)}。备份不包含图片、摄像头原图、base64 或 blob URL。</p>
    ${summary.warnings.length ? `<p class="hint warn-text">${summary.warnings.map(escapeHtml).join(" ")}</p>` : ""}
  `;
}

function setDataCenterStatus(message, tone = "neutral") {
  if (!els.dataCenterStatus) return;
  els.dataCenterStatus.textContent = message;
  els.dataCenterStatus.className = `pill ${tone}`;
}

function reviewGradeLabel(grade) {
  return {
    excellent: "优秀",
    good: "合理",
    risky: "偏冒险",
    mistake: "明显失误",
    unknown: "无法判断",
  }[grade] ?? "未评分";
}

function difficultyLabel(difficulty) {
  return {
    easy: "简单",
    medium: "中等",
    hard: "困难",
  }[difficulty] ?? "未分级";
}

function formatDate(value) {
  if (!value) return "未知时间";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

init();
