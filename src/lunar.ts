import type { LunarLabel, Settings } from "./types";

export type LunarLabelHit = {
  label: LunarLabel;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type LunarWikiPage = {
  title: string;
  url: string;
  extract: string;
  thumbnail: string | null;
  lang: "ru" | "en";
};

export type CameraOptics = {
  pixelUm: number;
  photoWidth: number;
  photoHeight: number;
  note?: string;
};

export function cameraOptics(cameraName: string, videoSource = ""): CameraOptics | null {
  const name = `${cameraName} ${videoSource}`.toLowerCase();
  if (!name.trim()) return null;
  if (name.includes("450d") || name.includes("rebel xsi") || name.includes("kiss x2")) {
    return { pixelUm: 5.19, photoWidth: 4272, photoHeight: 2848 };
  }
  if (name.includes("sv205") || name.includes("svbony sv205")) {
    return { pixelUm: 1.45, photoWidth: 3264, photoHeight: 2160 };
  }
  if (name.includes("sv105") || name.includes("svbony sv105")) {
    return { pixelUm: 2.9, photoWidth: 1920, photoHeight: 1080 };
  }
  if (
    name.includes("facetime") ||
    name.includes("built-in") ||
    name.includes("builtin") ||
    name.includes("macbook") ||
    name.includes("встроен")
  ) {
    return {
      pixelUm: 1.4,
      photoWidth: 1920,
      photoHeight: 1080,
      note: "Apple не публикует размер пикселя встроенной камеры, значение можно поправить вручную.",
    };
  }
  return null;
}

export function opticsDiffer(settings: Settings, optics: CameraOptics) {
  return (
    Math.abs(settings.lunarPixelUm - optics.pixelUm) > 0.001 ||
    settings.lunarPhotoWidth !== optics.photoWidth ||
    settings.lunarPhotoHeight !== optics.photoHeight
  );
}

const LABEL_COLORS: Record<Settings["lunarLabelColor"], string> = {
  black: "#111111",
  gray: "#8a8a8a",
  white: "#f4f4f4",
  red: "#e23b3b",
};

function labelFontSize(canvas: HTMLCanvasElement) {
  return Math.max(11, Math.round(canvas.width / 78));
}

let overlayCanvas: HTMLCanvasElement | null = null;
let overlayCtx: CanvasRenderingContext2D | null = null;
let overlaySignature = "";
let hitSignature = "";
let hitCache: LunarLabelHit[] = [];

function labelsSignature(
  canvas: HTMLCanvasElement,
  labels: LunarLabel[],
  color: Settings["lunarLabelColor"] | "",
) {
  let signature = `${canvas.width}x${canvas.height}|${color}`;
  for (const label of labels) {
    signature += `|${label.name}:${label.type}:${label.x}:${label.y}:${label.illuminated === false ? 0 : 1}`;
  }
  return signature;
}

function ensureOverlay(canvas: HTMLCanvasElement) {
  if (!overlayCanvas) {
    overlayCanvas = document.createElement("canvas");
    overlayCtx = overlayCanvas.getContext("2d");
  }
  if (!overlayCanvas || !overlayCtx) return null;
  if (overlayCanvas.width !== canvas.width || overlayCanvas.height !== canvas.height) {
    overlayCanvas.width = canvas.width;
    overlayCanvas.height = canvas.height;
    overlaySignature = "";
  }
  return overlayCtx;
}

export function lunarLabelHits(canvas: HTMLCanvasElement, labels: LunarLabel[]): LunarLabelHit[] {
  if (!labels.length) return [];
  const signature = labelsSignature(canvas, labels, "");
  if (signature === hitSignature) return hitCache;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  const fontSize = labelFontSize(canvas);
  ctx.save();
  ctx.font = `${fontSize}px sans-serif`;
  hitCache = labels.map((label) => {
    const width = ctx.measureText(label.name).width;
    const marker = labelMarkerRadius(label, fontSize);
    const tx = Math.min(canvas.width - width - 6, labelTextX(label, fontSize));
    const ty = Math.max(fontSize, label.y - fontSize * 0.85);
    const pad = label.type === "star" ? Math.max(6, marker) : Math.max(6, fontSize * 0.45);
    return {
      label,
      left: Math.min(label.x - pad, tx - 2),
      top: Math.min(label.y - pad, ty - fontSize * 0.7),
      right: Math.max(label.x + pad, tx + width + 2),
      bottom: Math.max(label.y + pad, ty + fontSize * 0.7),
    };
  });
  ctx.restore();
  hitSignature = signature;
  return hitCache;
}

export function lunarLabelAt(
  canvas: HTMLCanvasElement,
  labels: LunarLabel[],
  clientX: number,
  clientY: number,
): LunarLabel | null {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !canvas.width || !canvas.height) return null;
  const x = ((clientX - rect.left) * canvas.width) / rect.width;
  const y = ((clientY - rect.top) * canvas.height) / rect.height;
  const hits = lunarLabelHits(canvas, labels);
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    const hit = hits[i];
    if (x >= hit.left && x <= hit.right && y >= hit.top && y <= hit.bottom) return hit.label;
  }
  return null;
}

function labelMarkerRadius(label: LunarLabel, fontSize: number) {
  return label.type === "star" ? Math.max(6, fontSize * 0.52) : Math.max(2, fontSize * 0.18);
}

function labelTextX(label: LunarLabel, fontSize: number) {
  return label.type === "star" ? label.x + labelMarkerRadius(label, fontSize) + fontSize * 0.28 : label.x + fontSize * 0.7;
}

function drawLunarLabels(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  labels: LunarLabel[],
  color: Settings["lunarLabelColor"],
) {
  const ink = LABEL_COLORS[color] ?? LABEL_COLORS.white;
  const outline = color === "black" || color === "gray" ? "rgba(255,255,255,0.92)" : "rgba(0,0,0,0.88)";
  const fontSize = labelFontSize(canvas);
  ctx.save();
  ctx.font = `${fontSize}px sans-serif`;
  ctx.textBaseline = "middle";
  for (const label of labels) {
    const x = label.x;
    const y = label.y;
    const marker = labelMarkerRadius(label, fontSize);
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    if (label.type === "star") {
      ctx.lineWidth = Math.max(1, canvas.width / 1400);
      ctx.beginPath();
      ctx.arc(x, y, marker, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.lineWidth = Math.max(1, canvas.width / 900);
      ctx.beginPath();
      ctx.arc(x, y, marker, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - fontSize * 0.45, y);
      ctx.lineTo(x + fontSize * 0.45, y);
      ctx.moveTo(x, y - fontSize * 0.45);
      ctx.lineTo(x, y + fontSize * 0.45);
      ctx.stroke();
    }
    const text = label.name;
    const width = ctx.measureText(text).width;
    const tx = Math.min(canvas.width - width - 6, labelTextX(label, fontSize));
    const ty = Math.max(fontSize, y - fontSize * 0.85);
    ctx.globalAlpha = label.illuminated === false ? 0.7 : 1;
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(2, fontSize * 0.22);
    ctx.strokeStyle = outline;
    ctx.strokeText(text, tx, ty);
    ctx.fillStyle = ink;
    ctx.fillText(text, tx, ty);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export function paintLunarLabels(
  canvas: HTMLCanvasElement,
  labels: LunarLabel[],
  color: Settings["lunarLabelColor"],
) {
  if (!labels.length) return;
  const ctx = canvas.getContext("2d");
  const overlay = ensureOverlay(canvas);
  if (!ctx || !overlay || !overlayCanvas) return;
  const signature = labelsSignature(canvas, labels, color);
  if (overlaySignature !== signature) {
    overlay.setTransform(1, 0, 0, 1, 0, 0);
    overlay.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    drawLunarLabels(overlay, canvas, labels, color);
    overlaySignature = signature;
  }
  ctx.drawImage(overlayCanvas, 0, 0);
}

const LUNAR_WORDS = /лунн|луна|moon|lunar|кратер|crater|море|mare|океан|ocean|залив|sinus|гора|mons|борозд|rima|долин|vallis/i;

function wikiTitleMatches(title: string, name: string) {
  const hay = title.toLowerCase();
  const needle = name.toLowerCase();
  return hay === needle || hay.startsWith(`${needle} `) || hay.startsWith(`${needle}(`) || hay.includes(needle);
}

async function wikiQuery(lang: "ru" | "en", params: Record<string, string>) {
  const query = new URLSearchParams({ format: "json", origin: "*", redirects: "1", ...params });
  const response = await fetch(`https://${lang}.wikipedia.org/w/api.php?${query.toString()}`);
  if (!response.ok) throw new Error(`Wikipedia ${response.status}`);
  return response.json();
}

function pageFromQuery(lang: "ru" | "en", data: any, name: string): LunarWikiPage | null {
  const pages = Object.values(data?.query?.pages ?? {}) as any[];
  const ranked = pages
    .filter((page) => {
      if (!page || page.missing || !page.title || page.pageprops?.disambiguation !== undefined) return false;
      const title = String(page.title);
      const extract = String(page.extract ?? "");
      if (/may refer to|может означать|может относиться/i.test(extract)) return false;
      const named = wikiTitleMatches(title, name) || extract.toLowerCase().includes(name.toLowerCase());
      return named && LUNAR_WORDS.test(title);
    })
    .sort((a, b) => {
      const aTitle = wikiTitleMatches(String(a.title), name) ? 0 : 1;
      const bTitle = wikiTitleMatches(String(b.title), name) ? 0 : 1;
      return aTitle - bTitle || String(a.title).length - String(b.title).length;
    });
  const page = ranked[0];
  if (!page) return null;
  const extract = String(page.extract ?? "").trim();
  return {
    title: String(page.title),
    url: String(page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`),
    extract,
    thumbnail: page.thumbnail?.source ? String(page.thumbnail.source) : null,
    lang,
  };
}

export async function lookupLunarWikipedia(name: string): Promise<LunarWikiPage | null> {
  const titles = [name, `${name} (crater)`, `${name} (lunar crater)`].join("|");
  for (const lang of ["en", "ru"] as const) {
    const exact = await wikiQuery(lang, {
      action: "query",
      titles: lang === "en" ? titles : name,
      prop: "extracts|pageimages|info|pageprops",
      exintro: "1",
      explaintext: "1",
      piprop: "thumbnail",
      pithumbsize: "640",
      inprop: "url",
    });
    const exactPage = pageFromQuery(lang, exact, name);
    if (exactPage) return exactPage;

    const search = await wikiQuery(lang, {
      action: "query",
      generator: "search",
      gsrsearch: lang === "ru" ? `${name} Луна` : `${name} Moon`,
      gsrlimit: "6",
      prop: "extracts|pageimages|info|pageprops",
      exintro: "1",
      explaintext: "1",
      piprop: "thumbnail",
      pithumbsize: "640",
      inprop: "url",
    });
    const searchPage = pageFromQuery(lang, search, name);
    if (searchPage) return searchPage;
  }
  return null;
}

export function lunarFeatureTypeLabel(type: string) {
  switch (type) {
    case "Crater":
      return "Кратер";
    case "Mare":
      return "Море";
    case "Mons":
      return "Гора";
    case "Rima":
      return "Борозда";
    case "Vallis":
      return "Долина";
    case "LandingSite":
      return "Место посадки";
    case "galaxy":
      return "Галактика";
    case "nebula":
      return "Туманность";
    case "planet":
      return "Планета";
    case "comet":
      return "Комета";
    default:
      return type;
  }
}

export function usgsFeatureUrl(usgsId: string) {
  return `https://planetarynames.wr.usgs.gov/Feature/${encodeURIComponent(usgsId)}`;
}

export function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}
