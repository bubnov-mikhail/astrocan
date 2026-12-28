use crate::video::Recorder;
use image::{DynamicImage, RgbImage};
use std::time::{Duration, Instant};

const RAW_MAGIC: &[u8] = b"ACF1";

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
    pub latest_full: Vec<u8>,
    pub recorder: Option<Recorder>,
    last_frame_at: Option<Instant>,
    bytes_window: Vec<(Instant, usize)>,
}

impl Default for PreviewStream {
    fn default() -> Self {
        Self {
            source: PreviewSource::Camera,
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

    pub fn ingest(&mut self, frame: Vec<u8>, record: Option<&DynamicImage>) -> FrameStats {
        let now = Instant::now();
        let mut fps = 0.0;
        if let Some(prev) = self.last_frame_at {
            let dt = now.duration_since(prev).as_secs_f64();
            if dt > 0.0 {
                fps = 1.0 / dt;
            }
        }
        self.last_frame_at = Some(now);
        self.bytes_window.push((now, frame.len()));
        self.bytes_window
            .retain(|(stamp, _)| now.duration_since(*stamp) < Duration::from_secs(2));
        let total: usize = self.bytes_window.iter().map(|(_, bytes)| *bytes).sum();
        if let (Some(recorder), Some(image)) = (self.recorder.as_mut(), record) {
            let _ = recorder.write_image(image);
        }
        self.latest_full = frame;
        FrameStats {
            fps,
            bandwidth_kbps: (total as f64 * 8.0) / 2000.0,
        }
    }

    pub fn latest(&self) -> Vec<u8> {
        self.latest_full.clone()
    }

    pub fn latest_full(&self) -> Vec<u8> {
        self.latest_full.clone()
    }

    pub fn clear_frames(&mut self) {
        self.latest_full.clear();
        self.last_frame_at = None;
        self.bytes_window.clear();
    }
}

pub fn decode_frame(bytes: &[u8]) -> Result<DynamicImage, String> {
    if bytes.starts_with(RAW_MAGIC) {
        return decode_raw_frame(bytes);
    }
    image::load_from_memory(bytes).map_err(|e| e.to_string())
}

fn decode_raw_frame(bytes: &[u8]) -> Result<DynamicImage, String> {
    if bytes.len() < 12 {
        return Err("Повреждённый кадр потока".into());
    }
    let width = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
    let height = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
    if width == 0 || height == 0 {
        return Err("Пустой размер кадра".into());
    }
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .and_then(|count| count.checked_mul(4))
        .ok_or_else(|| "Слишком большой кадр потока".to_string())?;
    if bytes.len() < 12 + pixels {
        return Err("Обрезанный кадр потока".into());
    }
    let rgba = &bytes[12..12 + pixels];
    let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
    for px in rgba.chunks_exact(4) {
        rgb.extend_from_slice(&px[..3]);
    }
    let image = RgbImage::from_raw(width, height, rgb)
        .ok_or_else(|| "Не удалось собрать кадр потока".to_string())?;
    Ok(DynamicImage::ImageRgb8(image))
}

pub fn is_jpeg(bytes: &[u8]) -> bool {
    bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff
}

pub struct FrameStats {
    pub fps: f64,
    pub bandwidth_kbps: f64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_packet_roundtrip_keeps_pixels() {
        let mut packet = Vec::from(*b"ACF1");
        packet.extend_from_slice(&2u32.to_le_bytes());
        packet.extend_from_slice(&1u32.to_le_bytes());
        packet.extend_from_slice(&[10, 20, 30, 255, 40, 50, 60, 255]);
        let img = decode_frame(&packet).unwrap().to_rgb8();
        assert_eq!(img.dimensions(), (2, 1));
        assert_eq!(img.get_pixel(0, 0).0, [10, 20, 30]);
        assert_eq!(img.get_pixel(1, 0).0, [40, 50, 60]);
    }
}
