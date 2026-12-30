---
name: update-landing
description: Updates Astrocan landing screenshots and landing preview. Use when refreshing landing screenshots, recapturing the gallery, or updating the landing after UI changes.
---

# Update landing screenshots

Capture the native Astrocan window. Do not use the browser mock for landing images.

## Sources

- Shoot only debug clips from the **Источник** menu.
- Do not capture the built-in Mac camera.
- Do not select or capture SVBONY.
- Keep the status line on a debug source, for example `отладка · Юпитер`.

## Gallery

Replace the files used by `landing/index.html`:

- `jupiter-lock.jpg` — Jupiter clip, tracking on, planet locked, stabilized frame. Capture when Jupiter is centered and the edge marker is not showing.
- `moon-region.jpg` — clip «Луна - трекинг области», tracking on, target «Область». Leave the rectangle unselected so the full frame and the ready region box are visible.
- `saturn.jpg` — Saturn clip, tracking on, gray candidate box visible, target not locked.
- `moon-lens.jpg` — clip «Луна · наведение резкости», lens on, magnifier **2×**, lens placed on an area near craters. Turn horizontal and vertical mirroring off before placing the lens. Capture at a sharpness peak. The moon surface in the frame should be sharp.
- `mars.jpg` — Mars clip in debug mode.
- `jupiter-track.jpg` — Jupiter clip, tracking on, gray candidate box visible, target not locked.
- `night.jpg` — night theme.
- `day.jpg` — day theme.

Night theme is the default for the gallery except `day.jpg`.

## Capture

1. Launch the current `Astrocan.app`.
2. Capture the window with `screencapture -l <windowid> -o -x`.
3. Save JPEG with `sips -s format jpeg -s formatOptions 86`.
4. Open each new image and confirm the intended mode, source, and controls are visible.
5. Rebuild the landing with `npm run landing` and check the gallery in the browser.

Landing-only updates do not require an app rebuild. If the UI changed, rebuild `Astrocan.app` first so the screenshots show the current interface.
