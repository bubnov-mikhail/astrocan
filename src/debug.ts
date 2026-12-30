export type DebugClipId = "moon-focus" | "moon-region" | "jupiter" | "saturn-drift" | "mars";

export type DebugClip = {
  id: DebugClipId;
  label: string;
  hint: string;
  src: string;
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
];

export function debugClipById(id: DebugClipId | null): DebugClip | null {
  if (!id) return null;
  return DEBUG_CLIPS.find((clip) => clip.id === id) ?? null;
}
