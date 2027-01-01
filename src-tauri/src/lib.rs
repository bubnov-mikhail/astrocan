mod camera;
mod fits;
mod gphoto;
mod location;
mod lunar;
mod ptp;
mod settings;
mod stream;
mod tools;
mod track;
mod uvc;
mod video;

use camera::{CameraChoices, CameraHub, CameraStatus};
use lunar::LunarHost;
use settings::{CameraParams, Settings};
use track::TrackingCrop;
use std::sync::Arc;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

const BOOSTY_URL: &str =
    "https://boosty.to/mikhail_bubnov/posts/aa513f4d-c468-4aa2-8348-6c49d3603244";

struct ThemeChecks {
    day: CheckMenuItem<tauri::Wry>,
    night: CheckMenuItem<tauri::Wry>,
}
use video::CodecOption;

struct AppState {
    hub: Arc<CameraHub>,
    lunar: Arc<LunarHost>,
}

#[tauri::command]
fn get_settings(state: tauri::State<AppState>) -> Settings {
    state.hub.settings()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: tauri::State<AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    let saved = state.hub.update_settings(settings)?;
    sync_theme_checks(&app, &saved.theme);
    Ok(saved)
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

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    const ALLOWED: [&str; 5] = [
        "https://planetarynames.wr.usgs.gov/",
        "https://en.wikipedia.org/",
        "https://ru.wikipedia.org/",
        "https://quickmap.lroc.im-ldi.com/",
        "https://boosty.to/",
    ];
    if !ALLOWED.iter().any(|prefix| url.starts_with(prefix)) {
        return Err("Ссылка не из разрешённого каталога".into());
    }
    crate::tools::open_url(&url)
}

#[tauri::command]
async fn lunar_solve(
    state: tauri::State<'_, AppState>,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let lunar = state.lunar.clone();
    tauri::async_runtime::spawn_blocking(move || lunar.solve(request))
        .await
        .map_err(|e| format!("Привязка Луны прервана: {e}"))?
}

#[tauri::command]
async fn current_location(app: AppHandle) -> Result<location::LocationFix, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        if let Err(error) = location::begin(tx.clone()) {
            let _ = tx.send(Err(error));
        }
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(45))
            .map_err(|_| "Не дождались ответа служб геолокации".to_string())?
    })
    .await
    .map_err(|e| format!("Запрос координат прерван: {e}"))?
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn sync_theme_checks(app: &AppHandle, theme: &str) {
    if let Some(checks) = app.try_state::<ThemeChecks>() {
        let day = theme == "day";
        let _ = checks.day.set_checked(day);
        let _ = checks.night.set_checked(!day);
    }
}

fn apply_theme(app: &AppHandle, theme: &str) {
    if let Some(state) = app.try_state::<AppState>() {
        let mut settings = state.hub.settings();
        settings.theme = theme.to_string();
        let _ = state.hub.update_settings(settings);
    }
    sync_theme_checks(app, theme);
    let _ = app.emit("theme", theme);
}

fn open_boosty() {
    let _ = crate::tools::open_url(BOOSTY_URL);
}

fn build_app_menu(app: &AppHandle, theme: &str) -> tauri::Result<(Menu<tauri::Wry>, ThemeChecks)> {
    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|publisher| vec![publisher]),
        ..Default::default()
    };
    let day_checked = theme == "day";
    let day = CheckMenuItem::with_id(
        app,
        "view-day",
        "Дневная тема",
        true,
        day_checked,
        None::<&str>,
    )?;
    let night = CheckMenuItem::with_id(
        app,
        "view-night",
        "Ночная тема",
        true,
        !day_checked,
        None::<&str>,
    )?;
    let boosty = MenuItem::with_id(
        app,
        "boosty",
        "Отблагодарить на Boosty",
        true,
        None::<&str>,
    )?;

    let about = PredefinedMenuItem::about(app, None, Some(about_metadata))?;
    let quit = PredefinedMenuItem::quit(app, None)?;
    let app_sep_about = PredefinedMenuItem::separator(app)?;
    #[cfg(target_os = "macos")]
    let services = PredefinedMenuItem::services(app, None)?;
    #[cfg(target_os = "macos")]
    let app_sep_services = PredefinedMenuItem::separator(app)?;
    #[cfg(target_os = "macos")]
    let hide = PredefinedMenuItem::hide(app, None)?;
    #[cfg(target_os = "macos")]
    let hide_others = PredefinedMenuItem::hide_others(app, None)?;
    #[cfg(target_os = "macos")]
    let app_sep_hide = PredefinedMenuItem::separator(app)?;
    #[cfg(target_os = "macos")]
    let app_items: [&dyn tauri::menu::IsMenuItem<tauri::Wry>; 8] = [
        &about,
        &app_sep_about,
        &services,
        &app_sep_services,
        &hide,
        &hide_others,
        &app_sep_hide,
        &quit,
    ];
    #[cfg(not(target_os = "macos"))]
    let app_items: [&dyn tauri::menu::IsMenuItem<tauri::Wry>; 3] = [&about, &app_sep_about, &quit];

    let window_menu = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let help_menu = Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[&boosty])?;
    let menu = Menu::with_items(
        app,
        &[
            &Submenu::with_items(app, pkg_info.name.clone(), true, &app_items)?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[&PredefinedMenuItem::close_window(app, None)?],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    &PredefinedMenuItem::fullscreen(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &day,
                    &night,
                ],
            )?,
            &window_menu,
            &help_menu,
        ],
    )?;

    Ok((menu, ThemeChecks { day, night }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let hub = Arc::new(CameraHub::new());
    let hub_setup = hub.clone();
    let lunar = Arc::new(LunarHost::new());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            hub: hub.clone(),
            lunar,
        })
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
            select_video_source,
            lunar_solve,
            open_external_url,
            current_location
        ])
        .setup(move |app| {
            if let Ok(dir) = app.path().resource_dir() {
                lunar::set_resource_dir(dir);
            }
            hub_setup.start_background(app.handle().clone());

            let (app_menu, theme_checks) =
                build_app_menu(app.handle(), &hub_setup.settings().theme)?;
            app.manage(theme_checks);
            app.set_menu(app_menu)?;
            app.on_menu_event(|app, event| match event.id.as_ref() {
                "view-day" => apply_theme(app, "day"),
                "view-night" => apply_theme(app, "night"),
                "boosty" => open_boosty(),
                _ => {}
            });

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
                        apply_theme(app, "night");
                        show_main(app);
                    }
                    "day" => {
                        apply_theme(app, "day");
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
