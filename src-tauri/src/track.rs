use image::{DynamicImage, ImageBuffer, Rgb, RgbImage};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrackingCrop {
    pub active: bool,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub frame_w: f32,
    pub frame_h: f32,
    #[serde(default)]
    pub vx: f32,
    #[serde(default)]
    pub vy: f32,
}

impl TrackingCrop {
    pub fn is_active(self) -> bool {
        self.active && self.w >= 2.0 && self.h >= 2.0 && self.frame_w >= 2.0 && self.frame_h >= 2.0
    }

    /// Shift the crop along the measured velocity. `dt` is seconds after the last live sample.
    pub fn predict(self, dt: f32) -> Self {
        if !self.is_active() || dt <= 0.0 {
            return self;
        }
        let dt = dt.min(6.0);
        let max_x = (self.frame_w - self.w).max(0.0);
        let max_y = (self.frame_h - self.h).max(0.0);
        let mut x = self.x + self.vx * dt;
        let mut y = self.y + self.vy * dt;
        if self.x >= 0.0 && self.x <= max_x {
            x = x.clamp(0.0, max_x);
        }
        if self.y >= 0.0 && self.y <= max_y {
            y = y.clamp(0.0, max_y);
        }
        Self { x, y, ..self }
    }
}

pub fn shutter_seconds(value: &str) -> f32 {
    let text = value.trim().trim_end_matches(['s', 'S', '"', ' ']);
    if text.is_empty() || text.eq_ignore_ascii_case("bulb") {
        return 0.0;
    }
    if let Some((num, den)) = text.split_once('/') {
        let num = num.trim().parse::<f32>().unwrap_or(0.0);
        let den = den.trim().parse::<f32>().unwrap_or(0.0);
        if den.abs() > f32::EPSILON {
            return (num / den).max(0.0);
        }
        return 0.0;
    }
    text.parse::<f32>().unwrap_or(0.0).max(0.0)
}

pub fn crop_image(img: &DynamicImage, crop: TrackingCrop) -> Result<DynamicImage, String> {
    if !crop.is_active() {
        return Ok(img.clone());
    }
    if matches!(
        img,
        DynamicImage::ImageRgb16(_)
            | DynamicImage::ImageRgba16(_)
            | DynamicImage::ImageLuma16(_)
            | DynamicImage::ImageLumaA16(_)
    ) {
        return crop_rgb16(img, crop);
    }
    crop_rgb8(img, crop)
}

fn crop_rect(sw: u32, sh: u32, crop: TrackingCrop) -> (i32, i32, u32, u32) {
    let scale_x = sw as f32 / crop.frame_w;
    let scale_y = sh as f32 / crop.frame_h;
    let x = crop.x * scale_x;
    let y = crop.y * scale_y;
    let w = even((crop.w * scale_x).round().max(2.0) as u32);
    let h = even((crop.h * scale_y).round().max(2.0) as u32);
    (x.floor() as i32, y.floor() as i32, w, h)
}

fn crop_rgb8(img: &DynamicImage, crop: TrackingCrop) -> Result<DynamicImage, String> {
    let src = img.to_rgb8();
    let (sw, sh) = src.dimensions();
    let (src_x0, src_y0, w, h) = crop_rect(sw, sh, crop);
    let mut out = RgbImage::from_pixel(w, h, Rgb([0, 0, 0]));
    for dy in 0..h {
        for dx in 0..w {
            let sx = src_x0 + dx as i32;
            let sy = src_y0 + dy as i32;
            if sx >= 0 && sy >= 0 && (sx as u32) < sw && (sy as u32) < sh {
                out.put_pixel(dx, dy, *src.get_pixel(sx as u32, sy as u32));
            }
        }
    }
    Ok(DynamicImage::ImageRgb8(out))
}

fn crop_rgb16(img: &DynamicImage, crop: TrackingCrop) -> Result<DynamicImage, String> {
    let src = img.to_rgb16();
    let (sw, sh) = src.dimensions();
    let (src_x0, src_y0, w, h) = crop_rect(sw, sh, crop);
    let mut out = ImageBuffer::<Rgb<u16>, Vec<u16>>::from_pixel(w, h, Rgb([0, 0, 0]));
    for dy in 0..h {
        for dx in 0..w {
            let sx = src_x0 + dx as i32;
            let sy = src_y0 + dy as i32;
            if sx >= 0 && sy >= 0 && (sx as u32) < sw && (sy as u32) < sh {
                out.put_pixel(dx, dy, *src.get_pixel(sx as u32, sy as u32));
            }
        }
    }
    Ok(DynamicImage::ImageRgb16(out))
}

fn even(value: u32) -> u32 {
    (value.max(2) + 1) & !1
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    #[test]
    fn crop_scales_preview_box_onto_full_still() {
        let mut img = RgbImage::from_pixel(400, 200, Rgb([0, 0, 0]));
        for y in 40..80 {
            for x in 80..160 {
                img.put_pixel(x, y, Rgb([255, 0, 0]));
            }
        }
        let crop = TrackingCrop {
            active: true,
            x: 20.0,
            y: 10.0,
            w: 20.0,
            h: 20.0,
            frame_w: 100.0,
            frame_h: 50.0,
            vx: 0.0,
            vy: 0.0,
        };
        let cropped = crop_image(&DynamicImage::ImageRgb8(img), crop).unwrap();
        assert_eq!(cropped.width(), 80);
        assert_eq!(cropped.height(), 80);
        assert_eq!(cropped.to_rgb8().get_pixel(0, 0).0, [255, 0, 0]);
        assert_eq!(cropped.to_rgb8().get_pixel(79, 39).0, [255, 0, 0]);
    }

    #[test]
    fn predict_follows_uniform_motion_and_stays_in_frame() {
        let crop = TrackingCrop {
            active: true,
            x: 10.0,
            y: 8.0,
            w: 20.0,
            h: 16.0,
            frame_w: 100.0,
            frame_h: 50.0,
            vx: 12.0,
            vy: -4.0,
        };
        let moved = crop.predict(1.5);
        assert!((moved.x - 28.0).abs() < 0.01);
        assert!((moved.y - 2.0).abs() < 0.01);
        let edge = crop.predict(20.0);
        assert!((edge.x - 80.0).abs() < 0.01);
        assert!((edge.y - 0.0).abs() < 0.01);
    }

    #[test]
    fn shutter_seconds_reads_fractions_and_whole_seconds() {
        assert!((shutter_seconds("1/125") - 0.008).abs() < 0.0001);
        assert!((shutter_seconds("2") - 2.0).abs() < 0.0001);
        assert_eq!(shutter_seconds("Bulb"), 0.0);
    }
}
