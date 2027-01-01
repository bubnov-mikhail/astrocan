use crate::fits::{convert_raw_to_fits, convert_raw_to_jpeg, convert_raw_to_tiff16, tiff_to_fits};
use crate::gphoto::{
    clear_preview_files, detect_camera, find_config_name, parse_choices, parse_current,
    usb_link_info, ShellSession,
};
use crate::ptp::PtpGuard;
use crate::settings::{dated_dir, save_settings, CameraParams, Settings};
use crate::stream::{decode_frame, is_jpeg, mirror_image, orient_frame, PreviewSource, PreviewStream};
use crate::track::{crop_image, shutter_seconds, TrackingCrop};
use crate::uvc::{self, UvcCapture, VideoSource};
use crate::video::{available_codecs, CodecOption, Recorder};
use chrono::Local;
use parking_lot::Mutex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraChoices {
    pub iso: Vec<String>,
    pub shutter: Vec<String>,
    pub white_balance: Vec<String>,
    pub image_formats: Vec<String>,
    pub exposure: Vec<String>,
    pub control_mode: String,
}

impl Default for CameraChoices {
    fn default() -> Self {
        Self {
            iso: Vec::new(),
            shutter: Vec::new(),
            white_balance: Vec::new(),
            image_formats: Vec::new(),
            exposure: Vec::new(),
            control_mode: "separate".into(),
        }
    }
}

impl CameraChoices {
    fn exposure_only() -> Self {
        Self {
            iso: Vec::new(),
            shutter: Vec::new(),
            white_balance: Vec::new(),
            image_formats: vec!["JPEG".into(), "TIFF".into(), "FITS".into()],
            exposure: uvc::exposure_choices(),
            control_mode: "exposure".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraStatus {
    pub connected: bool,
    pub camera_name: String,
    pub port: String,
    pub battery: String,
    pub usb_speed: String,
    pub bandwidth_kbps: f64,
    pub live_view: bool,
    pub recording: bool,
    pub busy: bool,
    pub bursting: bool,
    pub ptp_guard: bool,
    pub ptp_interfering: bool,
    pub message: String,
    pub save_dir: String,
    pub fps: f64,
    pub gphoto_available: bool,
    pub control_mode: String,
    pub video_source: String,
}

impl Default for CameraStatus {
    fn default() -> Self {
        Self {
            connected: false,
            camera_name: String::new(),
            port: String::new(),
            battery: String::new(),
            usb_speed: String::new(),
            bandwidth_kbps: 0.0,
            live_view: false,
            recording: false,
            busy: false,
            bursting: false,
            ptp_guard: cfg!(target_os = "macos"),
            ptp_interfering: false,
            message: "Камера не подключена".into(),
            save_dir: String::new(),
            fps: 0.0,
            gphoto_available: crate::tools::find_bin("gphoto2").is_some(),
            control_mode: "separate".into(),
            video_source: String::new(),
        }
    }
}

struct ConfigKeys {
    iso: String,
    shutter: String,
    wb: String,
    picture_style: Option<String>,
    image_format: Option<String>,
    battery: Option<String>,
    viewfinder: Option<String>,
}

struct Inner {
    settings: Settings,
    status: CameraStatus,
    choices: CameraChoices,
    codecs: Vec<CodecOption>,
    shell: Option<ShellSession>,
    keys: Option<ConfigKeys>,
    preview: PreviewStream,
    tracking: TrackingCrop,
    tracking_at: Instant,
    live_stop: Arc<AtomicBool>,
    live_running: Arc<AtomicBool>,
    record_stop: Arc<AtomicBool>,
    burst_stop: Arc<AtomicBool>,
    uvc: Option<UvcCapture>,
    uvc_id: Option<String>,
    uvc_name: String,
    uvc_raw: Vec<u8>,
}

#[derive(Clone)]
pub struct CameraHub {
    inner: Arc<Mutex<Inner>>,
    ptp: PtpGuard,
}

impl CameraHub {
    pub fn new() -> Self {
        let settings = crate::settings::load_settings();
        let mut status = CameraStatus::default();
        status.save_dir = dated_dir(&settings.save_root)
            .to_string_lossy()
            .to_string();
        let hub = Self {
            inner: Arc::new(Mutex::new(Inner {
                settings,
                status,
                choices: CameraChoices::default(),
                codecs: available_codecs(),
                shell: None,
                keys: None,
                preview: PreviewStream::default(),
                tracking: TrackingCrop::default(),
                tracking_at: Instant::now(),
                live_stop: Arc::new(AtomicBool::new(false)),
                live_running: Arc::new(AtomicBool::new(false)),
                record_stop: Arc::new(AtomicBool::new(false)),
                burst_stop: Arc::new(AtomicBool::new(false)),
                uvc: None,
                uvc_id: None,
                uvc_name: String::new(),
                uvc_raw: Vec::new(),
            })),
            ptp: PtpGuard::default(),
        };
        hub.ptp.start();
        hub
    }

    pub fn start_background(self: &Arc<Self>, app: AppHandle) {
        let hub = self.clone();
        thread::spawn(move || loop {
            hub.refresh_connection();
            let snapshot = hub.status();
            let _ = app.emit("status", &snapshot);
            thread::sleep(Duration::from_millis(1500));
        });
    }

    pub fn settings(&self) -> Settings {
        self.inner.lock().settings.clone()
    }

    pub fn status(&self) -> CameraStatus {
        let mut inner = self.inner.lock();
        inner.status.ptp_interfering = self.ptp.interfering();
        inner.status.ptp_guard = cfg!(target_os = "macos");
        inner.status.save_dir = dated_dir(&inner.settings.save_root)
            .to_string_lossy()
            .to_string();
        inner.status.clone()
    }

    pub fn choices(&self) -> CameraChoices {
        self.inner.lock().choices.clone()
    }

    pub fn codecs(&self) -> Vec<CodecOption> {
        self.inner.lock().codecs.clone()
    }

    pub fn latest_frame(&self) -> Vec<u8> {
        self.inner.lock().preview.latest()
    }

    pub fn set_tracking_crop(&self, crop: TrackingCrop) {
        let mut inner = self.inner.lock();
        inner.tracking = crop;
        inner.tracking_at = Instant::now();
    }

    fn predicted_still_crop(&self, half_exposure: bool) -> TrackingCrop {
        let inner = self.inner.lock();
        let crop = inner.tracking;
        if !crop.is_active() {
            return crop;
        }
        let mut dt = inner.tracking_at.elapsed().as_secs_f32();
        if half_exposure {
            dt += shutter_seconds(&inner.settings.photo_params.shutter) * 0.5;
        }
        crop.predict(dt)
    }

    pub fn set_preview_source(&self, source: &str) -> Result<String, String> {
        let next = PreviewSource::parse(source);
        let mut inner = self.inner.lock();
        if inner.status.recording {
            return Err("Сначала остановите запись Live View".into());
        }
        let switching_to_debug = next.is_debug() && inner.preview.source != next;
        if inner.preview.source != next {
            inner.preview.set_source(next);
            inner.preview.clear_frames();
            inner.status.fps = 0.0;
            inner.status.bandwidth_kbps = 0.0;
        }
        drop(inner);
        if switching_to_debug {
            let _ = self.select_video_source(None);
        }
        Ok(if next.is_debug() {
            "Поток отладки".into()
        } else {
            "Поток камеры".into()
        })
    }

    pub fn push_preview_frame(&self, frame: Vec<u8>, app: AppHandle) -> Result<(), String> {
        if frame.is_empty() {
            return Err("Пустой кадр потока".into());
        }
        {
            let mut inner = self.inner.lock();
            if !inner.preview.source.is_debug() {
                return Ok(());
            }
            self.ingest_locked(&mut inner, frame);
        }
        let _ = app.emit("live-frame", ());
        Ok(())
    }

    pub fn update_settings(&self, settings: Settings) -> Result<Settings, String> {
        save_settings(&settings)?;
        let mut inner = self.inner.lock();
        inner.settings = settings.clone();
        inner.status.save_dir = dated_dir(&settings.save_root)
            .to_string_lossy()
            .to_string();
        Ok(settings)
    }

    pub fn list_video_sources(&self) -> Vec<VideoSource> {
        uvc::refresh_video_sources()
    }

    pub fn select_video_source(&self, id: Option<String>) -> Result<String, String> {
        if self.inner.lock().status.recording {
            return Err("Сначала остановите запись Live View".into());
        }
        self.stop_uvc();
        {
            let mut inner = self.inner.lock();
            if inner.status.live_view {
                inner.live_stop.store(true, Ordering::SeqCst);
                inner.status.live_view = false;
            }
            inner.preview.clear_frames();
            inner.uvc_raw.clear();
            inner.uvc_id = id.clone();
            if id.is_some() {
                inner.preview.set_source(PreviewSource::Camera);
            }
            if let Some(id) = id {
                let source = uvc::refresh_video_sources()
                    .into_iter()
                    .find(|item| item.id == id)
                    .ok_or_else(|| "Камера больше не доступна".to_string())?;
                inner.uvc_name = source.name.clone();
                inner.status.connected = true;
                inner.status.camera_name = source.name.clone();
                inner.status.port = format!("video:{}", source.id);
                inner.status.battery.clear();
                inner.status.usb_speed = "USB".into();
                inner.status.control_mode = "exposure".into();
                inner.status.video_source = source.id;
                inner.status.message = format!("Выбрана {}", source.name);
                inner.choices = CameraChoices::exposure_only();
                return Ok(inner.status.message.clone());
            }
            inner.uvc_name.clear();
            inner.status.control_mode = "separate".into();
            inner.status.video_source.clear();
        }
        self.refresh_connection();
        Ok("Выбрана камера USB".into())
    }

    fn stop_uvc(&self) {
        let capture = self.inner.lock().uvc.take();
        if let Some(capture) = capture {
            capture.stop();
        }
    }

    fn uvc_active(&self) -> bool {
        self.inner.lock().uvc_id.is_some()
    }

    pub fn refresh_connection(&self) {
        if self.uvc_active() {
            let present = {
                let id = self.inner.lock().uvc_id.clone();
                id.and_then(|id| uvc::list_video_sources().into_iter().find(|item| item.id == id))
            };
            if present.is_none() {
                self.stop_uvc();
                let mut inner = self.inner.lock();
                inner.uvc_id = None;
                inner.uvc_raw.clear();
                inner.status.live_view = false;
                inner.status.connected = false;
                inner.status.control_mode = "separate".into();
                inner.status.video_source.clear();
                inner.status.message = "Видеокамера отключена".into();
            }
            return;
        }
        self.ptp.start();
        let detected = detect_camera();
        let mut inner = self.inner.lock();
        inner.status.gphoto_available = crate::tools::find_bin("gphoto2").is_some();
        inner.status.ptp_interfering = self.ptp.interfering();

        match detected {
            Ok(Some(cam)) => {
                let was_connected = inner.status.connected;
                inner.status.connected = true;
                inner.status.camera_name = cam.model.clone();
                inner.status.port = cam.port.clone();
                let (speed, _) = usb_link_info(&cam.model);
                inner.status.usb_speed = speed.unwrap_or_else(|| "USB".into());
                if !was_connected {
                    inner.status.message = format!("Подключена {}", cam.model);
                }
                if inner.shell.is_none() && !inner.status.busy && !inner.status.live_view {
                    drop(inner);
                    let _ = self.ensure_session();
                    let _ = self.refresh_camera_details();
                    return;
                }
                if inner.shell.is_some() && !inner.status.busy && !inner.status.live_view {
                    drop(inner);
                    let _ = self.refresh_camera_details();
                }
            }
            Ok(None) => {
                if inner.status.live_view && !inner.preview.source.is_debug() {
                    inner.live_stop.store(true, Ordering::SeqCst);
                }
                inner.shell = None;
                inner.keys = None;
                inner.status.connected = false;
                inner.status.camera_name.clear();
                inner.status.port.clear();
                inner.status.battery.clear();
                inner.status.usb_speed.clear();
                if !inner.preview.source.is_debug() {
                    inner.status.live_view = false;
                    inner.status.message = if inner.status.gphoto_available {
                        "Камера не подключена".into()
                    } else {
                        format!("gphoto2 не найден. {}", crate::tools::install_hint("gphoto2"))
                    };
                }
            }
            Err(err) => {
                inner.status.message = err;
                inner.status.connected = false;
            }
        }
    }

    fn ensure_session(&self) -> Result<(), String> {
        {
            let inner = self.inner.lock();
            if inner.shell.is_some() {
                return Ok(());
            }
        }
        let session = ShellSession::open()?;
        let mut inner = self.inner.lock();
        inner.shell = Some(session);
        Ok(())
    }

    fn refresh_camera_details(&self) -> Result<(), String> {
        self.ensure_session()?;
        let mut inner = self.inner.lock();
        let session = inner
            .shell
            .as_mut()
            .ok_or_else(|| "Нет сессии камеры".to_string())?;
        let list = session.command("list-config", Duration::from_secs(8))?;
        let keys = ConfigKeys {
            iso: find_config_name(&list, &["iso"]).unwrap_or_else(|| "iso".into()),
            shutter: find_config_name(&list, &["shutterspeed", "shutterspeed2"])
                .unwrap_or_else(|| "shutterspeed".into()),
            wb: find_config_name(&list, &["whitebalance"]).unwrap_or_else(|| "whitebalance".into()),
            picture_style: find_config_name(&list, &["picturestyle", "picturestyle"]),
            image_format: find_config_name(&list, &["imageformat", "imagequality"]),
            battery: find_config_name(&list, &["batterylevel"]),
            viewfinder: find_config_name(&list, &["viewfinder", "eosviewfinder"]),
        };

        let iso = session
            .command(&format!("get-config {}", keys.iso), Duration::from_secs(5))
            .unwrap_or_default();
        let shutter = session
            .command(
                &format!("get-config {}", keys.shutter),
                Duration::from_secs(5),
            )
            .unwrap_or_default();
        let wb = session
            .command(&format!("get-config {}", keys.wb), Duration::from_secs(5))
            .unwrap_or_default();
        let formats = if let Some(key) = &keys.image_format {
            session
                .command(&format!("get-config {key}"), Duration::from_secs(5))
                .unwrap_or_default()
        } else {
            String::new()
        };
        if let Some(key) = &keys.battery {
            if let Ok(text) = session.command(&format!("get-config {key}"), Duration::from_secs(4)) {
                inner.status.battery = parse_current(&text);
            }
        }
        let iso_choices = nonempty_or(parse_choices(&iso).1, default_iso());
        let shutter_choices = nonempty_or(parse_choices(&shutter).1, default_shutters());
        let separate = iso_choices.len() > 1 && shutter_choices.len() > 1;
        inner.choices = CameraChoices {
            iso: iso_choices,
            shutter: shutter_choices,
            white_balance: nonempty_or(parse_choices(&wb).1, default_wb()),
            image_formats: parse_choices(&formats).1,
            exposure: if separate {
                Vec::new()
            } else {
                uvc::exposure_choices()
            },
            control_mode: if separate {
                "separate".into()
            } else {
                "exposure".into()
            },
        };
        inner.status.control_mode = inner.choices.control_mode.clone();
        inner.keys = Some(keys);
        if inner.status.connected && !inner.status.live_view && !inner.status.busy {
            inner.status.message = format!("Готово · {}", inner.status.camera_name);
        }
        Ok(())
    }

    pub fn apply_params(&self, target: &str, params: CameraParams) -> Result<String, String> {
        if self.uvc_active() {
            let mut inner = self.inner.lock();
            if target == "live" {
                inner.settings.live_params = params;
            } else {
                inner.settings.photo_params = params;
            }
            let _ = save_settings(&inner.settings);
            return Ok("Экспозиция применена".into());
        }
        self.ensure_session()?;
        let mut inner = self.inner.lock();
        if target == "live" {
            inner.settings.live_params = params.clone();
        } else {
            inner.settings.photo_params = params.clone();
        }
        let _ = save_settings(&inner.settings);
        apply_params_locked(&mut inner, &params)?;
        Ok("Параметры камеры применены".into())
    }

    pub fn set_live_view(&self, enabled: bool, app: AppHandle) -> Result<String, String> {
        if enabled {
            self.start_live_view(app)
        } else {
            self.stop_live_view()
        }
    }

    fn start_live_view(&self, app: AppHandle) -> Result<String, String> {
        if self.uvc_active() {
            return self.start_uvc_live(app);
        }
        self.ensure_session()?;
        {
            let mut inner = self.inner.lock();
            if inner.status.live_view {
                return Ok("Live View уже включён".into());
            }
            inner.status.busy = true;
            inner.status.message = "Поднимаю зеркало и включаю Live View…".into();
            let params = inner.settings.live_params.clone();
            apply_params_locked(&mut inner, &params)?;
            set_viewfinder_locked(&mut inner, true)?;
            inner.live_stop.store(false, Ordering::SeqCst);
            inner.status.live_view = true;
            inner.status.busy = false;
            inner.status.message = "Live View · зеркало поднято".into();
        }

        self.spawn_live_loop(app);
        Ok("Live View включён, зеркало поднято".into())
    }

    fn start_uvc_live(&self, app: AppHandle) -> Result<String, String> {
        {
            let inner = self.inner.lock();
            if inner.status.live_view && inner.uvc.is_some() {
                return Ok("Live View уже включён".into());
            }
        }
        let device_id = self
            .inner
            .lock()
            .uvc_id
            .clone()
            .ok_or_else(|| "Видеокамера не выбрана".to_string())?;
        self.stop_uvc();
        {
            let mut inner = self.inner.lock();
            inner.status.live_view = true;
            inner.status.message = format!("Открываю {}…", inner.uvc_name);
        }
        let hub = self.clone();
        let capture = match uvc::start_capture(&device_id, move |jpeg| {
            let (exposure, mono) = {
                let inner = hub.inner.lock();
                (
                    inner.settings.live_params.exposure.clone(),
                    inner.settings.live_params.mono,
                )
            };
            let frame = uvc::apply_exposure(&jpeg, &exposure, mono).unwrap_or_else(|_| jpeg.clone());
            {
                let mut inner = hub.inner.lock();
                if !inner.status.live_view {
                    return;
                }
                inner.uvc_raw = jpeg;
                hub.ingest_locked(&mut inner, frame);
            }
            let _ = app.emit("live-frame", ());
        }) {
            Ok(capture) => capture,
            Err(err) => {
                let mut inner = self.inner.lock();
                inner.status.live_view = false;
                inner.status.message = err.clone();
                return Err(err);
            }
        };
        let mut inner = self.inner.lock();
        inner.uvc = Some(capture);
        inner.status.live_view = true;
        inner.status.message = format!("Live View · {}", inner.uvc_name);
        Ok(inner.status.message.clone())
    }

    fn stop_live_view(&self) -> Result<String, String> {
        if self.uvc_active() {
            self.stop_uvc();
            let mut inner = self.inner.lock();
            inner.status.live_view = false;
            inner.preview.clear_frames();
            inner.uvc_raw.clear();
            inner.status.message = "Live View выключен".into();
            return Ok(inner.status.message.clone());
        }
        {
            let mut inner = self.inner.lock();
            inner.live_stop.store(true, Ordering::SeqCst);
            inner.record_stop.store(true, Ordering::SeqCst);
            inner.status.live_view = false;
            inner.status.recording = false;
        }
        self.wait_live_loop_stopped();
        let mut inner = self.inner.lock();
        if inner.shell.is_some() {
            let _ = set_viewfinder_locked(&mut inner, false);
        }
        if !inner.preview.source.is_debug() {
            inner.preview.clear_frames();
        }
        inner.status.message = "Live View выключен, зеркало опущено".into();
        Ok(inner.status.message.clone())
    }

    fn spawn_live_loop(&self, app: AppHandle) {
        let hub = self.clone();
        let stop = self.inner.lock().live_stop.clone();
        thread::spawn(move || hub.live_loop(app, stop));
    }

    fn wait_live_loop_stopped(&self) {
        let started = Instant::now();
        while self
            .inner
            .lock()
            .live_running
            .load(Ordering::SeqCst)
        {
            if started.elapsed() > Duration::from_secs(10) {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn pause_live_preview(&self) {
        self.inner
            .lock()
            .live_stop
            .store(true, Ordering::SeqCst);
        self.wait_live_loop_stopped();
    }

    fn resume_live_preview(&self, app: AppHandle) -> Result<(), String> {
        self.wait_live_loop_stopped();
        {
            let mut inner = self.inner.lock();
            if inner.live_running.load(Ordering::SeqCst) {
                inner.status.live_view = true;
                return Ok(());
            }
            let params = inner.settings.live_params.clone();
            apply_params_locked(&mut inner, &params)?;
            set_viewfinder_locked(&mut inner, true)?;
            inner.live_stop.store(false, Ordering::SeqCst);
            inner.status.live_view = true;
        }
        self.spawn_live_loop(app);
        Ok(())
    }

    fn live_loop(&self, app: AppHandle, stop: Arc<AtomicBool>) {
        self.inner
            .lock()
            .live_running
            .store(true, Ordering::SeqCst);
        while !stop.load(Ordering::SeqCst) {
            let frame = {
                let mut inner = self.inner.lock();
                if !inner.status.live_view {
                    break;
                }
                capture_preview_locked(&mut inner)
            };
            match frame {
                Ok(jpeg) => {
                    {
                        let mut inner = self.inner.lock();
                        if inner.preview.source.is_debug() {
                            continue;
                        }
                        self.ingest_locked(&mut inner, jpeg);
                    }
                    let _ = app.emit("live-frame", ());
                }
                Err(err) => {
                    let mut inner = self.inner.lock();
                    inner.status.message = format!("Live View: {err}");
                    thread::sleep(Duration::from_millis(250));
                }
            }
        }
        self.inner
            .lock()
            .live_running
            .store(false, Ordering::SeqCst);
    }

    fn burst_stop_flag(&self) -> Arc<AtomicBool> {
        self.inner.lock().burst_stop.clone()
    }

    fn prepare_still_capture(&self, params: &CameraParams, format: &str) -> Result<(), String> {
        let mut inner = self.inner.lock();
        apply_params_locked(&mut inner, params)?;
        set_image_format_locked(&mut inner, format)?;
        set_viewfinder_locked(&mut inner, true)?;
        Ok(())
    }

    pub fn prepare_burst(&self) {
        let mut inner = self.inner.lock();
        inner.status.busy = true;
        inner.status.bursting = true;
        inner.status.message = "Подготовка съёмки…".into();
    }

    pub fn stop_burst(&self) -> Result<String, String> {
        let mut inner = self.inner.lock();
        if !inner.status.bursting {
            return Ok("Серия уже завершена".into());
        }
        inner.burst_stop.store(true, Ordering::SeqCst);
        inner.status.message = "Завершение серии…".into();
        Ok("Завершение серии…".into())
    }

    pub fn capture_still(&self, burst: bool, app: AppHandle) -> Result<String, String> {
        if self.uvc_active() {
            if self.inner.lock().preview.latest_full().is_empty() {
                self.start_uvc_live(app.clone())?;
                let started = Instant::now();
                while self.inner.lock().preview.latest_full().is_empty() {
                    if started.elapsed() > Duration::from_secs(4) {
                        return Err("Камера не отдала кадр. Разрешите Astrocan доступ к камере.".into());
                    }
                    thread::sleep(Duration::from_millis(40));
                }
            }
            return self.capture_preview_still(burst, app);
        }
        if self.inner.lock().preview.source.is_debug() {
            return self.capture_preview_still(burst, app);
        }
        let (count, interval, delay, format, params, save_root, resume_lv) = {
            let inner = self.inner.lock();
            (
                if burst {
                    inner.settings.burst_count.max(1)
                } else {
                    1
                },
                inner.settings.burst_interval_sec.max(0.2),
                inner.settings.mirror_delay_sec,
                inner.settings.photo_format.clone(),
                inner.settings.photo_params.clone(),
                inner.settings.save_root.clone(),
                inner.status.live_view,
            )
        };

        let stop_before_start = {
            let mut inner = self.inner.lock();
            let stop_before_start = burst && inner.burst_stop.load(Ordering::SeqCst);
            if !burst {
                inner.burst_stop.store(false, Ordering::SeqCst);
            }
            inner.status.busy = true;
            inner.status.bursting = burst;
            inner.status.message = if stop_before_start {
                "Завершение серии…".into()
            } else {
                "Подготовка съёмки…".into()
            };
            stop_before_start
        };
        let _ = app.emit("status", self.status());

        let dir = dated_dir(&save_root);
        let result = (|| {
            if stop_before_start {
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                return Ok((Vec::new(), true));
            }
            self.ensure_session()?;
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            self.prepare_still_capture(&params, &format)?;
            {
                let mut inner = self.inner.lock();
                inner.status.message = format!("Зеркало поднято, пауза {delay} с…");
            }
            let _ = app.emit("status", self.status());
            if burst {
                if !sleep_while_running(&self.burst_stop_flag(), Duration::from_secs(delay as u64))
                {
                    return Ok((Vec::new(), true));
                }
            } else {
                thread::sleep(Duration::from_secs(delay as u64));
            }

            let mut saved = Vec::new();
            let mut cancelled = false;
            for i in 0..count {
                if burst && self.inner.lock().burst_stop.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }
                if resume_lv {
                    self.pause_live_preview();
                }
                let mut inner = self.inner.lock();
                inner.status.message = format!("Съёмка кадра {} из {count}…", i + 1);
                drop(inner);
                let _ = app.emit("status", self.status());
                let tracking = self.predicted_still_crop(true);
                let (mirror_horizontal, mirror_vertical) = {
                    let inner = self.inner.lock();
                    (
                        inner.settings.mirror_horizontal,
                        inner.settings.mirror_vertical,
                    )
                };
                let files = {
                    let mut inner = self.inner.lock();
                    capture_and_download_locked(&mut inner)?
                };
                let files = select_capture_files(files, &format)?;
                for file in files {
                    let dest = finalize_photo(
                        &file,
                        &dir,
                        &format,
                        i + 1,
                        tracking,
                        mirror_horizontal,
                        mirror_vertical,
                    )?;
                    saved.push(dest);
                }
                if i + 1 < count {
                    if resume_lv {
                        self.resume_live_preview(app.clone())?;
                        let mut inner = self.inner.lock();
                        inner.status.message =
                            format!("Трекинг между кадрами {} и {}…", i + 1, i + 2);
                        drop(inner);
                        let _ = app.emit("status", self.status());
                    }
                    if !sleep_while_running(
                        &self.burst_stop_flag(),
                        Duration::from_secs_f32(interval),
                    ) {
                        cancelled = true;
                        break;
                    }
                    if resume_lv {
                        self.prepare_still_capture(&params, &format)?;
                    }
                }
            }
            Ok::<_, String>((saved, cancelled))
        })();

        {
            let mut inner = self.inner.lock();
            if !resume_lv {
                let _ = set_viewfinder_locked(&mut inner, false);
            }
            inner.status.busy = false;
            inner.status.bursting = false;
            inner.burst_stop.store(false, Ordering::SeqCst);
        }

        if resume_lv {
            if let Err(err) = self.resume_live_preview(app.clone()) {
                let mut inner = self.inner.lock();
                inner.status.live_view = false;
                inner.status.message = format!("Live View: {err}");
            }
        }

        match result {
            Ok((paths, cancelled)) => {
                let msg = capture_done_message(paths.len(), &dir, cancelled);
                self.inner.lock().status.message = msg.clone();
                let _ = app.emit("status", self.status());
                Ok(msg)
            }
            Err(err) => {
                self.inner.lock().status.message = err.clone();
                let _ = app.emit("status", self.status());
                Err(err)
            }
        }
    }

    pub fn start_live_capture(&self, app: AppHandle) -> Result<String, String> {
        let (mode, seconds, frames, compressed, codec, save_root) = {
            let inner = self.inner.lock();
            (
                inner.settings.live_capture_mode.clone(),
                inner.settings.live_capture_seconds.max(1),
                inner.settings.live_capture_frames.max(1),
                inner.settings.video_compressed,
                inner.settings.video_codec.clone(),
                inner.settings.save_root.clone(),
            )
        };

        if self.uvc_active() {
            if self.inner.lock().preview.latest_full().is_empty() {
                self.start_uvc_live(app.clone())?;
                let started = Instant::now();
                while self.inner.lock().preview.latest_full().is_empty() {
                    if started.elapsed() > Duration::from_secs(4) {
                        return Err("Камера не отдала кадр. Разрешите Astrocan доступ к камере.".into());
                    }
                    thread::sleep(Duration::from_millis(40));
                }
            }
        } else if self.inner.lock().preview.source.is_debug() {
            if self.inner.lock().preview.latest_full().is_empty() {
                return Err("Нет кадра потока отладки".into());
            }
        } else if !self.inner.lock().status.live_view {
            self.start_live_view(app.clone())?;
            thread::sleep(Duration::from_millis(400));
        }

        let dir = dated_dir(&save_root);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let stamp = Local::now().format("%H%M%S");
        let fps = {
            let inner = self.inner.lock();
            if inner.status.fps > 1.0 {
                inner.status.fps as f32
            } else {
                8.0
            }
        };

        let recorder = if compressed {
            let container = available_codecs()
                .into_iter()
                .find(|c| c.id == codec)
                .map(|c| c.container)
                .unwrap_or_else(|| "mp4".into());
            let path = dir.join(format!("live_{stamp}.{container}"));
            Recorder::start_compressed(&path, &codec, fps)?
        } else if self.inner.lock().settings.video_codec == "tiffseq" {
            let path = dir.join(format!("live_{stamp}_tiff"));
            Recorder::start_tiff_sequence(&path)?
        } else {
            let path = dir.join(format!("live_{stamp}_raw.avi"));
            Recorder::start_uncompressed_avi(&path, fps)?
        };

        {
            let mut inner = self.inner.lock();
            inner.preview.recorder = Some(recorder);
            inner.record_stop.store(false, Ordering::SeqCst);
            inner.status.recording = true;
            inner.status.message = "Идёт запись Live View…".into();
        }

        let hub = self.clone();
        thread::spawn(move || {
            let start = Instant::now();
            let mut captured = 0u32;
            let stop = hub.inner.lock().record_stop.clone();
            while !stop.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(80));
                captured = captured.saturating_add(1);
                let done = if mode == "frames" {
                    // frames counted approximately by elapsed preview cycles
                    hub.inner.lock().status.fps > 0.0
                        && start.elapsed().as_secs_f32() * hub.inner.lock().status.fps as f32
                            >= frames as f32
                } else {
                    start.elapsed() >= Duration::from_secs(seconds as u64)
                };
                if done {
                    break;
                }
            }
            let _ = hub.stop_live_capture();
            let _ = app.emit("status", hub.status());
        });

        Ok("Запись Live View запущена".into())
    }

    pub fn stop_live_capture(&self) -> Result<String, String> {
        let recorder = {
            let mut inner = self.inner.lock();
            inner.record_stop.store(true, Ordering::SeqCst);
            inner.status.recording = false;
            inner.preview.recorder.take()
        };
        if let Some(recorder) = recorder {
            let path = recorder.finish()?;
            let msg = format!("Видео сохранено: {}", path.display());
            self.inner.lock().status.message = msg.clone();
            Ok(msg)
        } else {
            Ok("Запись уже остановлена".into())
        }
    }

    pub fn shutdown(&self) {
        let _ = self.stop_live_capture();
        let _ = self.stop_live_view();
        self.inner.lock().shell = None;
        self.ptp.stop();
    }
}

fn apply_params_locked(inner: &mut Inner, params: &CameraParams) -> Result<(), String> {
    let keys = inner
        .keys
        .as_ref()
        .ok_or_else(|| "Камера ещё не инициализирована".to_string())?;
    let iso_key = keys.iso.clone();
    let shutter_key = keys.shutter.clone();
    let wb_key = keys.wb.clone();
    let style_key = keys.picture_style.clone();
    let session = inner
        .shell
        .as_mut()
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    session.command(
        &format!("set-config {iso_key}={}", params.iso),
        Duration::from_secs(5),
    )?;
    session.command(
        &format!("set-config {shutter_key}={}", params.shutter),
        Duration::from_secs(5),
    )?;
    session.command(
        &format!("set-config {wb_key}={}", params.white_balance),
        Duration::from_secs(5),
    )?;
    if let Some(style) = style_key {
        let value = if params.mono { "Monochrome" } else { "Standard" };
        let _ = session.command(
            &format!("set-config {style}={value}"),
            Duration::from_secs(5),
        );
    }
    Ok(())
}

fn set_viewfinder_locked(inner: &mut Inner, enabled: bool) -> Result<(), String> {
    let key = inner
        .keys
        .as_ref()
        .and_then(|k| k.viewfinder.clone())
        .unwrap_or_else(|| "viewfinder".into());
    let session = inner
        .shell
        .as_mut()
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    session.command(
        &format!("set-config {key}={}", if enabled { 1 } else { 0 }),
        Duration::from_secs(6),
    )?;
    Ok(())
}

fn set_image_format_locked(inner: &mut Inner, format: &str) -> Result<(), String> {
    let Some(key) = inner.keys.as_ref().and_then(|k| k.image_format.clone()) else {
        return Err("Камера не сообщает доступные форматы снимка".into());
    };
    let choices = inner.choices.image_formats.clone();
    let value = pick_image_format(&choices, format)
        .ok_or_else(|| format!("Камера не поддерживает формат {format}"))?;
    let session = inner
        .shell
        .as_mut()
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    session.command(
        &format!("set-config {key}={value}"),
        Duration::from_secs(5),
    )?;
    Ok(())
}

fn pick_image_format(choices: &[String], format: &str) -> Option<String> {
    if choices.is_empty() {
        return None;
    }
    if format != "jpeg" {
        return choices
            .iter()
            .find(|choice| {
                let label = choice.to_lowercase();
                label == "raw" || (label.contains("raw") && !label.contains('+') && !label.contains("jpeg"))
            })
            .cloned()
            .or_else(|| {
                choices
                    .iter()
                    .find(|choice| choice.to_lowercase().contains("raw"))
                    .cloned()
            });
    }

    let jpeg_choices: Vec<&String> = choices
        .iter()
        .filter(|choice| {
            let label = choice.to_lowercase();
            !label.contains("raw") && !label.contains('+')
        })
        .collect();
    jpeg_choices
        .iter()
        .find(|choice| choice.eq_ignore_ascii_case("L"))
        .or_else(|| {
            jpeg_choices.iter().find(|choice| {
                let label = choice.to_lowercase();
                label.contains("large") && label.contains("fine") && label.contains("jpeg")
            })
        })
        .or_else(|| {
            jpeg_choices
                .iter()
                .find(|choice| choice.to_lowercase().contains("jpeg"))
        })
        .or_else(|| jpeg_choices.first())
        .map(|choice| (*choice).clone())
}

fn capture_preview_locked(inner: &mut Inner) -> Result<Vec<u8>, String> {
    let workdir = inner
        .shell
        .as_ref()
        .map(|s| s.workdir.clone())
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    clear_preview_files(&workdir);
    {
        let session = inner.shell.as_mut().unwrap();
        session.command("capture-preview", Duration::from_secs(6))?;
    }
    let path = workdir.join("capture_preview.jpg");
    if !path.is_file() {
        return Err("Камера не вернула кадр Live View".into());
    }
    fs::read(path).map_err(|e| e.to_string())
}

fn capture_and_download_locked(inner: &mut Inner) -> Result<Vec<PathBuf>, String> {
    let workdir = inner
        .shell
        .as_ref()
        .map(|s| s.workdir.clone())
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    clear_capture_files(&workdir);
    {
        let session = inner.shell.as_mut().unwrap();
        session.command("capture-image-and-download", Duration::from_secs(120))?;
    }
    let after: Vec<_> = fs::read_dir(&workdir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_capture_image(p))
        .collect();
    if after.is_empty() {
        Err("Камера не передала снимок".into())
    } else {
        Ok(after)
    }
}

fn clear_capture_files(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && is_capture_image(&path) {
                let _ = fs::remove_file(path);
            }
        }
    }
}

fn is_capture_image(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    if name.contains("preview") {
        return false;
    }
    matches!(
        file_ext(path).as_str(),
        "jpg" | "jpeg" | "cr2" | "cr3" | "nef" | "arw" | "dng" | "raw" | "raf"
    )
}

fn file_ext(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn is_jpeg_ext(ext: &str) -> bool {
    matches!(ext, "jpg" | "jpeg")
}

fn is_raw_ext(ext: &str) -> bool {
    matches!(ext, "cr2" | "cr3" | "nef" | "arw" | "dng" | "raw" | "raf")
}

fn select_capture_files(files: Vec<PathBuf>, format: &str) -> Result<Vec<PathBuf>, String> {
    let want_jpeg = format == "jpeg";
    let matched: Vec<_> = files
        .iter()
        .filter(|path| {
            let ext = file_ext(path);
            if want_jpeg {
                is_jpeg_ext(&ext)
            } else {
                is_raw_ext(&ext)
            }
        })
        .cloned()
        .collect();
    if !matched.is_empty() {
        return Ok(matched);
    }
    if want_jpeg {
        let raws: Vec<_> = files
            .into_iter()
            .filter(|path| is_raw_ext(&file_ext(path)))
            .collect();
        if !raws.is_empty() {
            return Ok(raws);
        }
    }
    Err("Камера не передала снимок в нужном формате".into())
}

fn orient_saved_photo(
    path: &Path,
    crop: TrackingCrop,
    mirror_horizontal: bool,
    mirror_vertical: bool,
) -> Result<(), String> {
    if !mirror_horizontal && !mirror_vertical && !crop.is_active() {
        return Ok(());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "tif" | "tiff" | "png") {
        return Ok(());
    }
    let image = image::open(path).map_err(|e| e.to_string())?;
    let image = mirror_image(image, mirror_horizontal, mirror_vertical);
    let image = crop_image(&image, crop)?;
    image.save(path).map_err(|e| e.to_string())
}

fn finalize_photo(
    src: &Path,
    dir: &Path,
    format: &str,
    index: u32,
    crop: TrackingCrop,
    mirror_horizontal: bool,
    mirror_vertical: bool,
) -> Result<PathBuf, String> {
    let stamp = Local::now().format("%H%M%S");
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("dat")
        .to_lowercase();
    let rewrite = mirror_horizontal || mirror_vertical || crop.is_active();
    match format {
        "jpeg" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.jpg"));
            if is_jpeg_ext(&ext) {
                fs::copy(src, &dest).map_err(|e| e.to_string())?;
            } else if is_raw_ext(&ext) {
                convert_raw_to_jpeg(src, &dest)?;
            } else {
                return Err(format!("Камера передала неподдерживаемый файл .{ext}"));
            }
            orient_saved_photo(&dest, crop, mirror_horizontal, mirror_vertical)?;
            Ok(dest)
        }
        "fits" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.fits"));
            if rewrite {
                let tmp = dir.join(format!(".astrocan_{stamp}_{index:03}.tiff"));
                convert_raw_to_tiff16(src, &tmp)?;
                let oriented = orient_saved_photo(&tmp, crop, mirror_horizontal, mirror_vertical);
                let converted = oriented.and_then(|_| tiff_to_fits(&tmp, &dest));
                let _ = fs::remove_file(&tmp);
                converted?;
            } else {
                convert_raw_to_fits(src, &dest)?;
            }
            Ok(dest)
        }
        "tiff" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
            convert_raw_to_tiff16(src, &dest)?;
            orient_saved_photo(&dest, crop, mirror_horizontal, mirror_vertical)?;
            Ok(dest)
        }
        _ => {
            if rewrite && is_raw_ext(&ext) {
                let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
                convert_raw_to_tiff16(src, &dest)?;
                orient_saved_photo(&dest, crop, mirror_horizontal, mirror_vertical)?;
                Ok(dest)
            } else {
                let dest = dir.join(format!("astrocan_{stamp}_{index:03}.{ext}"));
                fs::copy(src, &dest).map_err(|e| e.to_string())?;
                Ok(dest)
            }
        }
    }
}

impl CameraHub {
    fn ingest_locked(&self, inner: &mut Inner, frame: Vec<u8>) {
        let frame = orient_frame(
            frame,
            inner.settings.mirror_horizontal,
            inner.settings.mirror_vertical,
        );
        let record = if inner.preview.recorder.is_some() {
            decode_frame(&frame).ok().and_then(|image| {
                if inner.tracking.is_active() {
                    crop_image(&image, inner.tracking).ok().or(Some(image))
                } else {
                    Some(image)
                }
            })
        } else {
            None
        };
        let stats = inner.preview.ingest(frame, record.as_ref());
        if stats.fps > 0.0 {
            inner.status.fps = if inner.status.fps > 0.0 {
                0.8 * inner.status.fps + 0.2 * stats.fps
            } else {
                stats.fps
            };
        }
        inner.status.bandwidth_kbps = stats.bandwidth_kbps;
    }

    fn capture_preview_still(&self, burst: bool, app: AppHandle) -> Result<String, String> {
        let (count, interval, format, save_root) = {
            let inner = self.inner.lock();
            (
                if burst {
                    inner.settings.burst_count.max(1)
                } else {
                    1
                },
                inner.settings.burst_interval_sec.max(0.2),
                inner.settings.photo_format.clone(),
                inner.settings.save_root.clone(),
            )
        };

        let stop_before_start = {
            let mut inner = self.inner.lock();
            let stop_before_start = burst && inner.burst_stop.load(Ordering::SeqCst);
            if !burst {
                inner.burst_stop.store(false, Ordering::SeqCst);
            }
            inner.status.busy = true;
            inner.status.bursting = burst;
            inner.status.message = if stop_before_start {
                "Завершение серии…".into()
            } else {
                "Съёмка кадра из потока…".into()
            };
            stop_before_start
        };
        let _ = app.emit("status", self.status());

        let dir = dated_dir(&save_root);
        let result = (|| {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            if stop_before_start {
                return Ok((Vec::new(), true));
            }
            let mut saved = Vec::new();
            let mut cancelled = false;
            for i in 0..count {
                if burst && self.inner.lock().burst_stop.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }
                let frame = {
                    let inner = self.inner.lock();
                    if inner.uvc_id.is_some() && !inner.uvc_raw.is_empty() {
                        uvc::apply_exposure(
                            &inner.uvc_raw,
                            &inner.settings.photo_params.exposure,
                            inner.settings.photo_params.mono,
                        )
                        .unwrap_or_else(|_| inner.preview.latest_full())
                    } else {
                        inner.preview.latest_full()
                    }
                };
                let tracking = self.predicted_still_crop(false);
                if frame.is_empty() {
                    return Err("Нет кадра потока".into());
                }
                self.inner.lock().status.message = format!("Съёмка кадра {} из {count}…", i + 1);
                let _ = app.emit("status", self.status());
                let dest = save_preview_frame(&frame, &dir, &format, i + 1, tracking)?;
                saved.push(dest);
                if i + 1 < count
                    && !sleep_while_running(
                        &self.burst_stop_flag(),
                        Duration::from_secs_f32(interval),
                    )
                {
                    cancelled = true;
                    break;
                }
            }
            Ok::<_, String>((saved, cancelled))
        })();

        {
            let mut inner = self.inner.lock();
            inner.status.busy = false;
            inner.status.bursting = false;
            inner.burst_stop.store(false, Ordering::SeqCst);
        }

        match result {
            Ok((paths, cancelled)) => {
                let msg = capture_done_message(paths.len(), &dir, cancelled);
                self.inner.lock().status.message = msg.clone();
                let _ = app.emit("status", self.status());
                Ok(msg)
            }
            Err(err) => {
                self.inner.lock().status.message = err.clone();
                let _ = app.emit("status", self.status());
                Err(err)
            }
        }
    }
}

fn sleep_while_running(stop: &AtomicBool, duration: Duration) -> bool {
    let deadline = Instant::now() + duration;
    while Instant::now() < deadline {
        if stop.load(Ordering::SeqCst) {
            return false;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        thread::sleep(left.min(Duration::from_millis(50)));
    }
    !stop.load(Ordering::SeqCst)
}

fn capture_done_message(saved: usize, dir: &Path, cancelled: bool) -> String {
    if cancelled {
        format!(
            "Серия завершена · сохранено {saved} файл(ов) в {}",
            dir.display()
        )
    } else {
        format!("Сохранено {saved} файл(ов) в {}", dir.display())
    }
}

fn save_preview_frame(
    frame: &[u8],
    dir: &Path,
    format: &str,
    index: u32,
    crop: TrackingCrop,
) -> Result<PathBuf, String> {
    let stamp = Local::now().format("%H%M%S");
    if !crop.is_active() && is_jpeg(frame) && format != "tiff" && format != "fits" {
        let dest = dir.join(format!("astrocan_{stamp}_{index:03}.jpg"));
        fs::write(&dest, frame).map_err(|e| e.to_string())?;
        return Ok(dest);
    }
    let image = crop_image(&decode_frame(frame)?, crop)?;
    match format {
        "tiff" | "fits" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
            image.save(&dest).map_err(|e| e.to_string())?;
            Ok(dest)
        }
        _ => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.jpg"));
            let mut file = fs::File::create(&dest).map_err(|e| e.to_string())?;
            let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut file, 95);
            image
                .write_with_encoder(encoder)
                .map_err(|e| e.to_string())?;
            Ok(dest)
        }
    }
}

fn nonempty_or(values: Vec<String>, fallback: Vec<String>) -> Vec<String> {
    if values.is_empty() {
        fallback
    } else {
        values
    }
}

fn default_iso() -> Vec<String> {
    ["100", "200", "400", "800", "1600"]
        .into_iter()
        .map(str::to_string)
        .collect()
}

fn default_shutters() -> Vec<String> {
    [
        "30", "15", "8", "4", "2", "1", "1/2", "1/4", "1/8", "1/15", "1/30", "1/60", "1/125",
        "1/250", "1/500", "1/1000",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

fn default_wb() -> Vec<String> {
    [
        "Auto",
        "Daylight",
        "Cloudy",
        "Tungsten",
        "Fluorescent",
        "Flash",
        "Shade",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}
