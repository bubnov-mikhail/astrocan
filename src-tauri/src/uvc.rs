use crate::tools::ffmpeg_bin;
use parking_lot::Mutex;
use serde::Serialize;
use std::io::Read;
use std::process::{Child, Command, Stdio};
#[cfg(target_os = "linux")]
use std::fs;
#[cfg(target_os = "linux")]
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

static SOURCE_CACHE: Mutex<Option<(Instant, Vec<VideoSource>)>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSource {
    pub id: String,
    pub name: String,
    pub kind: String,
}

pub struct UvcCapture {
    child: Child,
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl UvcCapture {
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for UvcCapture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.child.kill();
    }
}

pub fn list_video_sources() -> Vec<VideoSource> {
    list_video_sources_cached(false)
}

pub fn refresh_video_sources() -> Vec<VideoSource> {
    list_video_sources_cached(true)
}

fn list_video_sources_cached(force: bool) -> Vec<VideoSource> {
    if !force {
        if let Some((at, cached)) = SOURCE_CACHE.lock().as_ref() {
            if at.elapsed() < Duration::from_secs(4) {
                return cached.clone();
            }
        }
    }
    let sources = list_video_sources_uncached();
    *SOURCE_CACHE.lock() = Some((Instant::now(), sources.clone()));
    sources
}

pub fn camera_available(id: &str) -> bool {
    refresh_video_sources().into_iter().any(|item| item.id == id)
}

fn list_video_sources_uncached() -> Vec<VideoSource> {
    #[cfg(target_os = "macos")]
    {
        list_macos_sources()
    }
    #[cfg(target_os = "linux")]
    {
        list_linux_sources()
    }
    #[cfg(windows)]
    {
        list_windows_sources()
    }
}

#[cfg(target_os = "macos")]
fn list_macos_sources() -> Vec<VideoSource> {
    let Ok(ffmpeg) = ffmpeg_bin() else {
        return Vec::new();
    };
    let output = Command::new(ffmpeg)
        .args(["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""])
        .output();
    let Ok(output) = output else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stderr);
    let mut sources = Vec::new();
    let mut in_video = false;
    for line in text.lines() {
        if line.contains("AVFoundation video devices") {
            in_video = true;
            continue;
        }
        if line.contains("AVFoundation audio devices") {
            break;
        }
        if !in_video {
            continue;
        }
        let Some(start) = line.find("] [") else {
            continue;
        };
        let rest = &line[start + 3..];
        let Some(end) = rest.find(']') else {
            continue;
        };
        let tail = rest[end + 1..].trim();
        let name = tail
            .split("[uid:")
            .next()
            .unwrap_or("")
            .trim()
            .to_string();
        if !looks_like_camera(&name) {
            continue;
        }
        let uid = tail
            .split("[uid:")
            .nth(1)
            .and_then(|part| part.split(']').next())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("");
        let id = if uid.is_empty() {
            format!("name:{name}")
        } else {
            uid.to_string()
        };
        sources.push(VideoSource {
            id,
            name: name.clone(),
            kind: camera_kind(&name),
        });
    }
    sources
}

#[cfg(target_os = "linux")]
fn list_linux_sources() -> Vec<VideoSource> {
    let mut sources = Vec::new();
    let Ok(entries) = fs::read_dir("/sys/class/video4linux") else {
        return sources;
    };
    for entry in entries.flatten() {
        let node = entry.file_name().to_string_lossy().to_string();
        if !node.starts_with("video") {
            continue;
        }
        if let Ok(index) = fs::read_to_string(entry.path().join("index")) {
            if index.trim() != "0" {
                continue;
            }
        }
        let label = fs::read_to_string(entry.path().join("name"))
            .unwrap_or_else(|_| node.clone())
            .trim()
            .to_string();
        if !looks_like_camera(&label) {
            continue;
        }
        let device = format!("/dev/{node}");
        if !Path::new(&device).exists() {
            continue;
        }
        sources.push(VideoSource {
            id: device,
            name: label.clone(),
            kind: camera_kind(&label),
        });
    }
    sources.sort_by(|a, b| a.id.cmp(&b.id));
    sources
}

#[cfg(windows)]
fn list_windows_sources() -> Vec<VideoSource> {
    let Ok(ffmpeg) = ffmpeg_bin() else {
        return Vec::new();
    };
    let output = Command::new(ffmpeg)
        .args(["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .output();
    let Ok(output) = output else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stderr);
    let mut sources = Vec::new();
    let mut in_video = false;
    let mut pending_name: Option<String> = None;
    for line in text.lines() {
        if line.contains("DirectShow video devices") {
            in_video = true;
            continue;
        }
        if line.contains("DirectShow audio devices") {
            break;
        }
        if !in_video {
            continue;
        }
        if let Some(name) = quoted_device_name(line) {
            pending_name = Some(name);
            continue;
        }
        let Some(name) = pending_name.take() else {
            continue;
        };
        if !looks_like_camera(&name) {
            continue;
        }
        let id = line
            .split("Alternative name")
            .nth(1)
            .and_then(|part| quoted_device_name(part))
            .unwrap_or_else(|| name.clone());
        sources.push(VideoSource {
            id,
            name: name.clone(),
            kind: camera_kind(&name),
        });
    }
    if let Some(name) = pending_name {
        if looks_like_camera(&name) {
            sources.push(VideoSource {
                id: name.clone(),
                name: name.clone(),
                kind: camera_kind(&name),
            });
        }
    }
    sources
}

#[cfg(windows)]
fn quoted_device_name(line: &str) -> Option<String> {
    let start = line.find('"')?;
    let rest = &line[start + 1..];
    let end = rest.find('"')?;
    let name = rest[..end].trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn looks_like_camera(name: &str) -> bool {
    let lower = name.to_lowercase();
    if name.trim().is_empty() {
        return false;
    }
    const SKIP: [&str; 8] = [
        "capture screen",
        "screen capture",
        "захват экрана",
        "display capture",
        "screen recording",
        "obs virtual",
        "virtual camera",
        "blackhole",
    ];
    !SKIP.iter().any(|needle| lower.contains(needle))
}

fn camera_kind(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.contains("macbook")
        || lower.contains("facetime")
        || lower.contains("built-in")
        || lower.contains("built in")
        || name.starts_with("Камера")
        || lower.contains("desk view")
        || name.contains("Обзора стола")
    {
        "builtin".into()
    } else {
        "camera".into()
    }
}

pub fn start_capture<F>(device_id: &str, on_frame: F) -> Result<UvcCapture, String>
where
    F: FnMut(Vec<u8>) + Send + 'static,
{
    let ffmpeg = ffmpeg_bin()?;
    if !camera_available(device_id) {
        return Err("Камера больше не доступна".into());
    }
    let attempts = [
        ("1280x720", "30"),
        ("1920x1080", "30"),
        ("1280x960", "30"),
        ("640x480", "30"),
        ("1280x720", "15"),
        ("1920x1080", "15"),
    ];
    let shared = Arc::new(Mutex::new(on_frame));
    let mut last_error = "Камера не открылась".to_string();
    for (size, fps) in attempts {
        match spawn_ffmpeg(&ffmpeg, device_id, size, fps) {
            Ok(mut child) => {
                let Some(stdout) = child.stdout.take() else {
                    let _ = child.kill();
                    continue;
                };
                let stderr = child.stderr.take();
                let stderr_text = Arc::new(Mutex::new(String::new()));
                if let Some(stderr) = stderr {
                    let sink = stderr_text.clone();
                    thread::spawn(move || drain_stderr(stderr, sink));
                }
                let (width, height) = parse_size(size);
                let stop = Arc::new(AtomicBool::new(false));
                let stop_flag = stop.clone();
                let callback = shared.clone();
                let (ready_tx, ready_rx) = std::sync::mpsc::channel();
                let worker = thread::spawn(move || {
                    read_frames(stdout, width, height, stop_flag, ready_tx, callback)
                });
                match ready_rx.recv_timeout(Duration::from_secs(4)) {
                    Ok(()) => {
                        return Ok(UvcCapture {
                            child,
                            stop,
                            worker: Some(worker),
                        });
                    }
                    Err(_) => {
                        stop.store(true, Ordering::SeqCst);
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = worker.join();
                        let detail = stderr_text.lock().trim().to_string();
                        last_error = if detail.is_empty() {
                            "Камера не отдала кадр. Разрешите Astrocan доступ к камере.".into()
                        } else {
                            format!("Камера не отдала кадр: {detail}")
                        };
                    }
                }
            }
            Err(err) => last_error = err,
        }
    }
    Err(last_error)
}

fn spawn_ffmpeg(ffmpeg: &std::path::Path, device_id: &str, size: &str, fps: &str) -> Result<Child, String> {
    let mut command = Command::new(ffmpeg);
    command.args(["-hide_banner", "-loglevel", "error"]);
    #[cfg(target_os = "macos")]
    {
        command.args(["-f", "avfoundation", "-framerate", fps, "-video_size", size]);
        // AVFoundation indices swap between enumerations. Open the camera by stable UID.
        if let Some(name) = device_id.strip_prefix("name:") {
            command.args(["-i", name]);
        } else {
            let selector = format!("uid:{device_id}");
            command.args(["-video_device_id", &selector, "-i", ""]);
        }
    }
    #[cfg(target_os = "linux")]
    {
        command.args([
            "-f",
            "v4l2",
            "-framerate",
            fps,
            "-video_size",
            size,
            "-i",
            device_id,
        ]);
    }
    #[cfg(windows)]
    {
        let input = format!("video={device_id}");
        command.args([
            "-f",
            "dshow",
            "-framerate",
            fps,
            "-video_size",
            size,
            "-i",
            &input,
        ]);
    }
    command
        .args(["-an", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Не удалось запустить захват камеры: {e}"))
}

fn parse_size(size: &str) -> (u32, u32) {
    let mut parts = size.split('x');
    let width = parts.next().and_then(|v| v.parse().ok()).unwrap_or(1280);
    let height = parts.next().and_then(|v| v.parse().ok()).unwrap_or(720);
    (width, height)
}

fn drain_stderr(mut stderr: impl Read, sink: Arc<Mutex<String>>) {
    let mut buf = Vec::new();
    let _ = stderr.read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    let trimmed = text
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_string();
    *sink.lock() = trimmed;
}

fn read_frames<R, F>(
    mut stdout: R,
    width: u32,
    height: u32,
    stop: Arc<AtomicBool>,
    ready: std::sync::mpsc::Sender<()>,
    on_frame: Arc<Mutex<F>>,
) where
    R: Read,
    F: FnMut(Vec<u8>),
{
    let frame_len = width as usize * height as usize * 3;
    let mut rgb = vec![0u8; frame_len];
    let mut seen = 0u32;
    let mut announced = false;
    while !stop.load(Ordering::SeqCst) {
        if stdout.read_exact(&mut rgb).is_err() {
            break;
        }
        seen += 1;
        if seen < 8 {
            continue;
        }
        if let Ok(jpeg) = encode_jpeg(&rgb, width, height) {
            if !announced {
                let _ = ready.send(());
                announced = true;
            }
            on_frame.lock()(jpeg);
        }
    }
}

pub fn encode_jpeg(rgb: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let image = image::RgbImage::from_raw(width, height, rgb.to_vec())
        .ok_or_else(|| "Не удалось собрать кадр камеры".to_string())?;
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 85);
    image::DynamicImage::ImageRgb8(image)
        .write_with_encoder(encoder)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn apply_exposure(jpeg: &[u8], exposure: &str, mono: bool) -> Result<Vec<u8>, String> {
    let gain = exposure_gain(exposure);
    if (gain - 1.0).abs() < 0.02 && !mono {
        return Ok(jpeg.to_vec());
    }
    let mut image = image::load_from_memory(jpeg).map_err(|e| e.to_string())?.to_rgb8();
    for pixel in image.pixels_mut() {
        let mut r = (pixel[0] as f32 * gain).round().clamp(0.0, 255.0) as u8;
        let mut g = (pixel[1] as f32 * gain).round().clamp(0.0, 255.0) as u8;
        let mut b = (pixel[2] as f32 * gain).round().clamp(0.0, 255.0) as u8;
        if mono {
            let y = ((r as u16 * 3 + g as u16 * 4 + b as u16) / 8) as u8;
            r = y;
            g = y;
            b = y;
        }
        *pixel = image::Rgb([r, g, b]);
    }
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 85);
    image::DynamicImage::ImageRgb8(image)
        .write_with_encoder(encoder)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn exposure_gain(exposure: &str) -> f32 {
    let seconds = crate::track::shutter_seconds(exposure);
    if seconds <= 0.0 {
        return 1.0;
    }
    (seconds / (1.0 / 30.0)).clamp(0.25, 4.0)
}

pub fn exposure_choices() -> Vec<String> {
    ["Auto", "1/125", "1/60", "1/30", "1/15", "1/8", "1/4", "1/2", "1"]
        .into_iter()
        .map(str::to_string)
        .collect()
}
