import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  applyParams,
  captureStill,
  currentLocation,
  getChoices,
  getCodecs,
  getSettings,
  getStatus,
  latestLiveFrame,
  lunarSolve,
  openExternalUrl,
  listVideoSources,
  onLiveFrame,
  onStatus,
  onTheme,
  pickDirectory,
  pushPreviewFrame,
  saveSettings,
  selectVideoSource,
  setLiveView,
  setPreviewSource,
  setTrackingCrop,
  startLiveCapture,
  stopBurst,
  stopLiveCapture,
} from "./backend";
import { DEBUG_CLIPS, debugClipById, type DebugClipId } from "./debug";
import { defaultCollapsedPanels, type CollapsedPanels } from "./types";
import {
  EdgeSiren,
  emptyEdgeAlert,
  evaluateEdgeAlert,
  sameEdgeAlert,
  type EdgeAlertView,
  type EdgeCrop,
  type EdgeMemory,
} from "./edgeAlert";
import { RegionOverlay } from "./RegionOverlay";
import {
  cameraOptics,
  lookupLunarWikipedia,
  lunarFeatureTypeLabel,
  lunarLabelAt,
  opticsDiffer,
  paintLunarLabels,
  usgsFeatureUrl,
  utcNowIso,
  type LunarWikiPage,
} from "./lunar";
import { BOOSTY_SERIES_COOLDOWN, BOOSTY_URL, nextBoostyPrompt } from "./boosty";
import { Select } from "./Select";
import {
  formatSkyDec,
  formatSkyPointing,
  formatSkyRa,
  isSkyCardLabel,
  lookupSkyWikipedia,
  matchSkyPlanets,
  paintSkyGuide,
  type SkyPlanetId,
} from "./sky";
import type { SkyGuide } from "./types";

function optionsFrom(values: string[]) {
  return values.map((value) => ({ value, label: value }));
}

function Toggle({
  on,
  label,
  onToggle,
}: {
  on: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`toggle ${on ? "on" : ""}`}
      onClick={onToggle}
    >
      <span className="toggle-knob" aria-hidden="true" />
    </button>
  );
}
import {
  clampCrop,
  detectSources,
  drawCrop,
  regionViewCrop,
  SourceTracker,
  trackingCrop,
  TrackStabilizer,
  type CropRect,
  type Detection,
  type TrackTarget,
} from "./detect";
import {
  beepIntervalMs,
  FocusBeeper,
  liftFocusReference,
  measureSharpness,
  SharpnessSmoother,
} from "./focus";
import { MotionTracker } from "./motion";
import { makePreviewFrame } from "./preview";
import {
  clampRegion,
  defaultRegion,
  regionScale,
  RegionTracker,
  scaledRegion,
  type RegionRect,
} from "./region";
import { drawSource, frameMime, packRawFrame, sourceReady, sourceSize } from "./stream";
import type {
  CameraChoices,
  CameraParams,
  CameraStatus,
  CodecOption,
  LunarLabel,
  Settings,
  Theme,
  VideoSource,
} from "./types";

const emptyStatus: CameraStatus = {
  connected: false,
  cameraName: "",
  port: "",
  battery: "",
  usbSpeed: "",
  bandwidthKbps: 0,
  liveView: false,
  recording: false,
  busy: false,
  bursting: false,
  ptpGuard: true,
  ptpInterfering: false,
  message: "Запуск…",
  saveDir: "",
  fps: 0,
  gphotoAvailable: true,
  controlMode: "separate",
  videoSource: "",
};

const fallbackChoices: CameraChoices = {
  iso: ["100", "200", "400", "800", "1600"],
  shutter: ["30", "8", "2", "1", "1/30", "1/60", "1/125", "1/250"],
  whiteBalance: ["Auto", "Daylight", "Cloudy", "Tungsten", "Shade"],
  imageFormats: [],
  exposure: ["Auto", "1/125", "1/60", "1/30", "1/15", "1/8", "1/4", "1/2", "1"],
  controlMode: "separate",
};

function exposureGain(exposure?: string) {
  if (!exposure || exposure === "Auto") return 1;
  const [num, den] = exposure.split("/");
  const seconds = den ? Number(num) / Number(den) : Number(exposure);
  if (!Number.isFinite(seconds) || seconds <= 0) return 1;
  return Math.min(4, Math.max(0.25, seconds / (1 / 30)));
}

function sourceHint(source: VideoSource) {
  if (source.kind === "builtin") return "Встроенная камера";
  return "Видеокамера";
}

const LENS_SIZE = 0.3;
const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function Panel({
  title,
  collapsed,
  onToggle,
  aside,
  children,
}: {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`panel${collapsed ? " collapsed" : ""}`}>
      <div className="panel-head">
        <button
          type="button"
          className="panel-toggle"
          aria-expanded={!collapsed}
          onClick={onToggle}
        >
          <span className="panel-chevron" aria-hidden="true" />
          <h2>{title}</h2>
        </button>
        {collapsed ? aside : null}
      </div>
      {collapsed ? null : children}
    </section>
  );
}

function ParamEditor({
  title,
  params,
  choices,
  disabled,
  collapsed,
  onToggle,
  onChange,
}: {
  title: string;
  params: CameraParams;
  choices: CameraChoices;
  disabled: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onChange: (next: CameraParams) => void;
}) {
  return (
    <Panel title={title} collapsed={collapsed} onToggle={onToggle}>
      <div className="grid-2">
        {choices.controlMode === "exposure" ? (
          <label className="field">
            Экспозиция
            <Select
              value={params.exposure || "Auto"}
              disabled={disabled}
              options={optionsFrom(choices.exposure?.length ? choices.exposure : ["Auto"])}
              onChange={(exposure) => onChange({ ...params, exposure })}
            />
          </label>
        ) : (
          <>
            <label className="field">
              ISO
              <Select
                value={params.iso}
                disabled={disabled}
                options={optionsFrom(choices.iso)}
                onChange={(iso) => onChange({ ...params, iso })}
              />
            </label>
            <label className="field">
              Выдержка
              <Select
                value={params.shutter}
                disabled={disabled}
                options={optionsFrom(choices.shutter)}
                onChange={(shutter) => onChange({ ...params, shutter })}
              />
            </label>
          </>
        )}
        <label className="field">
          Баланс белого
          <Select
            value={params.whiteBalance}
            disabled={disabled || choices.controlMode === "exposure"}
            options={optionsFrom(choices.whiteBalance.length ? choices.whiteBalance : ["Auto"])}
            onChange={(whiteBalance) => onChange({ ...params, whiteBalance })}
          />
        </label>
        <label className="field">
          Цвет
          <Select
            value={params.mono ? "mono" : "color"}
            disabled={disabled}
            options={[
              { value: "color", label: "Цветной" },
              { value: "mono", label: "Чёрно-белый" },
            ]}
            onChange={(color) => onChange({ ...params, mono: color === "mono" })}
          />
        </label>
      </div>
    </Panel>
  );
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<CameraStatus>(emptyStatus);
  const [choices, setChoices] = useState<CameraChoices>(fallbackChoices);
  const [codecs, setCodecs] = useState<CodecOption[]>([]);
  const [zoom, setZoom] = useState(4);
  const [lensOn, setLensOn] = useState(false);
  const [lens, setLens] = useState({ x: 0.5, y: 0.5 });
  const [sensorRatio, setSensorRatio] = useState(1.5);
  const [frameReady, setFrameReady] = useState(0);
  const [error, setError] = useState("");
  const [bursting, setBursting] = useState(false);
  const [boostyPromptOpen, setBoostyPromptOpen] = useState(false);
  const [boostyHideChecked, setBoostyHideChecked] = useState(false);
  const [debugClipId, setDebugClipId] = useState<DebugClipId | null>(null);
  const [videoSources, setVideoSources] = useState<VideoSource[]>([]);
  const [videoSourceId, setVideoSourceId] = useState<string | null>(null);
  const [debugMenuOpen, setDebugMenuOpen] = useState(false);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [trackCrop, setTrackCrop] = useState<CropRect | null>(null);
  const [edgeAlert, setEdgeAlert] = useState<EdgeAlertView>(emptyEdgeAlert);
  const [regionRect, setRegionRect] = useState<RegionRect | null>(null);
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 });
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lensBufferRef = useRef<HTMLCanvasElement | null>(null);
  const debugVideoRef = useRef<HTMLVideoElement | null>(null);
  const frameSeqRef = useRef(0);
  const pushBusyRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const debugMenuRef = useRef<HTMLDivElement | null>(null);
  const debugClipIdRef = useRef<DebugClipId | null>(null);
  const beeperRef = useRef<FocusBeeper | null>(null);
  const sirenRef = useRef<EdgeSiren | null>(null);
  const edgeMemoryRef = useRef<EdgeMemory | null>(null);
  const edgeAlertRef = useRef<EdgeAlertView>(emptyEdgeAlert);
  const edgeMissRef = useRef(0);
  const referenceSharpness = useRef<number | null>(null);
  const sharpnessSmoother = useRef(new SharpnessSmoother());
  const detectBusyRef = useRef(false);
  const trackerRef = useRef(new SourceTracker());
  const regionTrackerRef = useRef(new RegionTracker());
  const regionBaseRef = useRef({ w: 0, h: 0 });
  const stabilizerRef = useRef(new TrackStabilizer());
  const motionRef = useRef(new MotionTracker());
  const selectedIdRef = useRef<number | null>(null);
  const trackingRef = useRef({ enabled: false, target: "planet" as TrackTarget, margin: 0.35 });
  const overlaySmoothRef = useRef(new Map<number, Detection>());
  const settingsRef = useRef<Settings | null>(null);
  const paramWriteRef = useRef(Promise.resolve());
  const lunarLabelsRef = useRef<LunarLabel[]>([]);
  const skyGuideRef = useRef<SkyGuide | null>(null);
  const lunarBusyRef = useRef(false);
  const [lunarHint, setLunarHint] = useState("");
  const [skyPointing, setSkyPointing] = useState("");
  const [planetQuery, setPlanetQuery] = useState("");
  const [planetChoice, setPlanetChoice] = useState<SkyPlanetId | null>(null);
  const planetChoiceRef = useRef<SkyPlanetId | null>(null);
  planetChoiceRef.current = planetChoice;
  const [lunarCard, setLunarCard] = useState<{ label: LunarLabel; photo: string } | null>(null);
  const [lunarWiki, setLunarWiki] = useState<LunarWikiPage | null>(null);
  const [lunarWikiStatus, setLunarWikiStatus] = useState<"idle" | "loading" | "ready" | "missing" | "error">(
    "idle",
  );
  const [lunarCursor, setLunarCursor] = useState(false);
  const [utcNow, setUtcNow] = useState(utcNowIso);

  const theme: Theme = settings?.theme ?? "night";
  const busy = status.busy;
  const seriesActive = bursting || status.bursting;
  const debugClip = debugClipById(debugClipId);
  const previewReady = frameSize.w > 0 && frameSize.h > 0;
  const captureReady = Boolean(debugClip) || status.connected;
  const trackingOn = Boolean(settings?.trackingEnabled);
  const trackingLocked = trackingOn && selectedId !== null && Boolean(trackCrop);
  const lensOnRef = useRef(lensOn);
  const lensRef = useRef(lens);
  const zoomRef = useRef(zoom);
  const trackCropRef = useRef(trackCrop);
  const trackingLockedRef = useRef(trackingLocked);
  lensOnRef.current = lensOn;
  lensRef.current = lens;
  zoomRef.current = zoom;
  trackCropRef.current = trackCrop;
  trackingLockedRef.current = trackingLocked;

  const paintLens = () => {
    const labeled = viewCanvasRef.current;
    const lunar = settingsRef.current;
    if (labeled && lunar?.lunarEnabled && (lunar.lunarLabelType === "moon" || lunar.lunarLabelType === "sky")) {
      paintLunarLabels(labeled, lunarLabelsRef.current, lunar.lunarLabelColor);
      if (lunar.lunarLabelType === "sky") {
        paintSkyGuide(labeled, skyGuideRef.current, lunar.lunarLabelColor);
      }
    }
    if (!lensOnRef.current) return;
    const view = viewCanvasRef.current;
    if (!sourceReady(view)) return;
    const size = sourceSize(view);
    if (!size.w || !size.h) return;
    const zoomValue = Math.max(zoomRef.current, 1);
    const point = lensRef.current;
    const cropW = size.w * (LENS_SIZE / zoomValue);
    const cropH = size.h * (LENS_SIZE / zoomValue);
    const cropX = clamp(point.x * size.w - cropW / 2, 0, size.w - cropW);
    const cropY = clamp(point.y * size.h - cropH / 2, 0, size.h - cropH);
    const boxW = size.w * LENS_SIZE;
    const boxH = size.h * LENS_SIZE;
    const boxX = clamp(point.x * size.w - boxW / 2, 0, size.w - boxW);
    const boxY = clamp(point.y * size.h - boxH / 2, 0, size.h - boxH);
    if (!lensBufferRef.current) lensBufferRef.current = document.createElement("canvas");
    const buffer = lensBufferRef.current;
    if (buffer.width !== Math.max(1, Math.round(cropW)) || buffer.height !== Math.max(1, Math.round(cropH))) {
      buffer.width = Math.max(1, Math.round(cropW));
      buffer.height = Math.max(1, Math.round(cropH));
    }
    const bufferCtx = buffer.getContext("2d");
    const viewCtx = view.getContext("2d");
    if (!bufferCtx || !viewCtx) return;
    bufferCtx.drawImage(view, cropX, cropY, cropW, cropH, 0, 0, buffer.width, buffer.height);
    viewCtx.drawImage(buffer, 0, 0, buffer.width, buffer.height, boxX, boxY, boxW, boxH);
    viewCtx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#c43333";
    viewCtx.lineWidth = Math.max(1, size.w / 480);
    viewCtx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);
  };

  const showFullFrame = (
    source: CanvasImageSource,
    width: number,
    height: number,
    orientLocal = false,
  ) => {
    const full = fullCanvasRef.current;
    if (!full || !width || !height) return;
    const mirror = settingsRef.current;
    drawSource(
      full,
      source,
      width,
      height,
      orientLocal && Boolean(mirror?.mirrorHorizontal),
      orientLocal && Boolean(mirror?.mirrorVertical),
    );
    const locked = trackingRef.current.enabled && selectedIdRef.current !== null;
    if (!locked) {
      const view = viewCanvasRef.current;
      if (view) {
        drawSource(view, full, width, height);
        paintLens();
      }
      setSensorRatio(width / height);
    }
    setFrameSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
    setFrameReady((n) => n + 1);
  };

  const clearPreview = () => {
    frameSeqRef.current += 1;
    for (const canvas of [fullCanvasRef.current, viewCanvasRef.current]) {
      if (!canvas) continue;
      canvas.width = 0;
      canvas.height = 0;
    }
    setFrameSize({ w: 0, h: 0 });
    setFrameReady(0);
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    debugClipIdRef.current = debugClipId;
  }, [debugClipId]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [loaded, st, ch, cd] = await Promise.all([
          getSettings(),
          getStatus(),
          getChoices(),
          getCodecs(),
        ]);
        if (!alive) return;
        const s = {
          ...loaded,
          trackingEnabled: false,
          collapsedPanels: { ...defaultCollapsedPanels, ...loaded.collapsedPanels },
          boostyPromptHidden: Boolean(loaded.boostyPromptHidden),
          boostySeriesUntilPrompt: Math.max(0, Number(loaded.boostySeriesUntilPrompt) || 0),
        };
        settingsRef.current = s;
        setSettings(s);
        setStatus(st);
        if (ch.iso.length || ch.exposure?.length || ch.controlMode) setChoices(ch);
        setCodecs(cd);
        listVideoSources()
          .then((sources) => {
            if (alive) setVideoSources(sources);
          })
          .catch(() => undefined);
      } catch (e) {
        setError(String(e));
      }
    })();

    const unStatus = onStatus((next) => {
      setStatus(next);
      getChoices().then((ch) => {
        if (ch.iso.length || ch.exposure?.length || ch.controlMode) setChoices(ch);
      });
    });
    const unFrame = onLiveFrame(async () => {
      if (debugClipIdRef.current) return;
      const bytes = await latestLiveFrame();
      if (!bytes.length) return;
      const seq = ++frameSeqRef.current;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const bitmap = await createImageBitmap(new Blob([copy], { type: frameMime(bytes) }));
      if (seq !== frameSeqRef.current || debugClipIdRef.current) {
        bitmap.close();
        return;
      }
      showFullFrame(bitmap, bitmap.width, bitmap.height);
      bitmap.close();
    });
    const unTheme = onTheme((next) => {
      setSettings((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, theme: next };
        settingsRef.current = updated;
        return updated;
      });
    });

    return () => {
      alive = false;
      unStatus.then((fn) => fn());
      unFrame.then((fn) => fn());
      unTheme.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (!seriesActive) return;
    const timer = window.setInterval(() => {
      void getStatus().then(setStatus);
    }, 200);
    return () => window.clearInterval(timer);
  }, [seriesActive]);

  useEffect(() => {
    if (isTauri() || !status.liveView || debugClipId) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      const next = makePreviewFrame(tick, exposureGain(settingsRef.current?.liveParams.exposure));
      showFullFrame(next, next.width, next.height, true);
    }, 120);
    const first = makePreviewFrame(0, exposureGain(settingsRef.current?.liveParams.exposure));
    showFullFrame(first, first.width, first.height, true);
    return () => window.clearInterval(timer);
  }, [status.liveView, debugClipId]);

  useEffect(() => {
    if (!debugMenuOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!debugMenuRef.current?.contains(event.target as Node)) {
        setDebugMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointer);
    return () => window.removeEventListener("pointerdown", onPointer);
  }, [debugMenuOpen]);

  useEffect(() => {
    let alive = true;
    void setPreviewSource(debugClipId ? "debug" : "camera").catch((e) => {
      if (alive) setError(String(e));
    });
    if (!debugClipId) return () => {
      alive = false;
    };

    const pump = () => {
      const video = debugVideoRef.current;
      if (!alive || !video) return;
      const size = sourceSize(video);
      if (!size.w || !size.h) return;
      showFullFrame(video, size.w, size.h, true);
      const packed = packRawFrame(video, size.w, size.h);
      if (!packed.length || pushBusyRef.current) return;
      pushBusyRef.current = true;
      void pushPreviewFrame(packed).finally(() => {
        pushBusyRef.current = false;
      });
    };

    const timer = window.setInterval(pump, 66);
    pump();
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [debugClipId]);

  useEffect(() => {
    return () => {
      beeperRef.current?.close();
      beeperRef.current = null;
      sirenRef.current?.close();
      sirenRef.current = null;
    };
  }, []);

  const edgeAlertOn = settings?.trackingEdgeAlert !== false;
  const lunarOptics = cameraOptics(status.cameraName, status.videoSource ?? "");
  const lunarDefaults = lunarOptics ?? {
    pixelUm: 5.19,
    photoWidth: 4272,
    photoHeight: 2848,
  };
  const lunarCameraDirty = Boolean(settings && opticsDiffer(settings, lunarDefaults));

  useEffect(() => {
    if (!settings?.lunarUtcAuto) return;
    const tick = () => setUtcNow(utcNowIso());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [settings?.lunarUtcAuto]);

  useEffect(() => {
    if (!settings || settings.lunarCameraCustom || !lunarOptics) return;
    if (!opticsDiffer(settings, lunarOptics)) return;
    void persist({
      ...settings,
      lunarPixelUm: lunarOptics.pixelUm,
      lunarPhotoWidth: lunarOptics.photoWidth,
      lunarPhotoHeight: lunarOptics.photoHeight,
      lunarCameraCustom: false,
    });
  }, [status.cameraName, status.videoSource, settings?.lunarCameraCustom]);

  useEffect(() => {
    if (!lunarCard) {
      setLunarWiki(null);
      setLunarWikiStatus("idle");
      return;
    }
    let alive = true;
    setLunarWikiStatus("loading");
    const lookup = isSkyCardLabel(lunarCard.label)
      ? lookupSkyWikipedia(lunarCard.label)
      : lookupLunarWikipedia(lunarCard.label.name);
    void lookup
      .then((page) => {
        if (!alive) return;
        setLunarWiki(page);
        setLunarWikiStatus(page ? "ready" : "missing");
      })
      .catch(() => {
        if (!alive) return;
        setLunarWiki(null);
        setLunarWikiStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [lunarCard]);

  useEffect(() => {
    if (!lunarCard) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLunarCard(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lunarCard]);

  useEffect(() => {
    if (!settings?.lunarEnabled || (settings.lunarLabelType !== "moon" && settings.lunarLabelType !== "sky")) {
      lunarLabelsRef.current = [];
      skyGuideRef.current = null;
      setLunarHint("");
      setSkyPointing("");
      setLunarCard(null);
      return;
    }
    let alive = true;
    const solve = async () => {
      if (!alive || lunarBusyRef.current) return;
      const view = viewCanvasRef.current;
      const full = fullCanvasRef.current;
      const current = settingsRef.current;
      if (!view || !full || !view.width || !view.height || !full.width || !current?.lunarEnabled) return;
      const sky = current.lunarLabelType === "sky";
      lunarBusyRef.current = true;
      try {
        const source = document.createElement("canvas");
        source.width = view.width;
        source.height = view.height;
        const sourceCtx = source.getContext("2d");
        if (!sourceCtx) return;
        const crop = trackingLockedRef.current ? trackCropRef.current : null;
        if (crop) drawCrop(source, full, crop);
        else drawSource(source, full, full.width, full.height);
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
        const sample = document.createElement("canvas");
        sample.width = Math.max(1, Math.round(source.width * scale));
        sample.height = Math.max(1, Math.round(source.height * scale));
        const ctx = sample.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(source, 0, 0, sample.width, sample.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          sample.toBlob(resolve, "image/jpeg", 0.84),
        );
        if (!blob || !alive) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
        const capture = debugClipById(debugClipIdRef.current)?.lunarCapture;
        const useCapture = Boolean(capture && current.lunarUtcAuto);
        const result = await lunarSolve(
          sky
            ? {
                target: "sky",
                frame_jpeg_b64: btoa(binary),
                frame_scale: scale,
                lat_deg: useCapture && capture ? capture.latDeg : current.lunarLatDeg,
                lon_deg: useCapture && capture ? capture.lonDeg : current.lunarLonDeg,
                utc: useCapture && capture ? capture.utc : current.lunarUtcAuto ? null : current.lunarUtc,
                utc_auto: useCapture ? false : current.lunarUtcAuto,
                draw_stars: current.lunarDrawStars,
                star_limit: current.lunarStarLimit,
                draw_galaxies: current.lunarDrawGalaxies,
                draw_planets: current.lunarDrawPlanets,
                draw_comets: current.lunarDrawComets,
                draw_nebulae: current.lunarDrawNebulae,
                search_planet: planetChoiceRef.current,
              }
            : {
                frame_jpeg_b64: btoa(binary),
                frame_scale: scale,
                frame_width: full?.width || view.width,
                photo_width: current.lunarPhotoWidth,
                pixel_um: current.lunarPixelUm,
                focal_mm: current.lunarFocalMm,
                barlow: current.lunarBarlow,
                lat_deg: useCapture && capture ? capture.latDeg : current.lunarLatDeg,
                lon_deg: useCapture && capture ? capture.lonDeg : current.lunarLonDeg,
                utc: useCapture && capture ? capture.utc : current.lunarUtcAuto ? null : current.lunarUtc,
                utc_auto: useCapture ? false : current.lunarUtcAuto,
                flip_x: current.mirrorHorizontal,
                flip_y: current.mirrorVertical,
                crop_active: trackingLockedRef.current,
                draw_maria: current.lunarDrawMaria,
                draw_craters: current.lunarDrawCraters,
                draw_mountains: current.lunarDrawMountains,
              },
        );
        if (!alive) return;
        lunarLabelsRef.current = result.ok ? result.features : [];
        skyGuideRef.current = sky && result.ok ? result.guide ?? null : null;
        if (sky && result.ok && result.ra_deg != null && result.dec_deg != null && result.fov_deg != null) {
          setSkyPointing(formatSkyPointing(result.ra_deg, result.dec_deg, result.fov_deg));
        } else if (sky) {
          setSkyPointing(result.message || "Не удалось определить направление окуляра");
        }
        setLunarHint(result.ok || sky ? "" : result.message || "Не удалось привязать кадр к Луне");
        const labeled = viewCanvasRef.current;
        if (labeled && sourceReady(labeled)) {
          const crop = trackingLockedRef.current ? trackCropRef.current : null;
          const fullCanvas = fullCanvasRef.current;
          if (crop && fullCanvas && sourceReady(fullCanvas)) drawCrop(labeled, fullCanvas, crop);
          else if (fullCanvas && sourceReady(fullCanvas)) {
            drawSource(labeled, fullCanvas, fullCanvas.width, fullCanvas.height);
          }
          paintLens();
        }
      } catch (e) {
        if (alive) {
          lunarLabelsRef.current = [];
          if (sky) {
            setSkyPointing(String(e));
            setLunarHint("");
          } else {
            setLunarHint(String(e));
          }
        }
      } finally {
        lunarBusyRef.current = false;
      }
    };
    void solve();
    const timer = window.setInterval(() => {
      void solve();
    }, 900);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [settings?.lunarEnabled, settings?.lunarLabelType]);

  useEffect(() => {
    const siren = sirenRef.current ?? new EdgeSiren();
    sirenRef.current = siren;
    if (!edgeAlertOn || !trackingOn || !edgeAlert.level) {
      siren.setMode(null);
      return;
    }
    void siren.unlock().then(() => siren.setMode(edgeAlert.level));
  }, [edgeAlert.level, edgeAlertOn, trackingOn]);

  useEffect(() => {
    if (!lensOn || !previewReady) {
      beeperRef.current?.stop();
      referenceSharpness.current = null;
      sharpnessSmoother.current.reset();
      return;
    }
    const beeper = beeperRef.current ?? new FocusBeeper();
    beeperRef.current = beeper;
    sharpnessSmoother.current.reset();
    void beeper.start();

    const analyze = () => {
      const image = fullCanvasRef.current;
      if (!sourceReady(image)) return;
      const fullSize = sourceSize(image);
      const lockedCrop = trackingLockedRef.current ? trackCropRef.current : null;
      const size = lockedCrop ? { w: lockedCrop.w, h: lockedCrop.h } : fullSize;
      if (!size.w || !size.h) return;
      const point = lensRef.current;
      const zoomValue = Math.max(zoomRef.current, 1);
      const cropW = size.w * (LENS_SIZE / zoomValue);
      const cropH = size.h * (LENS_SIZE / zoomValue);
      const cropX = clamp(point.x * size.w - cropW / 2, 0, size.w - cropW) + (lockedCrop?.x ?? 0);
      const cropY = clamp(point.y * size.h - cropH / 2, 0, size.h - cropH) + (lockedCrop?.y ?? 0);
      const sharpness = sharpnessSmoother.current.push(
        measureSharpness(image, { x: cropX, y: cropY, w: cropW, h: cropH }),
      );
      if (referenceSharpness.current === null) {
        referenceSharpness.current = Math.max(sharpness, 1e-6);
      } else {
        referenceSharpness.current = liftFocusReference(sharpness, referenceSharpness.current);
      }
      beeper.setIntervalMs(beepIntervalMs(sharpness, referenceSharpness.current));
    };

    analyze();
    const timer = window.setInterval(analyze, 250);
    return () => {
      window.clearInterval(timer);
      beeper.stop();
    };
  }, [lensOn, lens, zoom, previewReady, debugClipId, trackingLocked]);

  useEffect(() => {
    const full = fullCanvasRef.current;
    const view = viewCanvasRef.current;
    if (!lensOn || !sourceReady(full) || !sourceReady(view) || !frameReady) return;
    const crop = trackingLocked ? trackCrop : null;
    if (crop) drawCrop(view, full, crop);
    else drawSource(view, full, full.width, full.height);
    paintLens();
  }, [frameReady, lensOn, lens, zoom, sensorRatio, debugClipId, trackingLocked, trackCrop]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (!trackingOn || settings?.trackingTarget !== "region" || !frameSize.w || !frameSize.h) return;
    setRegionRect((prev) =>
      prev ? clampRegion(prev, frameSize.w, frameSize.h) : defaultRegion(frameSize.w, frameSize.h),
    );
  }, [trackingOn, settings?.trackingTarget, frameSize.w, frameSize.h]);

  useEffect(() => {
    const nextMargin = settings?.trackingMargin ?? 0.35;
    if (trackingRef.current.margin !== nextMargin) {
      stabilizerRef.current.releaseCropSize();
    }
    trackingRef.current = {
      enabled: Boolean(settings?.trackingEnabled),
      target: settings?.trackingTarget ?? "planet",
      margin: nextMargin,
    };
    if (!settings?.trackingEnabled || settings.trackingTarget !== "region") {
      regionTrackerRef.current.reset();
      regionBaseRef.current = { w: 0, h: 0 };
    }
    if (
      settings?.trackingEnabled &&
      settings.trackingTarget === "region" &&
      selectedIdRef.current !== null &&
      regionBaseRef.current.w > 0
    ) {
      const image = fullCanvasRef.current;
      const frameW = frameSize.w;
      const frameH = frameSize.h;
      if (image && sourceReady(image) && frameW && frameH) {
        const scale = regionScale(nextMargin);
        const center = regionTrackerRef.current.center();
        const next = scaledRegion(
          regionBaseRef.current.w,
          regionBaseRef.current.h,
          center.cx,
          center.cy,
          scale,
          frameW,
          frameH,
        );
        regionTrackerRef.current.recapture(image, next.w, next.h, frameW, frameH);
        stabilizerRef.current.ow = next.w;
        stabilizerRef.current.oh = next.h;
      }
    }
    if (!settings?.trackingEnabled) {
      trackerRef.current.reset();
      stabilizerRef.current.reset();
      motionRef.current.reset();
      overlaySmoothRef.current.clear();
      edgeMemoryRef.current = null;
      edgeMissRef.current = 0;
      edgeAlertRef.current = emptyEdgeAlert;
      setEdgeAlert(emptyEdgeAlert);
      setDetections([]);
      setSelectedId(null);
      setTrackCrop(null);
      setRegionRect(null);
      void setTrackingCrop({
        active: false,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        frameW: 0,
        frameH: 0,
        vx: 0,
        vy: 0,
      });
    }
  }, [settings?.trackingEnabled, settings?.trackingTarget, settings?.trackingMargin]);

  const clearEdgeAlert = () => {
    edgeMemoryRef.current = null;
    edgeMissRef.current = 0;
    if (edgeAlertRef.current.level || Object.keys(edgeAlertRef.current.sides).length) {
      edgeAlertRef.current = emptyEdgeAlert;
      setEdgeAlert(emptyEdgeAlert);
    }
  };

  const publishEdgeAlert = (
    crop: EdgeCrop,
    guidedW: number,
    guidedH: number,
    matched: boolean,
  ) => {
    if (!edgeAlertOn || selectedIdRef.current === null) {
      clearEdgeAlert();
      return;
    }
    if (matched) edgeMissRef.current = 0;
    else edgeMissRef.current += 1;
    const lost = edgeMissRef.current >= 3;
    const next = evaluateEdgeAlert(crop, guidedW, guidedH, edgeMemoryRef.current, lost);
    edgeMemoryRef.current = next.memory;
    if (!sameEdgeAlert(edgeAlertRef.current, next.view)) {
      edgeAlertRef.current = next.view;
      setEdgeAlert(next.view);
    }
  };

  useEffect(() => {
    if (!trackingOn || !previewReady) return;
    let cancelled = false;
    const run = () => {
      if (cancelled || detectBusyRef.current) return;
      const image = fullCanvasRef.current;
      if (!sourceReady(image)) return;
      const { w: frameW, h: frameH } = sourceSize(image);
      if (!frameW || !frameH) return;
      detectBusyRef.current = true;
      setFrameSize({ w: frameW, h: frameH });
      if (trackingRef.current.target === "region") {
        setDetections([]);
        const currentId = selectedIdRef.current;
        const matched =
          currentId === null ? null : regionTrackerRef.current.locate(image, frameW, frameH);
        if (currentId !== null && !matched && stabilizerRef.current.ready) {
          regionTrackerRef.current.coast(frameW, frameH);
          stabilizerRef.current.update(null, frameW);
        } else if (matched) {
          stabilizerRef.current.update(matched, frameW);
        }
        if (currentId !== null && stabilizerRef.current.ready) {
          const center = regionTrackerRef.current.center();
          const rawCrop = regionViewCrop(
            center.cx,
            center.cy,
            regionTrackerRef.current.lockedW || stabilizerRef.current.ow,
            regionTrackerRef.current.lockedH || stabilizerRef.current.oh,
            frameW,
            frameH,
          );
          const held = stabilizerRef.current.holdCropSize(rawCrop.w, rawCrop.h);
          const crop = clampCrop({
            ...rawCrop,
            w: held.w,
            h: held.h,
            x: center.cx - held.w / 2,
            y: center.cy - held.h / 2,
          });
          setTrackCrop(crop);
          publishEdgeAlert(
            {
              x: center.cx - held.w / 2,
              y: center.cy - held.h / 2,
              w: held.w,
              h: held.h,
              frameW,
              frameH,
            },
            regionTrackerRef.current.lockedW || stabilizerRef.current.ow,
            regionTrackerRef.current.lockedH || stabilizerRef.current.oh,
            Boolean(matched),
          );
          const view = viewCanvasRef.current;
          if (view) {
            drawCrop(view, image, crop);
            paintLens();
            if (crop.w > 0 && crop.h > 0) setSensorRatio(crop.w / crop.h);
          }
          motionRef.current.push(performance.now(), crop.x + crop.w / 2, crop.y + crop.h / 2, frameW);
          const motion = motionRef.current.velocity();
          void setTrackingCrop({
            active: true,
            x: crop.x,
            y: crop.y,
            w: crop.w,
            h: crop.h,
            frameW,
            frameH,
            vx: motion.vx,
            vy: motion.vy,
          });
        } else {
          clearEdgeAlert();
          motionRef.current.reset();
          setTrackCrop(null);
          const view = viewCanvasRef.current;
          if (view) {
            drawSource(view, image, frameW, frameH);
            paintLens();
            setSensorRatio(frameW / frameH);
          }
          void setTrackingCrop({
            active: false,
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            frameW,
            frameH,
            vx: 0,
            vy: 0,
          });
        }
        detectBusyRef.current = false;
        return;
      }
      const found = trackerRef.current.update(
        detectSources(image, frameW, frameH, trackingRef.current.target),
        frameW,
      );
      const visible = found
        .filter((item) => item.kind === trackingRef.current.target)
        .slice(0, 5);
      const smoothed = visible.map((item) => {
        const prev = overlaySmoothRef.current.get(item.id);
        if (!prev) {
          overlaySmoothRef.current.set(item.id, item);
          return item;
        }
        const dx = item.cx - prev.cx;
        const dy = item.cy - prev.cy;
        const dist = Math.hypot(dx, dy);
        const next =
          dist < 1.8
            ? prev
            : {
                ...item,
                cx: prev.cx + dx * 0.28,
                cy: prev.cy + dy * 0.28,
                w: prev.w * 0.82 + item.w * 0.18,
                h: prev.h * 0.82 + item.h * 0.18,
              };
        overlaySmoothRef.current.set(item.id, next);
        return next;
      });
      for (const id of [...overlaySmoothRef.current.keys()]) {
        if (!visible.some((item) => item.id === id)) overlaySmoothRef.current.delete(id);
      }
      setDetections(smoothed);
      const currentId = selectedIdRef.current;
      let selected = currentId === null ? null : found.find((item) => item.id === currentId) ?? null;
      if (!selected && currentId !== null && visible.length) {
        let best = visible[0];
        let bestDist = Number.POSITIVE_INFINITY;
        for (const item of visible) {
          const dist = stabilizerRef.current.ready
            ? Math.hypot(item.cx - stabilizerRef.current.cx, item.cy - stabilizerRef.current.cy)
            : 0;
          if (dist < bestDist) {
            best = item;
            bestDist = dist;
          }
        }
        selected = best;
        selectedIdRef.current = best.id;
        setSelectedId(best.id);
      }
      if (currentId !== null && !selected && stabilizerRef.current.ready) {
        stabilizerRef.current.update(null, frameW);
      } else if (selected) {
        stabilizerRef.current.update(selected, frameW);
      }
      if (currentId !== null && stabilizerRef.current.ready) {
        const lead = stabilizerRef.current.lead();
        const rawCrop = trackingCrop(
          lead.cx,
          lead.cy,
          stabilizerRef.current.ow,
          stabilizerRef.current.oh,
          frameW,
          frameH,
          trackingRef.current.margin,
        );
        const held = stabilizerRef.current.holdCropSize(rawCrop.w, rawCrop.h);
        const crop =
          trackingRef.current.margin >= 0.999
            ? rawCrop
            : {
                ...rawCrop,
                w: held.w,
                h: held.h,
                x: lead.cx - held.w / 2,
                y: lead.cy - held.h / 2,
              };
        setTrackCrop(crop);
        publishEdgeAlert(
          trackingRef.current.margin >= 0.999
            ? crop
            : {
                x: lead.cx - held.w / 2,
                y: lead.cy - held.h / 2,
                w: held.w,
                h: held.h,
                frameW,
                frameH,
              },
          stabilizerRef.current.ow,
          stabilizerRef.current.oh,
          Boolean(selected),
        );
        const view = viewCanvasRef.current;
        if (view) {
          drawCrop(view, image, crop);
          paintLens();
          if (crop.w > 0 && crop.h > 0) setSensorRatio(crop.w / crop.h);
        }
        motionRef.current.push(performance.now(), crop.x + crop.w / 2, crop.y + crop.h / 2, frameW);
        const motion = motionRef.current.velocity();
        void setTrackingCrop({
          active: true,
          x: crop.x,
          y: crop.y,
          w: crop.w,
          h: crop.h,
          frameW,
          frameH,
          vx: motion.vx,
          vy: motion.vy,
        });
      } else {
        clearEdgeAlert();
        motionRef.current.reset();
        setTrackCrop(null);
        const view = viewCanvasRef.current;
        if (view) {
          drawSource(view, image, frameW, frameH);
          paintLens();
          setSensorRatio(frameW / frameH);
        }
        void setTrackingCrop({
          active: false,
          x: 0,
          y: 0,
          w: 0,
          h: 0,
          frameW,
          frameH,
          vx: 0,
          vy: 0,
        });
      }
      detectBusyRef.current = false;
    };
    run();
    return () => {
      cancelled = true;
      detectBusyRef.current = false;
    };
  }, [trackingOn, previewReady, frameReady, selectedId, settings?.trackingTarget, settings?.trackingMargin]);

  const togglePanel = (key: keyof CollapsedPanels) => {
    const current = settingsRef.current;
    if (!current) return;
    const collapsedPanels = { ...defaultCollapsedPanels, ...current.collapsedPanels };
    void persist({
      ...current,
      collapsedPanels: { ...collapsedPanels, [key]: !collapsedPanels[key] },
    });
  };

  const persist = async (next: Settings) => {
    settingsRef.current = next;
    setSettings(next);
    const saved = await saveSettings(next);
    if (settingsRef.current === next) {
      settingsRef.current = saved;
      setSettings(saved);
    }
  };

  const noteSeriesForBoosty = async () => {
    const current = settingsRef.current;
    if (!current) return;
    const decision = nextBoostyPrompt(current);
    if (decision.nextUntil !== current.boostySeriesUntilPrompt) {
      await persist({ ...current, boostySeriesUntilPrompt: decision.nextUntil });
    }
    if (decision.show) {
      setBoostyHideChecked(false);
      setBoostyPromptOpen(true);
    }
  };

  const closeBoostyPrompt = async (openBoosty: boolean) => {
    const current = settingsRef.current;
    setBoostyPromptOpen(false);
    if (openBoosty) {
      void openExternalUrl(BOOSTY_URL).catch((e) => setError(String(e)));
    }
    if (!current) return;
    if (boostyHideChecked) {
      await persist({ ...current, boostyPromptHidden: true });
      return;
    }
    if (!current.boostyPromptHidden) {
      await persist({ ...current, boostySeriesUntilPrompt: BOOSTY_SERIES_COOLDOWN });
    }
  };

  const commitCameraParams = (target: "live" | "photo", params: CameraParams) => {
    const current = settingsRef.current;
    if (!current) return;
    const next =
      target === "live" ? { ...current, liveParams: params } : { ...current, photoParams: params };
    settingsRef.current = next;
    setSettings(next);
    paramWriteRef.current = paramWriteRef.current.catch(() => undefined).then(() =>
      run(async () => {
        const latest = settingsRef.current;
        if (!latest) return;
        const saved = await saveSettings(latest);
        if (settingsRef.current === latest) {
          settingsRef.current = saved;
          setSettings(saved);
        }
        const applied = settingsRef.current;
        if (!applied) return;
        await applyParams(target, target === "live" ? applied.liveParams : applied.photoParams);
      }),
    );
  };

  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      setStatus(await getStatus());
    } catch (e) {
      setError(String(e));
    }
  };

  const statusLine = useMemo(() => {
    const parts = [
      status.connected ? status.cameraName : "Камера не подключена",
      status.usbSpeed || null,
      status.bandwidthKbps > 0 ? `${status.bandwidthKbps.toFixed(0)} кбит/с` : null,
      status.battery ? `заряд ${status.battery}` : null,
      debugClip
        ? `отладка · ${debugClip.label}`
        : status.liveView
          ? `Live View ${status.fps.toFixed(1)} кадр/с`
          : status.videoSource
            ? "камера выбрана"
            : "зеркало опущено",
      status.videoSource
        ? null
        : status.ptpGuard
          ? status.ptpInterfering
            ? "ptpcamerad перехватывает USB"
            : "ptpcamerad под контролем"
          : null,
    ].filter(Boolean);
    return parts.join("  ·  ");
  }, [status, debugClip]);

  const captureLunarPhoto = (label: LunarLabel) => {
    const view = viewCanvasRef.current;
    const full = fullCanvasRef.current;
    if (!view || !full || !view.width || !view.height || !sourceReady(full)) return "";
    const clean = document.createElement("canvas");
    clean.width = view.width;
    clean.height = view.height;
    const crop = trackingLockedRef.current ? trackCropRef.current : null;
    if (crop) drawCrop(clean, full, crop);
    else drawSource(clean, full, full.width, full.height);
    const side = Math.max(96, Math.round(Math.min(clean.width, clean.height) * 0.28));
    const sx = Math.max(0, Math.min(clean.width - side, Math.round(label.x - side / 2)));
    const sy = Math.max(0, Math.min(clean.height - side, Math.round(label.y - side / 2)));
    const out = document.createElement("canvas");
    out.width = side;
    out.height = side;
    const ctx = out.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(clean, sx, sy, side, side, 0, 0, side, side);
    return out.toDataURL("image/jpeg", 0.86);
  };

  const openLunarCard = (label: LunarLabel) => {
    setLunarCard({ label, photo: captureLunarPhoto(label) });
    setLunarWiki(null);
    setLunarWikiStatus("loading");
  };

  const lunarLabelFromEvent = (event: MouseEvent<HTMLDivElement>) => {
    const canvas = viewCanvasRef.current;
    const lunar = settingsRef.current;
    if (!canvas || !lunar?.lunarEnabled) return null;
    if (lunar.lunarLabelType === "moon") {
      return lunarLabelAt(canvas, lunarLabelsRef.current, event.clientX, event.clientY);
    }
    if (lunar.lunarLabelType !== "sky") return null;
    return lunarLabelAt(
      canvas,
      lunarLabelsRef.current.filter(isSkyCardLabel),
      event.clientX,
      event.clientY,
    );
  };

  const placeLens = (event: MouseEvent<HTMLDivElement>) => {
    const hit = lunarLabelFromEvent(event);
    if (hit) {
      openLunarCard(hit);
      return;
    }
    if (!lensOn || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width, LENS_SIZE / 2, 1 - LENS_SIZE / 2);
    const y = clamp((event.clientY - rect.top) / rect.height, LENS_SIZE / 2, 1 - LENS_SIZE / 2);
    setLens({ x, y });
  };

  if (!settings) {
    return <div className="placeholder">Загрузка Astrocan…</div>;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/icon.png" alt="Astrocan" />
          <div>
            <h1>Astrocan</h1>
            <p>Астросъёмка с камеры, SVBONY и встроенной камеры</p>
          </div>
        </div>
        <div className="top-actions">
          <button
            className={`btn ${status.liveView ? "danger" : "primary"}`}
            disabled={busy || !status.connected}
            onClick={() =>
              run(async () => {
                await setLiveView(!status.liveView);
                if (status.liveView) {
                  clearPreview();
                  setLensOn(false);
                }
              })
            }
          >
            {status.liveView ? "Выключить Live View" : "Включить Live View"}
          </button>
          <button
            className="btn primary"
            disabled={busy || !captureReady}
            onClick={() => run(async () => captureStill(false))}
          >
            Снять кадр
          </button>
          <button
            className={`btn ${seriesActive ? "danger" : "primary"}`}
            disabled={seriesActive ? false : busy || !captureReady}
            onClick={() => {
              if (seriesActive) {
                void stopBurst()
                  .then(() => getStatus())
                  .then(setStatus)
                  .catch((e) => setError(String(e)));
                return;
              }
              setBursting(true);
              void run(async () => {
                await captureStill(true);
                await noteSeriesForBoosty();
              }).finally(() => setBursting(false));
            }}
          >
            {seriesActive ? "Завершить серию" : "Снять серию"}
          </button>
          <button
            className={`btn ${status.recording ? "danger" : "primary"}`}
            disabled={busy || !captureReady}
            onClick={() =>
              run(async () => (status.recording ? stopLiveCapture() : startLiveCapture()))
            }
          >
            {status.recording ? "Остановить запись" : "Запись Live View"}
          </button>
          <button
            className="switch"
            onClick={() => persist({ ...settings, theme: theme === "night" ? "day" : "night" })}
          >
            {theme === "night" ? "Ночь" : "День"}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <Panel
            title="Трекинг"
            collapsed={Boolean(settings.collapsedPanels?.tracking)}
            onToggle={() => togglePanel("tracking")}
            aside={
              <Toggle
                on={settings.trackingEnabled}
                label="Слежение"
                onToggle={() => {
                  const siren = sirenRef.current ?? new EdgeSiren();
                  sirenRef.current = siren;
                  void siren.unlock();
                  persist({ ...settings, trackingEnabled: !settings.trackingEnabled });
                }}
              />
            }
          >
            <div className="grid-2">
              <label className="field">
                Слежение
                <Toggle
                  on={settings.trackingEnabled}
                  label="Слежение"
                  onToggle={() => {
                    const siren = sirenRef.current ?? new EdgeSiren();
                    sirenRef.current = siren;
                    void siren.unlock();
                    persist({ ...settings, trackingEnabled: !settings.trackingEnabled });
                  }}
                />
              </label>
              <label className="field">
                Объект
                <Select
                  value={settings.trackingTarget}
                  options={[
                    { value: "planet", label: "Планеты" },
                    { value: "star", label: "Звёзды" },
                    { value: "satellite", label: "Спутники" },
                    { value: "region", label: "Область" },
                  ]}
                  onChange={(trackingTarget) => {
                    setSelectedId(null);
                    stabilizerRef.current.reset();
                    regionTrackerRef.current.reset();
                    setRegionRect(null);
                    persist({
                      ...settings,
                      trackingTarget: trackingTarget as TrackTarget,
                    });
                  }}
                />
              </label>
              <label className="field tracking-edge-alert">
                Оповещение о приближении к краю
                <Toggle
                  on={edgeAlertOn}
                  label="Оповещение о приближении к краю"
                  onToggle={() => {
                    const siren = sirenRef.current ?? new EdgeSiren();
                    sirenRef.current = siren;
                    void siren.unlock();
                    persist({ ...settings, trackingEdgeAlert: !edgeAlertOn });
                  }}
                />
              </label>
              <label className="field tracking-margin">
                Поля
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.trackingMargin}
                  disabled={!settings.trackingEnabled}
                  onChange={(e) =>
                    persist({ ...settings, trackingMargin: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              {settings.trackingEnabled
                ? selectedId
                  ? settings.trackingTarget === "region"
                    ? "Область закреплена, кадр стабилизирован"
                    : "Объект выбран, кадр стабилизирован"
                  : settings.trackingTarget === "region"
                    ? "Задайте область и нажмите внутри рамки, чтобы закрепить"
                    : "Нажмите серую рамку, чтобы выбрать объект"
                : "Включите слежение, чтобы найти объекты в кадре"}
            </p>
          </Panel>

          <ParamEditor
            title="Параметры Live View"
            params={settings.liveParams}
            choices={choices}
            disabled={busy || !status.connected}
            collapsed={Boolean(settings.collapsedPanels?.liveParams)}
            onToggle={() => togglePanel("liveParams")}
            onChange={(liveParams) => commitCameraParams("live", liveParams)}
          />

          <ParamEditor
            title="Параметры фото"
            params={settings.photoParams}
            choices={choices}
            disabled={busy || !status.connected}
            collapsed={Boolean(settings.collapsedPanels?.photoParams)}
            onToggle={() => togglePanel("photoParams")}
            onChange={(photoParams) => commitCameraParams("photo", photoParams)}
          />

          <Panel
            title="Запись Live View"
            collapsed={Boolean(settings.collapsedPanels?.liveRecord)}
            onToggle={() => togglePanel("liveRecord")}
          >
            <div className="grid-2">
              <label className="field">
                Длительность
                <Select
                  value={settings.liveCaptureMode}
                  options={[
                    { value: "seconds", label: "Секунды" },
                    { value: "frames", label: "Кадры" },
                  ]}
                  onChange={(liveCaptureMode) => persist({ ...settings, liveCaptureMode })}
                />
              </label>
              {settings.liveCaptureMode === "frames" ? (
                <label className="field">
                  Кадров
                  <input
                    type="number"
                    min={1}
                    value={settings.liveCaptureFrames}
                    onChange={(e) =>
                      persist({ ...settings, liveCaptureFrames: Number(e.target.value) })
                    }
                  />
                </label>
              ) : (
                <label className="field">
                  Секунд
                  <input
                    type="number"
                    min={1}
                    value={settings.liveCaptureSeconds}
                    onChange={(e) =>
                      persist({ ...settings, liveCaptureSeconds: Number(e.target.value) })
                    }
                  />
                </label>
              )}
              <label className="field">
                Видео
                <Select
                  value={settings.videoCompressed ? "compressed" : "raw"}
                  options={[
                    { value: "compressed", label: "Со сжатием" },
                    { value: "raw", label: "Без сжатия" },
                  ]}
                  onChange={(video) =>
                    persist({ ...settings, videoCompressed: video === "compressed" })
                  }
                />
              </label>
              {settings.videoCompressed ? (
                <label className="field">
                  Кодек
                  <Select
                    value={settings.videoCodec}
                    options={codecs.map((c) => ({ value: c.id, label: c.label }))}
                    onChange={(videoCodec) => persist({ ...settings, videoCodec })}
                  />
                </label>
              ) : (
                <label className="field">
                  Контейнер
                  <Select
                    value={settings.videoCodec === "tiffseq" ? "tiffseq" : "avi"}
                    options={[
                      { value: "avi", label: "AVI rawvideo" },
                      { value: "tiffseq", label: "TIFF-последовательность" },
                    ]}
                    onChange={(videoCodec) => persist({ ...settings, videoCodec })}
                  />
                </label>
              )}
            </div>
          </Panel>

          <Panel
            title="Съёмка фото"
            collapsed={Boolean(settings.collapsedPanels?.photoCapture)}
            onToggle={() => togglePanel("photoCapture")}
          >
            <div className="grid-2">
              <label className="field">
                Пауза после зеркала
                <Select
                  value={String(settings.mirrorDelaySec)}
                  options={[
                    { value: "1", label: "1 с" },
                    { value: "3", label: "3 с" },
                    { value: "5", label: "5 с" },
                    { value: "10", label: "10 с" },
                  ]}
                  onChange={(mirrorDelaySec) =>
                    persist({ ...settings, mirrorDelaySec: Number(mirrorDelaySec) })
                  }
                />
              </label>
              <label className="field">
                Формат фото
                <Select
                  value={settings.photoFormat}
                  options={
                    choices.controlMode === "exposure"
                      ? [
                          { value: "jpeg", label: "JPEG" },
                          { value: "fits", label: "FITS для Siril" },
                          { value: "tiff", label: "TIFF 16 бит" },
                        ]
                      : [
                          { value: "jpeg", label: "JPEG" },
                          { value: "raw", label: "RAW" },
                          { value: "fits", label: "FITS для Siril" },
                          { value: "tiff", label: "TIFF 16 бит" },
                        ]
                  }
                  onChange={(photoFormat) => persist({ ...settings, photoFormat })}
                />
              </label>
              <label className="field">
                Кадров в серии
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={settings.burstCount}
                  onChange={(e) => persist({ ...settings, burstCount: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                Пауза между кадрами, с
                <input
                  type="number"
                  min={0.2}
                  step={0.1}
                  value={settings.burstIntervalSec}
                  onChange={(e) =>
                    persist({ ...settings, burstIntervalSec: Number(e.target.value) })
                  }
                />
              </label>
            </div>
          </Panel>

          <Panel
            title="Отразить"
            collapsed={Boolean(settings.collapsedPanels?.mirror)}
            onToggle={() => togglePanel("mirror")}
          >
            <div className="grid-2">
              <label className="field">
                Горизонталь
                <Toggle
                  on={settings.mirrorHorizontal}
                  label="Отразить по горизонтали"
                  onToggle={() => {
                    setSelectedId(null);
                    stabilizerRef.current.reset();
                    persist({ ...settings, mirrorHorizontal: !settings.mirrorHorizontal });
                  }}
                />
              </label>
              <label className="field">
                Вертикаль
                <Toggle
                  on={settings.mirrorVertical}
                  label="Отразить по вертикали"
                  onToggle={() => {
                    setSelectedId(null);
                    stabilizerRef.current.reset();
                    persist({ ...settings, mirrorVertical: !settings.mirrorVertical });
                  }}
                />
              </label>
            </div>
          </Panel>

          <Panel
            title="Дополненная реальность"
            collapsed={Boolean(settings.collapsedPanels?.lunar)}
            onToggle={() => togglePanel("lunar")}
            aside={
              <Toggle
                on={settings.lunarEnabled}
                label="Вкл/выкл"
                onToggle={() => persist({ ...settings, lunarEnabled: !settings.lunarEnabled })}
              />
            }
          >
            <label className="field">
              Вкл/выкл
              <Toggle
                on={settings.lunarEnabled}
                label="Вкл/выкл"
                onToggle={() => persist({ ...settings, lunarEnabled: !settings.lunarEnabled })}
              />
            </label>

            <div className="ar-group">
              <h3>Оборудование</h3>
              <div className="grid-2">
                <label className="field">
                  Фокусное расстояние, мм
                  <input
                    type="number"
                    min={1}
                    value={settings.lunarFocalMm}
                    onChange={(e) => persist({ ...settings, lunarFocalMm: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  Апертура, мм
                  <input
                    type="number"
                    min={1}
                    value={settings.lunarApertureMm}
                    onChange={(e) => persist({ ...settings, lunarApertureMm: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  Линза Барлоу, кратность
                  <input
                    type="number"
                    min={1}
                    step={0.1}
                    value={settings.lunarBarlow}
                    onChange={(e) => persist({ ...settings, lunarBarlow: Number(e.target.value) })}
                  />
                </label>
              </div>
            </div>

            <div className="ar-group">
              <h3>Камера</h3>
              <div className="grid-2">
                <label className="field">
                  Размер пикселя, мкм
                  <input
                    type="number"
                    min={0.1}
                    step={0.01}
                    value={settings.lunarPixelUm}
                    onChange={(e) =>
                      persist({
                        ...settings,
                        lunarPixelUm: Number(e.target.value),
                        lunarCameraCustom: true,
                      })
                    }
                  />
                </label>
                <label className="field">
                  Ширина фото, px
                  <input
                    type="number"
                    min={1}
                    value={settings.lunarPhotoWidth}
                    onChange={(e) =>
                      persist({
                        ...settings,
                        lunarPhotoWidth: Number(e.target.value),
                        lunarCameraCustom: true,
                      })
                    }
                  />
                </label>
                <label className="field">
                  Высота фото, px
                  <input
                    type="number"
                    min={1}
                    value={settings.lunarPhotoHeight}
                    onChange={(e) =>
                      persist({
                        ...settings,
                        lunarPhotoHeight: Number(e.target.value),
                        lunarCameraCustom: true,
                      })
                    }
                  />
                </label>
              </div>
              {lunarCameraDirty ? (
                <div className="ar-actions">
                  <button
                    className="btn"
                    type="button"
                    onClick={() =>
                      persist({
                        ...settings,
                        lunarPixelUm: lunarDefaults.pixelUm,
                        lunarPhotoWidth: lunarDefaults.photoWidth,
                        lunarPhotoHeight: lunarDefaults.photoHeight,
                        lunarCameraCustom: false,
                      })
                    }
                  >
                    Сбросить
                  </button>
                </div>
              ) : null}
              {lunarOptics?.note ? <p className="hint">{lunarOptics.note}</p> : null}
            </div>

            <div className="ar-group">
              <h3>Место и время</h3>
              <div className="ar-place">
                <label className="field">
                  Широта
                  <input
                    type="number"
                    step={0.0001}
                    value={settings.lunarLatDeg}
                    onChange={(e) => persist({ ...settings, lunarLatDeg: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  Долгота
                  <input
                    type="number"
                    step={0.0001}
                    value={settings.lunarLonDeg}
                    onChange={(e) => persist({ ...settings, lunarLonDeg: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  UTC
                  <input
                    type="text"
                    value={settings.lunarUtcAuto ? utcNow : settings.lunarUtc}
                    onChange={(e) =>
                      persist({
                        ...settings,
                        lunarUtc: e.target.value,
                        lunarUtcAuto: false,
                      })
                    }
                  />
                </label>
              </div>
              <div className="ar-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setError("");
                    void currentLocation()
                      .then((position) =>
                        persist({
                          ...settings,
                          lunarLatDeg: position.latitude,
                          lunarLonDeg: position.longitude,
                          lunarUtc: utcNowIso(),
                          lunarUtcAuto: true,
                        }),
                      )
                      .catch((error) => setError(String(error).replace(/^Error:\s*/, "")));
                  }}
                >
                  Авто
                </button>
              </div>
            </div>

            <div className="ar-group">
              <h3>Подписи Live View</h3>
              <label className="field">
                Цвет текста
                <div className="swatches">
                  {(
                    [
                      ["black", "#111111"],
                      ["gray", "#8a8a8a"],
                      ["white", "#f4f4f4"],
                      ["red", "#e23b3b"],
                    ] as const
                  ).map(([value, color]) => (
                    <button
                      key={value}
                      type="button"
                      className={`swatch ${settings.lunarLabelColor === value ? "active" : ""}`}
                      style={{ background: color }}
                      aria-label={value}
                      onClick={() => persist({ ...settings, lunarLabelColor: value })}
                    />
                  ))}
                </div>
              </label>
            </div>

            <div className="ar-group">
              <label className="field">
                Тип
                <Select
                  value={settings.lunarLabelType}
                  options={[
                    { value: "moon", label: "Луна" },
                    { value: "sky", label: "Звездное небо" },
                  ]}
                  onChange={(lunarLabelType) =>
                    persist({
                      ...settings,
                      lunarLabelType: lunarLabelType === "sky" ? "sky" : "moon",
                    })
                  }
                />
              </label>
            </div>
            {settings.lunarLabelType === "sky" && skyPointing ? (
              <p className="hint sky-pointing">{skyPointing}</p>
            ) : null}

            {settings.lunarLabelType === "moon" ? (
              <div className="ar-group">
                <h3>Типы объектов</h3>
                <div className="ar-label-toggles">
                  <label className="field">
                    Моря
                    <Toggle
                      on={settings.lunarDrawMaria}
                      label="Моря"
                      onToggle={() => persist({ ...settings, lunarDrawMaria: !settings.lunarDrawMaria })}
                    />
                  </label>
                  <label className="field">
                    Кратеры
                    <Toggle
                      on={settings.lunarDrawCraters}
                      label="Кратеры"
                      onToggle={() =>
                        persist({ ...settings, lunarDrawCraters: !settings.lunarDrawCraters })
                      }
                    />
                  </label>
                  <label className="field">
                    Горы
                    <Toggle
                      on={settings.lunarDrawMountains}
                      label="Горы"
                      onToggle={() =>
                        persist({ ...settings, lunarDrawMountains: !settings.lunarDrawMountains })
                      }
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="ar-group">
                <h3>Типы объектов</h3>
                <div className="ar-label-toggles">
                  <div className="ar-star-limit-row">
                    <label className="field">
                      Звезды
                      <Toggle
                        on={settings.lunarDrawStars}
                        label="Звезды"
                        onToggle={() => persist({ ...settings, lunarDrawStars: !settings.lunarDrawStars })}
                      />
                    </label>
                    <label className="field ar-star-limit">
                      Лимит
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={settings.lunarStarLimit}
                        onChange={(event) => {
                          const next = Number(event.target.value);
                          if (!Number.isFinite(next)) return;
                          persist({
                            ...settings,
                            lunarStarLimit: Math.max(1, Math.min(200, Math.round(next))),
                          });
                        }}
                      />
                    </label>
                  </div>
                  <label className="field">
                    Галактики
                    <Toggle
                      on={settings.lunarDrawGalaxies}
                      label="Галактики"
                      onToggle={() =>
                        persist({ ...settings, lunarDrawGalaxies: !settings.lunarDrawGalaxies })
                      }
                    />
                  </label>
                  <label className="field">
                    Туманности
                    <Toggle
                      on={settings.lunarDrawNebulae}
                      label="Туманности"
                      onToggle={() =>
                        persist({ ...settings, lunarDrawNebulae: !settings.lunarDrawNebulae })
                      }
                    />
                  </label>
                  <label className="field">
                    Планеты
                    <Toggle
                      on={settings.lunarDrawPlanets}
                      label="Планеты"
                      onToggle={() =>
                        persist({ ...settings, lunarDrawPlanets: !settings.lunarDrawPlanets })
                      }
                    />
                  </label>
                  <label className="field">
                    Кометы
                    <Toggle
                      on={settings.lunarDrawComets}
                      label="Кометы"
                      onToggle={() => persist({ ...settings, lunarDrawComets: !settings.lunarDrawComets })}
                    />
                  </label>
                  <label className="field ar-planet-search">
                    Поиск планеты
                    <input
                      type="text"
                      value={planetQuery}
                      placeholder="Марс или Mars"
                      autoComplete="off"
                      onChange={(event) => {
                        setPlanetQuery(event.target.value);
                        if (!event.target.value.trim()) setPlanetChoice(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        const match = matchSkyPlanets(planetQuery)[0];
                        if (!match) return;
                        setPlanetChoice(match.id);
                        setPlanetQuery(match.ru);
                      }}
                    />
                    {matchSkyPlanets(planetQuery).length > 0 && planetQuery.trim() !== matchSkyPlanets(planetQuery)[0]?.ru ? (
                      <div className="ar-planet-suggest">
                        {matchSkyPlanets(planetQuery).map((planet) => (
                          <button
                            key={planet.id}
                            type="button"
                            onClick={() => {
                              setPlanetChoice(planet.id);
                              setPlanetQuery(planet.ru);
                            }}
                          >
                            {planet.ru}
                            <span>{planet.en}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </label>
                </div>
              </div>
            )}
            {lunarHint ? <p className="hint" style={{ marginTop: 8 }}>{lunarHint}</p> : null}
          </Panel>

          <Panel
            title="Папка сохранения"
            collapsed={Boolean(settings.collapsedPanels?.saveFolder)}
            onToggle={() => togglePanel("saveFolder")}
          >
            <p className="path">{status.saveDir || settings.saveRoot}</p>
            <button
              className="btn wide"
              style={{ marginTop: 8 }}
              onClick={() =>
                run(async () => {
                  const selected = await pickDirectory(settings.saveRoot);
                  if (selected) {
                    await persist({ ...settings, saveRoot: selected });
                  }
                })
              }
            >
              Выбрать другую папку
            </button>
          </Panel>
        </aside>

        <main className="stage-wrap">
          <div className="stage-toolbar">
            <div className="zoom-group">
              <span className="zoom-label">Масштаб линзы</span>
              {[1, 2, 4, 6].map((z) => (
                <button
                  key={z}
                  className={`btn ${zoom === z ? "active" : ""}`}
                  onClick={() => setZoom(z)}
                >
                  {z}×
                </button>
              ))}
              <button
                className={`btn ${lensOn ? "active" : ""}`}
                disabled={!previewReady}
                onClick={() => setLensOn((on) => !on)}
              >
                {lensOn ? "Выключить линзу" : "Линза"}
              </button>
            </div>
            <div className="hint">{status.message}</div>
          </div>
          {debugClip && (
            <video
              key={debugClip.id}
              ref={debugVideoRef}
              className="debug-decoder"
              src={debugClip.src}
              loop
              muted
              autoPlay
              playsInline
            />
          )}
          <div className="stage-frame">
            <div
              ref={stageRef}
              className={`stage ${lensOn ? "lens-on" : ""}`}
              style={{
                ["--sensor-ratio" as string]: String(sensorRatio),
                cursor: lunarCursor ? "pointer" : undefined,
              }}
              onClick={placeLens}
              onMouseMove={(event) => {
                setLunarCursor(Boolean(lunarLabelFromEvent(event)));
              }}
              onMouseLeave={() => setLunarCursor(false)}
            >
              <canvas ref={fullCanvasRef} className="full-decoder" />
              <canvas ref={viewCanvasRef} className="live" aria-label="Live View" />
              {lunarCard && (
                <aside className="lunar-card" onClick={(event) => event.stopPropagation()}>
                  <div className="lunar-card-head">
                    <div>
                      <h2>{lunarCard.label.name}</h2>
                      <p>{lunarFeatureTypeLabel(lunarCard.label.type)}</p>
                    </div>
                    <button type="button" className="btn" onClick={() => setLunarCard(null)}>
                      Закрыть
                    </button>
                  </div>
                  <div className="lunar-card-photos">
                    {lunarCard.photo ? (
                      <figure>
                        <img src={lunarCard.photo} alt={`Фрагмент кадра: ${lunarCard.label.name}`} />
                        <figcaption>Сейчас в кадре</figcaption>
                      </figure>
                    ) : null}
                    {lunarWiki?.thumbnail ? (
                      <figure>
                        <img src={lunarWiki.thumbnail} alt={lunarWiki.title} />
                        <figcaption>Википедия</figcaption>
                      </figure>
                    ) : null}
                  </div>
                  <dl className="lunar-card-facts">
                    {isSkyCardLabel(lunarCard.label) ? (
                      <>
                        <div>
                          <dt>Прямое восхождение</dt>
                          <dd>{formatSkyRa(lunarCard.label.lon_deg)}</dd>
                        </div>
                        <div>
                          <dt>Склонение</dt>
                          <dd>{formatSkyDec(lunarCard.label.lat_deg)}</dd>
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <dt>Широта</dt>
                          <dd>{lunarCard.label.lat_deg.toFixed(2)}°</dd>
                        </div>
                        <div>
                          <dt>Долгота</dt>
                          <dd>{lunarCard.label.lon_deg.toFixed(2)}°</dd>
                        </div>
                        <div>
                          <dt>Диаметр</dt>
                          <dd>{lunarCard.label.diameter_km.toFixed(1)} км</dd>
                        </div>
                      </>
                    )}
                  </dl>
                  {lunarCard.label.origin ? <p className="lunar-card-origin">{lunarCard.label.origin}</p> : null}
                  {lunarWikiStatus === "loading" ? <p className="hint">Ищу статью в Википедии…</p> : null}
                  {lunarWikiStatus === "ready" && lunarWiki ? (
                    <p className="lunar-card-extract">{lunarWiki.extract}</p>
                  ) : null}
                  {lunarWikiStatus === "missing" ? (
                    <p className="hint">В Википедии нет отдельной статьи об этом объекте.</p>
                  ) : null}
                  {lunarWikiStatus === "error" ? (
                    <p className="hint">Не удалось загрузить статью Википедии.</p>
                  ) : null}
                  <div className="lunar-card-links">
                    {lunarCard.label.usgs_id ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void openExternalUrl(usgsFeatureUrl(lunarCard.label.usgs_id || ""))}
                      >
                        Каталог USGS
                      </button>
                    ) : null}
                    {lunarWiki ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void openExternalUrl(lunarWiki.url)}
                      >
                        Википедия
                      </button>
                    ) : null}
                  </div>
                </aside>
              )}
              {!previewReady && (
                <div className="placeholder">
                  {status.connected
                    ? "Включите Live View, чтобы увидеть изображение с камеры"
                    : "Подключите камеру по USB или выберите SVBONY либо встроенную камеру в «Источник». Вместо камеры можно открыть видеоролик"}
                </div>
              )}
              {trackingOn &&
                settings.trackingTarget === "region" &&
                !trackingLocked &&
                regionRect &&
                frameSize.w > 0 && (
                  <RegionOverlay
                    rect={regionRect}
                    frameW={frameSize.w}
                    frameH={frameSize.h}
                    onChange={setRegionRect}
                    onActivate={() => {
                      const image = fullCanvasRef.current;
                      if (!image || !sourceReady(image) || !regionRect) return;
                      const locked = regionTrackerRef.current.lock(
                        image,
                        regionRect,
                        frameSize.w,
                        frameSize.h,
                      );
                      if (!locked) return;
                      regionBaseRef.current = { w: regionRect.w, h: regionRect.h };
                      stabilizerRef.current.reset();
                      const siren = sirenRef.current ?? new EdgeSiren();
                      sirenRef.current = siren;
                      void siren.unlock();
                      setSelectedId(1);
                      void persist({ ...settings, trackingMargin: 0.5 });
                    }}
                  />
                )}
              {trackingOn &&
                settings.trackingTarget !== "region" &&
                !trackingLocked &&
                frameSize.w > 0 && (
                <div className="track-overlay">
                  {detections.map((det) => {
                    const crop = trackingCrop(
                      det.cx,
                      det.cy,
                      det.w,
                      det.h,
                      frameSize.w,
                      frameSize.h,
                      settings.trackingMargin,
                    );
                    return (
                      <button
                        key={det.id}
                        className="track-box"
                        style={{
                          left: `${(crop.x / frameSize.w) * 100}%`,
                          top: `${(crop.y / frameSize.h) * 100}%`,
                          width: `${(crop.w / frameSize.w) * 100}%`,
                          height: `${(crop.h / frameSize.h) * 100}%`,
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          stabilizerRef.current.reset();
                          const siren = sirenRef.current ?? new EdgeSiren();
                          sirenRef.current = siren;
                          void siren.unlock();
                          setSelectedId(det.id);
                        }}
                      />
                    );
                  })}
                </div>
              )}
              {trackingLocked && (
                <div className="track-lock" aria-hidden="true">
                  <span className="tick n" />
                  <span className="tick s" />
                  <span className="tick w" />
                  <span className="tick e" />
                </div>
              )}
              {trackingLocked && edgeAlertOn && edgeAlert.level && (
                <div
                  className={`edge-alerts ${edgeAlert.level}`}
                  data-edge-level={edgeAlert.level}
                  aria-hidden="true"
                >
                  {(["left", "right", "top", "bottom"] as const).map((side) => {
                    const strength = edgeAlert.sides[side] ?? 0;
                    if (strength <= 0) return null;
                    return (
                      <span
                        key={side}
                        className={`edge ${side}`}
                        data-edge-side={side}
                        style={{ opacity: Math.min(1, strength) }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          {error && <div className="hint">{error}</div>}
        </main>
      </div>

      <footer className="statusbar">
        <div className="status-main">
          <span className={`dot ${status.connected ? "on" : ""}`} />
          <span>Astrocan {__APP_VERSION__}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="status-link"
            onClick={() => void openExternalUrl(BOOSTY_URL).catch((e) => setError(String(e)))}
          >
            Отблагодарить на Boosty
          </button>
          <span aria-hidden="true">·</span>
          <span>{statusLine}</span>
        </div>
        <div className="debug-anchor" ref={debugMenuRef}>
          <button
            className={`debug-usb ${debugClip || videoSourceId ? "active" : ""}`}
            aria-label="Источник"
            onClick={() => {
              setDebugMenuOpen((open) => !open);
              void listVideoSources()
                .then(setVideoSources)
                .catch((e) => setError(String(e)));
            }}
          >
            {debugClip
              ? `Источник · ${debugClip.label}`
              : videoSourceId
                ? `Источник · ${videoSources.find((item) => item.id === videoSourceId)?.name || "камера"}`
                : "Источник"}
          </button>
          {debugMenuOpen && (
            <div className="debug-menu">
              <button
                className={!debugClip && !videoSourceId ? "active" : ""}
                onClick={() => {
                  setDebugClipId(null);
                  setVideoSourceId(null);
                  setDebugMenuOpen(false);
                  setLensOn(false);
                  clearPreview();
                  setSelectedId(null);
                  void run(async () => {
                    await selectVideoSource(null);
                    setChoices(await getChoices());
                  });
                }}
              >
                <strong>Камера</strong>
                <span>Живой поток с USB</span>
              </button>
              {videoSources.map((source) => (
                <button
                  key={source.id}
                  className={!debugClip && videoSourceId === source.id ? "active" : ""}
                  onClick={() => {
                    setDebugClipId(null);
                    setVideoSourceId(source.id);
                    setDebugMenuOpen(false);
                    setLensOn(false);
                    clearPreview();
                    setSelectedId(null);
                    trackerRef.current.reset();
                    stabilizerRef.current.reset();
                    overlaySmoothRef.current.clear();
                    referenceSharpness.current = null;
                    sharpnessSmoother.current.reset();
                    void run(async () => {
                      if (status.liveView) await setLiveView(false);
                      await selectVideoSource(source.id);
                      const nextChoices = await getChoices();
                      setChoices(nextChoices);
                      const current = settingsRef.current;
                      if (current && nextChoices.controlMode === "exposure" && current.photoFormat === "raw") {
                        await persist({ ...current, photoFormat: "jpeg" });
                      }
                    });
                  }}
                >
                  <strong>{source.name}</strong>
                  <span>{sourceHint(source)}</span>
                </button>
              ))}
              {DEBUG_CLIPS.map((clip) => (
                <button
                  key={clip.id}
                  className={debugClipId === clip.id ? "active" : ""}
                  onClick={() => {
                    setDebugClipId(clip.id);
                    setVideoSourceId(null);
                    setDebugMenuOpen(false);
                    clearPreview();
                    setSelectedId(null);
                    trackerRef.current.reset();
                    stabilizerRef.current.reset();
                    overlaySmoothRef.current.clear();
                    setLensOn(false);
                    referenceSharpness.current = null;
                    sharpnessSmoother.current.reset();
                    void selectVideoSource(null).catch((e) => setError(String(e)));
                  }}
                >
                  <strong>{clip.label}</strong>
                  <span>{clip.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </footer>
      {boostyPromptOpen ? (
        <div className="boosty-overlay" role="presentation">
          <div
            className="boosty-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="boosty-title"
          >
            <h2 id="boosty-title">Если программа пригодилась</h2>
            <p>Если вам понравилась программа, вы можете отблагодарить автора на Boosty.</p>
            <label className="boosty-hide">
              <input
                type="checkbox"
                checked={boostyHideChecked}
                onChange={(event) => setBoostyHideChecked(event.target.checked)}
              />
              больше не показывать
            </label>
            <div className="boosty-actions">
              <button type="button" className="btn primary" onClick={() => void closeBoostyPrompt(true)}>
                Открыть Boosty
              </button>
              <button type="button" className="btn" onClick={() => void closeBoostyPrompt(false)}>
                Закрыть
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
