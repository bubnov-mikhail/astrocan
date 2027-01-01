use crate::tools::{gphoto2_bin, run_capture};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use regex::Regex;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct DetectedCamera {
    pub model: String,
    pub port: String,
}

pub struct ShellSession {
    writer: Box<dyn Write + Send>,
    rx: Receiver<Vec<u8>>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    pub workdir: PathBuf,
    prompt_re: Regex,
}

impl ShellSession {
    pub fn open() -> Result<Self, String> {
        let bin = gphoto2_bin()?;
        let workdir = std::env::temp_dir().join("astrocan-gphoto");
        fs::create_dir_all(&workdir).map_err(|e| e.to_string())?;

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 40,
                cols: 140,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("PTY: {e}"))?;

        let mut cmd = CommandBuilder::new(bin);
        cmd.arg("--force-overwrite");
        cmd.arg("--shell");
        cmd.cwd(&workdir);
        cmd.env("LANG", "C");
        cmd.env("LC_ALL", "C");

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Не удалось запустить gphoto2 --shell: {e}"))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("PTY reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("PTY writer: {e}"))?;

        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });

        let mut session = Self {
            writer,
            rx,
            child,
            workdir,
            prompt_re: Regex::new(r"gphoto2:\s*\{.*\}\s*/>\s*$").unwrap(),
        };
        session.read_until_prompt(Duration::from_secs(8))?;
        let lcd = format!("lcd \"{}\"", session.workdir.display());
        let _ = session.command(&lcd, Duration::from_secs(3));
        clear_preview_files(&session.workdir);
        Ok(session)
    }

    pub fn command(&mut self, cmd: &str, timeout: Duration) -> Result<String, String> {
        write!(self.writer, "{cmd}\r").map_err(|e| e.to_string())?;
        self.writer.flush().map_err(|e| e.to_string())?;
        let output = match self.read_until_prompt(timeout) {
            Ok(output) => output,
            Err(err) => {
                self.recover_prompt();
                return Err(err);
            }
        };
        if output.to_lowercase().contains("error")
            && (output.contains("***") || output.to_lowercase().contains("error:"))
        {
            return Err(clean_output(&output));
        }
        Ok(clean_output(&output))
    }

    fn read_until_prompt(&mut self, timeout: Duration) -> Result<String, String> {
        let start = Instant::now();
        let mut collected = Vec::new();
        let mut answered_overwrite = false;
        loop {
            if start.elapsed() > timeout {
                return Err(format!(
                    "Таймаут gphoto2. Ответ: {}",
                    String::from_utf8_lossy(&collected)
                ));
            }
            match self.rx.recv_timeout(Duration::from_millis(80)) {
                Ok(chunk) => collected.extend_from_slice(&chunk),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err("Сессия gphoto2 закрылась".into());
                }
            }
            let text = String::from_utf8_lossy(&collected);
            if !answered_overwrite && is_overwrite_prompt(&text) {
                write!(self.writer, "y\r").map_err(|e| e.to_string())?;
                self.writer.flush().map_err(|e| e.to_string())?;
                answered_overwrite = true;
            }
            if self.prompt_re.is_match(text.trim_end()) {
                return Ok(text.to_string());
            }
        }
    }

    fn recover_prompt(&mut self) {
        let _ = write!(self.writer, "n\r");
        let _ = self.writer.flush();
        let _ = self.read_until_prompt(Duration::from_secs(2));
    }
}

impl Drop for ShellSession {
    fn drop(&mut self) {
        let _ = write!(self.writer, "quit\r");
        let _ = self.writer.flush();
        thread::sleep(Duration::from_millis(150));
        let _ = self.child.kill();
    }
}

pub fn detect_camera() -> Result<Option<DetectedCamera>, String> {
    let bin = gphoto2_bin()?;
    let output = run_capture(&bin, &["--auto-detect"])?;
    for line in output.lines().skip(2) {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some((model, port)) = split_detect_line(line) {
            return Ok(Some(DetectedCamera { model, port }));
        }
    }
    Ok(None)
}

fn split_detect_line(line: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = line.split("usb:").collect();
    if parts.len() == 2 {
        return Some((parts[0].trim().to_string(), format!("usb:{}", parts[1].trim())));
    }
    let mut bits = line.rsplitn(2, char::is_whitespace);
    let port = bits.next()?.trim().to_string();
    let model = bits.next()?.trim().to_string();
    if model.is_empty() {
        None
    } else {
        Some((model, port))
    }
}

pub fn parse_choices(config_text: &str) -> (String, Vec<String>) {
    let mut current = String::new();
    let mut choices = Vec::new();
    for line in config_text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("Current:") {
            current = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("Choice:") {
            let value = rest
                .trim()
                .split_once(' ')
                .map(|(_, v)| v.trim().to_string())
                .unwrap_or_else(|| rest.trim().to_string());
            if !value.is_empty() {
                choices.push(value);
            }
        }
    }
    (current, choices)
}

pub fn parse_current(config_text: &str) -> String {
    parse_choices(config_text).0
}

pub fn find_config_name(list_text: &str, candidates: &[&str]) -> Option<String> {
    let lower_lines: Vec<(String, String)> = list_text
        .lines()
        .map(|l| {
            let t = l.trim().trim_start_matches('/').to_string();
            (t.to_lowercase(), t)
        })
        .collect();
    for candidate in candidates {
        let needle = candidate.to_lowercase();
        if let Some((_, original)) = lower_lines.iter().find(|(low, _)| {
            low == &needle || low.ends_with(&format!("/{needle}")) || low.ends_with(&needle)
        }) {
            return Some(original.clone());
        }
    }
    None
}

pub fn clear_preview_files(dir: &Path) {
    let _ = fs::remove_file(dir.join("capture_preview.jpg"));
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name.to_string_lossy().starts_with("tmpfile") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

pub fn usb_link_info(model: &str) -> (Option<String>, Option<String>) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = model;
        return (None, None);
    }
    #[cfg(target_os = "macos")]
    {
    let output = std::process::Command::new("system_profiler")
        .args(["SPUSBDataType"])
        .output();
    let Ok(output) = output else {
        return (None, None);
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let model_l = model.to_lowercase();
    let mut in_device = false;
    let mut speed = None;
    let mut manufacturer = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.ends_with(':') && !trimmed.contains("Speed") {
            in_device = trimmed.to_lowercase().contains(&model_l)
                || model_l.contains(&trimmed.trim_end_matches(':').to_lowercase());
        }
        if in_device {
            if let Some(rest) = trimmed.strip_prefix("Speed:") {
                speed = Some(rest.trim().to_string());
            }
            if let Some(rest) = trimmed.strip_prefix("Manufacturer:") {
                manufacturer = Some(rest.trim().to_string());
            }
            if speed.is_some() {
                break;
            }
        }
    }
    (speed, manufacturer)
    }
}

fn is_overwrite_prompt(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("overwrite?") && lower.contains("[y|n]")
}

fn clean_output(text: &str) -> String {
    text.lines()
        .filter(|line| {
            let t = line.trim();
            !t.is_empty() && !t.starts_with("gphoto2:") && t != ">"
        })
        .collect::<Vec<_>>()
        .join("\n")
}
