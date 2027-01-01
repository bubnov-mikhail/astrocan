export const BOOSTY_URL =
  "https://boosty.to/mikhail_bubnov/posts/aa513f4d-c468-4aa2-8348-6c49d3603244";

export const BOOSTY_SERIES_COOLDOWN = 3;

export function nextBoostyPrompt(settings: {
  boostyPromptHidden: boolean;
  boostySeriesUntilPrompt: number;
}): { show: boolean; nextUntil: number } {
  if (settings.boostyPromptHidden) {
    return { show: false, nextUntil: settings.boostySeriesUntilPrompt };
  }
  if (settings.boostySeriesUntilPrompt > 0) {
    return { show: false, nextUntil: settings.boostySeriesUntilPrompt - 1 };
  }
  return { show: true, nextUntil: 0 };
}
