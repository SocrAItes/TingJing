import { TILE_TYPES } from "../../src/mahjong/tiles.mjs";

export const tileNames = TILE_TYPES.map((tile) => tile.suit === "suo" ? ["一", "二", "三", "四", "五", "六", "七", "八", "九"][tile.rank - 1] + "条" : tile.label);

// Tight atlas bounds in project tile ID order: wan, tong, suo, then honors.
// The generated sheet has uneven gutters, so each tile has an explicit viewport.
export const tileArtViews = [
  [15, 13, 177, 243], [199, 13, 169, 243], [373, 13, 169, 243],
  [547, 13, 157, 243], [709, 13, 161, 243], [875, 13, 160, 243],
  [1040, 13, 160, 243], [1205, 13, 158, 243], [1368, 13, 157, 243],
  [16, 267, 175, 242], [197, 267, 169, 242], [370, 267, 169, 242],
  [543, 267, 160, 242], [708, 267, 160, 242], [873, 267, 157, 242],
  [1034, 267, 161, 242], [1199, 267, 160, 242], [1363, 267, 162, 242],
  [15, 519, 176, 242], [196, 519, 164, 242], [366, 519, 170, 242],
  [541, 519, 160, 242], [706, 519, 161, 242], [872, 519, 156, 242],
  [1033, 519, 162, 242], [1200, 519, 154, 242], [1359, 519, 166, 242],
  [15, 771, 171, 242], [191, 771, 165, 242], [361, 771, 164, 242],
  [530, 771, 163, 242], [699, 771, 161, 242], [865, 771, 161, 242],
  [1031, 772, 160, 241],
];

export const tileArtUrl = "/tile-art/tiles-ivory-48806e21e8e7.png";
let faceSerial = 0;

export function face(id = null, source = tileArtUrl) {
  if (id === 24) {
    const key = `bamboo-${++faceSerial}`;
    const marks = [[80, 53, true], [43, 111], [80, 111], [117, 111], [43, 169], [80, 169], [117, 169]];
    // Reuse glossy bamboo artwork from this same atlas. The color filters remove
    // the ivory around each mark while retaining its original shading and edge.
    const filters = `<filter id="${key}-green" filterUnits="userSpaceOnUse" x="0" y="0" width="25" height="56" color-interpolation-filters="sRGB"><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -10 10 0 0 0"/></filter><filter id="${key}-red" filterUnits="userSpaceOnUse" x="0" y="0" width="25" height="58" color-interpolation-filters="sRGB"><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 10 -10 0 0 -.65"/></filter><clipPath id="${key}-green-crop"><rect width="25" height="56"/></clipPath><clipPath id="${key}-red-crop"><rect width="25" height="58"/></clipPath>`;
    return `<svg viewBox="0 0 160 241" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs>${filters}</defs><image href="${source}" x="-1196" y="-772" width="1536" height="1024"/>${marks.map(([x, y, red]) => `<g data-bamboo-mark="" transform="translate(${x - 11} ${y - 26}) scale(.88 ${52 / (red ? 58 : 56)})"><g clip-path="url(#${key}-${red ? "red" : "green"}-crop)"><image href="${source}" x="${red ? -1102 : -1387}" y="${red ? -547 : -551}" width="1536" height="1024" filter="url(#${key}-${red ? "red" : "green"})"/></g></g>`).join("")}</svg>`;
  }
  // Correct the two-bamboo count while retaining the approved ivory body.
  if (id === 19) {
    const key = `bamboo-${++faceSerial}`;
    return `<svg viewBox="0 0 160 241" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs><radialGradient id="${key}-green" cx="35%" cy="25%" r="75%"><stop stop-color="#8fbd67"/><stop offset=".35" stop-color="#287230"/><stop offset="1" stop-color="#073e1c"/></radialGradient></defs><image href="${source}" x="-1196" y="-772" width="1536" height="1024"/>${[76, 147].map((y) => `<g data-bamboo-mark="" transform="translate(80 ${y}) scale(1.7)"><path d="M-5-12 C-11-22 11-22 5-12 L4 10 C10 19-10 19-4 10 Z" fill="url(#${key}-green)" stroke="#174b23" stroke-width=".8"/><path d="M-2-10V8" stroke="#e7efba" stroke-opacity=".7" stroke-width="1.4" stroke-linecap="round"/></g>`).join("")}</svg>`;
  }
  // The unmarked artwork is a concealed-hand back, never a playable tile ID.
  const view = id === null ? [1196, 772, 160, 241] : tileArtViews[id];
  return `<svg viewBox="${view.join(" ")}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><image href="${source}" width="1536" height="1024" /></svg>`;
}

