import { TILE_TYPES, tileShort } from "../../src/mahjong/tiles.mjs";
import { createTileFingerprint, rankTemplateMatches } from "../../src/mahjong/imageRecognition.mjs";
import { loadImageElementFromFile } from "../../src/mahjong/imageCanvasAdapter.mjs";
import { face, tileArtUrl, tileArtViews, tileNames } from "./tile_art.mjs";

const TEMPLATE_KEY = "tingjing.mcrHandTemplates.v1";
const light = (pixels, offset) => {
  const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
  return Math.min(r, g, b) > 125 && (r + g + b) / 3 > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 100;
};

export function validateHandTiles(tiles, expected = 14) {
  if (!Array.isArray(tiles) || tiles.length !== expected || tiles.some(id => !Number.isInteger(id) || id < 0 || id > 33)) return `请逐张确认 ${expected} 张有效牌面。`;
  const counts = Array(34).fill(0);
  for (const id of tiles) if (++counts[id] > 4) return `${tileNames[id]}超过四张，请检查漏牌、重切或识别结果。`;
  return "";
}

export function detectHandRow({ data, width, height }, count = 14) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 20 || height < 20 || data.length !== width * height * 4 || ![13, 14].includes(count)) return null;
  const minimum = Math.max(5, Math.floor(width / 100));
  let best = null;
  for (let y = 2; y < height - 2; y += Math.max(1, Math.floor(height / 280))) {
    const runs = [];
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const bright = x < width && light(data, (y * width + x) * 4);
      if (bright && start < 0) start = x;
      if (!bright && start >= 0) {
        const length = x - start;
        if (length >= minimum && length <= width / 7) runs.push({ x: start, width: length });
        start = -1;
      }
    }
    for (let first = 0; first + count <= runs.length; first++) {
      const group = runs.slice(first, first + count);
      const sizes = group.map(run => run.width).sort((a, b) => a - b);
      const median = sizes[Math.floor(count / 2)];
      if (group.some((run, i) => Math.abs(run.width - median) > median * .35 || (i && run.x - group[i - 1].x - group[i - 1].width > median * .7))) continue;
      if ((first && group[0].x - runs[first - 1].x - runs[first - 1].width < median * .7)
          || (runs[first + count] && runs[first + count].x - group.at(-1).x - group.at(-1).width < median * .7)) continue;
      const score = median * count * (.8 + .2 * y / height);
      if (best && best.score >= score) continue;
      const support = row => group.reduce((sum, run) => sum + [.2, .4, .6, .8].filter(f => light(data, (row * width + Math.floor(run.x + run.width * f)) * 4)).length, 0) / (count * 4);
      let top = y, bottom = y;
      while (top > 0 && support(top - 1) >= .45 && y - top < median * 1.8) top--;
      while (bottom < height - 1 && support(bottom + 1) >= .45 && bottom - y < median * 1.8) bottom++;
      const tileHeight = Math.min(height - top, Math.max(median * 1.1, bottom - top + median * .2));
      if (tileHeight < median * 1.1 || tileHeight > median * 2.1) continue;
      const slots = group.map(run => ({ x: Math.max(0, run.x - 1), y: top, width: Math.min(width - run.x, run.width + 2), height: Math.round(tileHeight) }));
      best = { score, slots, region: { x: slots[0].x, y: top, width: slots.at(-1).x + slots.at(-1).width - slots[0].x, height: Math.round(tileHeight) } };
    }
  }
  return best;
}

function fingerprint(image, slot) {
  const canvas = document.createElement("canvas"); canvas.width = 80; canvas.height = 120;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  // Compare the printed face; suppress broad bevels and the colored tile base.
  context.drawImage(image, slot.x + slot.width * .1, slot.y + slot.height * .09, slot.width * .8, slot.height * .74, 0, 0, 80, 120);
  return createTileFingerprint({ pixels: context.getImageData(0, 0, 80, 120).data, width: 80, height: 120 });
}

let builtinPromise;
async function referenceTemplates() {
  if (!builtinPromise) builtinPromise = (async () => {
    const response = await fetch(tileArtUrl); if (!response.ok) throw new Error("参考牌图暂不可用，仍可手动校正。");
    const blob = await response.blob();
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    const atlas = new Image(); atlas.src = tileArtUrl; await atlas.decode();
    const templates = [];
    for (const type of TILE_TYPES) {
      if (type.id !== 19 && type.id !== 24) {
        const [x, y, width, height] = tileArtViews[type.id];
        templates.push({ id: `ivory-${type.id}`, tile: tileShort(type.id), fingerprint: fingerprint(atlas, { x, y, width, height }) });
        continue;
      }
      const svg = face(type.id, data).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="241" ');
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      try {
        const image = new Image(); image.src = url; await image.decode();
        templates.push({ id: `ivory-${type.id}`, tile: tileShort(type.id), fingerprint: fingerprint(image, { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight }) });
      } finally { URL.revokeObjectURL(url); }
    }
    return templates;
  })().catch(error => { builtinPromise = null; throw error; });
  return builtinPromise;
}

function loadTemplates() {
  try {
    const data = JSON.parse(localStorage.getItem(TEMPLATE_KEY) || "[]");
    return Array.isArray(data) ? data.filter(t => TILE_TYPES.some(type => type.short === t.tile) && Array.isArray(t.fingerprint) && t.fingerprint.length === 384 && t.fingerprint.every(Number.isFinite)).slice(0, 200) : [];
  } catch { return []; }
}

export function initHandInput({ onAnalyze, onOpenStudy, onListStudies }) {
  const $ = id => document.getElementById(id);
  let source = null, previewUrl = null, slots = [], working = false;
  const canvas = $("hand-image-preview"), context = canvas.getContext("2d", { willReadFrequently: true });
  const status = text => { $("hand-image-status").textContent = text; };
  const count = () => Number($("hand-image-count").value);
  const region = () => Object.fromEntries(["x", "y", "width", "height"].map(key => [key, Number($("hand-region-" + key).value)]));
  const setRegion = box => { for (const key of ["x", "y", "width", "height"]) $("hand-region-" + key).value = Math.round(box[key]); };
  const controls = () => {
    $("hand-image-auto").disabled = working || !source; $("hand-image-cut").disabled = working || !source;
    $("hand-image-analyze").disabled = working || !slots.length;
    $("hand-image-file").disabled = working; $("hand-image-count").disabled = working;
  };
  function draw() {
    if (!source) return;
    context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0);
    context.lineWidth = 2; context.font = "bold 15px system-ui";
    const boxes = slots.length ? slots : [region()];
    boxes.forEach((box, i) => { context.strokeStyle = "#d7ad52"; context.strokeRect(box.x, box.y, box.width, box.height); context.fillStyle = "#244d40"; context.fillRect(box.x, box.y, 23, 20); context.fillStyle = "#fff7e9"; context.fillText(String(i + 1), box.x + 4, box.y + 15); });
  }
  function renderSlots() {
    $("hand-image-slots").replaceChildren();
    slots.forEach((slot, index) => {
      const card = document.createElement("div"); card.className = "hand-image-slot";
      const crop = document.createElement("canvas"); crop.width = 54; crop.height = 80; crop.setAttribute("aria-label", `第${index + 1}张原图`);
      crop.getContext("2d").drawImage(source, slot.x, slot.y, slot.width, slot.height, 0, 0, 54, 80);
      const label = document.createElement("label"); label.textContent = `第 ${index + 1} 张`;
      const select = document.createElement("select"); select.setAttribute("aria-label", `校正第${index + 1}张`);
      select.add(new Option("请选择牌面", "")); TILE_TYPES.forEach(type => select.add(new Option(tileNames[type.id], String(type.id))));
      select.value = slot.tile === null ? "" : String(slot.tile);
      select.addEventListener("change", () => { slot.tile = select.value === "" ? null : Number(select.value); slot.confirmed = slot.tile !== null; renderSlots(); });
      label.append(select);
      const detail = document.createElement("small"); detail.textContent = slot.confirmed ? "已核对" : slot.similarity === undefined ? "待选择" : `匹配 ${Math.round(slot.similarity * 100)}% · 待核对`;
      const confirm = document.createElement("button"); confirm.type = "button"; confirm.className = "mcr-button"; confirm.textContent = slot.confirmed ? "已确认" : "确认这张";
      confirm.disabled = slot.confirmed || slot.tile === null; confirm.addEventListener("click", () => { slot.confirmed = true; renderSlots(); });
      card.append(crop, label, detail, confirm); $("hand-image-slots").append(card);
    });
    $("hand-extra-label").hidden = count() !== 13;
    $("hand-drawn-label").hidden = count() !== 14;
    const selected = $("hand-drawn-index").value;
    $("hand-drawn-index").replaceChildren(...slots.map((_, i) => new Option(`第${i + 1}张`, String(i))));
    $("hand-drawn-index").value = selected && Number(selected) < slots.length ? selected : String(slots.length - 1);
    controls();
  }
  async function recognize(boxes) {
    working = true; controls(); status("正在本机匹配牌面，请稍候…");
    try {
      let templates = loadTemplates();
      let templateError = "";
      try { templates = [...templates, ...await referenceTemplates()]; } catch (error) { templateError = `参考牌图未能解码，可手动选择牌面。${error.message} `; }
      slots = boxes.map(box => {
        const fp = fingerprint(source, box);
        const matches = rankTemplateMatches({ fingerprint: fp, templates, limit: templates.length });
        const distinct = [...new Map(matches.slice().reverse().map(match => [match.tile, match])).values()].sort((a, b) => b.confidence - a.confidence);
        const best = distinct[0];
        return { ...box, fingerprint: fp, tile: best ? TILE_TYPES.find(type => type.short === best.tile).id : null, similarity: best?.confidence,
          confirmed: !!best && best.confidence >= .92 && best.confidence - (distinct[1]?.confidence || 0) >= .025 };
      });
      $("hand-image-reviewed").checked = false; renderSlots(); draw();
      status(templateError + `已切出${slots.length}张，${slots.filter(slot => !slot.confirmed).length}张需要逐张核对。匹配值不是识别准确率，请检查整手牌。`);
    } finally { working = false; controls(); }
  }
  async function automatic() {
    if (!source || working) return;
    const imageData = source.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, source.width, source.height);
    const found = detectHandRow(imageData, count());
    if (!found) { slots = []; renderSlots(); draw(); status("没有定位到连续手牌。请在图片上拖出手牌区域，或调整选区数值，再按选区识别。"); return; }
    setRegion(found.region); await recognize(found.slots);
  }
  $("hand-image-file").addEventListener("change", async () => {
    const file = $("hand-image-file").files[0]; if (!file) return;
    slots = []; $("hand-image-reviewed").checked = false; renderSlots();
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { status("请选择不超过8 MiB的 PNG、JPEG 或 WebP 图片。"); return; }
    working = true; controls();
    try {
      const loaded = await loadImageElementFromFile(file);
      if (loaded.imageElement.naturalWidth * loaded.imageElement.naturalHeight > 24_000_000) { URL.revokeObjectURL(loaded.previewUrl); throw new Error("图片分辨率过大，请缩小后重试。"); }
      if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = loaded.previewUrl;
      source = document.createElement("canvas");
      const scale = Math.min(1, 1600 / loaded.imageElement.naturalWidth, 1600 / loaded.imageElement.naturalHeight);
      source.width = Math.round(loaded.imageElement.naturalWidth * scale); source.height = Math.round(loaded.imageElement.naturalHeight * scale);
      source.getContext("2d").drawImage(loaded.imageElement, 0, 0, source.width, source.height);
      canvas.width = source.width; canvas.height = source.height; canvas.hidden = false; slots = [];
      setRegion({ x: 0, y: 0, width: source.width, height: source.height }); working = false; await automatic();
    } catch (error) { status(error.message); }
    finally { working = false; controls(); }
  });
  $("hand-image-auto").addEventListener("click", () => automatic().catch(error => status(error.message)));
  $("hand-image-cut").addEventListener("click", () => {
    const box = region();
    if (!source || Object.values(box).some(value => !Number.isFinite(value)) || box.x < 0 || box.y < 0 || box.width < count() * 4 || box.height < 10 || box.x + box.width > source.width || box.y + box.height > source.height) { status("选区超出图片边界，或尺寸太小。"); return; }
    recognize(Array.from({ length: count() }, (_, i) => ({ x: box.x + i * box.width / count(), y: box.y, width: box.width / count(), height: box.height }))).catch(error => status(error.message));
  });
  $("hand-image-count").addEventListener("change", () => { slots = []; renderSlots(); draw(); });
  let anchor;
  canvas.addEventListener("pointerdown", event => {
    if (!source || working) return;
    const rect = canvas.getBoundingClientRect(); anchor = { x: Math.max(0, (event.clientX - rect.left) * canvas.width / rect.width), y: Math.max(0, (event.clientY - rect.top) * canvas.height / rect.height) }; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointerup", event => {
    if (!anchor) return;
    const rect = canvas.getBoundingClientRect(); const x = Math.min(canvas.width, Math.max(0, (event.clientX - rect.left) * canvas.width / rect.width)), y = Math.min(canvas.height, Math.max(0, (event.clientY - rect.top) * canvas.height / rect.height));
    setRegion({ x: Math.min(anchor.x, x), y: Math.min(anchor.y, y), width: Math.abs(x - anchor.x), height: Math.abs(y - anchor.y) }); anchor = null; slots = []; renderSlots(); draw();
  });
  for (const key of ["x", "y", "width", "height"]) $("hand-region-" + key).addEventListener("change", () => { slots = []; $("hand-image-reviewed").checked = false; renderSlots(); draw(); });
  $("hand-extra-tile").replaceChildren(new Option("请选择摸到的牌", ""), ...TILE_TYPES.map(type => new Option(tileNames[type.id], String(type.id))));
  $("hand-image-analyze").addEventListener("click", async () => {
    const tiles = slots.map(slot => slot.tile);
    const error = validateHandTiles(tiles, count());
    if (error) { status(error); return; }
    if (slots.some(slot => !slot.confirmed) || !$("hand-image-reviewed").checked) { status("请确认所有待核对牌面，并勾选整手核对确认。"); return; }
    if (count() === 13) { if ($("hand-extra-tile").value === "") { status("请补充摸到的第14张牌。"); return; } tiles.push(Number($("hand-extra-tile").value)); }
    const finalError = validateHandTiles(tiles); if (finalError) { status(finalError); return; }
    working = true; controls();
    try {
      await onAnalyze({ tiles, drawnIndex: count() === 13 ? 13 : Number($("hand-drawn-index").value), seatWind: Number($("hand-seat").value), roundWind: Number($("hand-round").value) });
      if ($("hand-image-remember").checked) {
        try { const templates = loadTemplates(); for (const slot of slots) templates.unshift({ id: `corrected-${Date.now()}-${templates.length}`, tile: tileShort(slot.tile), fingerprint: slot.fingerprint }); localStorage.setItem(TEMPLATE_KEY, JSON.stringify(templates.slice(0, 200))); }
        catch { status("练习已保存；浏览器存储不可用，本次模板未保存。"); }
      }
      await refreshStudies();
    } catch (error) { status(error.message); }
    finally { working = false; controls(); }
  });
  $("hand-image-clear-templates").addEventListener("click", () => { try { localStorage.removeItem(TEMPLATE_KEY); status("已清除本机手牌模板，练习记录仍保留。"); } catch { status("浏览器存储不可用。"); } });
  async function refreshStudies() {
    const studies = await onListStudies(); $("hand-study-list").replaceChildren();
    for (const item of studies) { const row = document.createElement("div"); row.className = "save-row"; const label = document.createElement("span"); label.textContent = `${new Date(item.createdAt).toLocaleString("zh-CN")} · ${item.attempt ? `已练${item.attempt.attempts}次` : "手牌分析"}`; const button = document.createElement("button"); button.type = "button"; button.className = "mcr-button"; button.textContent = "打开练习"; button.addEventListener("click", () => onOpenStudy(item.studyId)); row.append(label, button); $("hand-study-list").append(row); }
  }
  $("hand-input-toggle").addEventListener("click", () => { $("hand-input-panel").hidden = !$("hand-input-panel").hidden; $("hand-input-toggle").setAttribute("aria-expanded", String(!$("hand-input-panel").hidden)); if (!$("hand-input-panel").hidden) refreshStudies().catch(error => status(error.message)); });
  $("hand-image-close").addEventListener("click", () => { $("hand-input-panel").hidden = true; $("hand-input-toggle").setAttribute("aria-expanded", "false"); });
  addEventListener("beforeunload", () => { if (previewUrl) URL.revokeObjectURL(previewUrl); });
  controls();
}
