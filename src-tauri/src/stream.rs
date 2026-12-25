use crate::video::Recorder;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use std::io::Cursor;
use std::time::{Duration, Instant};

const DISPLAY_MAX_WIDTH: u32 = 480;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PreviewSource {
    Camera,
    Debug,
}

impl PreviewSource {
    pub fn parse(value: &str) -> Self {
        if value == "debug" {
            Self::Debug
        } else {
            Self::Camera
        }
    }

    pub fn is_debug(self) -> bool {
        matches!(self, Self::Debug)
    }
}

pub struct PreviewStream {
    pub source: PreviewSource,
    pub latest_jpeg: Vec<u8>,
    pub latest_full: Vec<u8>,
    pub recorder: Option<Recorder>,
    last_frame_at: Option<Instant>,
    bytes_window: Vec<(Instant, usize)>,
}

impl Default for PreviewStream {
    fn default() -> Self {
        Self {
            source: PreviewSource::Camera,
            latest_jpeg: Vec::new(),
            latest_full: Vec::new(),
            recorder: None,
            last_frame_at: None,
            bytes_window: Vec::new(),
        }
    }
}

impl PreviewStream {
    pub fn set_source(&mut self, source: PreviewSource) {
        self.source = source;
    }

    pub fn ingest(&mut self, jpeg: Vec<u8>, record_jpeg: Option<&[u8]>) -> FrameStats {
        let now = Instant::now();
        let mut fps = 0.0;
        if let Some(prev) = self.last_frame_at {
            let dt = now.duration_since(prev).as_secs_f64();
            if dt > 0.0 {
                fps = 1.0 / dt;
            }
        }
        self.last_frame_at = Some(now);
        self.bytes_window.push((now, jpeg.len()));
        self.bytes_window
            .retain(|(stamp, _)| now.duration_since(*stamp) < Duration::from_secs(2));
        let total: usize = self.bytes_window.iter().map(|(_, bytes)| *bytes).sum();
        if let Some(recorder) = self.recorder.as_mut() {
            let payload = record_jpeg.unwrap_or(&jpeg);
            let _ = recorder.write_jpeg(payload);
        }
        self.latest_jpeg = downscale_preview_jpeg(&jpeg).unwrap_or_else(|| jpeg.clone());
        self.latest_full = jpeg;
        FrameStats {
            fps,
            bandwidth_kbps: (total as f64 * 8.0) / 2000.0,
        }
    }

    pub fn latest(&self) -> Vec<u8> {
        self.latest_jpeg.clone()
    }

    pub fn latest_full(&self) -> Vec<u8> {
        self.latest_full.clone()
    }

    pub fn clear_frames(&mut self) {
        self.latest_jpeg.clear();
        self.latest_full.clear();
        self.last_frame_at = None;
        self.bytes_window.clear();
    }
}

fn downscale_preview_jpeg(jpeg: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory(jpeg).ok()?;
    if img.width() <= DISPLAY_MAX_WIDTH {
        return Some(jpeg.to_vec());
    }
    let height = (img.height() * DISPLAY_MAX_WIDTH / img.width()).max(1);
    let resized = img.resize_exact(DISPLAY_MAX_WIDTH, height, FilterType::Triangle);
    let mut out = Cursor::new(Vec::new());
    let encoder = JpegEncoder::new_with_quality(&mut out, 78);
    resized.write_with_encoder(encoder).ok()?;
    Some(out.into_inner())
}

pub struct FrameStats {
    pub fps: f64,
    pub bandwidth_kbps: f64,
}
