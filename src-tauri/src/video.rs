use crate::tools::ffmpeg_bin;
use image::DynamicImage;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecOption {
    pub id: String,
    pub label: String,
    pub container: String,
}

pub fn available_codecs() -> Vec<CodecOption> {
    let Ok(ffmpeg) = ffmpeg_bin() else {
        return Vec::new();
    };
    let output = Command::new(ffmpeg).args(["-hide_banner", "-encoders"]).output();
    let text = output
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let catalog = [
        ("h264_videotoolbox", "H.264 (Apple VideoToolbox)", "mp4"),
        ("hevc_videotoolbox", "H.265 / HEVC (Apple VideoToolbox)", "mp4"),
        ("prores_videotoolbox", "Apple ProRes (VideoToolbox)", "mov"),
        ("libx264", "H.264 (x264)", "mp4"),
        ("libx265", "H.265 / HEVC (x265)", "mp4"),
        ("prores_ks", "Apple ProRes", "mov"),
        ("ffv1", "FFV1 без потерь", "mkv"),
        ("mjpeg", "Motion JPEG", "mov"),
        ("libvpx-vp9", "VP9", "webm"),
        ("libsvtav1", "AV1", "mp4"),
        ("mpeg4", "MPEG-4", "mp4"),
    ];

    catalog
        .into_iter()
        .filter(|(id, _, _)| encoder_listed(&text, id))
        .map(|(id, label, container)| CodecOption {
            id: id.into(),
            label: label.into(),
            container: container.into(),
        })
        .collect()
}

fn encoder_listed(text: &str, id: &str) -> bool {
    text.lines().any(|line| {
        let parts: Vec<&str> = line.split_whitespace().collect();
        parts.get(1) == Some(&id)
    })
}

pub(crate) enum FfmpegMode {
    Compressed { codec: String },
    UncompressedAvi,
}

pub enum Recorder {
    Pending {
        path: PathBuf,
        fps: f32,
        mode: FfmpegMode,
    },
    Ffmpeg {
        child: Child,
        stdin: ChildStdin,
        path: PathBuf,
        width: u32,
        height: u32,
    },
    TiffSeq {
        dir: PathBuf,
        index: u32,
    },
}

impl Recorder {
    pub fn start_compressed(path: &Path, codec: &str, fps: f32) -> Result<Self, String> {
        ffmpeg_bin()?;
        Ok(Self::Pending {
            path: path.to_path_buf(),
            fps: fps.max(1.0),
            mode: FfmpegMode::Compressed {
                codec: codec.to_string(),
            },
        })
    }

    pub fn start_uncompressed_avi(path: &Path, fps: f32) -> Result<Self, String> {
        ffmpeg_bin()?;
        Ok(Self::Pending {
            path: path.to_path_buf(),
            fps: fps.max(1.0),
            mode: FfmpegMode::UncompressedAvi,
        })
    }

    pub fn start_tiff_sequence(dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        Ok(Self::TiffSeq {
            dir: dir.to_path_buf(),
            index: 1,
        })
    }

    pub fn write_image(&mut self, image: &DynamicImage) -> Result<(), String> {
        match self {
            Self::TiffSeq { dir, index } => {
                let path = dir.join(format!("frame_{index:05}.tiff"));
                image.save(&path).map_err(|e| e.to_string())?;
                *index += 1;
                Ok(())
            }
            Self::Pending { .. } => {
                let (width, height, rgb) = even_rgb(image);
                self.start_ffmpeg(width, height)?;
                self.write_rgb(width, height, &rgb)
            }
            Self::Ffmpeg { .. } => {
                let (width, height, rgb) = even_rgb(image);
                self.write_rgb(width, height, &rgb)
            }
        }
    }

    fn start_ffmpeg(&mut self, width: u32, height: u32) -> Result<(), String> {
        let Self::Pending { path, fps, mode } = self else {
            return Ok(());
        };
        let path = path.clone();
        let fps = *fps;
        let mode = match mode {
            FfmpegMode::Compressed { codec } => FfmpegMode::Compressed {
                codec: codec.clone(),
            },
            FfmpegMode::UncompressedAvi => FfmpegMode::UncompressedAvi,
        };
        let ffmpeg = ffmpeg_bin()?;
        let size = format!("{width}x{height}");
        let rate = format!("{fps:.2}");
        let mut cmd = Command::new(ffmpeg);
        cmd.args([
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            &size,
            "-r",
            &rate,
            "-i",
            "-",
            "-an",
        ]);
        match &mode {
            FfmpegMode::Compressed { codec } => {
                cmd.args(["-c:v", codec]);
                if codec.contains("videotoolbox") || codec.starts_with("libx26") {
                    cmd.args(["-pix_fmt", "yuv420p"]);
                }
                if codec.contains("prores") {
                    cmd.args(["-profile:v", "3"]);
                }
            }
            FfmpegMode::UncompressedAvi => {
                cmd.args(["-c:v", "rawvideo", "-pix_fmt", "bgr24"]);
            }
        }
        cmd.arg(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Не удалось запустить ffmpeg: {e}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "ffmpeg stdin недоступен".to_string())?;
        *self = Self::Ffmpeg {
            child,
            stdin,
            path,
            width,
            height,
        };
        Ok(())
    }

    fn write_rgb(&mut self, width: u32, height: u32, rgb: &[u8]) -> Result<(), String> {
        let Self::Ffmpeg {
            stdin,
            width: expect_w,
            height: expect_h,
            ..
        } = self
        else {
            return Err("Запись ffmpeg ещё не запущена".into());
        };
        if width != *expect_w || height != *expect_h {
            return Err("Размер кадра записи изменился".into());
        }
        stdin.write_all(rgb).map_err(|e| e.to_string())
    }

    pub fn finish(self) -> Result<PathBuf, String> {
        match self {
            Self::Ffmpeg {
                mut child,
                stdin,
                path,
                ..
            } => {
                drop(stdin);
                let status = child.wait().map_err(|e| e.to_string())?;
                if status.success() {
                    Ok(path)
                } else {
                    Err("ffmpeg завершился с ошибкой".into())
                }
            }
            Self::Pending { .. } => Err("Нет кадров для записи".into()),
            Self::TiffSeq { dir, .. } => Ok(dir),
        }
    }
}

fn even_rgb(image: &DynamicImage) -> (u32, u32, Vec<u8>) {
    let rgb = image.to_rgb8();
    let (width, height) = rgb.dimensions();
    let even_w = width.max(2) & !1;
    let even_h = height.max(2) & !1;
    if even_w == width && even_h == height {
        return (width, height, rgb.into_raw());
    }
    let mut out = Vec::with_capacity((even_w * even_h * 3) as usize);
    for y in 0..even_h {
        for x in 0..even_w {
            let pixel = rgb.get_pixel(x.min(width - 1), y.min(height - 1)).0;
            out.extend_from_slice(&pixel);
        }
    }
    (even_w, even_h, out)
}
