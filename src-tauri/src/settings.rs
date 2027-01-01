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
    #[serde(default)]
    pub lunar_enabled: bool,
    #[serde(default = "default_lunar_focal_mm")]
    pub lunar_focal_mm: f32,
    #[serde(default = "default_lunar_aperture_mm")]
    pub lunar_aperture_mm: f32,
    #[serde(default = "default_lunar_barlow")]
    pub lunar_barlow: f32,
    #[serde(default = "default_lunar_pixel_um")]
    pub lunar_pixel_um: f32,
    #[serde(default = "default_lunar_photo_width")]
    pub lunar_photo_width: u32,
    #[serde(default = "default_lunar_photo_height")]
    pub lunar_photo_height: u32,
    #[serde(default)]
    pub lunar_camera_custom: bool,
    #[serde(default)]
    pub lunar_lat_deg: f32,
    #[serde(default)]
    pub lunar_lon_deg: f32,
    #[serde(default)]
    pub lunar_utc: String,
    #[serde(default = "default_true")]
    pub lunar_utc_auto: bool,
    #[serde(default)]
    pub lunar_draw_maria: bool,
    #[serde(default)]
    pub lunar_draw_craters: bool,
    #[serde(default)]
    pub lunar_draw_mountains: bool,
    #[serde(default = "default_lunar_label_color")]
    pub lunar_label_color: String,
    #[serde(default = "default_lunar_label_type")]
    pub lunar_label_type: String,
    #[serde(default)]
    pub lunar_draw_stars: bool,
    #[serde(default = "default_lunar_star_limit")]
    pub lunar_star_limit: u32,
    #[serde(default)]
    pub lunar_draw_galaxies: bool,
    #[serde(default)]
    pub lunar_draw_planets: bool,
    #[serde(default)]
    pub lunar_draw_comets: bool,
    #[serde(default)]
    pub lunar_draw_nebulae: bool,
    #[serde(default)]
    pub collapsed_panels: CollapsedPanels,
    #[serde(default)]
    pub boosty_prompt_hidden: bool,
    #[serde(default)]
    pub boosty_series_until_prompt: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CollapsedPanels {
    #[serde(default)]
    pub tracking: bool,
    #[serde(default)]
    pub live_params: bool,
    #[serde(default)]
    pub photo_params: bool,
    #[serde(default)]
    pub live_record: bool,
    #[serde(default)]
    pub photo_capture: bool,
    #[serde(default)]
    pub mirror: bool,
    #[serde(default)]
    pub lunar: bool,
    #[serde(default)]
    pub save_folder: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            save_root: default_save_root().to_string_lossy().to_string(),
            photo_format: "raw".into(),
            video_compressed: true,
            video_codec: default_video_codec().into(),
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
            lunar_enabled: false,
            lunar_focal_mm: default_lunar_focal_mm(),
            lunar_aperture_mm: default_lunar_aperture_mm(),
            lunar_barlow: default_lunar_barlow(),
            lunar_pixel_um: default_lunar_pixel_um(),
            lunar_photo_width: default_lunar_photo_width(),
            lunar_photo_height: default_lunar_photo_height(),
            lunar_camera_custom: false,
            lunar_lat_deg: 0.0,
            lunar_lon_deg: 0.0,
            lunar_utc: String::new(),
            lunar_utc_auto: true,
            lunar_draw_maria: false,
            lunar_draw_craters: false,
            lunar_draw_mountains: false,
            lunar_label_color: default_lunar_label_color(),
            lunar_label_type: default_lunar_label_type(),
            lunar_draw_stars: false,
            lunar_star_limit: default_lunar_star_limit(),
            lunar_draw_galaxies: false,
            lunar_draw_planets: false,
            lunar_draw_comets: false,
            lunar_draw_nebulae: false,
            collapsed_panels: CollapsedPanels::default(),
            boosty_prompt_hidden: false,
            boosty_series_until_prompt: 0,
        }
    }
}

fn default_tracking_target() -> String {
    "planet".into()
}

fn default_video_codec() -> &'static str {
    if cfg!(target_os = "macos") {
        "h264_videotoolbox"
    } else {
        "libx264"
    }
}

fn default_tracking_margin() -> f32 {
    0.35
}

fn default_tracking_edge_alert() -> bool {
    true
}

fn default_true() -> bool {
    true
}

fn default_lunar_focal_mm() -> f32 {
    1000.0
}

fn default_lunar_aperture_mm() -> f32 {
    100.0
}

fn default_lunar_barlow() -> f32 {
    1.0
}

fn default_lunar_pixel_um() -> f32 {
    5.19
}

fn default_lunar_photo_width() -> u32 {
    4272
}

fn default_lunar_photo_height() -> u32 {
    2848
}

fn default_lunar_label_color() -> String {
    "white".into()
}

fn default_lunar_label_type() -> String {
    "moon".into()
}

fn default_lunar_star_limit() -> u32 {
    20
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
    if settings.lunar_label_type != "sky" {
        settings.lunar_label_type = default_lunar_label_type();
    }
    settings.lunar_star_limit = settings.lunar_star_limit.clamp(1, 200);
    settings.boosty_series_until_prompt = settings.boosty_series_until_prompt.min(100);
    if !cfg!(target_os = "macos") && settings.video_codec.contains("videotoolbox") {
        settings.video_codec = default_video_codec().into();
    }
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
