use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn find_bin(name: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(path) = env::var("PATH") {
        for dir in env::split_paths(&path) {
            candidates.push(dir.join(name));
        }
    }
    for dir in [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/opt/local/bin",
        "/usr/bin",
        "/bin",
    ] {
        candidates.push(Path::new(dir).join(name));
    }
    candidates.into_iter().find(|p| p.is_file())
}

pub fn gphoto2_bin() -> Result<PathBuf, String> {
    find_bin("gphoto2").ok_or_else(|| {
        "gphoto2 не найден. Установите его командой: brew install gphoto2".to_string()
    })
}

pub fn ffmpeg_bin() -> Result<PathBuf, String> {
    find_bin("ffmpeg")
        .ok_or_else(|| "ffmpeg не найден. Установите его командой: brew install ffmpeg".to_string())
}

pub fn dcraw_bin() -> Option<PathBuf> {
    find_bin("dcraw_emu").or_else(|| find_bin("dcraw"))
}

pub fn run_capture(bin: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new(bin)
        .args(args)
        .output()
        .map_err(|e| format!("Не удалось запустить {}: {e}", bin.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if output.status.success() {
        Ok(if stdout.trim().is_empty() {
            stderr
        } else {
            stdout
        })
    } else {
        Err(format!("{stdout}\n{stderr}").trim().to_string())
    }
}

pub fn kill_process(name: &str) {
    let _ = Command::new("killall").args(["-9", name]).output();
}

pub fn process_running(name: &str) -> bool {
    Command::new("pgrep")
        .args(["-x", name])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}
