import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  applyParams,
  captureStill,
  getChoices,
  getCodecs,
  getSettings,
  getStatus,
  latestLiveFrame,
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
import { Select } from "./Select";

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

function ParamEditor({
  title,
  params,
  choices,
  disabled,
  onChange,
}: {
  title: string;
  params: CameraParams;
  choices: CameraChoices;
  disabled: boolean;
  onChange: (next: CameraParams) => void;
}) {
  return (
    <section className="panel">
      <h2>{title}</h2>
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
    </section>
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
        const s = { ...loaded, trackingEnabled: false };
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

  const persist = async (next: Settings) => {
    settingsRef.current = next;
    setSettings(next);
    const saved = await saveSettings(next);
    if (settingsRef.current === next) {
      settingsRef.current = saved;
      setSettings(saved);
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
      `Astrocan ${__APP_VERSION__}`,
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
        : status.ptpInterfering
          ? "ptpcamerad перехватывает USB"
          : "ptpcamerad под контролем",
    ].filter(Boolean);
    return parts.join("  ·  ");
  }, [status, debugClip]);

  const placeLens = (event: MouseEvent<HTMLDivElement>) => {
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
              void run(async () => captureStill(true)).finally(() => setBursting(false));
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
          <section className="panel">
            <h2>Трекинг</h2>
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
          </section>

          <ParamEditor
            title="Параметры Live View"
            params={settings.liveParams}
            choices={choices}
            disabled={busy || !status.connected}
            onChange={(liveParams) => commitCameraParams("live", liveParams)}
          />

          <ParamEditor
            title="Параметры фото"
            params={settings.photoParams}
            choices={choices}
            disabled={busy || !status.connected}
            onChange={(photoParams) => commitCameraParams("photo", photoParams)}
          />

          <section className="panel">
            <h2>Запись Live View</h2>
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
          </section>

          <section className="panel">
            <h2>Съёмка фото</h2>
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
          </section>

          <section className="panel">
            <h2>Отразить</h2>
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
          </section>

          <section className="panel">
            <h2>Папка сохранения</h2>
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
          </section>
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
              style={{ ["--sensor-ratio" as string]: String(sensorRatio) }}
              onClick={placeLens}
            >
              <canvas ref={fullCanvasRef} className="full-decoder" />
              <canvas ref={viewCanvasRef} className="live" aria-label="Live View" />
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
        <div>
          <span className={`dot ${status.connected ? "on" : ""}`} />
          {statusLine}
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
    </div>
  );
}
