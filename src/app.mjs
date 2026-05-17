import { formatShanten, validateHand } from "./mahjong/engine.mjs";
import {
  DEFAULT_RULE_CONFIG,
  STRATEGY_LABELS,
  STRATEGY_MODES,
  analyzeStrategy,
  mergeRuleConfig,
} from "./mahjong/strategy.mjs";
import {
  createEmptyTableState,
  validateTableState,
} from "./mahjong/table.mjs";
import {
  TILE_TYPES,
  addTile,
  countTiles,
  createEmptyCounts,
  expandCounts,
  removeTile,
} from "./mahjong/tiles.mjs";

const TABLE_TARGETS = {
  myDiscards: { label: "我的弃牌", rack: "myDiscardRack" },
  leftDiscards: { label: "上家弃牌", rack: "leftDiscardRack", opponentId: "left" },
  oppositeDiscards: { label: "对家弃牌", rack: "oppositeDiscardRack", opponentId: "opposite" },
  rightDiscards: { label: "下家弃牌", rack: "rightDiscardRack", opponentId: "right" },
};

const state = {
  handCounts: createEmptyCounts(),
  tableState: createEmptyTableState(),
  rules: mergeRuleConfig(DEFAULT_RULE_CONFIG),
  inputTarget: "hand",
  lastAnalysis: null,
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
  myDiscardRack: document.querySelector("#my-discard-rack"),
  leftDiscardRack: document.querySelector("#left-discard-rack"),
  oppositeDiscardRack: document.querySelector("#opposite-discard-rack"),
  rightDiscardRack: document.querySelector("#right-discard-rack"),
  recommendTitle: document.querySelector("#recommend-title"),
  recommendCopy: document.querySelector("#recommend-copy"),
  routeTotal: document.querySelector("#route-total"),
  routeGrid: document.querySelector("#route-grid"),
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
  allowChicken: document.querySelector("#allow-chicken"),
  allowSevenPairs: document.querySelector("#allow-seven-pairs"),
  allowThirteen: document.querySelector("#allow-thirteen"),
  quadAsPairs: document.querySelector("#quad-as-pairs"),
  concealedAddsFan: document.querySelector("#concealed-adds-fan"),
  minFan: document.querySelector("#min-fan"),
};

function init() {
  renderPalette();
  renderHand();
  renderTableState();
  renderEmptyResult();

  els.inputTarget.addEventListener("change", () => {
    state.inputTarget = els.inputTarget.value;
    renderPalette();
  });
  els.calculateButton.addEventListener("click", calculate);
  els.clearButton.addEventListener("click", clearHand);
  els.clearTableButton.addEventListener("click", clearTable);
  [els.allowChicken, els.allowSevenPairs, els.allowThirteen, els.quadAsPairs, els.concealedAddsFan, els.minFan].forEach((control) => {
    control.addEventListener("change", () => {
      state.rules = readRules();
      if (state.lastAnalysis) calculate();
    });
  });
}

function readRules() {
  return mergeRuleConfig({
    allowChickenHand: els.allowChicken.checked,
    allowSevenPairs: els.allowSevenPairs.checked,
    allowThirteenOrphans: els.allowThirteen.checked,
    sevenPairsAllowsQuadAsTwoPairs: els.quadAsPairs.checked,
    concealedAddsFan: els.concealedAddsFan.checked,
    minFan: Number(els.minFan.value),
  });
}

function clearHand() {
  state.handCounts = createEmptyCounts();
  state.lastAnalysis = null;
  renderPalette();
  renderHand();
  renderTableState();
  renderEmptyResult();
}

function clearTable() {
  state.tableState = createEmptyTableState();
  state.lastAnalysis = null;
  renderPalette();
  renderTableState();
  renderEmptyResult();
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
    button.addEventListener("click", () => {
      addTileToTarget(Number(button.dataset.tileId));
    });
  });
}

function renderPaletteTile(tile) {
  const handMode = state.inputTarget === "hand";
  const disabled = handMode && (state.handCounts[tile.id] >= 4 || countTiles(state.handCounts) >= 14);
  return `
    <button class="tile-button" type="button" data-tile-id="${tile.id}" data-suit="${tile.suit}" ${disabled ? "disabled" : ""} aria-label="选择 ${tile.label}">
      ${tile.label}
      ${state.handCounts[tile.id] ? `<span class="tile-count">${state.handCounts[tile.id]}</span>` : ""}
    </button>
  `;
}

function addTileToTarget(id) {
  if (state.inputTarget === "hand") {
    if (state.handCounts[id] >= 4 || countTiles(state.handCounts) >= 14) return;
    state.handCounts = addTile(state.handCounts, id);
  } else if (state.inputTarget === "myDiscards") {
    state.tableState.myDiscards.push(id);
  } else {
    const target = TABLE_TARGETS[state.inputTarget];
    const opponent = state.tableState.opponents.find((item) => item.id === target.opponentId);
    opponent.discards.push(id);
  }
  state.lastAnalysis = null;
  renderPalette();
  renderHand();
  renderTableState();
  renderEmptyResult();
}

function renderHand() {
  const tileIds = expandCounts(state.handCounts);
  const validation = validateHand(state.handCounts);
  els.handCount.textContent = validation.total;
  els.shantenValue.textContent = state.lastAnalysis?.current ? formatShanten(state.lastAnalysis.current.shanten) : "-";
  els.effectiveCount.textContent = state.lastAnalysis?.current ? state.lastAnalysis.current.effectiveDraws.remainingCount : "-";

  if (validation.total === 0) {
    setPill(els.validityPill, "等待录入", "neutral");
  } else if (validation.ok) {
    setPill(els.validityPill, "可计算", "good");
  } else {
    setPill(els.validityPill, validation.total < 13 ? "未满 13 张" : "牌数不合法", "warn");
  }

  els.handRack.classList.toggle("empty", tileIds.length === 0);
  els.handRack.innerHTML = tileIds.length ? tileIds.map(renderHandTile).join("") : "请选择 13 或 14 张牌";
  els.handRack.querySelectorAll("[data-remove-tile]").forEach((button) => {
    button.addEventListener("click", () => {
      state.handCounts = removeTile(state.handCounts, Number(button.dataset.removeTile));
      state.lastAnalysis = null;
      renderPalette();
      renderHand();
      renderTableState();
      renderEmptyResult();
    });
  });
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

  const validation = validateTableState(state.handCounts, state.tableState);
  if (validation.isValid) {
    els.tableErrors.className = "table-errors empty";
    els.tableErrors.textContent = "桌面状态合法，已用于修正剩余进张与弃牌危险度。";
  } else {
    els.tableErrors.className = "table-errors bad";
    els.tableErrors.textContent = validation.errors.join(" ");
  }
}

function renderDiscardRack(target, tiles) {
  const targetInfo = TABLE_TARGETS[target];
  const rack = els[targetInfo.rack];
  rack.classList.toggle("empty", tiles.length === 0);
  rack.innerHTML = tiles.length
    ? tiles.map((id, index) => renderTableTile(id, target, index)).join("")
    : "暂无";
  rack.querySelectorAll("[data-remove-table-tile]").forEach((button) => {
    button.addEventListener("click", () => {
      removeTableTile(button.dataset.tableTarget, Number(button.dataset.tableIndex));
    });
  });
}

function renderTableTile(id, target, index) {
  const tile = TILE_TYPES[id];
  return `
    <button class="mini-tile" type="button" data-remove-table-tile="${id}" data-table-target="${target}" data-table-index="${index}" data-suit="${tile.suit}" aria-label="移除${tile.label}">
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
  renderPalette();
  renderTableState();
  renderEmptyResult();
}

function calculate() {
  state.rules = readRules();
  const analysis = analyzeStrategy(state.handCounts, {
    rules: state.rules,
    tableState: state.tableState,
  });
  state.lastAnalysis = analysis;
  renderHand();
  renderTableState();

  if (!analysis.ok) {
    renderErrors(analysis.errors);
    return;
  }

  renderEffectiveDraws(analysis.current.effectiveDraws);
  renderWinLegality(analysis);
  renderFanSummary(analysis);
  renderRoutes(analysis);
  renderOpponentIntents(analysis);
  renderWaitDetail(analysis);
  renderCandidates(analysis);

  if (analysis.validation.total === 13) {
    els.recommendTitle.textContent = `${formatShanten(analysis.current.shanten)}，等待摸牌`;
    els.recommendCopy.textContent = "当前是 13 张手牌，已按全局可见牌修正进张剩余；摸入第 14 张后可比较四路线弃牌。";
    return;
  }

  const balanced = analysis.routes[STRATEGY_MODES.BALANCED]?.candidate;
  if (balanced) {
    els.recommendTitle.textContent = `平衡建议打 ${balanced.discardLabel}`;
    els.recommendCopy.textContent = balanced.explanations[STRATEGY_MODES.BALANCED];
  }
}

function renderWinLegality(analysis) {
  const win = analysis.winAnalysis;
  if (!win?.isWinning) {
    setPill(els.winStatusPill, "当前不可胡", "warn");
    els.winLegality.className = "legality-card";
    els.winLegality.innerHTML = `
      <strong>当前手牌未成胡</strong>
      <span>${analysis.validation.total === 13 ? "13 张手牌请查看听牌详情。" : "14 张手牌当前不可胡，可参考四路线弃牌。"}</span>
      <p>${win?.legalityReason ?? "当前手牌未成胡牌。"}</p>
    `;
    return;
  }

  setPill(els.winStatusPill, win.isLegalWin ? "当前可胡" : "当前不可胡", win.isLegalWin ? "good" : "bad");
  els.winLegality.className = "legality-card";
  els.winLegality.innerHTML = `
    <strong>${win.winTypeLabel}，${win.totalFan} Fan</strong>
    <span>${win.patterns.map((pattern) => pattern.label).join("、")}</span>
    <p>${win.legalityReason}</p>
  `;
}

function renderRoutes(analysis) {
  const available = Object.values(STRATEGY_MODES).map((mode) => analysis.routes[mode]).filter(Boolean);
  els.routeTotal.textContent = `${available.length} 条`;
  els.routeTotal.className = `pill ${available.length ? "good" : "neutral"}`;

  if (!available.length) {
    els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
      .map((mode) => `<article class="route-card empty">${STRATEGY_LABELS[mode]}等待 14 张手牌</article>`)
      .join("");
    return;
  }

  els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
    .map((mode) => {
      const route = analysis.routes[mode];
      if (!route) return `<article class="route-card empty">${STRATEGY_LABELS[mode]}等待 14 张手牌</article>`;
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
    els.candidateBody.innerHTML = `<tr><td colspan="7" class="empty-cell">14 张手牌时显示候选弃牌评分</td></tr>`;
    return;
  }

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
          <td>${candidate.ruleState}<br><span class="muted">防守分 ${candidate.defenseScore}</span></td>
          <td>${candidate.explanations[STRATEGY_MODES.DEFENSE]}<br><span class="muted">${candidate.explanations[STRATEGY_MODES.BALANCED]}</span></td>
        </tr>
      `,
    )
    .join("");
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
  els.routeGrid.innerHTML = `<article class="route-card empty">请先修正手牌或桌面录入错误</article>`;
  els.intentTotal.textContent = "0 项";
  els.intentTotal.className = "pill bad";
  els.opponentIntents.className = "intent-grid empty";
  els.opponentIntents.textContent = "牌局合法后显示对手倾向。";
  setPill(els.winStatusPill, "未通过", "bad");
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
  els.effectiveDraws.textContent = "请先修正手牌数量、单牌数量或桌面可见牌数量。";
  renderCandidates({ candidates: [] });
}

function renderEmptyResult() {
  els.recommendTitle.textContent = "录入 14 张手牌后点击计算";
  els.recommendCopy.textContent = "13 张手牌会显示向听、进张和听口合法性；14 张手牌会给出四路线弃牌建议。";
  els.routeTotal.textContent = "0 条";
  els.routeTotal.className = "pill neutral";
  els.routeGrid.innerHTML = Object.values(STRATEGY_MODES)
    .map((mode) => `<article class="route-card empty">${STRATEGY_LABELS[mode]}路线等待计算</article>`)
    .join("");
  els.intentTotal.textContent = "0 项";
  els.intentTotal.className = "pill neutral";
  els.opponentIntents.className = "intent-grid empty";
  els.opponentIntents.textContent = "录入桌面弃牌或明牌后显示基础倾向。";
  setPill(els.winStatusPill, "未计算", "neutral");
  els.winLegality.className = "legality-card empty";
  els.winLegality.textContent = "点击计算后显示当前手牌是否可胡、胡牌类型、番型和规则原因。";
  els.fanSummary.className = "fan-summary empty";
  els.fanSummary.textContent = "点击计算后显示当前番型或潜力。";
  setPill(els.waitStatusPill, "0 口", "neutral");
  els.waitDetail.className = "wait-detail empty";
  els.waitDetail.textContent = "13 张听牌或候选弃牌进入听牌后，显示每张胡牌是否合法。";
  els.drawTotal.textContent = "0 张";
  els.drawTotal.className = "pill neutral";
  els.effectiveDraws.className = "tile-list empty";
  els.effectiveDraws.textContent = "点击计算后显示扣除全局可见牌后的进张。";
  renderCandidates({ candidates: [] });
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

init();
