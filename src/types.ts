export type Theme = "day" | "night";

export type CameraParams = {
  iso: string;
  shutter: string;
  whiteBalance: string;
  mono: boolean;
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
  trackingTarget: "planet" | "star" | "satellite";
  trackingMargin: number;
};

export type TrackingCrop = {
  active: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  frameW: number;
  frameH: number;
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
};

export type CameraChoices = {
  iso: string[];
  shutter: string[];
  whiteBalance: string[];
  imageFormats: string[];
};

export type CodecOption = {
  id: string;
  label: string;
  container: string;
};
