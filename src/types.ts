export type Theme = "day" | "night";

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
