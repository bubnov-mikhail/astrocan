use crate::tools::{kill_process, process_running};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

#[derive(Clone, Default)]
pub struct PtpGuard {
    inner: Arc<PtpGuardInner>,
}

#[derive(Default)]
struct PtpGuardInner {
    running: AtomicBool,
    last_action: Mutex<String>,
}

impl PtpGuard {
    pub fn start(&self) {
        if !cfg!(target_os = "macos") {
            return;
        }
        if self.inner.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = self.inner.clone();
        thread::spawn(move || {
            while inner.running.load(Ordering::SeqCst) {
                let mut killed = Vec::new();
                for name in ["ptpcamerad", "PTPCamera"] {
                    if process_running(name) {
                        kill_process(name);
                        killed.push(name);
                    }
                }
                if !killed.is_empty() {
                    *inner.last_action.lock() =
                        format!("Остановлен {}", killed.join(", "));
                }
                thread::sleep(Duration::from_millis(700));
            }
        });
    }

    pub fn stop(&self) {
        self.inner.running.store(false, Ordering::SeqCst);
    }

    pub fn interfering(&self) -> bool {
        cfg!(target_os = "macos")
            && (process_running("ptpcamerad") || process_running("PTPCamera"))
    }

    pub fn last_action(&self) -> String {
        self.inner.last_action.lock().clone()
    }
}
