mod camera;
mod fits;
mod gphoto;
mod ptp;
mod settings;
mod stream;
mod tools;
mod track;
mod uvc;
mod video;

use camera::{CameraChoices, CameraHub, CameraStatus};
use settings::{CameraParams, Settings};
use track::TrackingCrop;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use video::CodecOption;

struct AppState {
    hub: Arc<CameraHub>,
}

#[tauri::command]
fn get_settings(state: tauri::State<AppState>) -> Settings {
    state.hub.settings()
}

#[tauri::command]
fn save_settings(state: tauri::State<AppState>, settings: Settings) -> Result<Settings, String> {
    state.hub.update_settings(settings)
}

#[tauri::command]
fn get_status(state: tauri::State<AppState>) -> CameraStatus {
    state.hub.status()
}

#[tauri::command]
fn get_choices(state: tauri::State<AppState>) -> CameraChoices {
    state.hub.choices()
}

#[tauri::command]
fn get_codecs(state: tauri::State<AppState>) -> Vec<CodecOption> {
    state.hub.codecs()
}

#[tauri::command]
fn apply_params(
    state: tauri::State<AppState>,
    target: String,
    params: CameraParams,
) -> Result<String, String> {
    state.hub.apply_params(&target, params)
}

#[tauri::command]
fn set_live_view(
    app: AppHandle,
    state: tauri::State<AppState>,
    enabled: bool,
) -> Result<String, String> {
    state.hub.set_live_view(enabled, app)
}

#[tauri::command]
async fn capture_still(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    burst: bool,
) -> Result<String, String> {
    let hub = state.hub.clone();
    if burst {
        hub.prepare_burst();
    }
    tauri::async_runtime::spawn_blocking(move || hub.capture_still(burst, app))
        .await
        .map_err(|e| format!("Съёмка прервана: {e}"))?
}

#[tauri::command]
fn stop_burst(state: tauri::State<AppState>) -> Result<String, String> {
    state.hub.stop_burst()
}

#[tauri::command]
fn start_live_capture(app: AppHandle, state: tauri::State<AppState>) -> Result<String, String> {
    state.hub.start_live_capture(app)
}

#[tauri::command]
fn stop_live_capture(state: tauri::State<AppState>) -> Result<String, String> {
    state.hub.stop_live_capture()
}

#[tauri::command]
fn latest_live_frame(state: tauri::State<AppState>) -> tauri::ipc::Response {
    tauri::ipc::Response::new(state.hub.latest_frame())
}

#[tauri::command]
fn set_preview_source(state: tauri::State<AppState>, source: String) -> Result<String, String> {
    state.hub.set_preview_source(&source)
}

#[tauri::command]
fn push_preview_frame(
    app: AppHandle,
    state: tauri::State<AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => data.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Кадр потока должен прийти бинарным буфером".into());
        }
    };
    state.hub.push_preview_frame(bytes, app)
}

#[tauri::command]
fn set_tracking_crop(state: tauri::State<AppState>, crop: TrackingCrop) -> Result<(), String> {
    state.hub.set_tracking_crop(crop);
    Ok(())
}

#[tauri::command]
fn default_save_root() -> String {
    settings::default_save_root().to_string_lossy().to_string()
}

#[tauri::command]
fn list_video_sources(state: tauri::State<AppState>) -> Vec<uvc::VideoSource> {
    state.hub.list_video_sources()
}

#[tauri::command]
fn select_video_source(
    state: tauri::State<AppState>,
    id: Option<String>,
) -> Result<String, String> {
    state.hub.select_video_source(id)
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let hub = Arc::new(CameraHub::new());
    let hub_setup = hub.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { hub: hub.clone() })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_status,
            get_choices,
            get_codecs,
            apply_params,
            set_live_view,
            capture_still,
            stop_burst,
            start_live_capture,
            stop_live_capture,
            latest_live_frame,
            set_preview_source,
            push_preview_frame,
            set_tracking_crop,
            default_save_root,
            list_video_sources,
            select_video_source
        ])
        .setup(move |app| {
            hub_setup.start_background(app.handle().clone());

            let show = MenuItem::with_id(app, "show", "Открыть Astrocan", true, None::<&str>)?;
            let night = MenuItem::with_id(app, "night", "Ночной режим", true, None::<&str>)?;
            let day = MenuItem::with_id(app, "day", "Дневной режим", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &night, &day, &quit])?;

            let icon = app
                .default_window_icon()
                .cloned()
                .ok_or("Не удалось загрузить иконку приложения")?;

            TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .tooltip("Astrocan")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "night" => {
                        let _ = app.emit("theme", "night");
                        show_main(app);
                    }
                    "day" => {
                        let _ = app.emit("theme", "day");
                        show_main(app);
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Astrocan")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    state.hub.shutdown();
                }
            }
        });
}
