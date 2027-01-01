export type DebugClipId =
  | "moon-focus"
  | "moon-region"
  | "moon-full"
  | "moon-close"
  | "jupiter"
  | "saturn-drift"
  | "mars"
  | "star-live";

export type DebugClip = {
  id: DebugClipId;
  label: string;
  hint: string;
  src: string;
  lunarCapture?: {
    utc: string;
    latDeg: number;
    lonDeg: number;
  };
};

export const DEBUG_CLIPS: DebugClip[] = [
  {
    id: "moon-focus",
    label: "Луна · наведение резкости",
    hint: "Реальная съёмка Луны: два коротких пика резкости, остальное время плавное наведение",
    src: "/debug-media/moon-focus.mp4",
  },
  {
    id: "moon-region",
    label: "Луна - трекинг области",
    hint: "Собственная съёмка Луны: участок поверхности смещается по кадру",
    src: "/debug-media/moon-region.mp4",
  },
  {
    id: "moon-full",
    label: "Луна · общий план",
    hint: "Полный диск почти неподвижен, без облаков на переднем плане",
    src: "/debug-media/moon-full.mp4",
  },
  {
    id: "moon-close",
    label: "Луна · крупный план",
    hint: "Кратеры и лимб крупным планом, кадр почти неподвижен",
    src: "/debug-media/moon-close.mp4",
    lunarCapture: {
      utc: "2012-07-26T20:00:15Z",
      latDeg: 47.6409,
      lonDeg: 6.8652,
    },
  },
  {
    id: "jupiter",
    label: "Юпитер",
    hint: "Мягкий диск и спутники проходят кадр слева направо, шум и seeing",
    src: "/debug-media/jupiter.mp4",
  },
  {
    id: "saturn-drift",
    label: "Сатурн",
    hint: "Собственная съёмка: небольшой диск с кольцами медленно смещается по кадру",
    src: "/debug-media/saturn-drift.mp4",
  },
  {
    id: "mars",
    label: "Марс",
    hint: "Реальная съёмка Марса: диск проходит кадр слева направо",
    src: "/debug-media/mars.mp4",
  },
  {
    id: "star-live",
    label: "Звездное небо",
    hint: "Live View телескопа: шумное поле со звёздами, без длинной экспозиции",
    src: "/debug-media/star-live.mp4",
  },
];

export function debugClipById(id: DebugClipId | null): DebugClip | null {
  if (!id) return null;
  return DEBUG_CLIPS.find((clip) => clip.id === id) ?? null;
}
