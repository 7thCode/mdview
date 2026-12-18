use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, State, Wry};

const MAX_RECENT: usize = 10;
const RECENT_PREFIX: &str = "recent:";

struct RecentFiles(Mutex<Vec<String>>);

/// OS から開くよう渡されたが、まだフロントが受け取っていないファイルパス。
/// フロントの準備前に届いても取りこぼさないよう、ここを正とし `open-file` イベントは通知だけにする。
struct PendingOpen(Mutex<Vec<String>>);

fn queue_open(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    app.state::<PendingOpen>().0.lock().unwrap().extend(paths);
    let _ = app.emit("open-file", ());
}

fn recent_store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("recent.json"))
}

fn load_recent(app: &AppHandle) -> Vec<String> {
    recent_store_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_recent(app: &AppHandle, files: &[String]) {
    let Some(path) = recent_store_path(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string(files) {
        let _ = fs::write(path, text);
    }
}

/// 最近使ったファイルの先頭に path を置く。既にあれば先頭へ移し、MAX_RECENT 件を超えた古いものは捨てる。
fn push_recent(files: &mut Vec<String>, path: String) {
    files.retain(|existing| existing != &path);
    files.insert(0, path);
    files.truncate(MAX_RECENT);
}

/// メニューに出す表示名。ファイル名を取り出せないパスはそのまま使う。
fn recent_label(path: &str) -> String {
    PathBuf::from(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

fn item(
    app: &AppHandle,
    id: &str,
    label: &str,
    accelerator: Option<&str>,
) -> tauri::Result<tauri::menu::MenuItem<Wry>> {
    let mut builder = MenuItemBuilder::with_id(id, label);
    if let Some(accelerator) = accelerator {
        builder = builder.accelerator(accelerator);
    }
    builder.build(app)
}

fn build_recent_menu(app: &AppHandle, files: &[String]) -> tauri::Result<Submenu<Wry>> {
    let mut menu = SubmenuBuilder::new(app, "Open Recent");
    if files.is_empty() {
        let empty = MenuItemBuilder::with_id("recent-empty", "(なし)")
            .enabled(false)
            .build(app)?;
        menu = menu.item(&empty);
    } else {
        for path in files {
            let label = recent_label(path);
            let entry = item(app, &format!("{RECENT_PREFIX}{path}"), &label, None)?;
            menu = menu.item(&entry);
        }
        menu = menu
            .separator()
            .item(&item(app, "clear-recent", "履歴を消去", None)?);
    }
    menu.build()
}

fn build_menu(app: &AppHandle, recent: &[String]) -> tauri::Result<Menu<Wry>> {
    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new", "New", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "open", "Open…", Some("CmdOrCtrl+O"))?)
        .item(&build_recent_menu(app, recent)?)
        .separator()
        .item(&item(app, "save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item(app, "save-as", "Save As…", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item(app, "print-margin", "印刷の余白…", None)?)
        .item(&item(app, "print", "Print…", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item(app, "undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item(app, "redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item(app, "find", "Find…", Some("CmdOrCtrl+F"))?)
        .item(&item(app, "replace", "Replace…", Some("CmdOrCtrl+Alt+F"))?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "toggle-mode", "編集/参照 モード切り替え", Some("CmdOrCtrl+E"))?)
        .build()?;

    let menu = Menu::new(app)?;

    #[cfg(target_os = "macos")]
    {
        let app_menu = SubmenuBuilder::new(app, "MDView")
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&item(app, "quit", "Quit MDView", Some("CmdOrCtrl+Q"))?)
            .build()?;
        menu.append(&app_menu)?;
    }

    menu.append(&file)?;
    menu.append(&edit)?;
    menu.append(&view)?;

    #[cfg(not(target_os = "macos"))]
    {
        // Windows/Linux には App メニューが無いため Quit は File 末尾に置く
        file.append(&PredefinedMenuItem::separator(app)?)?;
        file.append(&item(app, "quit", "Quit", Some("CmdOrCtrl+Q"))?)?;
    }

    Ok(menu)
}

fn refresh_menu(app: &AppHandle, recent: &[String]) -> tauri::Result<()> {
    app.set_menu(build_menu(app, recent)?)?;
    Ok(())
}

#[tauri::command]
fn read_file(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{path}: UTF-8 として読み込めません"))
}

#[tauri::command]
fn write_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| format!("{path}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// テストごとに専用の一時ディレクトリを作る(並列実行でぶつからないよう名前を分ける)
    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdview-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn path_string(path: PathBuf) -> String {
        path.to_string_lossy().into_owned()
    }

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn push_recent_adds_new_path_to_front() {
        let mut files = strings(&["/a.md", "/b.md"]);

        push_recent(&mut files, "/c.md".into());

        assert_eq!(files, strings(&["/c.md", "/a.md", "/b.md"]));
    }

    #[test]
    fn push_recent_moves_existing_path_to_front_without_duplicate() {
        let mut files = strings(&["/a.md", "/b.md", "/c.md"]);

        push_recent(&mut files, "/b.md".into());

        assert_eq!(files, strings(&["/b.md", "/a.md", "/c.md"]));
    }

    #[test]
    fn push_recent_keeps_only_newest_max_recent_entries() {
        let mut files: Vec<String> = (0..MAX_RECENT).map(|i| format!("/{i}.md")).collect();

        push_recent(&mut files, "/new.md".into());

        assert_eq!(files.len(), MAX_RECENT);
        assert_eq!(files[0], "/new.md");
        assert_eq!(files[1], "/0.md");
        assert!(!files.contains(&format!("/{}.md", MAX_RECENT - 1)));
    }

    #[test]
    fn recent_label_uses_file_name() {
        assert_eq!(recent_label("/notes/日記.md"), "日記.md");
        assert_eq!(recent_label("plain.md"), "plain.md");
    }

    #[test]
    fn recent_label_falls_back_to_path_without_file_name() {
        assert_eq!(recent_label("/"), "/");
        assert_eq!(recent_label(""), "");
    }

    #[test]
    fn write_then_read_round_trips_text_unchanged() {
        let dir = temp_dir("round-trip");
        let path = path_string(dir.join("a.md"));
        let text = "# 見出し\r\n本文\n";

        write_file(path.clone(), text.into()).unwrap();

        assert_eq!(read_file(path).unwrap(), text);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_file_overwrites_existing_file() {
        let dir = temp_dir("overwrite");
        let path = path_string(dir.join("a.md"));
        fs::write(&path, "old content that is longer").unwrap();

        write_file(path.clone(), "new".into()).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn read_file_rejects_non_utf8() {
        let dir = temp_dir("non-utf8");
        let path = path_string(dir.join("sjis.md"));
        // Shift_JIS の「あ」
        fs::write(&path, [0x82, 0xA0]).unwrap();

        let error = read_file(path.clone()).unwrap_err();

        assert!(error.starts_with(&path));
        assert!(error.contains("UTF-8"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn read_file_reports_missing_path() {
        let dir = temp_dir("missing");
        let path = path_string(dir.join("missing.md"));

        let error = read_file(path.clone()).unwrap_err();

        assert!(error.starts_with(&path));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_file_fails_when_directory_does_not_exist() {
        let dir = temp_dir("no-dir");
        let path = path_string(dir.join("nested").join("a.md"));

        let error = write_file(path.clone(), "x".into()).unwrap_err();

        assert!(error.starts_with(&path));
        assert!(!dir.join("nested").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}

#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn add_recent(app: AppHandle, state: State<RecentFiles>, path: String) -> Result<(), String> {
    let snapshot = {
        let mut files = state.0.lock().map_err(|e| e.to_string())?;
        push_recent(&mut files, path);
        files.clone()
    };
    save_recent(&app, &snapshot);
    refresh_menu(&app, &snapshot).map_err(|e| e.to_string())
}

#[tauri::command]
fn take_pending_open(state: State<PendingOpen>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(RecentFiles(Mutex::new(Vec::new())))
        .manage(PendingOpen(Mutex::new(Vec::new())))
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            add_recent,
            print_page,
            take_pending_open
        ])
        .setup(|app| {
            let handle = app.handle();
            let recent = load_recent(handle);
            *app.state::<RecentFiles>().0.lock().unwrap() = recent.clone();
            refresh_menu(handle, &recent)?;

            // Windows/Linux ではファイル関連付けからの起動時、パスが起動引数で渡される
            #[cfg(not(target_os = "macos"))]
            {
                let paths = std::env::args()
                    .skip(1)
                    .filter(|arg| PathBuf::from(arg).is_file())
                    .collect();
                queue_open(handle, paths);
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "clear-recent" {
                let state = app.state::<RecentFiles>();
                state.0.lock().unwrap().clear();
                save_recent(app, &[]);
                let _ = refresh_menu(app, &[]);
            } else {
                let _ = app.emit("menu", id);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // macOS では Dock / Finder からのファイルオープンが Apple Event として届く
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let paths = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect();
                queue_open(app, paths);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
