# Debug media

Looped clips for Astrocan debug mode. They ship with the application so the interface can be checked without a camera.

Regenerate them with:

```bash
python3 scripts/prepare-debug-media.py
```

Sources:

- Moon: [Moon Close Up (Free to Use Stock Video Footage)](https://commons.wikimedia.org/wiki/File:Moon_Close_Up_(Free_to_Use_Stock_Video_Footage).webm), Jeffrey Beach, CC BY 3.0. Stabilized, cropped to 3:2; two 1.5 s sharpness peaks with smooth focus ramps between them.
- Луна - трекинг области: the author's own lunar capture. A surface region drifts across the frame. Scaled to 960×540 and 15 fps for Live View; the checked-in `moon-region.mp4` is kept as is.
- Jupiter: [Jupiter-HubbleSpaceTelescope-Animation-20190823](https://commons.wikimedia.org/wiki/File:Jupiter-HubbleSpaceTelescope-Animation-20190823.webm), NASA/ESA/Hubble OPAL. Seeing, sensor noise, two moons, and a full left-to-right transit.
- Saturn: the author's own telescope capture. Small disk with rings, slight drift. The checked-in `saturn-drift.mp4` is kept as is.
- Mars: [Mars at Closest Approach 2016](https://commons.wikimedia.org/wiki/File:Mars_at_Closest_Approach_2016.webm), Jesús Santos Garzás / APOD Videos, CC BY 3.0. Real small-telescope footage with a full left-to-right transit.
