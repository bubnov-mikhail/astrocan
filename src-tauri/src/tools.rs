use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

fn binary_name(name: &str) -> String {
    if cfg!(windows) && !name.ends_with(".exe") {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn extra_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/opt/local/bin"),
        PathBuf::from("/usr/bin"),
        PathBuf::from("/bin"),
    ];
    if cfg!(windows) {
        for dir in [
            r"C:\msys64\ucrt64\bin",
            r"C:\msys64\mingw64\bin",
            r"C:\msys64\clang64\bin",
            r"C:\ffmpeg\bin",
            r"C:\Program Files\ffmpeg\bin",
            r"C:\Program Files\gphoto2",
        ] {
            dirs.push(PathBuf::from(dir));
        }
        if let Ok(local) = env::var("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Microsoft").join("WinGet").join("Links"));
        }
    }
    dirs
}

pub fn find_bin(name: &str) -> Option<PathBuf> {
    let file_name = binary_name(name);
    let mut candidates = Vec::new();
    if let Ok(path) = env::var("PATH") {
        for dir in env::split_paths(&path) {
            candidates.push(dir.join(&file_name));
        }
    }
    for dir in extra_bin_dirs() {
        candidates.push(dir.join(&file_name));
    }
    candidates.into_iter().find(|p| p.is_file())
}

pub fn install_hint(package: &str) -> String {
    if cfg!(target_os = "macos") {
        format!("Установите: brew install {package}")
    } else if cfg!(windows) {
        format!(
            "Установите через MSYS2 UCRT64: pacman -S mingw-w64-ucrt-x86_64-{package} и добавьте C:\\msys64\\ucrt64\\bin в PATH"
        )
    } else {
        let linux_package = match package {
            "libraw" => "libraw-bin",
            other => other,
        };
        format!("Установите: sudo apt install {linux_package}")
    }
}

pub fn gphoto2_bin() -> Result<PathBuf, String> {
    find_bin("gphoto2").ok_or_else(|| format!("gphoto2 не найден. {}", install_hint("gphoto2")))
}

pub fn ffmpeg_bin() -> Result<PathBuf, String> {
    find_bin("ffmpeg").ok_or_else(|| format!("ffmpeg не найден. {}", install_hint("ffmpeg")))
}

pub fn dcraw_bin() -> Option<PathBuf> {
    find_bin("dcraw_emu").or_else(|| find_bin("dcraw"))
}

pub fn libraw_missing_message() -> String {
    format!("Для FITS/TIFF нужен LibRaw. {}", install_hint("libraw"))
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
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("killall").args(["-9", name]).output();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("pkill").args(["-9", "-x", name]).output();
    }
    #[cfg(windows)]
    {
        let image = binary_name(name);
        let _ = Command::new("taskkill").args(["/F", "/IM", &image]).output();
    }
}

pub fn process_running(name: &str) -> bool {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        Command::new("pgrep")
            .args(["-x", name])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    #[cfg(windows)]
    {
        let image = binary_name(name);
        Command::new("tasklist")
            .args(["/FI", &format!("IMAGENAME eq {image}")])
            .output()
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .to_lowercase()
                    .contains(&image.to_lowercase())
            })
            .unwrap_or(false)
    }
}

pub fn open_url(url: &str) -> Result<(), String> {
    let status = {
        #[cfg(target_os = "macos")]
        {
            Command::new("open").arg(url).status()
        }
        #[cfg(target_os = "linux")]
        {
            Command::new("xdg-open").arg(url).status()
        }
        #[cfg(windows)]
        {
            Command::new("cmd").args(["/C", "start", "", url]).status()
        }
    }
    .map_err(|e| format!("Не удалось открыть страницу: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Не удалось открыть страницу".into())
    }
}
