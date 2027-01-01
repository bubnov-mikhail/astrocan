import type { LunarLabel, Settings, SkyGuide } from "./types";
import type { LunarWikiPage } from "./lunar";

export const SKY_PLANETS = [
  { id: "mercury", ru: "Меркурий", en: "Mercury" },
  { id: "venus", ru: "Венера", en: "Venus" },
  { id: "mars", ru: "Марс", en: "Mars" },
  { id: "jupiter", ru: "Юпитер", en: "Jupiter" },
  { id: "saturn", ru: "Сатурн", en: "Saturn" },
  { id: "uranus", ru: "Уран", en: "Uranus" },
  { id: "neptune", ru: "Нептун", en: "Neptune" },
] as const;

export type SkyPlanetId = (typeof SKY_PLANETS)[number]["id"];

export function matchSkyPlanets(query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return SKY_PLANETS.filter(
    (planet) =>
      planet.ru.toLowerCase().startsWith(needle) || planet.en.toLowerCase().startsWith(needle),
  );
}

export function isSkyCardLabel(label: LunarLabel) {
  return (
    label.type === "galaxy" ||
    label.type === "nebula" ||
    label.type === "comet" ||
    label.type === "planet"
  );
}

export function formatSkyRa(raDeg: number) {
  const ra = ((raDeg % 360) + 360) % 360;
  const hours = ra / 15;
  const h = Math.floor(hours);
  const mFloat = (hours - h) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60);
  const ss = s === 60 ? "00" : String(s).padStart(2, "0");
  const mm = s === 60 ? String((m + 1) % 60).padStart(2, "0") : String(m).padStart(2, "0");
  const hh = s === 60 && m === 59 ? (h + 1) % 24 : h;
  return `${hh}ч ${mm}м ${ss}с`;
}

export function formatSkyDec(decDeg: number) {
  const sign = decDeg < 0 ? "−" : "+";
  const absDec = Math.abs(decDeg);
  const d = Math.floor(absDec);
  const dm = (absDec - d) * 60;
  return `${sign}${d}° ${dm.toFixed(1)}′`;
}

export function formatSkyPointing(raDeg: number, decDeg: number, fovDeg: number) {
  const ra = ((raDeg % 360) + 360) % 360;
  const hours = ra / 15;
  const h = Math.floor(hours);
  const mFloat = (hours - h) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60);
  const sign = decDeg < 0 ? "−" : "+";
  const absDec = Math.abs(decDeg);
  const d = Math.floor(absDec);
  const dm = (absDec - d) * 60;
  const ss = s === 60 ? "00" : String(s).padStart(2, "0");
  const mm = s === 60 ? String(m + 1).padStart(2, "0") : String(m).padStart(2, "0");
  return `α ${h}ч ${mm}м ${ss}с   δ ${sign}${d}° ${dm.toFixed(1)}′   поле ${fovDeg.toFixed(1)}°`;
}

const COMET_EN: Record<string, string> = {
  "2P/Энке": "2P/Encke",
  "12P/Понса-Брукса": "12P/Pons-Brooks",
  "45P/Хонды-Мркоса-Пайдушаковой": "45P/Honda-Mrkos-Pajdusakova",
  "104P/Коваля": "104P/Kowal",
  "255P/Леви": "255P/Levy",
};

const SKY_WORDS: Record<string, RegExp> = {
  planet: /планет|planet/i,
  galaxy: /галактик|galaxy/i,
  nebula: /туманност|nebula/i,
  comet: /комет|comet/i,
};

function skyWikiTargets(label: LunarLabel) {
  if (label.type === "planet") {
    const planet = SKY_PLANETS.find((item) => item.ru === label.name);
    return {
      ruTitles: [label.name, `${label.name} (планета)`],
      enTitles: planet ? [planet.en] : [],
      ruSearch: `${label.name} планета`,
      enSearch: `${planet?.en ?? label.name} planet`,
    };
  }
  if (label.type === "comet") {
    const short = label.name.includes("/") ? label.name.split("/")[1] : label.name;
    const english = COMET_EN[label.name] ?? label.name;
    const englishShort = english.includes("/") ? english.split("/")[1] : english;
    return {
      ruTitles: [`Комета ${short}`, label.name],
      enTitles: [english, `Comet ${englishShort}`, `${englishShort}'s Comet`],
      ruSearch: `комета ${short}`,
      enSearch: `${english} comet`,
    };
  }
  const kindRu = label.type === "nebula" ? "туманность" : "галактика";
  const kindEn = label.type === "nebula" ? "nebula" : "galaxy";
  const messier = label.name.match(/^M\s*(\d+)/i);
  const ngc = label.name.match(/^NGC\s*(\d+)/i);
  if (messier) {
    return {
      ruTitles: [`Мессье ${messier[1]}`, `M ${messier[1]}`],
      enTitles: [`Messier ${messier[1]}`, `M${messier[1]}`],
      ruSearch: `Мессье ${messier[1]} ${kindRu}`,
      enSearch: `Messier ${messier[1]} ${kindEn}`,
    };
  }
  if (ngc) {
    return {
      ruTitles: [`NGC ${ngc[1]}`],
      enTitles: [`NGC ${ngc[1]}`],
      ruSearch: `NGC ${ngc[1]} ${kindRu}`,
      enSearch: `NGC ${ngc[1]} ${kindEn}`,
    };
  }
  return {
    ruTitles: [label.name],
    enTitles: [label.name],
    ruSearch: `${label.name} ${kindRu}`,
    enSearch: `${label.name} ${kindEn}`,
  };
}

async function skyWikiQuery(lang: "ru" | "en", params: Record<string, string>) {
  const query = new URLSearchParams({ format: "json", origin: "*", redirects: "1", ...params });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(`https://${lang}.wikipedia.org/w/api.php?${query.toString()}`);
    if (response.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      continue;
    }
    if (!response.ok) throw new Error(`Wikipedia ${response.status}`);
    return response.json();
  }
  throw new Error("Wikipedia 429");
}

function skyPageMentions(label: LunarLabel, title: string, extract: string) {
  const hay = `${title} ${extract}`.toLowerCase();
  if (label.type === "planet") {
    const planet = SKY_PLANETS.find((item) => item.ru === label.name);
    return hay.includes(label.name.toLowerCase()) || Boolean(planet && hay.includes(planet.en.toLowerCase()));
  }
  if (label.type === "comet") {
    const short = (label.name.includes("/") ? label.name.split("/")[1] : label.name).toLowerCase();
    const english = (COMET_EN[label.name] ?? label.name).toLowerCase();
    const designation = label.name.split("/")[0]?.toLowerCase() ?? "";
    return hay.includes(short) || hay.includes(english) || (designation.length > 1 && hay.includes(designation));
  }
  const messier = label.name.match(/^M\s*(\d+)/i);
  if (messier) {
    const n = messier[1];
    return new RegExp(`(?:m\\s*${n}|messier\\s*${n}|мессье\\s*${n})(?!\\d)`, "i").test(hay);
  }
  const ngc = label.name.match(/^NGC\s*(\d+)/i);
  if (ngc) return hay.includes(`ngc ${ngc[1]}`) || hay.includes(`ngc${ngc[1]}`);
  return hay.includes(label.name.toLowerCase());
}

function skyPageFromQuery(lang: "ru" | "en", data: any, label: LunarLabel): LunarWikiPage | null {
  const words = SKY_WORDS[label.type];
  const pages = Object.values(data?.query?.pages ?? {}) as any[];
  const ranked = pages
    .filter((page) => {
      if (!page || page.missing || !page.title || page.pageprops?.disambiguation !== undefined) return false;
      const title = String(page.title);
      const extract = String(page.extract ?? "");
      if (/may refer to|может означать|может относиться/i.test(extract)) return false;
      return Boolean(words?.test(`${title} ${extract}`)) && skyPageMentions(label, title, extract);
    })
    .sort((a, b) => String(a.title).length - String(b.title).length);
  const page = ranked[0];
  if (!page) return null;
  return {
    title: String(page.title),
    url: String(page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`),
    extract: String(page.extract ?? "").trim(),
    thumbnail: page.thumbnail?.source ? String(page.thumbnail.source) : null,
    lang,
  };
}

export async function lookupSkyWikipedia(label: LunarLabel): Promise<LunarWikiPage | null> {
  const targets = skyWikiTargets(label);
  const props = {
    prop: "extracts|pageimages|info|pageprops",
    exintro: "1",
    explaintext: "1",
    piprop: "thumbnail",
    pithumbsize: "640",
    inprop: "url",
  };
  for (const lang of ["ru", "en"] as const) {
    const titles = (lang === "ru" ? targets.ruTitles : targets.enTitles).filter(Boolean).join("|");
    if (titles) {
      const exact = await skyWikiQuery(lang, { action: "query", titles, ...props });
      const exactPage = skyPageFromQuery(lang, exact, label);
      if (exactPage) return exactPage;
    }
    const search = await skyWikiQuery(lang, {
      action: "query",
      generator: "search",
      gsrsearch: lang === "ru" ? targets.ruSearch : targets.enSearch,
      gsrlimit: "6",
      ...props,
    });
    const searchPage = skyPageFromQuery(lang, search, label);
    if (searchPage) return searchPage;
  }
  return null;
}

const LABEL_COLORS: Record<Settings["lunarLabelColor"], string> = {
  black: "#111111",
  gray: "#8a8a8a",
  white: "#f4f4f4",
  red: "#e23b3b",
};

export function paintSkyGuide(
  canvas: HTMLCanvasElement,
  guide: SkyGuide | null,
  color: Settings["lunarLabelColor"],
) {
  if (!guide?.outside) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const ink = LABEL_COLORS[color] ?? LABEL_COLORS.white;
  const outline = color === "black" || color === "gray" ? "rgba(255,255,255,0.92)" : "rgba(0,0,0,0.88)";
  const size = Math.max(14, Math.round(canvas.width / 42));
  const x = guide.x;
  const y = guide.y;
  const angle = Math.atan2(guide.dy, guide.dx);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.55, size * 0.48);
  ctx.lineTo(-size * 0.22, 0);
  ctx.lineTo(-size * 0.55, -size * 0.48);
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(2, size * 0.16);
  ctx.stroke();
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.font = `${Math.max(11, Math.round(canvas.width / 78))}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, canvas.width / 280);
  ctx.strokeStyle = outline;
  ctx.fillStyle = ink;
  const label = guide.name;
  const width = ctx.measureText(label).width;
  const tx = Math.min(canvas.width - width - 6, Math.max(6, x - width / 2));
  const ty = Math.min(canvas.height - 10, Math.max(14, y + size + 10));
  ctx.strokeText(label, tx, ty);
  ctx.fillText(label, tx, ty);
  ctx.restore();
}
