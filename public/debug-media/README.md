# Debug media

Looped clips for Astrocan debug mode. They ship with the application so the interface can be checked without a camera.

Regenerate them with:

```bash
python3 scripts/prepare-debug-media.py

The close-up clip is stabilized with OpenCV. If `python3` cannot import `cv2`, use the project environment: `.venv/bin/python scripts/prepare-debug-media.py`.
```

Sources:

- Moon: [Moon Close Up (Free to Use Stock Video Footage)](https://commons.wikimedia.org/wiki/File:Moon_Close_Up_(Free_to_Use_Stock_Video_Footage).webm), Jeffrey Beach, CC BY 3.0. Stabilized, cropped to 3:2; two 1.5 s sharpness peaks with smooth focus ramps between them.
- Луна - трекинг области: the author's own lunar capture. A surface region drifts across the frame. Scaled to 960×540 and 15 fps for Live View; the checked-in `moon-region.mp4` is kept as is.
- Луна · общий план: [2022-09-11 LJUBLJANA doma Luna 3](https://commons.wikimedia.org/wiki/File:2022-09-11_LJUBLJANA_doma_Luna_3.webm), NaIzletuSi, CC BY 3.0. A short segment where the full disk stays inside the frame, nearly still, without foreground clouds; stabilized and cropped for augmented-reality checks.
- Луна · крупный план: [2012-07-26 22-00-15-moon.ogv](https://commons.wikimedia.org/wiki/File:2012-07-26_22-00-15-moon.ogv), Thomas Bresson, CC BY 3.0. Telescope close-up through a Celestron C8. A crater field was cropped and the slow surface drift was stabilized.
- Jupiter: [Jupiter-HubbleSpaceTelescope-Animation-20190823](https://commons.wikimedia.org/wiki/File:Jupiter-HubbleSpaceTelescope-Animation-20190823.webm), NASA/ESA/Hubble OPAL. Seeing, sensor noise, two moons, and a full left-to-right transit.
- Saturn: the author's own telescope capture. Small disk with rings, slight drift. The checked-in `saturn-drift.mp4` is kept as is.
- Mars: [Mars at Closest Approach 2016](https://commons.wikimedia.org/wiki/File:Mars_at_Closest_Approach_2016.webm), Jesús Santos Garzás / APOD Videos, CC BY 3.0. Real small-telescope footage with a full left-to-right transit.
- Звездное небо: [Астрономические наблюдения с помощью EAA](https://vkvideo.ru/video-189670266_456239486), Астротеатр. Live View with an 80 mm ED refractor, cropped from the camera panel on the right side of the recording. The debug clip uses 30 seconds from 21:15.
