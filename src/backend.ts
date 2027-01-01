import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  defaultCollapsedPanels,
  type CameraChoices,
  type CameraParams,
  type CameraStatus,
  type CodecOption,
  type LunarSolveResult,
  type Settings,
  type Theme,
  type TrackingCrop,
  type VideoSource,
} from "./types";

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const mockSettings: Settings = {
  saveRoot: "/Users/myububnov/Pictures/Astrocan",
  photoFormat: "raw",
  videoCompressed: true,
  videoCodec: "h264_videotoolbox",
  liveParams: {
    iso: "400",
    shutter: "1/125",
    whiteBalance: "Auto",
    mono: false,
    exposure: "Auto",
  },
  photoParams: {
    iso: "800",
    shutter: "2",
    whiteBalance: "Auto",
    mono: false,
    exposure: "Auto",
  },
  mirrorDelaySec: 3,
  burstCount: 10,
  burstIntervalSec: 2,
  liveCaptureMode: "seconds",
  liveCaptureSeconds: 30,
  liveCaptureFrames: 200,
  theme: "night",
  keepInTray: true,
  trackingEnabled: false,
  trackingTarget: "planet",
  trackingMargin: 0.35,
  trackingEdgeAlert: true,
  mirrorHorizontal: false,
  mirrorVertical: false,
  lunarEnabled: false,
  lunarFocalMm: 1000,
  lunarApertureMm: 100,
  lunarBarlow: 1,
  lunarPixelUm: 5.19,
  lunarPhotoWidth: 4272,
  lunarPhotoHeight: 2848,
  lunarCameraCustom: false,
  lunarLatDeg: 0,
  lunarLonDeg: 0,
  lunarUtc: "",
  lunarUtcAuto: true,
  lunarDrawMaria: false,
  lunarDrawCraters: false,
  lunarDrawMountains: false,
  lunarLabelColor: "white",
  lunarLabelType: "moon",
  lunarDrawStars: false,
  lunarStarLimit: 20,
  lunarDrawGalaxies: false,
  lunarDrawPlanets: false,
  lunarDrawComets: false,
  lunarDrawNebulae: false,
  collapsedPanels: { ...defaultCollapsedPanels },
  boostyPromptHidden: false,
  boostySeriesUntilPrompt: 0,
};

let mockTrackingCrop: TrackingCrop = {
  active: false,
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  frameW: 0,
  frameH: 0,
  vx: 0,
  vy: 0,
};

const mockStatus: CameraStatus = {
  connected: true,
  cameraName: "USB camera",
  port: "usb:001,001",
  battery: "78%",
  usbSpeed: "480 Мбит/с",
  bandwidthKbps: 0,
  liveView: false,
  recording: false,
  busy: false,
  bursting: false,
  ptpGuard: true,
  ptpInterfering: false,
  message: "Готово",
  saveDir: "/Users/myububnov/Pictures/Astrocan/25.12.2026",
  fps: 0,
  gphotoAvailable: true,
  controlMode: "separate",
  videoSource: "",
};

const mockPtpChoices: CameraChoices = {
  iso: ["100", "200", "400", "800", "1600"],
  shutter: ["30", "8", "2", "1", "1/30", "1/60", "1/125", "1/250"],
  whiteBalance: ["Auto", "Daylight", "Cloudy", "Tungsten", "Shade"],
  imageFormats: ["RAW", "Large Fine JPEG"],
  exposure: [],
  controlMode: "separate",
};

const mockExposureChoices: CameraChoices = {
  iso: [],
  shutter: [],
  whiteBalance: ["Auto"],
  imageFormats: ["JPEG", "TIFF", "FITS"],
  exposure: ["Auto", "1/125", "1/60", "1/30", "1/15", "1/8", "1/4", "1/2", "1"],
  controlMode: "exposure",
};

let mockChoices: CameraChoices = mockPtpChoices;

let mockVideoSources: VideoSource[] = [];

const mockCodecs: CodecOption[] = [
  { id: "h264_videotoolbox", label: "H.264 (Apple VideoToolbox)", container: "mp4" },
  { id: "hevc_videotoolbox", label: "H.265 / HEVC (Apple VideoToolbox)", container: "mp4" },
  { id: "prores_ks", label: "Apple ProRes", container: "mov" },
];

let mockPreviewSource: "camera" | "debug" = "camera";
let mockHasDebugFrame = false;
let mockRecordedFrames = 0;

export async function getSettings(): Promise<Settings> {
  if (!isTauri()) return { ...mockSettings };
  return invoke<Settings>("get_settings");
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  if (!isTauri()) {
    Object.assign(mockSettings, settings);
    return { ...mockSettings };
  }
  return invoke<Settings>("save_settings", { settings });
}

export async function getStatus(): Promise<CameraStatus> {
  if (!isTauri()) return { ...mockStatus };
  return invoke<CameraStatus>("get_status");
}

export async function getChoices(): Promise<CameraChoices> {
  if (!isTauri()) return mockChoices;
  return invoke<CameraChoices>("get_choices");
}

export async function getCodecs(): Promise<CodecOption[]> {
  if (!isTauri()) return mockCodecs;
  return invoke<CodecOption[]>("get_codecs");
}

export async function applyParams(target: string, params: CameraParams): Promise<string> {
  if (!isTauri()) {
    if (target === "live") mockSettings.liveParams = { ...params };
    else mockSettings.photoParams = { ...params };
    return mockStatus.controlMode === "exposure" ? "Экспозиция применена" : "Параметры камеры применены";
  }
  return invoke<string>("apply_params", { target, params });
}

export async function setLiveView(enabled: boolean): Promise<string> {
  if (!isTauri()) {
    mockStatus.liveView = enabled;
    mockStatus.message = enabled
      ? mockStatus.videoSource
        ? `Live View · ${mockStatus.cameraName}`
        : "Live View · зеркало поднято"
      : mockStatus.videoSource
        ? "Live View выключен"
        : "Live View выключен, зеркало опущено";
    return mockStatus.message;
  }
  return invoke<string>("set_live_view", { enabled });
}

let mockBurstStop = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function captureStill(burst: boolean): Promise<string> {
  if (!isTauri()) {
    if (mockPreviewSource === "debug" && !mockHasDebugFrame) {
      throw new Error("Нет кадра потока отладки");
    }
    if (!burst) {
      mockBurstStop = false;
      mockStatus.message = "Кадр сохранён";
      return mockStatus.message;
    }
    mockStatus.busy = true;
    mockStatus.bursting = true;
    const count = Math.max(1, mockSettings.burstCount);
    const intervalMs = Math.max(200, mockSettings.burstIntervalSec * 1000);
    let saved = 0;
    let cancelled = false;
    for (let i = 0; i < count; i += 1) {
      if (mockBurstStop) {
        cancelled = true;
        break;
      }
      mockStatus.message = `Съёмка кадра ${i + 1} из ${count}…`;
      saved += 1;
      if (i + 1 < count) {
        const deadline = Date.now() + intervalMs;
        while (Date.now() < deadline) {
          if (mockBurstStop) {
            cancelled = true;
            break;
          }
          await sleep(50);
        }
        if (cancelled) break;
      }
    }
    mockStatus.busy = false;
    mockStatus.bursting = false;
    mockBurstStop = false;
    mockStatus.message = cancelled
      ? `Серия завершена · сохранено ${saved} файл(ов)`
      : "Серия сохранена";
    return mockStatus.message;
  }
  return invoke<string>("capture_still", { burst });
}

export async function stopBurst(): Promise<string> {
  if (!isTauri()) {
    if (!mockStatus.bursting) return "Серия уже завершена";
    mockBurstStop = true;
    mockStatus.message = "Завершение серии…";
    return mockStatus.message;
  }
  return invoke<string>("stop_burst");
}

export async function startLiveCapture(): Promise<string> {
  if (!isTauri()) {
    if (mockPreviewSource === "debug" && !mockHasDebugFrame) {
      throw new Error("Нет кадра потока отладки");
    }
    mockRecordedFrames = 0;
    mockStatus.recording = true;
    mockStatus.message = "Идёт запись Live View…";
    return "Запись Live View запущена";
  }
  return invoke<string>("start_live_capture");
}

export async function stopLiveCapture(): Promise<string> {
  if (!isTauri()) {
    mockStatus.recording = false;
    mockStatus.message =
      mockPreviewSource === "debug"
        ? `Видео сохранено · ${mockRecordedFrames} кадр(ов) потока`
        : "Запись остановлена";
    return mockStatus.message;
  }
  return invoke<string>("stop_live_capture");
}

function asBytes(data: ArrayBuffer | Uint8Array | number[] | string): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  return new Uint8Array();
}

export async function latestLiveFrame(): Promise<Uint8Array> {
  if (!isTauri()) return new Uint8Array();
  return asBytes(await invoke<ArrayBuffer | Uint8Array | number[]>("latest_live_frame"));
}

export async function setPreviewSource(source: "camera" | "debug"): Promise<string> {
  if (!isTauri()) {
    if (mockStatus.recording) {
      throw new Error("Сначала остановите запись Live View");
    }
    mockPreviewSource = source;
    mockHasDebugFrame = false;
    return source === "debug" ? "Поток отладки" : "Поток камеры";
  }
  return invoke<string>("set_preview_source", { source });
}

export async function pushPreviewFrame(frame: Uint8Array): Promise<void> {
  if (!frame.length) return;
  if (!isTauri()) {
    if (mockPreviewSource !== "debug") return;
    mockHasDebugFrame = true;
    if (mockStatus.recording) mockRecordedFrames += 1;
    return;
  }
  await invoke("push_preview_frame", frame);
}

export async function setTrackingCrop(crop: TrackingCrop): Promise<void> {
  if (!isTauri()) {
    mockTrackingCrop = crop;
    return;
  }
  await invoke("set_tracking_crop", { crop });
}

export function currentMockTrackingCrop(): TrackingCrop {
  return mockTrackingCrop;
}

export async function pickDirectory(defaultPath: string): Promise<string | null> {
  if (!isTauri()) return defaultPath;
  const selected = await open({ directory: true, defaultPath });
  return typeof selected === "string" ? selected : null;
}

export async function onStatus(handler: (status: CameraStatus) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<CameraStatus>("status", (event) => handler(event.payload));
}

export async function onLiveFrame(handler: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen("live-frame", () => handler());
}

export async function onTheme(handler: (theme: Theme) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => undefined;
  return listen<Theme>("theme", (event) => handler(event.payload));
}

function looksLikeCamera(name: string) {
  const lower = name.toLowerCase();
  if (!name.trim()) return true;
  return ![
    "capture screen",
    "screen capture",
    "захват экрана",
    "display capture",
    "obs virtual",
    "virtual camera",
  ].some((needle) => lower.includes(needle));
}

function cameraKind(name: string) {
  const lower = name.toLowerCase();
  if (
    lower.includes("macbook") ||
    lower.includes("facetime") ||
    lower.includes("built-in") ||
    (name.startsWith("Камера") && !/^Камера \d+$/.test(name)) ||
    name.includes("Обзора стола")
  ) {
    return "builtin";
  }
  return "camera";
}

async function detectBrowserCameras(): Promise<VideoSource[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === "videoinput" && looksLikeCamera(device.label))
    .map((device, index) => {
      const name = device.label.trim() || `Камера ${index + 1}`;
      return {
        id: device.deviceId || `browser-${index}`,
        name,
        kind: cameraKind(name),
      };
    });
}

export async function listVideoSources(): Promise<VideoSource[]> {
  if (!isTauri()) {
    mockVideoSources = await detectBrowserCameras();
    return mockVideoSources;
  }
  return invoke<VideoSource[]>("list_video_sources");
}

export async function selectVideoSource(id: string | null): Promise<string> {
  if (!isTauri()) {
    mockStatus.liveView = false;
    if (!id) {
      mockChoices = mockPtpChoices;
      mockStatus.connected = true;
      mockStatus.cameraName = "USB camera";
      mockStatus.port = "usb:001,001";
      mockStatus.battery = "78%";
      mockStatus.usbSpeed = "480 Мбит/с";
      mockStatus.controlMode = "separate";
      mockStatus.videoSource = "";
      mockStatus.message = "Выбрана камера USB";
      return mockStatus.message;
    }
    const source = mockVideoSources.find((item) => item.id === id);
    if (!source) throw new Error("Камера больше не доступна");
    mockChoices = mockExposureChoices;
    mockStatus.connected = true;
    mockStatus.cameraName = source.name;
    mockStatus.port = `video:${source.id}`;
    mockStatus.battery = "";
    mockStatus.usbSpeed = "USB";
    mockStatus.controlMode = "exposure";
    mockStatus.videoSource = source.id;
    mockStatus.message = `Выбрана ${source.name}`;
    return mockStatus.message;
  }
  return invoke<string>("select_video_source", { id });
}

export async function currentLocation(): Promise<{ latitude: number; longitude: number }> {
  if (!isTauri()) {
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Геолокация недоступна"));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 8000,
      });
    });
    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
  }
  return invoke<{ latitude: number; longitude: number }>("current_location");
}

export async function lunarSolve(request: Record<string, unknown>): Promise<LunarSolveResult> {
  if (!isTauri()) {
    return { ok: false, message: "Привязка Луны доступна в приложении", features: [] };
  }
  return invoke<LunarSolveResult>("lunar_solve", { request });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_external_url", { url });
}
