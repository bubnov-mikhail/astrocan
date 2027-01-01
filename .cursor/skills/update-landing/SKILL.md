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
- `moon-ar.jpg` — augmented reality on the Moon. Select clip «Луна · общий план». Expand «Дополненная реальность», set «Тип» to «Луна», turn on «Кратеры» and «Моря», leave «Горы» off, and turn the mode on with «Вкл/выкл». Wait until crater and mare labels appear. Click any crater so the brief object card is open, then capture.
- `sky-ar.jpg` — augmented reality on the star field. Select clip «Звездное небо». Expand «Дополненная реальность», set «Тип» to «Звездное небо», turn on «Звезды» and «Туманности», leave «Галактики», «Планеты», and «Кометы» off, and turn the mode on with «Вкл/выкл». Wait until objects are recognized and labels appear. Click the nebula near the center of the frame, usually «M27 Гантель», so the brief object card is open, then capture.
- `panels-collapsed.jpg` — collapsible sidebar. Keep night theme and a debug clip. Collapse only «Трекинг» and leave every other sidebar block expanded. Scroll the left sidebar to the top so the collapsed «Трекинг» header and its «Слежение» switch are visible, then capture.

Night theme is the default for the gallery except `day.jpg`. For `moon-ar.jpg` and `sky-ar.jpg`, keep every sidebar block expanded.

## Capture

1. Launch the current `Astrocan.app`.
2. Capture the window with `screencapture -l <windowid> -o -x`.
3. Save JPEG with `sips -s format jpeg -s formatOptions 86`.
4. Open each new image and confirm the intended mode, source, and controls are visible.
5. If `moon-ar.jpg`, `sky-ar.jpg`, or `panels-collapsed.jpg` are new to the landing, add them to the gallery in `landing/index.html`.
6. Rebuild the landing with `npm run landing` and check the gallery in the browser.

Landing-only updates do not require an app rebuild. If the UI changed, rebuild `Astrocan.app` first so the screenshots show the current interface.
