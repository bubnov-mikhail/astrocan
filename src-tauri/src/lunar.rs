use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

pub struct LunarHost {
    inner: Mutex<Option<SolverProcess>>,
}

struct SolverProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Drop for SolverProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

impl LunarHost {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    pub fn solve(&self, request: Value) -> Result<Value, String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        if guard.is_none() {
            *guard = Some(spawn_solver()?);
        }
        let process = guard.as_mut().unwrap();
        let line = serde_json::to_string(&request).map_err(|e| e.to_string())?;
        if writeln!(process.stdin, "{line}").is_err() || process.stdin.flush().is_err() {
            *guard = None;
            return Err("Решатель Луны остановился".into());
        }
        let mut response = String::new();
        process
            .stdout
            .read_line(&mut response)
            .map_err(|e| e.to_string())?;
        if response.trim().is_empty() {
            *guard = None;
            return Err("Решатель Луны не ответил".into());
        }
        let value: Value = serde_json::from_str(&response).map_err(|e| e.to_string())?;
        if let Some(visible) = value.get("visible") {
            let _ = write_visible(visible);
        }
        Ok(value)
    }
}

fn write_visible(visible: &Value) -> Result<(), String> {
    let dir = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Astrocan");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("lunar_visible.json");
    let json = serde_json::to_string_pretty(visible).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

fn spawn_solver() -> Result<SolverProcess, String> {
    let mut command = if let Some(bundle) = bundle_resources() {
        bundled_command(&bundle)?
    } else {
        dev_command()?
    };
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить решатель Луны: {e}"))?;
    let stdin = child.stdin.take().ok_or("Нет stdin решателя")?;
    let stdout = child.stdout.take().ok_or("Нет stdout решателя")?;
    Ok(SolverProcess {
        child,
        stdin,
        stdout: BufReader::new(stdout),
    })
}

fn bundled_command(resources: &Path) -> Result<Command, String> {
    let binary = resources.join("lunar-runtime").join("lunar_solver");
    let data = resources.join("data");
    if !binary.is_file() {
        return Err("В приложении нет решателя Луны.".into());
    }
    if !data.join("de421.bsp").is_file() || !data.join("moon_nomenclature.csv").is_file() {
        return Err("В приложении нет каталога Луны.".into());
    }
    if !data.join("tetra3_default_database.npz").is_file() {
        return Err("В приложении нет каталога звёзд.".into());
    }
    let workdir = solver_workdir();
    let mut command = Command::new(&binary);
    command
        .current_dir(&workdir)
        .env("ASTROCAN_LUNAR_DATA", &data);
    Ok(command)
}

fn dev_command() -> Result<Command, String> {
    let root = find_dev_root().ok_or_else(|| {
        "Не найден каталог lunar_solver. Запустите Astrocan из каталога проекта.".to_string()
    })?;
    let python = find_python(&root).ok_or_else(|| {
        "Не найден Python с зависимостями lunar_solver. Создайте .venv в каталоге проекта.".to_string()
    })?;
    let data = root.join("data");
    let mut command = Command::new(&python);
    command
        .arg("-u")
        .arg("-m")
        .arg("lunar_solver")
        .current_dir(&root)
        .env("PYTHONPATH", &root)
        .env("ASTROCAN_LUNAR_DATA", &data);
    Ok(command)
}

fn solver_workdir() -> PathBuf {
    let dir = dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("Astrocan");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn bundle_resources() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let macos = exe.parent()?;
    if macos.file_name()?.to_str()? != "MacOS" {
        return None;
    }
    let contents = macos.parent()?;
    if contents.file_name()?.to_str()? != "Contents" {
        return None;
    }
    Some(contents.join("Resources"))
}

fn find_python(root: &Path) -> Option<PathBuf> {
    if let Ok(path) = std::env::var("ASTROCAN_PYTHON") {
        let path = PathBuf::from(path);
        if path.exists() {
            return Some(path);
        }
    }
    let venv = root.join(".venv/bin/python");
    if venv.exists() {
        return Some(venv);
    }
    for candidate in ["python3", "python"] {
        if Command::new(candidate)
            .arg("-c")
            .arg("import skyfield, cv2, numpy, scipy")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
        {
            return Some(PathBuf::from(candidate));
        }
    }
    None
}

fn find_dev_root() -> Option<PathBuf> {
    let mut starts = Vec::new();
    if let Ok(root) = std::env::var("ASTROCAN_ROOT") {
        starts.push(PathBuf::from(root));
    }
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            starts.push(dir.to_path_buf());
        }
    }
    for start in starts {
        let mut dir = start;
        for _ in 0..8 {
            if dir.join("lunar_solver/__main__.py").exists() {
                return Some(dir);
            }
            if !dir.pop() {
                break;
            }
        }
    }
    None
}
