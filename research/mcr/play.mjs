import { expandCounts } from "/tiles.mjs";
import { face, tileArtUrl, tileNames } from "./tile_art.mjs";
import { initHandInput } from "./hand_input.mjs";

const $ = (id) => document.getElementById(id);
const winds = ["东", "南", "西", "北"];
const verbs = { discard: "打出", chow: "吃", pong: "碰", meldedKong: "明杠", concealedKong: "暗杠", addedKong: "补杠", pass: "过", hu: "和牌", huAttempt: "和牌请求（未结算）", flower: "补花", exhaustiveDraw: "牌墙耗尽，零分流局" };
let game = null;
let review = null;
let busy = false;
let ready = false;
let selectedIndex = null;
let hand = [];
let replayCatalog = null;
let playback = false;
let playbackMessage = "";
let newGamePlayers = [];
let coachSummary = null;
let practice = null;
let practiceFeedback = null;
let practiceQueue = [];
const tagLabels = { ron: "荣和", zimo: "自摸", draw: "流局", qianggang: "抢杠和", fan_qiangganghu: "抢杠和番种", bugang: "补杠", minggang: "明杠", angang: "暗杠", fan8_boundary: "恰好8番", multi_claim: "多人响应", multi_hu: "多家同时和牌", fan_gangshangkaihua: "杠上开花", fan_last_tile_zimo: "妙手回春", fan_last_tile_ron: "海底捞月", big_fan: "高番", gb_discrepancy: "和绝张门槛案例", gb_fan_diff: "和绝张番数案例" };

function tile(id, { index = null, drawn = false, latest = false, recommended = false } = {}) {
  const content = `<span class="tile-fallback" aria-hidden="true">${tileNames[id]}</span>` + face(id);
  if (index !== null) return `<button type="button" class="mcr-tile${drawn ? " drawn" : ""}${recommended ? " recommended" : ""}" data-index="${index}" title="${tileNames[id]}" aria-label="选择 ${tileNames[id]}" aria-pressed="false">${content}</button>`;
  return `<span class="mcr-tile${latest ? " latest-discard" : ""}" role="img" aria-label="${tileNames[id]}">${content}</span>`;
}

function actionLabel(action) {
  if (action.type === "huAttempt") return `和牌请求（原谱${action.reportedFan}番，未结算）`;
  return verbs[action.type] + (action.tiles ? " " + action.tiles.map((id) => tileNames[id]).join(" ") : action.tile === undefined ? "" : " " + tileNames[action.tile]);
}

function flowerTile(id, drawn = false) {
  return `<span class="mcr-tile flower-tile${drawn ? " drawn" : ""}" role="img" aria-label="花牌${id + 1}（尚未补出）" data-flower="${id}">${face()}<span class="flower-label" aria-hidden="true">花<br>${id + 1}</span></span>`;
}

function renderRecordSource(source) {
  $("record-source").hidden = !source;
  if (!source) return;
  const q = source.qualification;
  $("record-source-summary").textContent = `${source.referenceName} · ${q.label} · 归档 Elo ${q.elo}，第${q.rank}位，累计${q.rounds}盘。账号最近计分：${new Date(q.lastRatedAt || q.ratingAsOf).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })}；排名为固定存档快照。原场次：${source.title}。`;
  $("record-source-caveat").textContent = `${q.caveat} 已核对144张实体牌、补花、动作轨迹与终局番数／得分。八番分析显示非花有效番，终局总番包含实际花牌。训练参考只取该账号手动弃牌。 ${(source.importNotes || []).join(" ")}`;
  for (const [id, url] of [["record-original", source.originalUrl], ["record-archive", source.archiveUrl], ["record-roster", q.rosterUrl], ["record-rank", q.rankUrl]]) $(id).href = url;
  $("record-profile").hidden = !q.profileUrl;
  if (q.profileUrl) $("record-profile").href = q.profileUrl;
  const labels = source.style?.cases.map((code) => replayCatalog?.humanStyles?.[code] || code) || [];
  const bots = source.players.filter((name, seat) => seat !== source.referenceSeat && name.toUpperCase().startsWith("CHAGA")).length;
  $("record-style-summary").textContent = (labels.length ? `原谱整局回顾：${labels.join(" / ")}；用于找案例，不代表选手固定打法。` : "答题前隐藏本局后续打法标签，提交后对照实际选择。") + (bots ? ` 本局有${bots}家CHAGA命名对手，按人机同桌单列；只取参考选手行为出题。` : " 其他三家的真人身份未逐一核验。");
}

function render() {
  const view = practice || review || game;
  const obs = view?.observation;
  const external = !practice && review?.kind === "external";
  const study = practice?.kind === "study";
  const human = !!view?.source?.isHumanReference;
  const focus = external || study || human ? obs.player : 0;
  const players = view?.players || (!view ? newGamePlayers : []);
  const names = external || human ? view.source.players : study ? players.map(player => player.name) : ["你", ...[1, 2, 3].map((seat) => players[seat]?.name || "kdens3")];
  document.body.dataset.reference = human ? "human" : "model";
  renderRecordSource(human ? view.source : null);
  const reveal = obs?.result ? view.reveal : null;
  $("table").classList.toggle("is-playing", playback);
  $("table").classList.toggle("is-finished", !!obs?.result);
  const publicEvents = (obs?.events || []).filter((event) => event.type !== "draw");
  const latestEvent = publicEvents[publicEvents.length - 1];
  const riverRows = Math.max(1, Math.ceil(Math.max(...(obs?.discards || [[], [], [], []]).map((cards) => cards.length)) / 6));
  // Short desktop tables leave about 148px for each horizontal river.
  // Keep every discard visible as rows accumulate around the center panel.
  $("table").classList.toggle("has-long-rivers", riverRows > 3);
  $("table").style.setProperty("--dense-river-width", `${Math.min(27, Math.floor((148 - (riverRows - 1) * 3) / riverRows * .68))}px`);
  selectedIndex = null;
  hand = obs ? expandCounts(obs.concealedHand) : [];
  if (obs?.drawnTile !== null && obs?.phase === "draw" && obs?.currentPlayer === focus) {
    hand.splice(hand.indexOf(obs.drawnTile), 1);
    hand.push(obs.drawnTile);
  }
  const suggestionInHand = view?.suggestion?.type !== "discard" || hand.includes(view.suggestion.tile);
  $("hand").innerHTML = hand.map((id, index) => tile(id, { index, drawn: obs.phase === "draw" && obs.drawnTile !== null && index === hand.length - 1, recommended: !obs.result && suggestionInHand && view.suggestion?.type === "discard" && view.suggestion.tile === id })).join("");
  $("hand").innerHTML += (obs?.concealedFlowers || []).map((id) => flowerTile(id, obs.drawnFlower === id)).join("");
  for (let position = 0; position < 4; position++) {
    const seat = (focus + position) % 4;
    $("wind-" + position).textContent = winds[seat];
    $("wind-" + position).dataset.wind = seat;
    $("name-" + position).textContent = position === 0 ? `${winds[seat]}家 · ${names[seat]}` : names[seat];
    $("name-" + position).title = external || position === 0 || !players[seat]?.description ? names[seat] : players[seat].description;
    $("name-" + position).setAttribute("aria-label", external || position === 0 || !players[seat]?.description ? names[seat] : `${names[seat]}：${players[seat].description}`);
    const discards = obs?.discards[seat] || [];
    const river = $("river-" + position);
    river.dataset.wind = seat;
    river.innerHTML = '<span class="river-label"></span>' + (discards.length ? discards.map((id, index) => tile(id, {
      latest: latestEvent?.type === "discard" && latestEvent.player === seat && latestEvent.tile === id && index === discards.length - 1,
    })).join("") : '<span class="river-empty">未出牌</span>');
    river.querySelector(".river-label").textContent = `${winds[seat]}家 · ${discards.length}张`;
    river.setAttribute("role", "group");
    river.setAttribute("aria-label", `${winds[seat]}家 ${names[seat]}的弃牌，共${discards.length}张`);
    river.querySelectorAll(".mcr-tile").forEach((node, index) => {
      const description = `${winds[seat]}家 ${names[seat]} · 牌河第${index + 1}张：${tileNames[discards[index]]}${node.classList.contains("latest-discard") ? " · 最新弃牌" : ""}`;
      node.title = description;
      node.setAttribute("aria-label", description);
    });
    $("melds-" + position).innerHTML = (reveal?.melds[seat] || obs?.melds[seat] || []).map((meld) => `<span class="meld-group" aria-label="${meld.kongType === "concealed" ? "暗杠" : "副露"}">${meld.tiles ? meld.tiles.map((id) => tile(id)).join("") : '<span class="hint" style="color:var(--ivory)">暗杠</span>'}</span>`).join("");
    if (position) {
      const cards = reveal ? expandCounts(reveal.hands[seat]) : null;
      $("backs-" + position).classList.toggle("concealed", !reveal);
      $("backs-" + position).classList.toggle("revealed-hand", !!reveal);
      $("backs-" + position).innerHTML = cards ? cards.map((id) => tile(id)).join("") + (reveal.concealedFlowers?.[seat] || []).map((id) => flowerTile(id)).join("") : Array.from({ length: obs?.concealedCounts[seat] ?? 13 }, () => `<span aria-hidden="true">${face()}</span>`).join("");
      $("backs-" + position).setAttribute("aria-label", `${winds[seat]}家${reveal ? "最终手牌" : "暗手"}`);
    }
  }
  document.querySelectorAll(".compass-wind").forEach((node) => {
    const seat = (Number(node.dataset.seat) + focus) % 4;
    node.textContent = winds[seat];
    node.dataset.wind = seat;
    node.classList.toggle("active", !!obs && !obs.result && seat === obs.currentPlayer);
  });
  $("round-wind").textContent = obs ? `${winds[obs.roundWind]}风圈` : "东风圈";
  $("round-status").textContent = obs ? obs.result ? "本局结束" : "余牌 " + obs.remainingWallCounts.reduce((a, b) => a + b, 0) : "准备开局";
  if (study) $("round-status").textContent = "起手练习";
  const legal = practice ? practiceFeedback ? [] : obs.legalActions : review ? [] : obs?.legalActions || [];
  $("actions").innerHTML = (legal.some((action) => action.type === "discard") ? '<button id="discard" class="mcr-button primary-action" type="button" disabled>打出</button>' : "") + legal.map((action, index) => action.type === "discard" ? "" : `<button type="button" class="mcr-button${action.type === "hu" ? " primary-action" : ""}" data-action="${index}">${actionLabel(action)}</button>`).join("");
  $("turn-instruction").textContent = !obs ? "点击“新开一局”，开始练习" : obs.result ? "四家手牌已亮出，可复盘本局" : ["respond", "robKong"].includes(obs.phase) ? `${winds[obs.pending.player]}家${obs.phase === "robKong" ? "补杠" : "打出"}${tileNames[obs.pending.tile]}，请选择响应` : "点击手牌选择，再确认打出";
  if (review?.actualAction) $("turn-instruction").textContent = "复盘 · 当时选择：" + actionLabel(review.actualAction);
  if (external) $("turn-instruction").textContent = obs.result ? "牌谱回放 · 本局结束" : "只读回放 · 点击下一步查看动作后的牌桌";
  if (playback) $("turn-instruction").textContent = playbackMessage;
  if (practice) $("turn-instruction").textContent = practiceFeedback ? "已提交，可查看参考与牌形观察" : "针对训练：选择你的动作，提交后再看参考";
  const recent = [...publicEvents].reverse();
  $("public-log").innerHTML = recent.length ? recent.map((event, index) => `<li><span class="log-wind" data-wind="${event.player}">${event.type === "exhaustiveDraw" ? "局" : winds[event.player]}</span><span data-log-index="${index}"></span>${event.tile === undefined ? (event.tiles || []).map((id) => tile(id)).join("") : tile(event.tile)}</li>`).join("") : '<li class="quiet">' + (external ? "起手牌已就绪，点击下一步开始回看。" : obs ? "你是东家，先打出一张手牌。" : "开局后显示各家的公开动作。") + '</li>';
  document.querySelectorAll("[data-log-index]").forEach((node) => {
    const event = recent[Number(node.dataset.logIndex)];
    const source = event.fromPlayer ?? (event.type === "hu" ? event.source : undefined);
    node.textContent = event.type === "exhaustiveDraw" ? "牌墙耗尽，零分流局" : `${names[event.player]}：${event.type === "huAttempt" ? actionLabel(event) + (event.status === "below-minimum" ? "，未满足八番起和条件" : "") : verbs[event.type] || event.type}${event.type === "flower" ? `（累计${event.count}张）` : ""}${Number.isInteger(source) ? `（来自${winds[source]}家）` : ""}`;
  });
  $("scores").hidden = !obs?.result;
  $("patterns").hidden = !obs?.result;
  $("export").hidden = !obs?.result && !external;
  $("export").textContent = human ? "导出原始牌谱" : external ? "导出 Botzone JSON" : "导出整局牌谱";
  $("hint").hidden = !!obs?.result || !!review || !!practice;
  $("review-game").hidden = !obs?.result || !!review || !!practice;
  $("review-controls").hidden = !review || !!practice;
  $("review-comparison").hidden = practice ? !practiceFeedback?.comparison : !review?.actualAction;
  $("coach-open-review").hidden = external && !human;
  $("coach-open-review").textContent = human ? "参赛者复盘与训练" : "教练复盘";
  $("coach-game").hidden = !obs?.result || external || !!practice;
  $("practice-controls").hidden = !practice;
  $("review-seat-label").hidden = !external;
  $("replay-context").hidden = !external;
  $("advice-heading").textContent = practice ? practiceFeedback ? study && !practiceFeedback.comparison ? "手牌分析" : "本题参考" : "先独立作答" : obs?.result ? "本局结算" : human ? "原谱参赛者选择" : external ? "本步动作" : "策略建议";
  $("step-actions").hidden = !external || !!obs.result;
  $("step-actions").replaceChildren();
  $("save-status").textContent = practice ? practice.attempt ? `本题已练 ${practice.attempt.attempts} 次 · 进度已保存` : "训练只读，不推进当前局" : external ? "外部牌谱 · 只读回放" : review ? "历史对局 · 只读复盘" : game?.savedAt ? "已自动保存 " + new Date(game.savedAt).toLocaleTimeString("zh-CN") : "每步自动保存，重启后可继续";
  $("opponents-note").textContent = external ? "正在回看比赛原始动作" : players.some((player) => player && player.id !== "ensemble") ? `三家对手：${names.slice(1).join(" / ")}` : "三家对手：原版 kdens3 集成";
  $("rules-note").textContent = human ? "国标 · 含花 · 8番起和（不计花）" : "国标 · 无花 · 8番起和";
  if (human) $("opponents-note").textContent = `参考席位：${winds[view.source.referenceSeat]}家 ${view.source.referenceName} · 原谱实际选择`;
  if (study) { $("opponents-note").textContent = "独立手牌练习 · 桌面信息未录入"; $("public-log").textContent = "未录入公开弃牌与副露，按门清起手局面练习。"; }
  if (review && !practice) {
    $("review-position").textContent = external ? `回放 · 步骤 ${review.index} / ${review.total}` : review.index === review.total ? "复盘 · 本局结算" : `复盘 · 决策 ${review.index + 1} / ${review.total}`;
    $("review-index").max = review.total;
    $("review-index").value = review.index;
    $("review-comparison").textContent = review.actualAction ? `实际${actionLabel(review.actualAction)}。${actionLabel(review.actualAction) === actionLabel(review.suggestion) ? "与模型建议相同" : "与模型建议不同"}；当时${review.hintUsed ? "已" : "未"}查看建议。` : "";
    if (external) {
      $("review-seat").value = review.seat;
      $("replay-context").textContent = `${review.source.source === "golden" ? "边界案例" : review.source.filename} · 对局 ${review.gameId}${human ? ` · 原动作 ${review.sourceStep}` : ""} · ${review.source.tags.map((tag) => tagLabels[tag] || tag).join(" / ")}`;
      for (const move of review.actualActions) {
        const row = document.createElement("li");
        row.textContent = `${winds[move.player]}家 ${names[move.player]}：${actionLabel(move.action)}`;
        $("step-actions").append(row);
      }
    }
  }
  if (obs?.result) {
    const result = obs.result;
    const reason = { SELF_DRAW: "自摸", DISCARD_WIN: "荣和", ROBBING_KONG: "抢杠和", EXHAUSTIVE_DRAW: "流局" }[result.reason];
    $("advice-content").innerHTML = `<div><strong>${result.winner === null ? "流局" : winds[result.winner] + "家" + reason}</strong><p>${result.scoring ? result.scoring.totalFan + " 番，已按国标规则结算。" : "无人和牌，本局得分均为 0。"}</p></div>`;
    $("scores").innerHTML = result.scores.map((score, seat) => `<span>${winds[seat]}家${seat === focus ? external || human ? " · 当前视角" : " · 你" : ""}</span><strong class="${score > 0 ? "score-win" : score < 0 ? "score-loss" : ""}">${score > 0 ? "+" : ""}${score}</strong>`).join("");
    $("patterns").textContent = (result.scoring?.patterns || []).map((pattern) => `${pattern.name} ${pattern.total}番`).join(" · ");
  } else if (practice && !practiceFeedback) {
    $("advice-content").textContent = human ? "先选择本步动作。提交后会显示原谱参赛者选择，并独立比较向听、进张与八番条件。" : "先选择本步动作。提交后会显示模型参考、候选偏好和牌形取舍。";
  } else if (external && !view?.suggestion) {
    $("advice-content").innerHTML = '<p>这里记录本步各家的实际选择。点击下一步后，牌桌会呈现这些动作的执行结果。</p>';
    if (view.coachingUnavailableReason) $("advice-content").textContent = view.coachingUnavailableReason;
  } else if (view?.suggestion && !suggestionInHand) {
    $("advice-content").textContent = "建议与当前手牌不一致，请重新载入对局。";
  } else if (view?.suggestion) {
    const advice = view.suggestion;
    $("advice-content").innerHTML = (advice.tile === undefined ? "" : tile(advice.tile)) + `<div><strong>${human ? "原谱" : "建议"}${actionLabel(advice)}</strong><p>${human ? "原始实战选择" : "来自 kdens3 · 合法动作选择"}</p></div>`;
    const coach = practiceFeedback || view.coaching;
    if (coach?.referenceEfficiency) $("advice-content").querySelector("p").textContent = efficiencyLabel(coach.referenceEfficiency);
    else if (coach?.facts?.[0]) $("advice-content").querySelector("p").textContent = coach.facts[0];
    $("hint").textContent = "已显示本步建议";
  } else {
    $("advice-content").innerHTML = `<p>${obs ? "先独立判断，也可以查看模型建议。" : "先开一局，再查看模型的动作选择。"}</p>`;
    $("hint").textContent = "查看建议";
  }
  renderCoaching(practiceFeedback || (!practice && view?.coaching));
  if (practice) {
    $("practice-position").textContent = study ? "独立手牌练习" : `针对训练 · ${practice.topic || "综合判断"} · 决策 ${practice.index + 1}`;
    $("practice-prompt").textContent = practice.prompt;
    $("practice-next").hidden = study || practiceQueue.length <= 1;
    $("practice-return").textContent = study ? "返回当前局" : "返回复盘";
    $("practice-retry").textContent = study && !practiceFeedback?.comparison ? "遮住参考练一题" : "再练一次";
    if (practiceFeedback?.comparison) $("review-comparison").textContent = `${actionLabel(practiceFeedback.comparison.actual)}。${practiceFeedback.comparison.message}`;
  }
  $("practice-assessment").hidden = !practice || !practiceFeedback?.focus;
  $("practice-assessment").textContent = practiceFeedback?.focus ? `${practiceFeedback.focus.message} ${practiceFeedback.focus.caveat}` : "";
  updateControls();
}

function updateControls() {
  $("new-game").disabled = busy || !ready;
  $("history").disabled = busy || !ready;
  $("hand-input-toggle").disabled = busy || !ready;
  $("replay-library-toggle").disabled = busy || !ready;
  $("replay-file").disabled = busy || !ready;
  $("replay-import").disabled = busy || !ready || !$("replay-file").files.length;
  $("replay-source").disabled = busy;
  $("replay-tag").disabled = busy;
  for (const id of ["replay-player", "replay-style"]) $(id).disabled = busy || !["all", "human"].includes($("replay-source").value) || !replayCatalog?.humanPlayers?.length;
  $("review-seat").disabled = busy;
  $("hint").disabled = busy || !game || !!game.suggestion || !!game.observation.result;
  $("export").disabled = busy;
  $("review-game").disabled = busy;
  $("review-prev").disabled = busy || !review || review.index === 0;
  $("review-next").disabled = busy || !review || review.index === review.total;
  $("review-return").disabled = busy;
  $("review-index").disabled = busy;
  for (const id of ["coach-game", "coach-open-review", "coach-close", "practice-return", "practice-next"]) $(id).disabled = busy;
  $("coach-filter").disabled = busy;
  $("coach-start").disabled = busy || !visibleCoachCards().length;
  $("practice-retry").disabled = busy || !practiceFeedback;
  document.querySelectorAll("[data-coach-practice], [data-coach-review]").forEach((node) => { node.disabled = busy; });
  const canDiscard = practice ? !practiceFeedback && practice.observation.legalActions.some((action) => action.type === "discard") : !review && game?.observation.legalActions.some((action) => action.type === "discard");
  document.querySelectorAll("#hand button").forEach((button) => { button.disabled = busy || !canDiscard; });
  document.querySelectorAll("#actions button").forEach((button) => { button.disabled = busy || (button.id === "discard" && selectedIndex === null); });
  $("table").setAttribute("aria-busy", String(busy));
}

function efficiencyLabel(metrics) {
  return `${metrics.shanten === 0 ? "听牌 · 0向听" : `${metrics.shanten}向听`} · ${metrics.effectiveTypes}种进张，${metrics.effectiveCount}张未见`;
}

function coachText(parent, tag, text, className = "") {
  const node = document.createElement(tag); node.textContent = text; node.className = className; parent.append(node); return node;
}

function renderImprovingTiles(parent, metrics) {
  const tiles = document.createElement("div"); tiles.className = "efficiency-tiles";
  for (const item of metrics.improvingTiles) {
    const chip = document.createElement("span"); chip.className = "efficiency-tile" + (item.unseen ? "" : " efficiency-dead");
    chip.innerHTML = tile(item.tile); coachText(chip, "span", `×${item.unseen}`);
    chip.title = `${tileNames[item.tile]}：已知${4 - item.unseen}张，未见${item.unseen}张${item.unseen ? "" : "，不计入进张数量"}`;
    chip.setAttribute("aria-label", chip.title); tiles.append(chip);
  }
  parent.append(tiles);
}

function renderWaits(parent, metrics) {
  for (const wait of metrics.waits) {
    const row = document.createElement("div"); row.className = "efficiency-wait";
    coachText(row, "strong", `${tileNames[wait.tile]} · 未见${wait.unseen}张${wait.unseen ? "" : "（已见尽）"}`);
    for (const [key, label] of [["selfDraw", "自摸"], ["discard", "荣和"]]) {
      const score = wait[key];
      coachText(row, "p", `${label}：${score.isWinning ? `${score.fan}番 · ${score.legal ? "达到八番" : `还差${score.missing}番`}` : "未成和型"}`, score.legal ? "fan-legal" : "fan-short");
      coachText(row, "p", score.patterns.map((pattern) => `${pattern.name}${pattern.total}番`).join("、"), "coach-basis");
    }
    parent.append(row);
  }
}

function renderEfficiency(coach) {
  const root = $("coach-efficiency"); root.replaceChildren();
  const data = coach?.efficiency;
  if (!data) return;
  const selected = coach.referenceEfficiency || data.standing;
  const box = document.createElement("div"); box.className = "coach-efficiency"; root.append(box);
  coachText(box, "p", coach.referenceEfficiency ? `${coach.label}后` : "当前暗手 · 未执行吃碰杠响应", "efficiency-title");
  if (selected) {
    coachText(box, "p", efficiencyLabel(selected), "efficiency-value");
    coachText(box, "p", `最近和型：${selected.forms.join("、")}`, "coach-basis");
    renderImprovingTiles(box, selected);
    coachText(box, "p", "上列数字为未见余量，包含对手暗手；不是牌墙实际剩余。", "coach-basis");
    if (selected.shanten === 0) {
      coachText(box, "p", `普通条件达到八番：自摸${selected.selfDrawCount}张，荣和${selected.discardCount}张未见。`);
      const details = document.createElement("details"); coachText(details, "summary", "逐张核对八番条件");
      renderWaits(details, selected);
      box.append(details);
    } else {
      coachText(box, "p", "尚未听牌：完成形状前，暂不推测最终番数；成形后还需满足八番。", "coach-basis");
    }
  } else {
    coachText(box, "p", "吃碰杠后的牌效会在动作完成、进入弃牌决策时重算；杠后补牌当前未知。", "coach-basis");
  }
  if (data.currentHuAllowed) coachText(box, "p", "当前裁判允许和牌，已满足本步实际成胡条件。", "efficiency-value");
  if (coach.comparison?.efficiency) {
    const actual = coach.comparison.efficiency;
    const comparison = coachText(box, "div", `实际${coach.comparison.actualLabel}后：${efficiencyLabel(actual)}。`, "efficiency-comparison");
    if (actual.shanten === 0) coachText(comparison, "p", `八番等待：普通自摸${actual.selfDrawCount}张、荣和${actual.discardCount}张未见。`, "coach-basis");
    if (coach.comparison.status !== "match") {
      const details = document.createElement("details"); coachText(details, "summary", "查看实际弃牌的进张与番数");
      renderImprovingTiles(details, actual); renderWaits(details, actual); comparison.append(details);
    }
    coachText(comparison, "p", "只比较当时的牌效，不据此判定防守、做番或模型选择对错。", "coach-basis");
  }
  const visibility = document.createElement("details"); coachText(visibility, "summary", "查看34种牌的可见余量");
  const counts = document.createElement("div"); counts.className = "efficiency-tiles";
  for (let id = 0; id < 34; id++) {
    const chip = document.createElement("span"); chip.className = "efficiency-tile";
    chip.innerHTML = tile(id); coachText(chip, "span", `×${data.unseenCounts[id]}`);
    chip.title = `${tileNames[id]}：自己暗手与已知明牌共${data.visibleCounts[id]}张，未见${data.unseenCounts[id]}张`;
    chip.setAttribute("aria-label", chip.title); counts.append(chip);
  }
  visibility.append(counts); box.append(visibility);
  const notes = document.createElement("details"); coachText(notes, "summary", "计算口径与八番假设");
  for (const note of data.notes) coachText(notes, "p", note, "coach-basis");
  box.append(notes);
}

function renderCoaching(coach) {
  $("coach-details").hidden = !coach;
  $("coach-details").querySelector("summary").textContent = coach?.referenceKind === "human-record" ? "原谱选择、国标牌效与八番条件" : "国标牌效、八番与候选偏好";
  $("coach-facts").replaceChildren();
  $("coach-candidates").replaceChildren();
  renderEfficiency(coach);
  if (!coach) return;
  for (const fact of coach.facts) {
    const item = document.createElement("li"); item.textContent = fact; $("coach-facts").append(item);
  }
  if (coach.comparison && coach.comparison.status !== "match") {
    const item = document.createElement("li");
    item.textContent = `你的选择：${coach.comparison.actualLabel}。${coach.comparison.facts[0]}`;
    $("coach-facts").append(item);
  }
  for (const issue of coach.focus?.issues || []) coachText($("coach-facts"), "li", `${issue.topic}：${issue.reason}`);
  for (const candidate of coach.candidates.slice(0, 5)) {
    const row = document.createElement("div"); row.className = "coach-candidate";
    const label = document.createElement("span"); label.textContent = actionLabel(candidate.action);
    const score = document.createElement("strong"); score.textContent = `模型偏好 ${(candidate.probability * 100).toFixed(1)}%`;
    row.append(label, score);
    if (candidate.efficiency) coachText(row, "small", efficiencyLabel(candidate.efficiency));
    $("coach-candidates").append(row);
  }
  if (coach.efficiency?.discards.length) {
    const details = document.createElement("details"); coachText(details, "summary", "比较全部合法弃牌的牌效");
    const list = document.createElement("div"); list.className = "efficiency-all";
    for (const item of [...coach.efficiency.discards].sort((a, b) => a.shanten - b.shanten || b.effectiveCount - a.effectiveCount)) {
      coachText(list, "p", `${actionLabel(item.action)}：${efficiencyLabel(item)}${item.shanten === 0 ? `；八番自摸${item.selfDrawCount}张／荣和${item.discardCount}张` : ""}`);
    }
    details.append(list); $("coach-candidates").append(details);
  }
  $("coach-basis").textContent = (coach.candidates.length || coach.referenceKind === "human-record" ? "" : "旧存档未记录候选概率，保留原建议与牌形观察。") + coach.basis;
  if (coach.comparison && !practice) $("review-comparison").textContent = `实际${coach.comparison.actualLabel}。${coach.comparison.message}` + (coach.referenceKind === "human-record" ? "" : `当时${review?.hintUsed ? "已" : "未"}查看建议。`);
}

function visibleCoachCards() {
  const filter = $("coach-filter").value;
  return (coachSummary?.questions || []).filter((card) => filter === "all" || (filter === "focus" ? card.focus.isFocus : card.focus.issues.some((issue) => issue.code === filter)));
}

function renderCoachSummary() {
  if (!coachSummary) return;
  const human = coachSummary.source.kind === "human-record";
  $("coach-heading").textContent = human ? "高分参赛者复盘与题库" : "国标教练复盘";
  $("coach-overview").innerHTML = `<span><strong>${coachSummary.total}</strong> 次${human ? "原谱弃牌" : "决策"}</span><span><strong>${coachSummary.focusCount}</strong> ${human ? "道主题题" : "步牌效重点"}</span><span><strong>${coachSummary.focusPracticed}</strong> 道重点已练</span>` + (human ? "" : `<span><strong>${coachSummary.different}</strong> 步模型分歧</span>`);
  $("coach-topics").textContent = (coachSummary.topics.length ? "训练主题：" + coachSummary.topics.map((topic) => `${topic.name} ${topic.count}次`).join("、") + "。" : "本局未触发牌效重点筛选条件。") + coachSummary.note;
  $("coach-source").textContent = `题目来源：${coachSummary.source.label}。对照：${coachSummary.source.reference}。`;
  const counts = Object.fromEntries(coachSummary.topics.map((topic) => [topic.code, topic.count]));
  const labels = { focus: "牌效重点", all: "全部决策", shanten: "向听取舍", ukeire: "进张比较", "eight-fan": "八番条件", "dead-wait": "可见余量", "win-opportunity": "成胡机会" };
  for (const option of $("coach-filter").options) option.textContent = `${labels[option.value]}（${option.value === "all" ? coachSummary.total : option.value === "focus" ? coachSummary.focusCount : counts[option.value] || 0}）`;
  $("coach-questions").replaceChildren();
  const cards = visibleCoachCards();
  $("coach-empty").hidden = cards.length > 0;
  $("coach-start").disabled = busy || !cards.length;
  $("coach-start").textContent = cards.some((card) => card.attempt) ? "继续针对训练" : "开始针对训练";
  const statuses = human ? { match: "原谱参赛者实际选择 · 仅作参考", close: "原谱取舍", different: "原谱取舍" } : { match: "与模型参考一致", close: "模型候选接近", different: "与模型参考不同" };
  for (const card of cards) {
    const row = document.createElement("li"); row.dataset.focus = card.focus.isFocus;
    const label = document.createElement("span");
    coachText(label, "strong", `决策 ${card.index + 1} · ${card.focus.issues.map((issue) => issue.topic).join(" / ") || "自由复盘"}`);
    for (const issue of card.focus.issues.slice(0, 2)) coachText(label, "p", issue.reason);
    coachText(label, "small", `${statuses[card.status]}${card.attempt ? ` · 已练${card.attempt.attempts}次` : ""}`);
    row.append(label);
    for (const [key, text] of [["coachReview", "回看"], ["coachPractice", "练一题"]]) {
      const button = document.createElement("button"); button.type = "button"; button.className = "mcr-button";
      button.dataset[key] = card.index; button.textContent = text; row.append(button);
    }
    $("coach-questions").append(row);
  }
}

async function showCoach(gameId = (review || game).gameId) {
  await perform(async () => {
    coachSummary = (await api("/coach/summary?gameId=" + encodeURIComponent(gameId))).summary;
    if (coachSummary.source.kind === "human-record") {
      review = (await api(`/game/review?gameId=${encodeURIComponent(gameId)}&index=0`)).review;
      practice = null; practiceFeedback = null; render();
    }
    renderCoachSummary(); $("coach-panel").hidden = false; hideHistory(); hideReplayLibrary();
    $("coach-panel").scrollIntoView({ block: "start" });
  }, "正在整理教练复盘…");
}

async function startPractice(index, queue = visibleCoachCards().map((card) => card.index)) {
  await perform(async () => {
    practice = (await api(`/coach/question?gameId=${encodeURIComponent(coachSummary.gameId)}&index=${index}`)).question;
    const task = practice.exercises?.find((item) => item.code === $("coach-filter").value);
    if (task) { practice.topic = task.topic; practice.prompt = task.prompt; }
    practiceFeedback = practice.feedback;
    practiceQueue = queue;
    if (practiceFeedback) practice.suggestion = practiceFeedback.suggestion;
    $("coach-panel").hidden = true; render(); $("practice-controls").scrollIntoView({ block: "start" });
  }, "正在准备针对训练…");
}

async function answerPractice(action) {
  await perform(async () => {
    const result = practice.kind === "study" ? await api("/coach/hand/answer", { studyId: practice.studyId, action }) : await api("/coach/answer", { gameId: practice.gameId, index: practice.index, action });
    practiceFeedback = result.coaching; practice.attempt = result.attempt; practice.suggestion = result.coaching.suggestion;
    render(); $("coach-details").open = true;
  }, "正在对照本题参考…");
}

$("coach-game").addEventListener("click", () => showCoach());
$("coach-open-review").addEventListener("click", () => showCoach());
$("coach-close").addEventListener("click", () => { $("coach-panel").hidden = true; });
$("coach-filter").addEventListener("change", renderCoachSummary);
$("coach-start").addEventListener("click", () => {
  const cards = visibleCoachCards();
  const next = cards.find((card) => !card.attempt) || cards[0];
  if (next) startPractice(next.index);
});
$("coach-questions").addEventListener("click", (event) => {
  const button = event.target.closest("button"); if (!button || busy) return;
  if (button.dataset.coachPractice !== undefined) startPractice(Number(button.dataset.coachPractice));
  else if (button.dataset.coachReview !== undefined) showReview(coachSummary.gameId, Number(button.dataset.coachReview));
});
$("practice-retry").addEventListener("click", () => { practiceFeedback = null; practice.suggestion = null; render(); });
$("practice-next").addEventListener("click", () => {
  const position = practiceQueue.indexOf(practice.index);
  if (practiceQueue.length) startPractice(practiceQueue[(position + 1) % practiceQueue.length], practiceQueue);
});
$("practice-return").addEventListener("click", () => perform(async () => {
  if (practice.kind === "study") {
    game = (await api("/game")).game; practice = null; practiceFeedback = null; review = null; render(); return;
  }
  const id = practice.gameId;
  review = (await api(`/game/review?gameId=${encodeURIComponent(id)}&index=${practice.index}`)).review;
  practice = null; practiceFeedback = null;
  coachSummary = (await api("/coach/summary?gameId=" + encodeURIComponent(id))).summary;
  renderCoachSummary(); $("coach-panel").hidden = false; render(); $("coach-panel").scrollIntoView({ block: "start" });
}, "正在返回教练复盘…"));

async function api(path, payload) {
  const response = await fetch(path, payload === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rulesetId: "mcr-botzone", ...payload }),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 409) {
      const current = await api("/game");
      game = current.game;
      render();
    }
    throw new Error(data.error || "本地服务暂不可用，请稍后重试。");
  }
  return data;
}

async function perform(task, status = "模型思考中…") {
  if (busy) return;
  busy = true;
  $("message").textContent = "";
  $("service-status").textContent = status;
  updateControls();
  let success = false;
  try { await task(); success = true; }
  catch (error) { $("message").textContent = error.message; }
  finally { busy = false; $("service-status").textContent = ready ? "本地模型已就绪" : "服务连接失败"; updateControls(); }
  return success;
}

async function move(action) {
  await perform(async () => {
    const data = await api("/game/action", { gameId: game.gameId, revision: game.revision, action });
    try {
      playback = true;
      $("service-status").textContent = "正在依次出牌…";
      for (const frame of data.frames || []) {
        const events = frame.observation.events.filter((event) => event.type !== "draw");
        const event = events[events.length - 1];
        playbackMessage = event ? `${winds[event.player]}家${verbs[event.type] || event.type}${event.tile === undefined ? "" : " " + tileNames[event.tile]}` : "牌桌更新中…";
        game = { ...frame, savedAt: data.game.savedAt };
        render();
        if (frame.revision !== data.game.revision) await new Promise((resolve) => setTimeout(resolve, event?.player === 0 ? 320 : 760));
      }
    } finally {
      playback = false;
      playbackMessage = "";
      game = data.game;
      render();
    }
  });
}

$("hand").addEventListener("click", (event) => {
  const button = event.target.closest("[data-index]");
  if (!button || busy || button.disabled) return;
  selectedIndex = Number(button.dataset.index);
  document.querySelectorAll("#hand [data-index]").forEach((node) => node.setAttribute("aria-pressed", String(Number(node.dataset.index) === selectedIndex)));
  $("turn-instruction").textContent = `已选择 ${tileNames[hand[selectedIndex]]}，确认后打出`;
  updateControls();
});
$("actions").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled || busy) return;
  const action = button.id === "discard" && selectedIndex !== null ? { type: "discard", tile: hand[selectedIndex] } : button.dataset.action !== undefined ? (practice || game).observation.legalActions[Number(button.dataset.action)] : null;
  if (action) practice ? answerPractice(action) : move(action);
});
$("new-game").addEventListener("click", () => {
  if (game && !game.observation.result) {
    $("new-game").hidden = true;
    const confirmation = document.createElement("span");
    confirmation.className = "table-actions";
    confirmation.innerHTML = '<span class="hint">当前局会保留在记录中，另开一局？</span><button class="mcr-button" data-replace="yes">新开</button><button class="mcr-button" data-replace="no">继续本局</button>';
    $("new-game").after(confirmation);
    confirmation.addEventListener("click", (event) => {
      const choice = event.target.closest("[data-replace]");
      if (!choice) return;
      confirmation.remove();
      $("new-game").hidden = false;
      if (choice.dataset.replace === "yes") startGame();
    });
  } else startGame();
});
async function startGame() {
  await perform(async () => { game = (await api("/game/new", {})).game; review = null; practice = null; practiceFeedback = null; $("coach-panel").hidden = true; hideHistory(); hideReplayLibrary(); render(); }, "正在开局…");
}
$("hint").addEventListener("click", () => perform(async () => {
  game = (await api("/game/hint", { gameId: game.gameId, revision: game.revision })).game;
  render();
}));
$("export").addEventListener("click", () => perform(async () => {
  const id = (review || game).gameId;
  const replay = await api(review?.kind === "external" ? "/replays/export?replayId=" + encodeURIComponent(review.replayId) : "/game/replay?gameId=" + encodeURIComponent(id));
  const url = URL.createObjectURL(new Blob([JSON.stringify(replay, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = `tingjing-mcr-${id}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}, "正在导出…"));

function hideHistory() {
  $("saved-games").hidden = true;
  $("history").setAttribute("aria-expanded", "false");
}

async function showReview(id, index = 0) {
  await perform(async () => {
    review = (await api(`/game/review?gameId=${encodeURIComponent(id)}&index=${index}`)).review;
    practice = null; practiceFeedback = null;
    hideHistory();
    hideReplayLibrary();
    render();
  }, "正在加载复盘…");
}
$("history").addEventListener("click", () => {
  if (!$("saved-games").hidden) { hideHistory(); return; }
  perform(async () => {
    hideReplayLibrary();
    const data = await api("/games");
    $("save-list").replaceChildren();
    if (!data.games.length) $("save-list").textContent = "还没有对局，开局后会自动保存。";
    for (const saved of data.games) {
      const row = document.createElement("div");
      row.className = "save-row";
      const description = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = new Date(saved.savedAt).toLocaleString("zh-CN");
      const detail = document.createElement("span");
      detail.textContent = saved.finished ? `已结束 · 你的得分 ${saved.scores[0] > 0 ? "+" : ""}${saved.scores[0]} · ${saved.decisions} 次决策` : `进行中 · 已完成 ${saved.decisions} 次决策`;
      description.append(title, detail);
      const button = document.createElement("button");
      button.className = "mcr-button";
      button.textContent = saved.finished ? "复盘" : "继续对局";
      button.dataset.savedId = saved.gameId;
      button.dataset.finished = String(saved.finished);
      row.append(description, button);
      $("save-list").append(row);
    }
    $("saved-games").hidden = false;
    $("history").setAttribute("aria-expanded", "true");
  }, "正在读取存档…");
});
$("save-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-saved-id]");
  if (!button || busy) return;
  if (button.dataset.finished === "true") showReview(button.dataset.savedId);
  else perform(async () => {
    game = (await api("/game/load", { gameId: button.dataset.savedId })).game;
    review = null; practice = null; practiceFeedback = null; $("coach-panel").hidden = true; hideHistory(); hideReplayLibrary(); render();
  }, "正在恢复对局…");
});
$("review-game").addEventListener("click", () => showReview(game.gameId));
function navigateReview(index, seat = review.seat || 0) {
  return review.kind === "external" ? showExternalReview(review.replayId, index, seat) : showReview(review.gameId, index);
}
$("review-prev").addEventListener("click", () => navigateReview(review.index - 1));
$("review-next").addEventListener("click", () => navigateReview(review.index + 1));
$("review-index").addEventListener("change", () => navigateReview(Number($("review-index").value)));
$("review-seat").addEventListener("change", () => navigateReview(review.index, Number($("review-seat").value)));
$("review-return").addEventListener("click", () => perform(async () => {
  game = (await api("/game")).game; review = null; practice = null; $("coach-panel").hidden = true; render();
}, "正在返回对局…"));

function hideReplayLibrary() {
  $("replay-library").hidden = true;
  $("replay-library-toggle").setAttribute("aria-expanded", "false");
}

function renderReplayCatalog() {
  if (!replayCatalog) return;
  const source = $("replay-source").value;
  const humanFilters = ["all", "human"].includes(source);
  const profiles = replayCatalog.humanPlayers || [];
  let playerId = humanFilters ? $("replay-player").value : "";
  $("replay-player").replaceChildren(new Option(`全部选手（${profiles.length}）`, ""));
  for (const profile of profiles) $("replay-player").add(new Option(`${profile.name}（${profile.games}局）`, profile.playerId));
  if (!profiles.some((p) => p.playerId === playerId)) playerId = "";
  $("replay-player").value = playerId;
  const byPlayer = replayCatalog.games.filter((item) => (source === "all" || item.source === source) && (!playerId || item.referencePlayer === playerId));
  let style = humanFilters ? $("replay-style").value : "";
  const styles = replayCatalog.humanStyles || {};
  $("replay-style").replaceChildren(new Option("全部打法案例", ""));
  for (const [code, label] of Object.entries(styles)) $("replay-style").add(new Option(`${label}（${byPlayer.filter((g) => g.style?.cases.includes(code)).length}）`, code));
  if (!(style in styles)) style = "";
  $("replay-style").value = style;
  $("replay-player-summary").hidden = !humanFilters || !profiles.length;
  const profile = profiles.find((p) => p.playerId === playerId);
  $("replay-player-summary").textContent = profile ? `${profile.name} · 归档Elo ${profile.qualification.elo}，第${profile.qualification.rank}位。所选${profile.sessions}组场次中${profile.games}局已通过校验，${profile.rejectedRounds}局隔离；${profile.manualDecisions}个手动弃牌决策。${profile.openRounds}局有明副露、${profile.closedRounds}局门清；吃${profile.calls.chow}次、碰${profile.calls.pong}次、杠${profile.calls.meldedKong + profile.calls.addedKong + profile.calls.concealedKong}次。${profile.chagaRounds ? `其中${profile.chagaRounds}局含CHAGA命名对手，按人机同桌单列。` : ""}仅样本统计，不能据此判断进攻、防守或水平。` : profiles.map((p) => `${p.name}：${p.games}局 / ${p.manualDecisions}个决策`).join("；") + "。打法案例是整局回顾标签；训练答题前隐藏本局后续标签。";
  let tag = $("replay-tag").value;
  const available = byPlayer.filter((item) => !style || item.style?.cases.includes(style));
  const counts = new Map();
  for (const item of available) for (const key of new Set(item.tags)) counts.set(key, (counts.get(key) || 0) + 1);
  $("replay-tag").replaceChildren(new Option("全部标签", ""));
  for (const [key, count] of counts) $("replay-tag").add(new Option(`${tagLabels[key] || key}（${count}）`, key));
  if (!counts.has(tag)) tag = "";
  $("replay-tag").value = tag;
  const games = available.filter((item) => !tag || item.tags.includes(tag));
  $("replay-count").textContent = `显示 ${games.length} 局`;
  $("replay-list").replaceChildren();
  if (!games.length) $("replay-list").textContent = "暂无符合条件的牌谱，可以切换筛选或导入文件。";
  for (const item of games) {
    const row = document.createElement("div");
    row.className = "save-row";
    const description = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = item.source === "human" ? `${item.referenceName} · 高分参赛者牌谱 · ${item.gameId}` : item.source === "golden" ? `边界案例 · ${item.gameId}` : `${item.filename} · ${item.gameId}`;
    const detail = document.createElement("span");
    detail.className = "replay-detail";
    detail.textContent = item.source === "human" ? `${item.decisions}个手动弃牌决策 · ${(item.style?.cases || []).map((code) => styles[code] || code).join(" / ") || "自由取舍"} · ${item.chagaOpponents ? "含CHAGA对手 · " : ""}${item.qualification.label} · 含花国标` : item.tags.map((key) => tagLabels[key] || key).join(" / ");
    description.append(title, detail);
    const button = document.createElement("button");
    button.className = "mcr-button";
    button.textContent = "回看";
    button.dataset.replayId = item.replayId;
    if (item.source === "human") button.dataset.replaySeat = item.referenceSeat;
    row.append(description, button);
    if (item.source === "human") {
      const training = document.createElement("button"); training.className = "mcr-button"; training.textContent = "针对训练"; training.dataset.humanCoach = item.replayId; row.append(training);
    }
    $("replay-list").append(row);
  }
  updateControls();
}

async function loadReplayCatalog() {
  replayCatalog = await api("/replays");
  $("replay-status").textContent = [replayCatalog.goldenError || `${replayCatalog.goldenCount} 局边界案例`, `已导入 ${replayCatalog.importedCount} 局`, replayCatalog.humanError || `${replayCatalog.humanPlayers?.length || 0}位选手 · ${replayCatalog.humanCount || 0}局高分参赛者牌谱 · ${replayCatalog.humanRejected?.length || 0}局隔离`].join(" · ");
  renderReplayCatalog();
}

async function showExternalReview(id, index = 0, seat = 0) {
  await perform(async () => {
    review = (await api(`/replays/review?replayId=${encodeURIComponent(id)}&index=${index}&seat=${seat}`)).review;
    practice = null; practiceFeedback = null; $("coach-panel").hidden = true;
    hideHistory(); hideReplayLibrary(); render();
  }, "正在加载牌谱…");
}
$("replay-library-toggle").addEventListener("click", () => {
  if (!$("replay-library").hidden) { hideReplayLibrary(); return; }
  perform(async () => {
    hideHistory(); await loadReplayCatalog();
    $("replay-library").hidden = false;
    $("replay-library-toggle").setAttribute("aria-expanded", "true");
  }, "正在读取牌谱库…");
});
$("replay-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-replay-id], [data-human-coach]");
  if (!button || busy) return;
  if (button.dataset.humanCoach) showCoach(button.dataset.humanCoach);
  else showExternalReview(button.dataset.replayId, 0, Number(button.dataset.replaySeat || 0));
});
$("replay-source").addEventListener("change", renderReplayCatalog);
for (const id of ["replay-player", "replay-style"]) $(id).addEventListener("change", () => {
  if ($(id).value) $("replay-source").value = "human";
  $("replay-tag").value = ""; renderReplayCatalog();
});
$("replay-tag").addEventListener("change", renderReplayCatalog);
$("replay-file").addEventListener("change", updateControls);
$("replay-import").addEventListener("click", () => perform(async () => {
  const file = $("replay-file").files[0];
  if (!file || file.size > 8 * 1024 * 1024) throw new Error("请选择不超过 8 MiB 的牌谱文件。");
  const encoded = await new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onerror = () => reject(new Error("读取本地文件失败。"));
    reader.onload = () => resolve(reader.result.split(",")[1]); reader.readAsDataURL(file);
  });
  const result = await api("/replays/import", { filename: file.name, dataBase64: encoded });
  $("replay-source").value = "imported"; $("replay-tag").value = "";
  await loadReplayCatalog();
  $("replay-status").textContent = `已导入 ${result.added} 局，${result.duplicates} 局重复。请选择一局回看。`;
  if (result.replayIds.length === 1) {
    review = (await api(`/replays/review?replayId=${encodeURIComponent(result.replayIds[0])}&index=0&seat=0`)).review;
    practice = null; practiceFeedback = null; $("coach-panel").hidden = true;
    hideReplayLibrary(); render();
  }
}, "正在校验并导入牌谱…"));

function openStudy(study) {
  practice = study; practiceFeedback = study.feedback;
  if (practiceFeedback) practice.suggestion = practiceFeedback.suggestion;
  $("hand-input-panel").hidden = true; $("hand-input-toggle").setAttribute("aria-expanded", "false"); $("coach-panel").hidden = true;
  render(); if (practiceFeedback) $("coach-details").open = true;
  $("practice-controls").scrollIntoView({ block: "start" });
}
initHandInput({
  onAnalyze: async payload => {
    if (busy) throw new Error("请等待当前操作完成。");
    const ok = await perform(async () => openStudy((await api("/coach/hand", payload)).study), "正在分析已确认手牌…");
    if (!ok) throw new Error($("message").textContent);
  },
  onOpenStudy: id => perform(async () => openStudy((await api(`/coach/hand?studyId=${encodeURIComponent(id)}&mode=analysis`)).study), "正在打开手牌练习…"),
  onListStudies: async () => (await api("/coach/hands")).studies,
});
render();
const tileArtImage = new Image();
tileArtImage.src = tileArtUrl;
tileArtImage.decode().then(() => {
  document.body.dataset.tileArt = "ready";
  $("tile-art-status").hidden = true;
}).catch(() => {
  $("tile-art-status").textContent = "牌图未能加载，已使用文字牌面。";
});
perform(async () => {
  const health = await api("/health");
  if (health.status !== "ready" || health.rulesetId !== "mcr-botzone") throw new Error("国标模型尚未就绪。");
  newGamePlayers = health.newGamePlayers || [];
  game = (await api("/game")).game;
  ready = true;
  render();
}, "连接本地模型…");
