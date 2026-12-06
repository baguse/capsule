use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{Manager, RunEvent, State};

struct EngineProcessState(Mutex<Option<Child>>);

#[tauri::command]
fn get_default_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("capsule-data");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn discover_local_engine(data_dir: String) -> Result<Option<serde_json::Value>, String> {
    let path = PathBuf::from(data_dir).join("engine.json");
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let parsed: serde_json::Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    Ok(Some(parsed))
}

#[tauri::command]
fn start_local_engine(
    cli_entry: String,
    data_dir: String,
    state: State<'_, EngineProcessState>,
) -> Result<String, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok("already_running".to_string());
    }

    let child = Command::new("node")
        .arg(cli_entry)
        .arg("--data-dir")
        .arg(data_dir)
        .arg("daemon")
        .arg("start")
        .spawn()
        .map_err(|e| format!("Failed to spawn local Capsule engine: {e}"))?;

    *guard = Some(child);
    Ok("started".to_string())
}

#[tauri::command]
fn stop_local_engine(state: State<'_, EngineProcessState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(EngineProcessState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            get_default_data_dir,
            discover_local_engine,
            start_local_engine,
            stop_local_engine
        ])
        .build(tauri::generate_context!())
        .expect("error while building Capsule desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<EngineProcessState>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        }
    });
}
