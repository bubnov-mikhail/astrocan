use crate::fits::{convert_raw_to_fits, convert_raw_to_tiff16};
use crate::gphoto::{
    detect_camera, find_config_name, newest_jpeg, parse_choices, parse_current, usb_link_info,
    ShellSession,
};
use crate::ptp::PtpGuard;
use crate::settings::{dated_dir, save_settings, CameraParams, Settings};
use crate::stream::{PreviewSource, PreviewStream};
use crate::track::{crop_image_file, crop_jpeg, TrackingCrop};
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

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CameraChoices {
    pub iso: Vec<String>,
    pub shutter: Vec<String>,
    pub white_balance: Vec<String>,
    pub image_formats: Vec<String>,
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
            ptp_guard: true,
            ptp_interfering: false,
            message: "Камера не подключена".into(),
            save_dir: String::new(),
            fps: 0.0,
            gphoto_available: crate::tools::find_bin("gphoto2").is_some(),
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
    live_stop: Arc<AtomicBool>,
    record_stop: Arc<AtomicBool>,
    burst_stop: Arc<AtomicBool>,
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
                live_stop: Arc::new(AtomicBool::new(false)),
                record_stop: Arc::new(AtomicBool::new(false)),
                burst_stop: Arc::new(AtomicBool::new(false)),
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
        inner.status.ptp_guard = true;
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

    pub fn latest_jpeg(&self) -> Vec<u8> {
        self.inner.lock().preview.latest()
    }

    pub fn set_tracking_crop(&self, crop: TrackingCrop) {
        self.inner.lock().tracking = crop;
    }

    pub fn set_preview_source(&self, source: &str) -> Result<String, String> {
        let next = PreviewSource::parse(source);
        let mut inner = self.inner.lock();
        if inner.status.recording {
            return Err("Сначала остановите запись Live View".into());
        }
        if inner.preview.source != next {
            inner.preview.set_source(next);
            inner.preview.clear_frames();
            inner.status.fps = 0.0;
            inner.status.bandwidth_kbps = 0.0;
        }
        Ok(if next.is_debug() {
            "Поток отладки".into()
        } else {
            "Поток камеры".into()
        })
    }

    pub fn push_preview_frame(&self, jpeg: Vec<u8>, app: AppHandle) -> Result<(), String> {
        if jpeg.is_empty() {
            return Err("Пустой кадр потока".into());
        }
        {
            let mut inner = self.inner.lock();
            if !inner.preview.source.is_debug() {
                return Ok(());
            }
            self.ingest_locked(&mut inner, jpeg);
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

    pub fn refresh_connection(&self) {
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
                        "gphoto2 не найден. Установите: brew install gphoto2".into()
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
        inner.choices = CameraChoices {
            iso: nonempty_or(parse_choices(&iso).1, default_iso()),
            shutter: nonempty_or(parse_choices(&shutter).1, default_shutters()),
            white_balance: nonempty_or(parse_choices(&wb).1, default_wb()),
            image_formats: parse_choices(&formats).1,
        };
        inner.keys = Some(keys);
        if inner.status.connected && !inner.status.live_view && !inner.status.busy {
            inner.status.message = format!("Готово · {}", inner.status.camera_name);
        }
        Ok(())
    }

    pub fn apply_params(&self, target: &str, params: CameraParams) -> Result<String, String> {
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

        let hub = self.clone();
        let stop = self.inner.lock().live_stop.clone();
        thread::spawn(move || hub.live_loop(app, stop));
        Ok("Live View включён, зеркало поднято".into())
    }

    fn stop_live_view(&self) -> Result<String, String> {
        {
            let mut inner = self.inner.lock();
            inner.live_stop.store(true, Ordering::SeqCst);
            inner.record_stop.store(true, Ordering::SeqCst);
            inner.status.live_view = false;
            inner.status.recording = false;
        }
        thread::sleep(Duration::from_millis(250));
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

    fn live_loop(&self, app: AppHandle, stop: Arc<AtomicBool>) {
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
    }

    fn burst_stop_flag(&self) -> Arc<AtomicBool> {
        self.inner.lock().burst_stop.clone()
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
            if resume_lv {
                inner.live_stop.store(true, Ordering::SeqCst);
                inner.status.live_view = false;
            }
            stop_before_start
        };
        let _ = app.emit("status", self.status());
        if resume_lv {
            thread::sleep(Duration::from_millis(300));
        }

        let dir = dated_dir(&save_root);
        let result = (|| {
            if stop_before_start {
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                return Ok((Vec::new(), true));
            }
            self.ensure_session()?;
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let mut inner = self.inner.lock();
            apply_params_locked(&mut inner, &params)?;
            set_image_format_locked(&mut inner, &format)?;
            set_viewfinder_locked(&mut inner, true)?;
            inner.status.message = format!("Зеркало поднято, пауза {delay} с…");
            drop(inner);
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
                let mut inner = self.inner.lock();
                inner.status.message = format!("Съёмка кадра {} из {count}…", i + 1);
                drop(inner);
                let _ = app.emit("status", self.status());
                let files = {
                    let mut inner = self.inner.lock();
                    capture_and_download_locked(&mut inner)?
                };
                let tracking = self.inner.lock().tracking;
                for file in files {
                    let dest = finalize_photo(&file, &dir, &format, i + 1)?;
                    crop_saved_photo(&dest, tracking)?;
                    saved.push(dest);
                }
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
            if !resume_lv {
                let _ = set_viewfinder_locked(&mut inner, false);
            }
            inner.status.busy = false;
            inner.status.bursting = false;
            inner.burst_stop.store(false, Ordering::SeqCst);
        }

        if resume_lv {
            let _ = self.start_live_view(app.clone());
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

        let debug_stream = self.inner.lock().preview.source.is_debug();
        if debug_stream {
            if self.inner.lock().preview.latest().is_empty() {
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
        return Ok(());
    };
    let choices = inner.choices.image_formats.clone();
    let value = pick_image_format(&choices, format);
    if let Some(value) = value {
        let session = inner
            .shell
            .as_mut()
            .ok_or_else(|| "Нет сессии камеры".to_string())?;
        let _ = session.command(
            &format!("set-config {key}={value}"),
            Duration::from_secs(5),
        );
    }
    Ok(())
}

fn pick_image_format(choices: &[String], format: &str) -> Option<String> {
    if choices.is_empty() {
        return None;
    }
    let want_raw = format != "jpeg";
    choices
        .iter()
        .find(|c| {
            let l = c.to_lowercase();
            if want_raw {
                l.contains("raw") && !l.contains("jpeg") && !l.contains("+")
            } else {
                l.contains("jpeg") && (l.contains("large") || l.contains("fine") || l.contains("l"))
            }
        })
        .cloned()
        .or_else(|| {
            choices.iter().find(|c| {
                let l = c.to_lowercase();
                if want_raw {
                    l.contains("raw")
                } else {
                    l.contains("jpeg")
                }
            }).cloned()
        })
}

fn capture_preview_locked(inner: &mut Inner) -> Result<Vec<u8>, String> {
    let workdir = inner
        .shell
        .as_ref()
        .map(|s| s.workdir.clone())
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    {
        let session = inner.shell.as_mut().unwrap();
        session.command("capture-preview", Duration::from_secs(6))?;
    }
    let path = newest_jpeg(&workdir).ok_or_else(|| "Камера не вернула кадр Live View".to_string())?;
    fs::read(path).map_err(|e| e.to_string())
}

fn capture_and_download_locked(inner: &mut Inner) -> Result<Vec<PathBuf>, String> {
    let workdir = inner
        .shell
        .as_ref()
        .map(|s| s.workdir.clone())
        .ok_or_else(|| "Нет сессии камеры".to_string())?;
    let before: Vec<_> = fs::read_dir(&workdir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .collect();
    {
        let session = inner.shell.as_mut().unwrap();
        session.command("capture-image-and-download", Duration::from_secs(120))?;
    }
    let mut after: Vec<_> = fs::read_dir(&workdir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && !before.contains(p))
        .collect();
    if after.is_empty() {
        // Some cameras overwrite; take newest non-preview files.
        after = fs::read_dir(&workdir)
            .map_err(|e| e.to_string())?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| !n.to_lowercase().contains("preview"))
                        .unwrap_or(false)
            })
            .collect();
        after.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());
        if let Some(last) = after.pop() {
            after = vec![last];
        }
    }
    if after.is_empty() {
        Err("Камера не передала снимок".into())
    } else {
        Ok(after)
    }
}

fn crop_saved_photo(path: &Path, crop: TrackingCrop) -> Result<(), String> {
    if !crop.is_active() {
        return Ok(());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if matches!(ext.as_str(), "jpg" | "jpeg" | "tif" | "tiff" | "png") {
        crop_image_file(path, crop)?;
    }
    Ok(())
}

fn finalize_photo(src: &Path, dir: &Path, format: &str, index: u32) -> Result<PathBuf, String> {
    let stamp = Local::now().format("%H%M%S");
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("dat")
        .to_lowercase();
    match format {
        "jpeg" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.jpg"));
            if ext == "jpg" || ext == "jpeg" {
                fs::copy(src, &dest).map_err(|e| e.to_string())?;
            } else {
                let img = image::open(src).map_err(|e| format!("JPEG: {e}"))?;
                img.save(&dest).map_err(|e| e.to_string())?;
            }
            Ok(dest)
        }
        "fits" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.fits"));
            convert_raw_to_fits(src, &dest)?;
            Ok(dest)
        }
        "tiff" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
            convert_raw_to_tiff16(src, &dest)?;
            Ok(dest)
        }
        _ => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.{ext}"));
            fs::copy(src, &dest).map_err(|e| e.to_string())?;
            Ok(dest)
        }
    }
}

impl CameraHub {
    fn ingest_locked(&self, inner: &mut Inner, jpeg: Vec<u8>) {
        let cropped = if inner.preview.recorder.is_some() && inner.tracking.is_active() {
            crop_jpeg(&jpeg, inner.tracking).ok()
        } else {
            None
        };
        let stats = inner.preview.ingest(jpeg, cropped.as_deref());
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
                let (jpeg, tracking) = {
                    let inner = self.inner.lock();
                    (inner.preview.latest(), inner.tracking)
                };
                if jpeg.is_empty() {
                    return Err("Нет кадра потока".into());
                }
                let jpeg = crop_jpeg(&jpeg, tracking)?;
                self.inner.lock().status.message = format!("Съёмка кадра {} из {count}…", i + 1);
                let _ = app.emit("status", self.status());
                let dest = save_preview_jpeg(&jpeg, &dir, &format, i + 1)?;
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

fn save_preview_jpeg(jpeg: &[u8], dir: &Path, format: &str, index: u32) -> Result<PathBuf, String> {
    let stamp = Local::now().format("%H%M%S");
    let jpeg_path = dir.join(format!("astrocan_{stamp}_{index:03}.jpg"));
    fs::write(&jpeg_path, jpeg).map_err(|e| e.to_string())?;
    match format {
        "tiff" => {
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
            let img = image::load_from_memory(jpeg).map_err(|e| e.to_string())?;
            img.save(&dest).map_err(|e| e.to_string())?;
            let _ = fs::remove_file(&jpeg_path);
            Ok(dest)
        }
        "fits" => {
            // Preview frames are already JPEG, so keep a FITS-friendly TIFF copy.
            let dest = dir.join(format!("astrocan_{stamp}_{index:03}.tiff"));
            let img = image::load_from_memory(jpeg).map_err(|e| e.to_string())?;
            img.save(&dest).map_err(|e| e.to_string())?;
            let _ = fs::remove_file(&jpeg_path);
            Ok(dest)
        }
        _ => Ok(jpeg_path),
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
