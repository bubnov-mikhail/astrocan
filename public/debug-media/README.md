# Debug media

Looped clips for Astrocan debug mode. The `.mp4` files are generated locally and ignored by git.

Prepare them with:

```bash
python3 scripts/prepare-debug-media.py
```

The Moon clip is downloaded with `yt-dlp`.

Sources:

- Moon: Rutube clip https://rutube.ru/video/6f36f858e7a46de160ec7dc98eb454c2/ from 6:07 to 6:20, «Астровыезд и остальное». Cropped to 3:2; two 1.5 s sharpness peaks with smooth focus ramps between them.
- Jupiter: Jupiter-HubbleSpaceTelescope-Animation-20190823, with seeing, sensor noise, two moons, and a full left-to-right transit.
- Saturn: Saturn - HST 2019-06-20 full size, NASA/ESA/OPAL. Full rings, seeing, sensor noise, drift.
- Mars: Mars at Closest Approach 2016, Jesús Santos Garzás, CC BY 3.0. Real small-telescope footage with a full left-to-right transit.
