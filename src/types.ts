export type Theme = "day" | "night";

export type CollapsedPanels = {
  tracking: boolean;
  liveParams: boolean;
  photoParams: boolean;
  liveRecord: boolean;
  photoCapture: boolean;
  mirror: boolean;
  lunar: boolean;
  saveFolder: boolean;
};

export const defaultCollapsedPanels: CollapsedPanels = {
  tracking: false,
  liveParams: false,
  photoParams: false,
  liveRecord: false,
  photoCapture: false,
  mirror: false,
  lunar: false,
  saveFolder: false,
};

export type CameraParams = {
  iso: string;
  shutter: string;
  whiteBalance: string;
  mono: boolean;
  exposure?: string;
};

export type Settings = {
  saveRoot: string;
  photoFormat: string;
  videoCompressed: boolean;
  videoCodec: string;
  liveParams: CameraParams;
  photoParams: CameraParams;
  mirrorDelaySec: number;
  burstCount: number;
  burstIntervalSec: number;
  liveCaptureMode: string;
  liveCaptureSeconds: number;
  liveCaptureFrames: number;
  theme: Theme;
  keepInTray: boolean;
  trackingEnabled: boolean;
  trackingTarget: "planet" | "star" | "satellite" | "region";
  trackingMargin: number;
  trackingEdgeAlert: boolean;
  mirrorHorizontal: boolean;
  mirrorVertical: boolean;
  lunarEnabled: boolean;
  lunarFocalMm: number;
  lunarApertureMm: number;
  lunarBarlow: number;
  lunarPixelUm: number;
  lunarPhotoWidth: number;
  lunarPhotoHeight: number;
  lunarCameraCustom: boolean;
  lunarLatDeg: number;
  lunarLonDeg: number;
  lunarUtc: string;
  lunarUtcAuto: boolean;
  lunarDrawMaria: boolean;
  lunarDrawCraters: boolean;
  lunarDrawMountains: boolean;
  lunarLabelColor: "black" | "gray" | "white" | "red";
  lunarLabelType: "moon" | "sky";
  lunarDrawStars: boolean;
  lunarStarLimit: number;
  lunarDrawGalaxies: boolean;
  lunarDrawPlanets: boolean;
  lunarDrawComets: boolean;
  lunarDrawNebulae: boolean;
  collapsedPanels: CollapsedPanels;
  boostyPromptHidden: boolean;
  boostySeriesUntilPrompt: number;
};

export type LunarLabel = {
  name: string;
  type: string;
  x: number;
  y: number;
  lat_deg: number;
  lon_deg: number;
  diameter_km: number;
  illuminated?: boolean;
  usgs_id?: string;
  origin?: string;
};

export type SkyGuide = {
  name: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  outside: boolean;
};

export type LunarSolveResult = {
  ok: boolean;
  message?: string;
  mode?: string;
  features: LunarLabel[];
  ra_deg?: number;
  dec_deg?: number;
  roll_deg?: number;
  fov_deg?: number;
  guide?: SkyGuide | null;
};

export type TrackingCrop = {
  active: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  frameW: number;
  frameH: number;
  vx?: number;
  vy?: number;
};

export type CameraStatus = {
  connected: boolean;
  cameraName: string;
  port: string;
  battery: string;
  usbSpeed: string;
  bandwidthKbps: number;
  liveView: boolean;
  recording: boolean;
  busy: boolean;
  bursting: boolean;
  ptpGuard: boolean;
  ptpInterfering: boolean;
  message: string;
  saveDir: string;
  fps: number;
  gphotoAvailable: boolean;
  controlMode?: "separate" | "exposure";
  videoSource?: string;
};

export type VideoSource = {
  id: string;
  name: string;
  kind: "builtin" | "camera" | string;
};

export type CameraChoices = {
  iso: string[];
  shutter: string[];
  whiteBalance: string[];
  imageFormats: string[];
  exposure?: string[];
  controlMode?: "separate" | "exposure";
};

export type CodecOption = {
  id: string;
  label: string;
  container: string;
};
