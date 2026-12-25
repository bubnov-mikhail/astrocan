use crate::tools::ffmpeg_bin;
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

pub enum Recorder {
    Ffmpeg {
        child: Child,
        stdin: ChildStdin,
        path: PathBuf,
    },
    TiffSeq {
        dir: PathBuf,
        index: u32,
    },
}

impl Recorder {
    pub fn start_compressed(path: &Path, codec: &str, fps: f32) -> Result<Self, String> {
        let ffmpeg = ffmpeg_bin()?;
        let mut cmd = Command::new(ffmpeg);
        cmd.args([
            "-y",
            "-f",
            "mjpeg",
            "-r",
            &format!("{:.2}", fps.max(1.0)),
            "-i",
            "-",
            "-an",
            "-c:v",
            codec,
        ]);
        if codec.contains("videotoolbox") || codec.starts_with("libx26") {
            cmd.args(["-pix_fmt", "yuv420p"]);
        }
        if codec.contains("prores") {
            cmd.args(["-profile:v", "3"]);
        }
        cmd.arg(path)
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
        Ok(Self::Ffmpeg {
            child,
            stdin,
            path: path.to_path_buf(),
        })
    }

    pub fn start_uncompressed_avi(path: &Path, fps: f32) -> Result<Self, String> {
        let ffmpeg = ffmpeg_bin()?;
        let mut child = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "mjpeg",
                "-r",
                &format!("{:.2}", fps.max(1.0)),
                "-i",
                "-",
                "-an",
                "-c:v",
                "rawvideo",
                "-pix_fmt",
                "bgr24",
            ])
            .arg(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Не удалось запустить ffmpeg: {e}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "ffmpeg stdin недоступен".to_string())?;
        Ok(Self::Ffmpeg {
            child,
            stdin,
            path: path.to_path_buf(),
        })
    }

    pub fn start_tiff_sequence(dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        Ok(Self::TiffSeq {
            dir: dir.to_path_buf(),
            index: 1,
        })
    }

    pub fn write_jpeg(&mut self, jpeg: &[u8]) -> Result<(), String> {
        match self {
            Self::Ffmpeg { stdin, .. } => stdin.write_all(jpeg).map_err(|e| e.to_string()),
            Self::TiffSeq { dir, index } => {
                let img = image::load_from_memory(jpeg).map_err(|e| e.to_string())?;
                let path = dir.join(format!("frame_{index:05}.tiff"));
                img.save(&path).map_err(|e| e.to_string())?;
                *index += 1;
                Ok(())
            }
        }
    }

    pub fn finish(self) -> Result<PathBuf, String> {
        match self {
            Self::Ffmpeg {
                mut child,
                stdin,
                path,
            } => {
                drop(stdin);
                let status = child.wait().map_err(|e| e.to_string())?;
                if status.success() {
                    Ok(path)
                } else {
                    Err("ffmpeg завершился с ошибкой".into())
                }
            }
            Self::TiffSeq { dir, .. } => Ok(dir),
        }
    }
}
