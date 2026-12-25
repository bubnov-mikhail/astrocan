import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  applyParams,
  captureStill,
  getChoices,
  getCodecs,
  getSettings,
  getStatus,
  latestLiveFrame,
  onLiveFrame,
  onStatus,
  onTheme,
  pickDirectory,
  pushPreviewFrame,
  saveSettings,
  setLiveView,
  setPreviewSource,
  setTrackingCrop,
  startLiveCapture,
  stopBurst,
  stopLiveCapture,
} from "./backend";
import { DEBUG_CLIPS, debugClipById, type DebugClipId } from "./debug";
import {
  cropToDataUrl,
  detectSources,
  SourceTracker,
  trackingCrop,
  TrackStabilizer,
  type CropRect,
  type Detection,
  type TrackTarget,
} from "./detect";
import { beepIntervalMs, FocusBeeper, measureSharpness } from "./focus";
import { makePreviewFrame } from "./preview";
import { grabJpegDataUrl, jpegDataUrlToBase64, sourceSize } from "./stream";
import type {
  CameraChoices,
  CameraParams,
  CameraStatus,
  CodecOption,
  Settings,
  Theme,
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
};

const fallbackChoices: CameraChoices = {
  iso: ["100", "200", "400", "800", "1600"],
  shutter: ["30", "8", "2", "1", "1/30", "1/60", "1/125", "1/250"],
  whiteBalance: ["Auto", "Daylight", "Cloudy", "Tungsten", "Shade"],
  imageFormats: [],
};

const LENS_SIZE = 0.3;
const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type PreviewSource = HTMLImageElement;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function ParamEditor({
  title,
  params,
  choices,
  disabled,
  onChange,
  onApply,
}: {
  title: string;
  params: CameraParams;
  choices: CameraChoices;
  disabled: boolean;
  onChange: (next: CameraParams) => void;
  onApply: () => void;
}) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      <div className="grid-2">
        <label className="field">
          ISO
          <select
            value={params.iso}
            disabled={disabled}
            onChange={(e) => onChange({ ...params, iso: e.target.value })}
          >
            {choices.iso.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Выдержка
          <select
            value={params.shutter}
            disabled={disabled}
            onChange={(e) => onChange({ ...params, shutter: e.target.value })}
          >
            {choices.shutter.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Баланс белого
          <select
            value={params.whiteBalance}
            disabled={disabled}
            onChange={(e) => onChange({ ...params, whiteBalance: e.target.value })}
          >
            {choices.whiteBalance.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Цвет
          <select
            value={params.mono ? "mono" : "color"}
            disabled={disabled}
            onChange={(e) => onChange({ ...params, mono: e.target.value === "mono" })}
          >
            <option value="color">Цветной</option>
            <option value="mono">Чёрно-белый</option>
          </select>
        </label>
      </div>
      <button className="btn wide" style={{ marginTop: 8 }} disabled={disabled} onClick={onApply}>
        Применить
      </button>
    </section>
  );
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<CameraStatus>(emptyStatus);
  const [choices, setChoices] = useState<CameraChoices>(fallbackChoices);
  const [codecs, setCodecs] = useState<CodecOption[]>([]);
  const [frame, setFrame] = useState("");
  const [zoom, setZoom] = useState(4);
  const [lensOn, setLensOn] = useState(false);
  const [lens, setLens] = useState({ x: 0.5, y: 0.5 });
  const [sensorRatio, setSensorRatio] = useState(1.5);
  const [frameReady, setFrameReady] = useState(0);
  const [error, setError] = useState("");
  const [bursting, setBursting] = useState(false);
  const [debugClipId, setDebugClipId] = useState<DebugClipId | null>(null);
  const [debugMenuOpen, setDebugMenuOpen] = useState(false);
  const [fullFrame, setFullFrame] = useState("");
  const [detections, setDetections] = useState<Detection[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [trackCrop, setTrackCrop] = useState<CropRect | null>(null);
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 });
  const imageRef = useRef<PreviewSource | null>(null);
  const fullImageRef = useRef<HTMLImageElement | null>(null);
  const debugVideoRef = useRef<HTMLVideoElement | null>(null);
  const lensCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const debugMenuRef = useRef<HTMLDivElement | null>(null);
  const debugClipIdRef = useRef<DebugClipId | null>(null);
  const beeperRef = useRef<FocusBeeper | null>(null);
  const referenceSharpness = useRef<number | null>(null);
  const trackerRef = useRef(new SourceTracker());
  const stabilizerRef = useRef(new TrackStabilizer());
  const selectedIdRef = useRef<number | null>(null);
  const trackingRef = useRef({ enabled: false, target: "planet" as TrackTarget, margin: 0.35 });
  const overlaySmoothRef = useRef(new Map<number, Detection>());

  const theme: Theme = settings?.theme ?? "night";
  const busy = status.busy;
  const seriesActive = bursting || status.bursting;
  const debugClip = debugClipById(debugClipId);
  const previewReady = Boolean(fullFrame || frame);
  const captureReady = Boolean(debugClip) || status.connected;
  const trackingOn = Boolean(settings?.trackingEnabled);
  const trackingLocked = trackingOn && selectedId !== null && Boolean(trackCrop);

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
        const [s, st, ch, cd] = await Promise.all([
          getSettings(),
          getStatus(),
          getChoices(),
          getCodecs(),
        ]);
        if (!alive) return;
        setSettings(s);
        setStatus(st);
        if (ch.iso.length) setChoices(ch);
        setCodecs(cd);
      } catch (e) {
        setError(String(e));
      }
    })();

    const unStatus = onStatus((next) => {
      setStatus(next);
      getChoices().then((ch) => {
        if (ch.iso.length) setChoices(ch);
      });
    });
    const unFrame = onLiveFrame(async () => {
      if (debugClipIdRef.current) return;
      const b64 = await latestLiveFrame();
      if (b64) {
        const next = `data:image/jpeg;base64,${b64}`;
        setFullFrame(next);
        if (!(trackingRef.current.enabled && selectedIdRef.current !== null)) setFrame(next);
      }
    });
    const unTheme = onTheme((next) => {
      setSettings((prev) => (prev ? { ...prev, theme: next } : prev));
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
      const next = makePreviewFrame(tick);
      setFullFrame(next);
      if (!(trackingRef.current.enabled && selectedIdRef.current !== null)) setFrame(next);
    }, 120);
    const first = makePreviewFrame(0);
    setFullFrame(first);
    setFrame(first);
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
      const dataUrl = grabJpegDataUrl(video, size.w, size.h);
      if (!dataUrl) return;
      setFullFrame(dataUrl);
      if (!(trackingRef.current.enabled && selectedIdRef.current !== null)) setFrame(dataUrl);
      setSensorRatio(size.w / size.h);
      void pushPreviewFrame(jpegDataUrlToBase64(dataUrl));
    };

    const timer = window.setInterval(pump, 66);
    pump();
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [debugClipId]);

  useEffect(() => {
    if (!lensOn || !previewReady) {
      beeperRef.current?.stop();
      referenceSharpness.current = null;
      return;
    }
    const beeper = beeperRef.current ?? new FocusBeeper();
    beeperRef.current = beeper;
    void beeper.start();

    const analyze = () => {
      const image = fullImageRef.current ?? imageRef.current;
      if (!image?.complete) return;
      const size = sourceSize(image);
      if (!size.w || !size.h) return;
      const cropW = size.w * (LENS_SIZE / Math.max(zoom, 1));
      const cropH = size.h * (LENS_SIZE / Math.max(zoom, 1));
      const cropX = clamp(lens.x * size.w - cropW / 2, 0, size.w - cropW);
      const cropY = clamp(lens.y * size.h - cropH / 2, 0, size.h - cropH);
      const sharpness = measureSharpness(image, { x: cropX, y: cropY, w: cropW, h: cropH });
      if (referenceSharpness.current === null) referenceSharpness.current = Math.max(sharpness, 1);
      beeper.setIntervalMs(beepIntervalMs(sharpness, referenceSharpness.current));
    };

    analyze();
    const timer = window.setInterval(analyze, 250);
    return () => {
      window.clearInterval(timer);
      beeper.stop();
    };
  }, [lensOn, fullFrame, lens, zoom, previewReady, debugClipId]);

  useEffect(() => {
    const image = fullImageRef.current ?? imageRef.current;
    const canvas = lensCanvasRef.current;
    if (!lensOn || !image?.complete || !canvas || !frameReady) return;
    const size = sourceSize(image);
    if (!size.w || !size.h) return;
    const cropW = size.w * (LENS_SIZE / Math.max(zoom, 1));
    const cropH = size.h * (LENS_SIZE / Math.max(zoom, 1));
    const cropX = clamp(lens.x * size.w - cropW / 2, 0, size.w - cropW);
    const cropY = clamp(lens.y * size.h - cropH / 2, 0, size.h - cropH);
    const nextHeight = Math.round(360 / sensorRatio);
    if (canvas.width !== 360 || canvas.height !== nextHeight) {
      canvas.width = 360;
      canvas.height = nextHeight;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);
  }, [fullFrame, frameReady, lensOn, lens, zoom, sensorRatio, debugClipId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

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
    if (!settings?.trackingEnabled) {
      trackerRef.current.reset();
      stabilizerRef.current.reset();
      overlaySmoothRef.current.clear();
      setDetections([]);
      setSelectedId(null);
      setTrackCrop(null);
      void setTrackingCrop({
        active: false,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        frameW: 0,
        frameH: 0,
      });
    }
  }, [settings?.trackingEnabled, settings?.trackingTarget, settings?.trackingMargin]);

  useEffect(() => {
    if (!trackingOn || !fullFrame) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const frameW = image.naturalWidth;
      const frameH = image.naturalHeight;
      if (!frameW || !frameH) return;
      setFrameSize({ w: frameW, h: frameH });
      const found = trackerRef.current.update(detectSources(image, frameW, frameH), frameW);
      const visible = found.filter((item) => item.kind === trackingRef.current.target);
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
        if (
          stabilizerRef.current.ready &&
          Math.hypot(selected.cx - stabilizerRef.current.cx, selected.cy - stabilizerRef.current.cy) >
            frameW * 0.18
        ) {
          stabilizerRef.current.reset();
        }
        stabilizerRef.current.update(selected, frameW);
      }
      if (currentId !== null && stabilizerRef.current.ready) {
        const rawCrop = trackingCrop(
          stabilizerRef.current.cx,
          stabilizerRef.current.cy,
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
                x: Math.round(stabilizerRef.current.cx - held.w / 2),
                y: Math.round(stabilizerRef.current.cy - held.h / 2),
              };
        setTrackCrop(crop);
        const cropped = cropToDataUrl(image, crop);
        if (cropped) setFrame(cropped);
        void setTrackingCrop({
          active: true,
          x: crop.x,
          y: crop.y,
          w: crop.w,
          h: crop.h,
          frameW,
          frameH,
        });
      } else {
        setTrackCrop(null);
        setFrame(fullFrame);
        void setTrackingCrop({
          active: false,
          x: 0,
          y: 0,
          w: 0,
          h: 0,
          frameW,
          frameH,
        });
      }
    };
    image.src = fullFrame;
    return () => {
      cancelled = true;
    };
  }, [trackingOn, fullFrame, selectedId, settings?.trackingTarget, settings?.trackingMargin]);

  const persist = async (next: Settings) => {
    setSettings(next);
    const saved = await saveSettings(next);
    setSettings(saved);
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
          : "зеркало опущено",
      status.ptpInterfering ? "ptpcamerad перехватывает USB" : "ptpcamerad под контролем",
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
            <p>Астросъёмка через gphoto2</p>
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
                  setFrame("");
                  setFullFrame("");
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
            className={`btn ${seriesActive ? "danger" : ""}`}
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
                <button
                  className={`switch ${settings.trackingEnabled ? "on" : ""}`}
                  onClick={() =>
                    persist({ ...settings, trackingEnabled: !settings.trackingEnabled })
                  }
                >
                  {settings.trackingEnabled ? "Вкл" : "Выкл"}
                </button>
              </label>
              <label className="field">
                Объект
                <select
                  value={settings.trackingTarget}
                  disabled={!settings.trackingEnabled}
                  onChange={(e) => {
                    setSelectedId(null);
                    stabilizerRef.current.reset();
                    persist({
                      ...settings,
                      trackingTarget: e.target.value as TrackTarget,
                    });
                  }}
                >
                  <option value="planet">Планеты</option>
                  <option value="star">Звёзды</option>
                  <option value="satellite">Спутники</option>
                </select>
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
                  ? "Объект выбран, кадр стабилизирован"
                  : "Нажмите серую рамку, чтобы выбрать объект"
                : "Включите слежение, чтобы найти объекты в кадре"}
            </p>
          </section>

          <ParamEditor
            title="Параметры Live View"
            params={settings.liveParams}
            choices={choices}
            disabled={busy || !status.connected}
            onChange={(liveParams) => setSettings({ ...settings, liveParams })}
            onApply={() =>
              run(async () => {
                await persist(settings);
                await applyParams("live", settings.liveParams);
              })
            }
          />

          <ParamEditor
            title="Параметры фото"
            params={settings.photoParams}
            choices={choices}
            disabled={busy || !status.connected}
            onChange={(photoParams) => setSettings({ ...settings, photoParams })}
            onApply={() =>
              run(async () => {
                await persist(settings);
                await applyParams("photo", settings.photoParams);
              })
            }
          />

          <section className="panel">
            <h2>Запись Live View</h2>
            <div className="grid-2">
              <label className="field">
                Длительность
                <select
                  value={settings.liveCaptureMode}
                  onChange={(e) => persist({ ...settings, liveCaptureMode: e.target.value })}
                >
                  <option value="seconds">Секунды</option>
                  <option value="frames">Кадры</option>
                </select>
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
                <select
                  value={settings.videoCompressed ? "compressed" : "raw"}
                  onChange={(e) =>
                    persist({ ...settings, videoCompressed: e.target.value === "compressed" })
                  }
                >
                  <option value="compressed">Со сжатием</option>
                  <option value="raw">Без сжатия</option>
                </select>
              </label>
              {settings.videoCompressed ? (
                <label className="field">
                  Кодек
                  <select
                    value={settings.videoCodec}
                    onChange={(e) => persist({ ...settings, videoCodec: e.target.value })}
                  >
                    {codecs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="field">
                  Контейнер
                  <select
                    value={settings.videoCodec === "tiffseq" ? "tiffseq" : "avi"}
                    onChange={(e) => persist({ ...settings, videoCodec: e.target.value })}
                  >
                    <option value="avi">AVI rawvideo</option>
                    <option value="tiffseq">TIFF-последовательность</option>
                  </select>
                </label>
              )}
            </div>
          </section>

          <section className="panel">
            <h2>Съёмка фото</h2>
            <div className="grid-2">
              <label className="field">
                Пауза после зеркала
                <select
                  value={settings.mirrorDelaySec}
                  onChange={(e) => persist({ ...settings, mirrorDelaySec: Number(e.target.value) })}
                >
                  <option value={1}>1 с</option>
                  <option value={3}>3 с</option>
                  <option value={5}>5 с</option>
                  <option value={10}>10 с</option>
                </select>
              </label>
              <label className="field">
                Формат фото
                <select
                  value={settings.photoFormat}
                  onChange={(e) => persist({ ...settings, photoFormat: e.target.value })}
                >
                  <option value="jpeg">JPEG</option>
                  <option value="raw">RAW</option>
                  <option value="fits">FITS для Siril</option>
                  <option value="tiff">TIFF 16 бит</option>
                </select>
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
          <div className="stage-frame">
            <div
              ref={stageRef}
              className={`stage ${lensOn ? "lens-on" : ""}`}
              style={{ ["--sensor-ratio" as string]: String(sensorRatio) }}
              onClick={placeLens}
            >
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
              {fullFrame && (
                <img
                  ref={fullImageRef}
                  className="full-decoder"
                  src={fullFrame}
                  alt=""
                />
              )}
              {frame ? (
                <img
                  ref={(node) => {
                    imageRef.current = node;
                  }}
                  className="live"
                  src={frame}
                  alt="Live View"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth && img.naturalHeight) {
                      setSensorRatio(img.naturalWidth / img.naturalHeight);
                      setFrameReady((n) => n + 1);
                    }
                  }}
                />
              ) : (
                <div className="placeholder">
                  {status.connected
                    ? "Включите Live View, чтобы увидеть изображение с камеры"
                    : "Подключите камеру по USB или выберите ролик отладки справа внизу"}
                </div>
              )}
              {trackingOn && !trackingLocked && frameSize.w > 0 && (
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
              {lensOn && previewReady && (
                <div
                  className="lens"
                  style={{
                    width: `${LENS_SIZE * 100}%`,
                    height: `${LENS_SIZE * 100}%`,
                    left: `${(lens.x - LENS_SIZE / 2) * 100}%`,
                    top: `${(lens.y - LENS_SIZE / 2) * 100}%`,
                  }}
                >
                  <canvas ref={lensCanvasRef} />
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
            className={`debug-usb ${debugClip ? "active" : ""}`}
            onClick={() => setDebugMenuOpen((open) => !open)}
          >
            {debugClip ? `DEBUG · ${debugClip.label}` : status.port || "USB"}
          </button>
          {debugMenuOpen && (
            <div className="debug-menu">
              <button
                className={!debugClip ? "active" : ""}
                onClick={() => {
                  setDebugClipId(null);
                  setDebugMenuOpen(false);
                  setLensOn(false);
                  setFrame("");
                  setFullFrame("");
                  setSelectedId(null);
                  imageRef.current = null;
                }}
              >
                <strong>Камера</strong>
                <span>Живой поток с USB</span>
              </button>
              {DEBUG_CLIPS.map((clip) => (
                <button
                  key={clip.id}
                  className={debugClipId === clip.id ? "active" : ""}
                  onClick={() => {
                    setDebugClipId(clip.id);
                    setDebugMenuOpen(false);
                    setFrame("");
                    setFullFrame("");
                    setSelectedId(null);
                    trackerRef.current.reset();
                    stabilizerRef.current.reset();
                    overlaySmoothRef.current.clear();
                    setLensOn(false);
                    referenceSharpness.current = null;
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
