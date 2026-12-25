use crate::video::Recorder;
use std::time::{Duration, Instant};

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
    pub recorder: Option<Recorder>,
    last_frame_at: Option<Instant>,
    bytes_window: Vec<(Instant, usize)>,
}

impl Default for PreviewStream {
    fn default() -> Self {
        Self {
            source: PreviewSource::Camera,
            latest_jpeg: Vec::new(),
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
        self.latest_jpeg = jpeg;
        FrameStats {
            fps,
            bandwidth_kbps: (total as f64 * 8.0) / 2000.0,
        }
    }

    pub fn latest(&self) -> Vec<u8> {
        self.latest_jpeg.clone()
    }

    pub fn clear_frames(&mut self) {
        self.latest_jpeg.clear();
        self.last_frame_at = None;
        self.bytes_window.clear();
    }
}

pub struct FrameStats {
    pub fps: f64,
    pub bandwidth_kbps: f64,
}
