use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraParams {
    pub iso: String,
    pub shutter: String,
    pub white_balance: String,
    pub mono: bool,
    #[serde(default = "default_exposure")]
    pub exposure: String,
}

impl Default for CameraParams {
    fn default() -> Self {
        Self {
            iso: "400".into(),
            shutter: "1/125".into(),
            white_balance: "Auto".into(),
            mono: false,
            exposure: default_exposure(),
        }
    }
}

fn default_exposure() -> String {
    "Auto".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub save_root: String,
    pub photo_format: String,
    pub video_compressed: bool,
    pub video_codec: String,
    pub live_params: CameraParams,
    pub photo_params: CameraParams,
    pub mirror_delay_sec: u32,
    pub burst_count: u32,
    pub burst_interval_sec: f32,
    pub live_capture_mode: String,
    pub live_capture_seconds: u32,
    pub live_capture_frames: u32,
    pub theme: String,
    pub keep_in_tray: bool,
    #[serde(default)]
    pub tracking_enabled: bool,
    #[serde(default = "default_tracking_target")]
    pub tracking_target: String,
    #[serde(default = "default_tracking_margin")]
    pub tracking_margin: f32,
    #[serde(default = "default_tracking_edge_alert")]
    pub tracking_edge_alert: bool,
    #[serde(default)]
    pub mirror_horizontal: bool,
    #[serde(default)]
    pub mirror_vertical: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            save_root: default_save_root().to_string_lossy().to_string(),
            photo_format: "raw".into(),
            video_compressed: true,
            video_codec: "h264_videotoolbox".into(),
            live_params: CameraParams::default(),
            photo_params: CameraParams {
                iso: "800".into(),
                shutter: "2".into(),
                white_balance: "Auto".into(),
                mono: false,
                exposure: default_exposure(),
            },
            mirror_delay_sec: 3,
            burst_count: 10,
            burst_interval_sec: 2.0,
            live_capture_mode: "seconds".into(),
            live_capture_seconds: 30,
            live_capture_frames: 200,
            theme: "night".into(),
            keep_in_tray: true,
            tracking_enabled: false,
            tracking_target: default_tracking_target(),
            tracking_margin: default_tracking_margin(),
            tracking_edge_alert: default_tracking_edge_alert(),
            mirror_horizontal: false,
            mirror_vertical: false,
        }
    }
}

fn default_tracking_target() -> String {
    "planet".into()
}

fn default_tracking_margin() -> f32 {
    0.35
}

fn default_tracking_edge_alert() -> bool {
    true
}

pub fn pictures_dir() -> PathBuf {
    dirs::picture_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Pictures")))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn default_save_root() -> PathBuf {
    pictures_dir().join("Astrocan")
}

pub fn dated_dir(root: &str) -> PathBuf {
    PathBuf::from(root).join(Local::now().format("%d.%m.%Y").to_string())
}

pub fn settings_path() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Astrocan")
        .join("settings.json")
}

pub fn load_settings() -> Settings {
    let path = settings_path();
    let mut settings: Settings = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    // Tracking is a session switch: every launch starts with it off.
    settings.tracking_enabled = false;
    settings
}

pub fn save_settings(settings: &Settings) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}
