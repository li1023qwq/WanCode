//! Tauri 桥接层：把 wancode-core / wancode-opencode 暴露为前端命令与事件。
//!
//! - 命令：`engine_start` / `engine_stop` / `engine_status` / `new_session` /
//!   `list_sessions` / `get_session` / `update_session` / `delete_session` /
//!   `send_prompt` / `get_messages` / `list_permissions` /
//!   `reply_permission` / `list_models` / `default_model` / `set_session_model` /
//!   `list_agents` / `set_session_agent` / `get_settings` / `save_settings` /
//!   `read_engine_config` / `write_engine_config` / `app_paths` / `legal_text` /
//!   `read_clipboard_text` / `write_clipboard_text` / `open_external` / `list_releases` /
//!   `check_update` / `download_and_install_update` / `probe_update_endpoints` / `pick_paths` / `list_files` / `find_files` /
//!   `read_file` / `create_entry` / `reveal_entry` / `stat_entries` / `get_diffs` / `set_session_permissions` /
//!   `server_info` / `list_skills` / `list_integrations` /
//!   `connect_integration_key` / `reload_location` / `list_jobs` / `list_shells` /
//!   `list_forms` / `reply_form` / `cancel_form` / `pty_list` / `pty_create` /
//!   `pty_open` / `pty_write` / `pty_resize` / `pty_close`
//! - 事件：`opencode://event`（SSE 片段，序列化为 `sse::Event`）、
//!   `pty://output`（终端输出）、`pty://status`（终端状态）

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Emitter, Manager, State};
use tauri_plugin_updater::UpdaterExt;
#[cfg(windows)]
use window_vibrancy::{apply_acrylic, apply_blur, apply_mica, clear_acrylic, clear_blur, clear_mica};
use tokio::sync::Mutex;
use wancode_core::config::Settings;
use wancode_core::engine_config::{self, PermissionRule as ConfigRule};
use wancode_opencode::cli::CliHandle;
use wancode_opencode::client::{
    AgentInfo, Client, FileContent, FileDiff, FsEntry, FormInfo, HistoryPart, IntegrationInfo,
    JobInfo, ModelInfo, ModelRef, PermissionDecision, PermissionRequest, PermissionRule,
    PromptFile, PromptSkill, PtyCreateInput, PtyInfo, PtySize, ServerInfo, SessionInfo,
    SessionsPage, ShellOption, SkillInfo,
};
use wancode_opencode::pty;
use wancode_opencode::sse;

pub const EVENT_CHANNEL: &str = "opencode://event";
/// 终端输出事件：载荷 `{ id, data }`。
pub const PTY_OUTPUT_CHANNEL: &str = "pty://output";
/// 终端状态事件：载荷 `{ id, status, message }`，status 取 running / closed / error。
pub const PTY_STATUS_CHANNEL: &str = "pty://status";

struct Engine {
    cli: CliHandle,
    client: Arc<Client>,
    workspace: String,
    /// 置位后 SSE 订阅任务自行退出（引擎停了就没必要再连）
    stop: Arc<AtomicBool>,
}

impl Drop for Engine {
    fn drop(&mut self) {
        // 引擎没了，SSE 任务也得收工，否则它会一直对着死端口重连
        self.stop.store(true, Ordering::Relaxed);
    }
}

struct AppState {
    engine: Mutex<Option<Engine>>,
    settings: Mutex<Settings>,
    settings_path: PathBuf,
    /// 活着的终端连接：id → 输入通道
    ptys: Mutex<HashMap<String, PtyHandle>>,
}

/// 一个已接上的终端：前端写进来的字符从这里排队，交给写任务送进引擎。
///
/// 通道一掉，写任务就自己收工，WebSocket 随之关闭 —— 关闭终端不用额外信号。
struct PtyHandle {
    input: tokio::sync::mpsc::UnboundedSender<String>,
    /// 这条线路还活着吗：重新接线时旧线路要作废，不然两份输出会一起到前端。
    active: Arc<AtomicBool>,
}

/// 终端输出事件的载荷。
#[derive(serde::Serialize, Clone)]
struct PtyOutput {
    id: String,
    data: String,
}

/// 终端状态事件的载荷。
#[derive(serde::Serialize, Clone)]
struct PtyStatus {
    id: String,
    /// running（在线） / closed（引擎那边断了） / error（连接失败）
    status: String,
    message: Option<String>,
}

#[derive(serde::Serialize)]
struct EngineStatus {
    running: bool,
    port: Option<u16>,
    workspace: Option<String>,
}

/// 切换原生窗口背景材质。
/// material 取值：none（实色）/ transparent（全透无雾化）/ blur / acrylic / mica。
#[tauri::command]
fn set_window_material(
    window: tauri::WebviewWindow,
    material: String,
    dark: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        // 闭包要用 window，就得自己拿一份：run_on_main_thread 还借着原来那份
        let win = window.clone();
        window
            .run_on_main_thread(move || {
                // 同一时间只挂一种材质，先清掉所有，再按需挂上新的。
                let _ = clear_mica(&win);
                let _ = clear_blur(&win);
                let _ = clear_acrylic(&win);

                let result = match material.as_str() {
                    "blur" => apply_blur(&win, None).map_err(|e| e.to_string()),
                    "acrylic" => apply_acrylic(&win, None).map_err(|e| e.to_string()),
                    "mica" => apply_mica(&win, Some(dark)).map_err(|e| e.to_string()),
                    // transparent 与 none 都不挂材质：前者靠 CSS alpha 全透，
                    // 后者由 window-opaque 类给实色兜底。
                    _ => Ok(()),
                };
                let _ = tx.send(result);
            })
            .map_err(|e| e.to_string())?;

        rx.recv().map_err(|e| e.to_string())?
    }

    #[cfg(not(windows))]
    {
        let _ = (window, material, dark);
        Ok(())
    }
}

/// 解析要启动的 OpenCode 可执行文件，优先级：
/// 显式参数 → `OPENCODE_CLI_PATH` → 随包内嵌 → 仓库内 pinned CLI → PATH。
fn resolve_cli_path(app: &tauri::AppHandle, explicit: Option<String>) -> String {
    if let Some(p) = explicit {
        return p;
    }
    if let Ok(p) = std::env::var("OPENCODE_CLI_PATH") {
        if !p.trim().is_empty() {
            return p;
        }
    }
    if let Some(p) = bundled_cli(app) {
        return p.to_string_lossy().into_owned();
    }
    "opencode".to_string()
}

/// 内嵌引擎位置：打包态 `<resources>/cli/opencode.exe`；
/// 开发态使用仓库根目录 `spike/` 中固定版本的本地 CLI。
fn bundled_cli(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let p = dir.join("cli").join("opencode.exe");
        if p.is_file() {
            return Some(strip_verbatim(p));
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe");
    if dev.is_file() {
        return Some(dev);
    }
    None
}

/// Tauri 的 `resource_dir()` 在 Windows 上返回带 `\\?\` 前缀的 verbatim 路径；
/// 这种路径 `cmd.exe` 无法识别，需要还原成普通绝对路径。
fn strip_verbatim(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path
    }
}

/// 引擎数据目录（与命令行 opencode 隔离）：默认 `%LOCALAPPDATA%\WanCode\engine`。
fn engine_home(app: &tauri::AppHandle) -> Option<PathBuf> {
    let truthy = |v: &str| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes");
    if std::env::var("WANCODE_ENGINE_SHARED")
        .map(|v| truthy(&v))
        .unwrap_or(false)
    {
        return None;
    }
    if let Ok(custom) = std::env::var("WANCODE_ENGINE_HOME") {
        if !custom.trim().is_empty() {
            return Some(PathBuf::from(custom));
        }
    }
    app.path()
        .local_data_dir()
        .ok()
        .map(|d| d.join("WanCode").join("engine"))
}

/// 启动 OpenCode CLI 并订阅其 SSE 事件；重复调用返回当前状态（工作区变化时重启）。
#[tauri::command]
async fn engine_start(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    workspace: Option<String>,
    cli_path: Option<String>,
    port: Option<u16>,
) -> Result<EngineStatus, String> {
    let (default_workspace, settings_cli) = {
        let settings = state.settings.lock().await;
        (
            settings.default_workspace.clone(),
            settings.opencode_cli_path.clone(),
        )
    };
    let workspace = match workspace.or(default_workspace) {
        Some(w) => w,
        None => std::env::current_dir()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into_owned(),
    };

    if !std::path::Path::new(&workspace).is_dir() {
        return Err(format!("工作区不存在：{workspace}"));
    }

    let mut guard = state.engine.lock().await;

    if let Some(engine) = guard.as_ref() {
        if engine.workspace == workspace {
            return Ok(EngineStatus {
                running: true,
                port: Some(engine.cli.port),
                workspace: Some(engine.workspace.clone()),
            });
        }
        // 工作区变了：先停掉旧实例再按新工作区启动
        if let Some(mut old) = guard.take() {
            old.stop.store(true, Ordering::Relaxed);
            old.cli.stop().await;
        }
        // 旧工作区的终端在引擎那边也失效了
        state.ptys.lock().await.clear();
    }

    let cli_path = resolve_cli_path(&app, cli_path.or(settings_cli));
    let port = match port {
        Some(p) => p,
        None => free_port().map_err(|e| format!("找不到可用端口：{e}"))?,
    };
    // 每个引擎实例使用独立随机密码（Basic auth 用户名固定 opencode）
    let password = uuid::Uuid::new_v4().simple().to_string();
    let engine_home = engine_home(&app);

    // 中文回复约定要在引擎起来之前落到 AGENTS.md：引擎启动时读它，之后才会热更新
    if let Some(home) = engine_home.as_deref() {
        if engine_config::ensure_language_block(home) {
            tracing::info!(engine_home = ?home, "已写入中文回复约定");
        }
    }

    let cli = CliHandle::start(
        &cli_path,
        &workspace,
        port,
        &password,
        engine_home.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())?;
    let base_url = cli.base_url();
    let client = Arc::new(Client::new(base_url.clone(), password.clone()));

    // SSE 事件桥：Rust → 前端
    // 断线重连交给 sse::subscribe_with_reconnect：流断了要自己接回去，
    // 否则实时更新会静默停摆 —— 前端不会报错，只是再也不动了。
    let emit_handle = app.clone();
    let sse_base = base_url.clone();
    let stop = Arc::new(AtomicBool::new(false));
    let sse_stop = stop.clone();
    tokio::spawn(async move {
        sse::subscribe_with_reconnect(sse_base, password, sse_stop, move |event| {
            if let Err(e) = emit_handle.emit(EVENT_CHANNEL, &event) {
                tracing::warn!(error = %e, "推送 SSE 事件失败");
            }
        })
        .await;
    });

    tracing::info!(
        port,
        workspace = %workspace,
        cli = %cli_path,
        engine_home = ?engine_home,
        "engine 已启动"
    );
    *guard = Some(Engine {
        cli,
        client,
        workspace: workspace.clone(),
        stop: stop.clone(),
    });

    Ok(EngineStatus {
        running: true,
        port: Some(port),
        workspace: Some(workspace),
    })
}

/// 绑定 127.0.0.1:0 让系统分配一个空闲端口（避免撞上本机其它服务，如 QQ 的 4310）。
fn free_port() -> std::io::Result<u16> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

#[tauri::command]
async fn engine_stop(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.engine.lock().await;
    if let Some(mut engine) = guard.take() {
        engine.stop.store(true, Ordering::Relaxed);
        engine.cli.stop().await;
    }
    // 先放开引擎锁再动终端表：两把锁不同时拿着，避免和 engine_start 撞成死锁
    drop(guard);
    // 终端连着引擎：引擎一停，这些连接也没意义了
    state.ptys.lock().await.clear();
    Ok(())
}

#[tauri::command]
async fn engine_status(state: State<'_, AppState>) -> Result<EngineStatus, String> {
    let guard = state.engine.lock().await;
    Ok(EngineStatus {
        running: guard.is_some(),
        port: guard.as_ref().map(|e| e.cli.port),
        workspace: guard.as_ref().map(|e| e.workspace.clone()),
    })
}

async fn client_of(state: &State<'_, AppState>) -> Result<Arc<Client>, String> {
    let guard = state.engine.lock().await;
    guard
        .as_ref()
        .map(|e| e.client.clone())
        .ok_or_else(|| "engine 尚未启动".to_string())
}

/// 当前引擎实例的工作区目录：会话按目录归属，缺省就落在这里。
async fn workspace_of(state: &State<'_, AppState>) -> Result<String, String> {
    let guard = state.engine.lock().await;
    guard
        .as_ref()
        .map(|e| e.workspace.clone())
        .ok_or_else(|| "engine 尚未启动".to_string())
}

/// 新建会话；`directory` 省略时归属当前工作区。
///
/// `model_id` / `provider_id` 给了就按这个模型开会话（首条消息就用它，
/// 不用等会话建好再切一次）。
#[tauri::command]
async fn new_session(
    state: State<'_, AppState>,
    title: Option<String>,
    directory: Option<String>,
    model_id: Option<String>,
    provider_id: Option<String>,
    variant: Option<String>,
) -> Result<SessionInfo, String> {
    let client = client_of(&state).await?;
    let dir = match directory {
        Some(d) => d,
        None => workspace_of(&state).await?,
    };
    let model = match (model_id, provider_id) {
        (Some(id), Some(provider)) => Some(ModelRef {
            id,
            provider_id: provider,
            variant,
        }),
        _ => None,
    };
    client
        .create_session(
            title.as_deref().unwrap_or("新会话"),
            Some(&dir),
            model.as_ref(),
        )
        .await
        .map_err(|e| e.to_string())
}

/// 列出会话。
///
/// - `archived`：Some(true) 只看已归档，Some(false) 只看未归档，None 不筛
/// - `directory`：只列属于该目录的会话；省略则列出全部
/// - `cursor`：上一页返回的游标，取更旧的会话
#[tauri::command]
async fn list_sessions(
    state: State<'_, AppState>,
    archived: Option<bool>,
    directory: Option<String>,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<SessionsPage, String> {
    let client = client_of(&state).await?;
    client
        .list_sessions(archived, directory.as_deref(), cursor.as_deref(), limit)
        .await
        .map_err(|e| e.to_string())
}

/// 读取单个会话：刷新运行态（busy / idle）与归档状态。
#[tauri::command]
async fn get_session(state: State<'_, AppState>, session_id: String) -> Result<SessionInfo, String> {
    let client = client_of(&state).await?;
    client
        .get_session(&session_id)
        .await
        .map_err(|e| e.to_string())
}

/// 更新会话（标题 / 归档状态 / 元数据）；只发送真正要改的字段。
#[tauri::command]
async fn update_session(
    state: State<'_, AppState>,
    session_id: String,
    title: Option<String>,
    archived: Option<bool>,
    metadata: Option<serde_json::Value>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .update_session(
            &session_id,
            title.as_deref(),
            archived,
            metadata.as_ref(),
        )
        .await
        .map_err(|e| e.to_string())
}

/// 设置会话的权限规则集：空数组表示回到「每次动手前都问」。
#[tauri::command]
async fn set_session_permissions(
    state: State<'_, AppState>,
    session_id: String,
    rules: Vec<PermissionRule>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .set_session_permissions(&session_id, &rules)
        .await
        .map_err(|e| e.to_string())
}

/// 删除会话。
#[tauri::command]
async fn delete_session(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .delete_session(&session_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<HistoryPart>, String> {
    let client = client_of(&state).await?;
    client
        .messages(&session_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_prompt(
    state: State<'_, AppState>,
    session_id: String,
    text: String,
    files: Option<Vec<PromptFile>>,
    skills: Option<Vec<PromptSkill>>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .send_prompt(&session_id, &text, files.as_deref(), skills.as_deref(), None)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// 弹出系统选择框，返回选中的路径列表（取消返回空列表）。
///
/// `mode` 取 `file`（可多选文件）或 `directory`（单个文件夹）。
#[tauri::command]
async fn pick_paths(app: tauri::AppHandle, mode: String) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file();
    match mode.as_str() {
        "file" => {
            dialog.set_title("选择要发送的文件").pick_files(move |paths| {
                let list = paths
                    .map(|p| p.into_iter().map(|f| f.to_string()).collect())
                    .unwrap_or_default();
                let _ = tx.send(list);
            });
        }
        _ => {
            dialog.set_title("选择要发送的文件夹").pick_folder(move |path| {
                let list = path.map(|p| vec![p.to_string()]).unwrap_or_default();
                let _ = tx.send(list);
            });
        }
    }
    rx.await.map_err(|e| e.to_string())
}

/// 列出工作区目录下的内容（文件树用）。
///
/// `path` 为空表示工作区根目录。
#[tauri::command]
async fn list_files(
    state: State<'_, AppState>,
    directory: String,
    path: Option<String>,
) -> Result<Vec<FsEntry>, String> {
    let client = client_of(&state).await?;
    client
        .list_dir(&directory, path.as_deref())
        .await
        .map_err(|e| e.to_string())
}

/// 在工作区里按名字搜文件。
#[tauri::command]
async fn find_files(
    state: State<'_, AppState>,
    directory: String,
    query: String,
    limit: Option<u32>,
) -> Result<Vec<FsEntry>, String> {
    let client = client_of(&state).await?;
    client
        .find_files(&directory, &query, limit.unwrap_or(200))
        .await
        .map_err(|e| e.to_string())
}

/// 一个条目的静态信息：大小与修改时间。
#[derive(Debug, Clone, serde::Serialize)]
pub struct StatEntry {
    /// 相对工作区根目录的路径，统一用 / 分隔
    pub path: String,
    /// file | directory
    #[serde(rename = "type")]
    pub kind: String,
    /// 文件字节数；目录固定 0
    pub size: u64,
    /// 修改时间（毫秒时间戳）
    pub mtime: i64,
}

/// 批量取条目信息的结果。
#[derive(Debug, serde::Serialize)]
pub struct StatEntries {
    pub ok: bool,
    /// 查到的条目；越界的、已经消失的直接跳过
    pub entries: Vec<StatEntry>,
    /// 失败原因：invalid
    pub reason: Option<String>,
}

/// 一次最多查多少条：防止一次请求把整个工作区都 stat 一遍。
const STAT_LIMIT: usize = 500;

/// 批量 stat 的实际动作。
///
/// 只认工作区相对路径；越界的、查不到的条目直接跳过，不算失败。
fn stat_entries_at(root: &std::path::Path, paths: &[String]) -> StatEntries {
    let invalid = || StatEntries {
        ok: false,
        entries: Vec::new(),
        reason: Some("invalid".to_string()),
    };
    if paths.len() > STAT_LIMIT {
        return invalid();
    }
    let Ok(root) = root.canonicalize() else {
        return invalid();
    };

    let mut entries = Vec::new();
    for raw in paths {
        let raw = raw.trim();
        if raw.is_empty() {
            continue;
        }
        let Some(joined) = join_relative(&root, raw) else {
            continue;
        };
        let Ok(target) = joined.canonicalize() else {
            // 列表拉回来之后被删掉的条目：这一次直接缺席
            continue;
        };
        if !target.starts_with(&root) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&target) else {
            continue;
        };
        let is_dir = meta.is_dir();
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        entries.push(StatEntry {
            // 路径跟前端 normalize 一个规矩：统一 / 分隔，去掉结尾分隔符
            path: raw.replace('\\', "/").trim_end_matches('/').to_string(),
            kind: if is_dir { "directory" } else { "file" }.to_string(),
            size: if is_dir { 0 } else { meta.len() },
            mtime,
        });
    }
    StatEntries {
        ok: true,
        entries,
        reason: None,
    }
}

/// 批量取一批条目的大小与修改时间（文件树右侧那一列）。
#[tauri::command]
async fn stat_entries(directory: String, paths: Vec<String>) -> Result<StatEntries, String> {
    let root = std::path::PathBuf::from(&directory);
    Ok(stat_entries_at(&root, &paths))
}

/// 读一个文件的内容；二进制与超长文件只回原因。
#[tauri::command]
async fn read_file(
    state: State<'_, AppState>,
    directory: String,
    path: String,
) -> Result<FileContent, String> {
    let client = client_of(&state).await?;
    client
        .read_file(&directory, &path)
        .await
        .map_err(|e| e.to_string())
}

/// 新建文件 / 文件夹的结果。
#[derive(Debug, serde::Serialize)]
struct CreateEntry {
    ok: bool,
    /// 成功时给出相对工作区根目录的路径。
    path: Option<String>,
    /// 失败原因：invalid-name / invalid-kind / not-found / exists / outside / failed。
    reason: Option<String>,
}

/// 把相对路径拼到工作区根目录上；`..`、绝对路径、带盘符的路径一律拒绝。
///
/// 只是拼路径，不碰磁盘：条目在不在由调用方自己查。
fn join_relative(root: &std::path::Path, relative: &str) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for part in relative.split(['/', '\\']) {
        if part.is_empty() || part == "." {
            continue;
        }
        // `..` 会走出工作区；带冒号的是盘符或备用数据流，一并拒绝
        if part == ".." || part.contains(':') {
            return None;
        }
        path.push(part);
    }
    Some(path)
}

/// 目标是否落在工作区里。
///
/// 比的是规范化之后的路径：符号链接指向工作区外时也会被挡下来。
fn is_inside(root: &std::path::Path, target: &std::path::Path) -> bool {
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    let Ok(target) = target.canonicalize() else {
        return false;
    };
    target.starts_with(root)
}

/// 绝对路径换算成相对工作区根目录的路径（统一用 / 分隔）。
fn relative_in(root: &std::path::Path, target: &std::path::Path) -> String {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let target = target.canonicalize().unwrap_or_else(|_| target.to_path_buf());
    target
        .strip_prefix(&root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

/// 新建文件 / 文件夹的实际动作。
///
/// 只接受工作区相对路径：名字里不能带分隔符，目标必须落在工作区内，
/// 已存在的条目一律不覆盖，避免覆盖用户文件。
fn create_entry_at(root: &std::path::Path, dir: &str, name: &str, kind: &str) -> CreateEntry {
    let fail = |reason: &str| CreateEntry {
        ok: false,
        path: None,
        reason: Some(reason.to_string()),
    };

    let name = name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return fail("invalid-name");
    }
    if kind != "file" && kind != "directory" {
        return fail("invalid-kind");
    }

    let parent = match join_relative(root, dir) {
        Some(path) => path,
        None => return fail("outside"),
    };
    if !parent.is_dir() {
        return fail("not-found");
    }
    if !is_inside(root, &parent) {
        return fail("outside");
    }

    let target = parent.join(name);
    let made = if kind == "directory" {
        std::fs::create_dir(&target)
    } else {
        // create_new 是「只在不存在时创建」，等价于 Node 的 flag: "wx"：绝不覆盖已有文件
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map(|_| ())
    };
    match made {
        Ok(()) => CreateEntry {
            ok: true,
            path: Some(relative_in(root, &target)),
            reason: None,
        },
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => fail("exists"),
        Err(_) => fail("failed"),
    }
}

/// 在工作区里新建文件或文件夹（文件树右键菜单用）。
#[tauri::command]
async fn create_entry(
    directory: String,
    dir: Option<String>,
    name: String,
    kind: String,
) -> Result<CreateEntry, String> {
    let root = std::path::PathBuf::from(&directory);
    Ok(create_entry_at(&root, dir.as_deref().unwrap_or(""), &name, &kind))
}

/// 解析要定位的条目：必须在工作区里，而且得真的存在。
fn reveal_target(root: &std::path::Path, relative: &str) -> Option<PathBuf> {
    let target = join_relative(root, relative)?.canonicalize().ok()?;
    let root = root.canonicalize().ok()?;
    if !target.starts_with(root) {
        return None;
    }
    Some(target)
}

/// 在系统文件管理器里定位一个条目（右键菜单的「在资源管理器中显示」）。
///
/// 只放行工作区里的条目。Windows 上用 explorer 的 /select 定位并选中。
#[tauri::command]
async fn reveal_entry(directory: String, path: Option<String>) -> Result<bool, String> {
    let root = std::path::PathBuf::from(&directory);
    let target = match reveal_target(&root, path.as_deref().unwrap_or("")) {
        Some(t) => t,
        None => return Ok(false),
    };
    #[cfg(not(windows))]
    {
        let _ = &target;
        return Err("当前平台暂不支持在文件管理器中显示".to_string());
    }
    #[cfg(windows)]
    {
        // explorer 的 /select 后面直接跟路径，逗号不能省
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", target.display()))
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        Ok(true)
    }
}

/// 会话里被改动过的文件。
#[tauri::command]
async fn get_diffs(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<FileDiff>, String> {
    let client = client_of(&state).await?;
    client
        .session_diffs(&session_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn interrupt_session(state: State<'_, AppState>, session_id: String) -> Result<bool, String> {
    let client = client_of(&state).await?;
    client
        .interrupt(&session_id)
        .await
        .map_err(|e| e.to_string())
}

/// 列出引擎可用的模型。
#[tauri::command]
async fn list_models(state: State<'_, AppState>) -> Result<Vec<ModelInfo>, String> {
    let client = client_of(&state).await?;
    client.list_models().await.map_err(|e| e.to_string())
}

/// 引擎的默认模型（没有配置时为 None）。
#[tauri::command]
async fn default_model(state: State<'_, AppState>) -> Result<Option<ModelInfo>, String> {
    let client = client_of(&state).await?;
    client.default_model().await.map_err(|e| e.to_string())
}

/// 切换会话使用的模型（可带推理档位）。
#[tauri::command]
async fn set_session_model(
    state: State<'_, AppState>,
    session_id: String,
    model_id: String,
    provider_id: String,
    variant: Option<String>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    let model = ModelRef {
        id: model_id,
        provider_id,
        variant,
    };
    client
        .set_session_model(&session_id, &model)
        .await
        .map_err(|e| e.to_string())
}

/// 列出 agent（模式）。
#[tauri::command]
async fn list_agents(state: State<'_, AppState>) -> Result<Vec<AgentInfo>, String> {
    let client = client_of(&state).await?;
    client.list_agents().await.map_err(|e| e.to_string())
}

/// 切换会话使用的 agent（模式）。
#[tauri::command]
async fn set_session_agent(
    state: State<'_, AppState>,
    session_id: String,
    agent: String,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .set_session_agent(&session_id, &agent)
        .await
        .map_err(|e| e.to_string())
}

/// 列出会话待用户授权的请求（agent 想执行命令 / 读写文件等）。
#[tauri::command]
async fn list_permissions(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<PermissionRequest>, String> {
    let client = client_of(&state).await?;
    client
        .list_permissions(&session_id)
        .await
        .map_err(|e| e.to_string())
}

/// 回复授权请求：`once` 允许一次 / `always` 总是允许 / `reject` 拒绝。
#[tauri::command]
async fn reply_permission(
    state: State<'_, AppState>,
    session_id: String,
    request_id: String,
    decision: String,
    message: Option<String>,
) -> Result<(), String> {
    let decision = PermissionDecision::parse(&decision)
        .ok_or_else(|| format!("未知的授权决定：{decision}"))?;
    let client = client_of(&state).await?;
    client
        .reply_permission(&session_id, &request_id, decision, message)
        .await
        .map_err(|e| e.to_string())
}

/// 引擎自身的信息：版本、监听地址、是否支持持久 PTY。
#[tauri::command]
async fn server_info(state: State<'_, AppState>) -> Result<ServerInfo, String> {
    let client = client_of(&state).await?;
    client.server_info().await.map_err(|e| e.to_string())
}

/// 列出工作区里的技能。
#[tauri::command]
async fn list_skills(state: State<'_, AppState>) -> Result<Vec<SkillInfo>, String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    client
        .list_skills(&dir)
        .await
        .map_err(|e| e.to_string())
}

/// 列出工作区里可用的集成（模型服务商等）。
#[tauri::command]
async fn list_integrations(state: State<'_, AppState>) -> Result<Vec<IntegrationInfo>, String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    client
        .list_integrations(&dir)
        .await
        .map_err(|e| e.to_string())
}

/// 用 API Key 接上一个集成：密钥存进引擎的凭据库。
#[tauri::command]
async fn connect_integration_key(
    state: State<'_, AppState>,
    integration_id: String,
    key: String,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    client
        .connect_key(&dir, &integration_id, &key)
        .await
        .map_err(|e| e.to_string())
}

/// 重新加载工作区配置：改了 AGENTS.md 之类之后调它，引擎才会重读。
#[tauri::command]
async fn reload_location(state: State<'_, AppState>) -> Result<(), String> {
    let client = client_of(&state).await?;
    client.reload_location().await.map_err(|e| e.to_string())
}

/// 列出后台任务（图片生成之类）。引擎不支持这个 experimental 接口时返回空列表。
#[tauri::command]
async fn list_jobs(
    state: State<'_, AppState>,
    session_id: Option<String>,
    kind: Option<String>,
    status: Option<String>,
) -> Result<Vec<JobInfo>, String> {
    let client = client_of(&state).await?;
    client
        .list_jobs(session_id.as_deref(), kind.as_deref(), status.as_deref())
        .await
        .map_err(|e| e.to_string())
}

/// 列出系统里可用的 shell。
#[tauri::command]
async fn list_shells(state: State<'_, AppState>) -> Result<Vec<ShellOption>, String> {
    let client = client_of(&state).await?;
    client.list_shells().await.map_err(|e| e.to_string())
}

/// 列出会话里等着用户填的表单。
#[tauri::command]
async fn list_forms(state: State<'_, AppState>, session_id: String) -> Result<Vec<FormInfo>, String> {
    let client = client_of(&state).await?;
    client.list_forms(&session_id).await.map_err(|e| e.to_string())
}

/// 回答表单；答案的键是表单字段的 key。
#[tauri::command]
async fn reply_form(
    state: State<'_, AppState>,
    session_id: String,
    form_id: String,
    answer: serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .reply_form(&session_id, &form_id, answer)
        .await
        .map_err(|e| e.to_string())
}

/// 取消一张待填表单：不回答，直接作废。
#[tauri::command]
async fn cancel_form(
    state: State<'_, AppState>,
    session_id: String,
    form_id: String,
    message: Option<String>,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    client
        .cancel_form(&session_id, &form_id, message.as_deref())
        .await
        .map_err(|e| e.to_string())
}

// ── 终端（PTY）──

/// 列出工作区里已存在的终端。
#[tauri::command]
async fn pty_list(state: State<'_, AppState>) -> Result<Vec<PtyInfo>, String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    client.list_ptys(&dir).await.map_err(|e| e.to_string())
}

/// 新建终端（只建，不接线）。
///
/// 接线分开走 `pty_open`：这样前端能先拿到 id 再接输出，
/// 不会漏掉建好终端后立刻打印的第一批字。
///
/// `command` 省略时用引擎那侧的默认 shell；`args` 只在指定了 command 时才有意义。
#[tauri::command]
async fn pty_create(
    state: State<'_, AppState>,
    command: Option<String>,
    args: Option<Vec<String>>,
    cwd: Option<String>,
    title: Option<String>,
) -> Result<PtyInfo, String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    let input = PtyCreateInput {
        command,
        args: args.unwrap_or_default(),
        cwd: cwd.or_else(|| Some(dir.clone())),
        title: title.unwrap_or_else(|| "WanCode 终端".to_string()),
        env: Default::default(),
    };
    client
        .create_pty(&dir, &input)
        .await
        .map_err(|e| e.to_string())
}

/// 接上某个终端的输出线路（新建之后或刷新页面后恢复）。
#[tauri::command]
async fn pty_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pty_id: String,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    attach_pty(&app, &state, client, dir, &pty_id).await
}

/// 往终端里写字（键盘输入）。
#[tauri::command]
async fn pty_write(state: State<'_, AppState>, pty_id: String, data: String) -> Result<(), String> {
    let map = state.ptys.lock().await;
    let handle = map.get(&pty_id).ok_or_else(|| "终端未连接".to_string())?;
    handle
        .input
        .send(data)
        .map_err(|_| "终端连接已断开".to_string())
}

/// 调整终端大小（行列）。
#[tauri::command]
async fn pty_resize(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    let client = client_of(&state).await?;
    let dir = workspace_of(&state).await?;
    client
        .update_pty(&dir, &pty_id, None, Some(PtySize { cols, rows }))
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 关掉终端：摘掉输入通道（写任务随之收工）并让引擎那边结束进程。
#[tauri::command]
async fn pty_close(state: State<'_, AppState>, pty_id: String) -> Result<(), String> {
    {
        let mut map = state.ptys.lock().await;
        if let Some(old) = map.remove(&pty_id) {
            // 线路作废：读任务不会再往前端推事件
            old.active.store(false, Ordering::Relaxed);
        }
    }
    // 引擎已经停了的话，终端自然也没了，不用报错
    let client = match client_of(&state).await {
        Ok(c) => c,
        Err(_) => return Ok(()),
    };
    let dir = workspace_of(&state).await?;
    client
        .delete_pty(&dir, &pty_id)
        .await
        .map_err(|e| e.to_string())
}

/// 接上某个终端的输出线路，并把输入通道记下来。
///
/// WebSocket 放在 Rust 侧：Tauri 的 webview 有跨域限制，连不上引擎的线路；
/// 票据 60 秒就过期，每次连接都得现取，放在后端更稳。
async fn attach_pty(
    app: &tauri::AppHandle,
    state: &State<'_, AppState>,
    client: Arc<Client>,
    directory: String,
    pty_id: &str,
) -> Result<(), String> {
    let (writer, reader) = pty::open(&client, &directory, pty_id)
        .await
        .map_err(|e| e.to_string())?;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let (close_tx, close_rx) = tokio::sync::oneshot::channel::<()>();
    let active = Arc::new(AtomicBool::new(true));

    // 写任务：把前端写进来的字符送给引擎
    tokio::spawn(async move {
        let mut writer = writer;
        let mut close_rx = close_rx;
        loop {
            tokio::select! {
                data = rx.recv() => {
                    // 通道关了说明前端不要这个终端了
                    let Some(data) = data else { break };
                    if writer.write_text(&data).await.is_err() {
                        break;
                    }
                }
                // 读任务收工（引擎那边断了）时，写任务也得跟着收工
                _ = &mut close_rx => break,
            }
        }
    });

    // 读任务：把引擎的输出转成前端事件
    let app = app.clone();
    let id = pty_id.to_string();
    let reader_active = active.clone();
    tokio::spawn(async move {
        let mut reader = reader;
        let mut tail = pty::Utf8Tail::default();
        loop {
            // 这条线路被新的接线顶掉了就别再出声
            if !reader_active.load(Ordering::Relaxed) {
                break;
            }
            match reader.next_frame().await {
                Some(pty::PtyFrame::Output(bytes)) => {
                    let text = tail.push(&bytes);
                    if !text.is_empty() {
                        if let Err(e) = app.emit(
                            PTY_OUTPUT_CHANNEL,
                            PtyOutput {
                                id: id.clone(),
                                data: text,
                            },
                        ) {
                            tracing::warn!(error = %e, "推送终端输出失败");
                        }
                    }
                }
                // 引擎关了连接
                _ => break,
            }
        }
        let _ = close_tx.send(());
        if reader_active.load(Ordering::Relaxed) {
            let _ = app.emit(
                PTY_STATUS_CHANNEL,
                PtyStatus {
                    id,
                    status: "closed".to_string(),
                    message: None,
                },
            );
        }
    });

    {
        let mut map = state.ptys.lock().await;
        // 重新接线：旧的那条作废
        if let Some(old) = map.insert(
            pty_id.to_string(),
            PtyHandle {
                input: tx,
                active: active.clone(),
            },
        ) {
            old.active.store(false, Ordering::Relaxed);
        }
    }
    Ok(())
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<Settings, String> {
    Ok(state.settings.lock().await.clone())
}

#[tauri::command]
async fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    settings
        .save(&state.settings_path)
        .map_err(|e| e.to_string())?;
    *state.settings.lock().await = settings;
    Ok(())
}

/// 引擎的全局配置（给前端看的那份）。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct EngineConfigView {
    /// 共用引擎模式下为 false：配置归用户自己管，WanCode 不改写。
    writable: bool,
    /// 默认模型 `provider/model`；None = 引擎自己挑。
    model: Option<String>,
    /// 全局权限规则集（配置文件里的原文）。
    permissions: Vec<ConfigRule>,
    /// 命中的预设 key；`custom` 表示配置文件里是自定义规则。
    preset: String,
    /// 是否开启中文回复。
    language_on: bool,
    /// 配置文件损坏：界面上要提示用户自己修。
    broken: bool,
    /// 配置文件所在目录：出问题时告诉用户去哪儿改。
    dir: String,
}

/// 把核心层的读回结果转成前端那份。
fn engine_config_view(home: Option<&std::path::Path>) -> EngineConfigView {
    let Some(home) = home else {
        return EngineConfigView {
            writable: false,
            model: None,
            permissions: Vec::new(),
            preset: "follow".to_string(),
            language_on: false,
            broken: false,
            dir: String::new(),
        };
    };
    let cfg = engine_config::read(home);
    EngineConfigView {
        writable: true,
        model: cfg.model,
        permissions: cfg
            .permissions
            .into_iter()
            .map(|r| ConfigRule {
                action: r.action,
                resource: r.resource,
                effect: r.effect,
            })
            .collect(),
        preset: cfg.preset,
        language_on: cfg.language_on,
        broken: cfg.broken,
        dir: engine_config::config_dir(home)
            .to_string_lossy()
            .into_owned(),
    }
}

/// 读取引擎的全局配置：默认模型、全局权限预设、回答语言。
#[tauri::command]
async fn read_engine_config(app: tauri::AppHandle) -> Result<EngineConfigView, String> {
    let home = engine_home(&app);
    Ok(engine_config_view(home.as_deref()))
}

/// 写引擎的全局配置。共用引擎模式下拒绝：那份配置是用户命令行 opencode 的。
///
/// 引擎没有写配置的接口（`GET /api/config` 只读），所以这里直接落文件；
/// 引擎会监听配置文件，改完即时生效，不用重启。
#[tauri::command]
async fn write_engine_config(
    app: tauri::AppHandle,
    model: Option<String>,
    preset: Option<String>,
    language: Option<bool>,
) -> Result<EngineConfigView, String> {
    let Some(home) = engine_home(&app) else {
        return Err("当前是共用引擎模式，配置由你自己的 opencode 管理，WanCode 不改写它".to_string());
    };
    let patch = engine_config::Patch {
        model,
        preset,
        language,
    };
    engine_config::write(&home, &patch).map_err(|e| e.to_string())?;
    Ok(engine_config_view(Some(&home)))
}

/// 应用自己占用的目录（给「关于」页展示）。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppPaths {
    /// 设置文件所在目录。
    settings_dir: String,
    /// 设置文件本身。
    settings_file: String,
    /// 引擎数据目录：会话、凭据、引擎配置都在这儿。
    /// 共用引擎模式下为 None —— 那份数据归用户自己的 opencode 管。
    data_dir: Option<String>,
}

/// 报出设置目录与引擎数据目录。
///
/// 用户想找自己的设置、备份会话时，得知道去哪儿找；
/// 路径摆出来，出了事也能直接照着去改。
#[tauri::command]
async fn app_paths(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<AppPaths, String> {
    let settings_file = state.settings_path.clone();
    let settings_dir = settings_file
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(AppPaths {
        settings_dir,
        settings_file: settings_file.to_string_lossy().into_owned(),
        data_dir: engine_home(&app).map(|p| p.to_string_lossy().into_owned()),
    })
}

/// 弹出系统文件夹选择对话框，返回所选路径（取消返回 None）。
#[tauri::command]
async fn pick_workspace(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择工作区文件夹")
        .pick_folder(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    rx.await.map_err(|e| e.to_string())
}

/// 读取工作区列表（存于 settings.json 中的 workspaces 字段）。
#[tauri::command]
async fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(state.settings.lock().await.workspaces.clone())
}

/// 添加工作区并持久化。
#[tauri::command]
async fn add_workspace(state: State<'_, AppState>, path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("目录不存在：{path}"));
    }
    let mut settings = state.settings.lock().await;
    if !settings.workspaces.contains(&path) {
        settings.workspaces.push(path.clone());
        settings
            .save(&state.settings_path)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 从工作区列表移除并持久化。
#[tauri::command]
async fn remove_workspace(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let mut settings = state.settings.lock().await;
    settings.workspaces.retain(|w| w != &path);
    settings.workspace_names.remove(&path);
    settings.pinned_workspaces.retain(|w| w != &path);
    settings
        .save(&state.settings_path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 保存工作区的本地显示名称；空名称恢复为路径末段。
#[tauri::command]
async fn rename_workspace(
    state: State<'_, AppState>,
    path: String,
    name: String,
) -> Result<(), String> {
    let name = name.trim().to_string();
    let mut settings = state.settings.lock().await;
    if !settings.workspaces.contains(&path) {
        return Err(format!("工作区不存在：{path}"));
    }
    if name.is_empty() {
        settings.workspace_names.remove(&path);
    } else {
        settings.workspace_names.insert(path, name);
    }
    settings
        .save(&state.settings_path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 保存工作区置顶状态。
#[tauri::command]
async fn set_workspace_pinned(
    state: State<'_, AppState>,
    path: String,
    pinned: bool,
) -> Result<(), String> {
    let mut settings = state.settings.lock().await;
    if !settings.workspaces.contains(&path) {
        return Err(format!("工作区不存在：{path}"));
    }
    settings.pinned_workspaces.retain(|w| w != &path);
    if pinned {
        settings.pinned_workspaces.push(path);
    }
    settings
        .save(&state.settings_path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 读取默认工作区路径（未配置时回退到进程当前目录）。
#[tauri::command]
async fn default_workspace(state: State<'_, AppState>) -> Result<String, String> {
    if let Some(w) = state.settings.lock().await.default_workspace.clone() {
        return Ok(w);
    }
    std::env::current_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

/// 设置默认工作区；顺带把目录登记进工作区列表，侧边栏才能看到。
#[tauri::command]
async fn set_default_workspace(state: State<'_, AppState>, path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("目录不存在：{path}"));
    }
    let mut settings = state.settings.lock().await;
    settings.default_workspace = Some(path.clone());
    if !settings.workspaces.contains(&path) {
        settings.workspaces.push(path);
    }
    settings
        .save(&state.settings_path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 用系统默认方式打开文件夹（Windows 上调用资源管理器）。
#[tauri::command]
async fn open_folder(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开文件夹：{e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    Err("当前平台暂不支持直接打开文件夹".to_string())
}

/// 用系统默认浏览器打开外链（Markdown 里的链接不在 WebView 内导航）。
/// 只放行 http/https/mailto，避免 file:// 之类的协议被用来打开本地文件。
#[tauri::command]
async fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err("不支持的链接协议".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    Err("当前平台暂不支持直接打开外部链接".to_string())
}

/// GitHub 上的发布记录，用于「设置 → 更新」里的更新日志。
#[derive(serde::Serialize)]
struct ReleaseInfo {
    tag: String,
    name: String,
    body: String,
    published_at: Option<String>,
    html_url: String,
    prerelease: bool,
}

const GITHUB_REPO: &str = "li1023qwq/WanCode";

/// 拉取 GitHub Releases 列表（公开 API，无需凭据）。
/// 更新日志完全托管在 GitHub：发布新版本时由 Release Notes 自动成为更新日志。
#[tauri::command]
async fn list_releases(
    app: tauri::AppHandle,
    limit: Option<u8>,
) -> Result<Vec<ReleaseInfo>, String> {
    let per_page = limit.unwrap_or(20).clamp(1, 30);
    let client = reqwest::Client::builder()
        .user_agent(format!("WanCode/{}", app.package_info().version))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(format!(
            "https://api.github.com/repos/{GITHUB_REPO}/releases?per_page={per_page}"
        ))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub：{e}"))?;

    if !response.status().is_success() {
        return Err(format!("GitHub API 返回 {}", response.status()));
    }

    let releases = response
        .json::<Vec<serde_json::Value>>()
        .await
        .map_err(|e| format!("更新日志解析失败：{e}"))?;

    Ok(releases
        .into_iter()
        .map(|r| {
            let tag = r["tag_name"].as_str().unwrap_or_default().to_string();
            ReleaseInfo {
                name: r["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&tag)
                    .to_string(),
                tag,
                body: r["body"].as_str().unwrap_or_default().to_string(),
                published_at: r["published_at"].as_str().map(str::to_string),
                html_url: r["html_url"].as_str().unwrap_or_default().to_string(),
                prerelease: r["prerelease"].as_bool().unwrap_or(false),
            }
        })
        .collect())
}

/// 在「设置 → 更新」里发现的待安装更新。
///
/// `check_update` 选中版本后暂存在这里，点「下载并安装」时由
/// `download_and_install_update` 取用，保证前后两步面对的是同一个更新包。
struct PendingUpdate(std::sync::Mutex<Option<tauri_plugin_updater::Update>>);

/// 前端展示用的更新信息。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    version: String,
    current_version: String,
    date: Option<String>,
    body: Option<String>,
}

/// 下载进度事件，序列化格式与 tauri-plugin-updater 的 JS API 一致。
#[derive(Clone, serde::Serialize)]
#[serde(tag = "event", content = "data")]
enum UpdateDownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started { content_length: Option<u64> },
    #[serde(rename_all = "camelCase")]
    Progress { chunk_length: usize },
    Finished,
}

/// 从 GitHub Releases 里找版本号最高的 Rust 版发布，返回它的标签。
///
/// 只看 `rust-v*` 标签；`allow_prerelease` 为 false 时跳过 GitHub 上标记为
/// 预览版的发布。不能直接依赖 `/releases/latest`：GitHub 的 latest 永远跳过
/// 预览版，所以开启预览版通道时必须自己从发布列表里挑。
async fn latest_release_tag(
    app: &tauri::AppHandle,
    allow_prerelease: bool,
) -> Result<Option<String>, String> {
    let client = reqwest::Client::builder()
        .user_agent(format!("WanCode/{}", app.package_info().version))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(format!(
            "https://api.github.com/repos/{GITHUB_REPO}/releases?per_page=30"
        ))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub：{e}"))?;

    if !response.status().is_success() {
        return Err(format!("GitHub API 返回 {}", response.status()));
    }

    let releases = response
        .json::<Vec<serde_json::Value>>()
        .await
        .map_err(|e| format!("发布列表解析失败：{e}"))?;

    let mut best: Option<(semver::Version, String)> = None;
    for release in releases {
        if release["draft"].as_bool().unwrap_or(false) {
            continue;
        }
        if !allow_prerelease && release["prerelease"].as_bool().unwrap_or(false) {
            continue;
        }
        let Some(tag) = release["tag_name"].as_str() else {
            continue;
        };
        if !tag.starts_with("rust-v") {
            continue;
        }
        let Ok(version) = semver::Version::parse(tag.trim_start_matches("rust-v")) else {
            continue;
        };
        if best.as_ref().is_none_or(|(best, _)| version > *best) {
            best = Some((version, tag.to_string()));
        }
    }

    Ok(best.map(|(_, tag)| tag))
}

/// 某个发布标签对应的更新清单地址（官方 + gh-proxy 镜像）。
fn release_manifest_urls(tag: &str) -> Result<Vec<tauri::Url>, String> {
    [
        format!("https://github.com/{GITHUB_REPO}/releases/download/{tag}/latest.json"),
        format!(
            "https://gh-proxy.com/https://github.com/{GITHUB_REPO}/releases/download/{tag}/latest.json"
        ),
    ]
    .into_iter()
    .map(|url| {
        url.parse::<tauri::Url>()
            .map_err(|e| format!("更新地址格式错误：{e}"))
    })
    .collect()
}

/// 检查更新。
///
/// 与 `tauri-plugin-updater` 的默认检查等价，但允许前端按「是否接收预览版」
/// 选择通道：开启预览版时先找到最新的 `rust-v*` 发布标签，再读取该发布的
/// `latest.json`（GitHub 的 `/releases/latest` 只指向正式版）。
#[tauri::command]
async fn check_update(
    app: tauri::AppHandle,
    allow_prerelease: Option<bool>,
) -> Result<Option<UpdateInfo>, String> {
    let builder = app.updater_builder();
    let builder = if allow_prerelease.unwrap_or(false) {
        match latest_release_tag(&app, true).await? {
            Some(tag) => builder
                .endpoints(release_manifest_urls(&tag)?)
                .map_err(|e| e.to_string())?,
            None => return Ok(None),
        }
    } else {
        builder
    };

    let updater = builder
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;

    let state = app.state::<PendingUpdate>();
    let mut pending = state.0.lock().expect("待安装更新状态锁被污染");
    match update {
        Some(update) => {
            let info = UpdateInfo {
                version: update.version.clone(),
                current_version: update.current_version.clone(),
                date: update.date.and_then(|date| {
                    date.format(&time::format_description::well_known::Rfc3339)
                        .ok()
                }),
                body: update.body.clone(),
            };
            *pending = Some(update);
            Ok(Some(info))
        }
        None => {
            *pending = None;
            Ok(None)
        }
    }
}

/// 下载并安装 `check_update` 选中的更新。
///
/// Windows 上安装器启动成功后应用会退出（与 tauri-plugin-updater 的行为一致）。
#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    on_event: tauri::ipc::Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let update = app
        .state::<PendingUpdate>()
        .0
        .lock()
        .expect("待安装更新状态锁被污染")
        .clone();
    let Some(update) = update else {
        return Err("没有待安装的更新，请先检查更新".to_string());
    };

    let mut first_chunk = true;
    update
        .download_and_install(
            |chunk_length, content_length| {
                if first_chunk {
                    first_chunk = false;
                    let _ = on_event.send(UpdateDownloadEvent::Started { content_length });
                }
                let _ = on_event.send(UpdateDownloadEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(UpdateDownloadEvent::Finished);
            },
        )
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// 单个更新源的探测结果。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateEndpointProbe {
    /// 更新清单地址
    url: String,
    /// ok（有新版本）/ up_to_date（已是最新）/ no_manifest（能连上但没有更新清单）/
    /// unreachable（连不上）/ error（其它错误）
    state: String,
    /// 源上的版本号（state = ok 时有值）
    version: Option<String>,
    /// 中文原因
    detail: Option<String>,
    /// 底层原始报错，排障时用
    raw: Option<String>,
}

/// 读取不到配置时的兜底更新源。
const FALLBACK_UPDATE_ENDPOINTS: &[&str] = &[
    "https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json",
    "https://gh-proxy.com/https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json",
];

/// 探测单个更新源时允许等待的时间。
const UPDATE_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(12);

/// 读取 `tauri.conf.json` 里配置的全部更新源地址。
///
/// 插件自己也是读这份配置，探测用的地址与真正检查用的地址因此始终一致。
fn update_endpoint_urls(app: &tauri::AppHandle) -> Vec<String> {
    let from_config = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|value| value.get("endpoints"))
        .and_then(|value| value.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .filter(|url| !url.trim().is_empty())
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if from_config.is_empty() {
        FALLBACK_UPDATE_ENDPOINTS
            .iter()
            .map(|url| url.to_string())
            .collect()
    } else {
        from_config
    }
}

/// 把更新器的错误翻译成「状态 + 中文原因」。
///
/// 底层报错是英文的 reqwest/minisign 信息，直接抛给用户没有意义，
/// 这里区分开「网络不通」「源上没有更新包」「签名不对」三类。
fn describe_update_error(err: &tauri_plugin_updater::Error) -> (&'static str, String, Option<String>) {
    use tauri_plugin_updater::Error as UpdaterError;

    match err {
        // 地址能访问，但上面没有可用的更新清单（latest.json 没发布或不是合法 JSON）
        UpdaterError::ReleaseNotFound => (
            "no_manifest",
            "地址可以访问，但上面没有可用的更新清单（latest.json 尚未发布）".to_string(),
            None,
        ),
        // 网络层失败：连不上 / 超时 / 证书不受信任
        UpdaterError::Reqwest(e) => {
            let reason = if e.is_timeout() {
                "连接超时"
            } else if e.is_connect() {
                "无法建立连接"
            } else {
                "网络请求失败"
            };
            (
                "unreachable",
                format!("{reason}：{e}"),
                Some(e.to_string()),
            )
        }
        // 签名相关：更新包和清单对不上
        UpdaterError::Minisign(_) | UpdaterError::SignatureUtf8(_) | UpdaterError::Base64(_) => (
            "signature",
            format!("更新包签名校验失败：{err}"),
            Some(err.to_string()),
        ),
        // 清单里没有当前系统（Windows / x64）的安装包
        UpdaterError::TargetNotFound(_) | UpdaterError::TargetsNotFound(_) => (
            "target",
            format!("更新清单里没有当前系统的安装包：{err}"),
            Some(err.to_string()),
        ),
        _ => ("error", err.to_string(), Some(err.to_string())),
    }
}

/// 探测单个更新源。
async fn probe_update_endpoint(app: &tauri::AppHandle, url: String) -> UpdateEndpointProbe {
    let mut probe = UpdateEndpointProbe {
        url: url.clone(),
        state: "error".to_string(),
        version: None,
        detail: None,
        raw: None,
    };

    let parsed: tauri::Url = match url.parse() {
        Ok(parsed) => parsed,
        Err(e) => {
            probe.detail = Some(format!("地址格式错误：{e}"));
            probe.raw = Some(e.to_string());
            return probe;
        }
    };

    // 只挂这一个地址，这样探测结果就是「这个源单独的表现」。
    let builder = match app.updater_builder().endpoints(vec![parsed]) {
        Ok(builder) => builder.timeout(UPDATE_PROBE_TIMEOUT),
        Err(e) => {
            probe.detail = Some(e.to_string());
            probe.raw = Some(e.to_string());
            return probe;
        }
    };
    let updater = match builder.build() {
        Ok(updater) => updater,
        Err(e) => {
            probe.detail = Some(e.to_string());
            probe.raw = Some(e.to_string());
            return probe;
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            probe.state = "ok".to_string();
            probe.version = Some(update.version);
        }
        Ok(None) => probe.state = "up_to_date".to_string(),
        Err(e) => {
            let (state, detail, raw) = describe_update_error(&e);
            probe.state = state.to_string();
            probe.detail = Some(detail);
            probe.raw = raw;
        }
    }

    probe
}

/// 逐个探测更新源，给出每个源的可达性与失败原因。
///
/// 检查更新失败时调用它，就能说清楚是网络不通、源上还没有发布更新包，
/// 还是签名对不上，而不是把底层英文报错直接抛给用户。
///
/// 预览版通道检查的是最新 `rust-v*` 发布的清单，探测也跟着走同一个标签，
/// 否则会拿正式版的源去解释预览版的失败，驴唇不对马嘴。
#[tauri::command]
async fn probe_update_endpoints(
    app: tauri::AppHandle,
    allow_prerelease: Option<bool>,
) -> Result<Vec<UpdateEndpointProbe>, String> {
    let urls = if allow_prerelease.unwrap_or(false) {
        match latest_release_tag(&app, true).await {
            Ok(Some(tag)) => release_manifest_urls(&tag)?
                .into_iter()
                .map(|url| url.to_string())
                .collect(),
            _ => update_endpoint_urls(&app),
        }
    } else {
        update_endpoint_urls(&app)
    };

    let mut tasks = tokio::task::JoinSet::new();
    for url in urls {
        let app = app.clone();
        tasks.spawn(async move { probe_update_endpoint(&app, url).await });
    }

    let mut probes = Vec::new();
    while let Some(joined) = tasks.join_next().await {
        match joined {
            Ok(probe) => probes.push(probe),
            Err(e) => tracing::warn!(error = %e, "更新源探测任务异常结束"),
        }
    }

    Ok(probes)
}

/// 读取剪贴板中的 Unicode 文本。
/// WebView2 禁止页面脚本直接读剪贴板，「编辑 → 粘贴」用这里的结果补上。
#[cfg(windows)]
#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    const CF_UNICODETEXT: u32 = 13;

    // SAFETY：剪贴板与全局内存均按 Win32 约定配对打开/关闭、加锁/解锁；
    // 读取长度以 NUL 结尾为准，并限制上限防止异常数据造成越界。
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("无法打开剪贴板".to_string());
        }
        let result = (|| -> Result<String, String> {
            if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
                return Ok(String::new());
            }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                return Ok(String::new());
            }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() {
                return Err("无法读取剪贴板内容".to_string());
            }
            // 以 GlobalSize 限定可读范围，再找 UTF-16 的 NUL 结尾
            let size = GlobalSize(handle);
            let max_len = size / std::mem::size_of::<u16>();
            let mut len = 0usize;
            while len < max_len && *ptr.add(len) != 0 {
                len += 1;
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
            GlobalUnlock(handle);
            Ok(text)
        })();
        CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    Err("当前平台暂不支持读取剪贴板".to_string())
}

/// 把文本写进系统剪贴板。
///
/// WebView2 里页面脚本写剪贴板要焦点、还可能被拦下，
/// 「复制工作区路径」这类动作走这里更稳。
#[cfg(windows)]
#[tauri::command]
fn write_clipboard_text(text: String) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{GlobalFree, HANDLE};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    const CF_UNICODETEXT: u32 = 13;

    // UTF-16 编码，末尾补一个 NUL：剪贴板按 NUL 结尾取文本
    let mut buf: Vec<u16> = text.encode_utf16().collect();
    buf.push(0);
    let bytes = buf.len() * std::mem::size_of::<u16>();

    // SAFETY：剪贴板与全局内存均按 Win32 约定配对；写入长度与缓冲区一致。
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("无法打开剪贴板".to_string());
        }
        let result = (|| -> Result<(), String> {
            if EmptyClipboard() == 0 {
                return Err("无法清空剪贴板".to_string());
            }
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if handle.is_null() {
                return Err("无法分配剪贴板内存".to_string());
            }
            let ptr = GlobalLock(handle) as *mut u16;
            if ptr.is_null() {
                GlobalFree(handle);
                return Err("无法写入剪贴板内容".to_string());
            }
            std::ptr::copy_nonoverlapping(buf.as_ptr(), ptr, buf.len());
            GlobalUnlock(handle);
            // 成功后所有权交给系统；失败得自己还回去
            if SetClipboardData(CF_UNICODETEXT, handle as HANDLE).is_null() {
                GlobalFree(handle);
                return Err("无法设置剪贴板内容".to_string());
            }
            Ok(())
        })();
        CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
#[tauri::command]
fn write_clipboard_text(_text: String) -> Result<(), String> {
    Err("当前平台暂不支持写入剪贴板".to_string())
}

/// 第三方声明的正文。
///
/// 文本在编译期就嵌进二进制：打包后不必再带外部文件，
/// 也不可能因为文件被删掉、挪走而打不开。
/// 路径指向仓库根目录的 `legal/`；桌面活动构建只嵌入这一份文本。
const NOTICE_TEXT: &str = include_str!("../../../legal/NOTICE.txt");
/// OpenCode 的许可证正文（MIT）。
const OPENCODE_LICENSE_TEXT: &str = include_str!("../../../legal/LICENSE-OpenCode.txt");

/// 取一份随包文本：`notice` = 第三方声明，`license` = OpenCode 许可证。
#[tauri::command]
fn legal_text(kind: String) -> Result<String, String> {
    match kind.as_str() {
        "notice" => Ok(NOTICE_TEXT.to_string()),
        "license" => Ok(OPENCODE_LICENSE_TEXT.to_string()),
        other => Err(format!("未知的文档类型：{other}")),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // 配置目录：<app_config_dir>/settings.json
            let config_dir = app.path().app_config_dir()?;
            let settings_path = config_dir.join("settings.json");
            let settings = Settings::load(&settings_path).unwrap_or_default();
            tracing::info!(path = %settings_path.display(), "配置已加载");

            app.manage(AppState {
                engine: Mutex::new(None),
                settings: Mutex::new(settings),
                settings_path,
                ptys: Mutex::new(HashMap::new()),
            });
            app.manage(PendingUpdate(std::sync::Mutex::new(None)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_window_material,
            engine_start,
            engine_stop,
            engine_status,
            new_session,
            list_sessions,
            get_session,
            update_session,
            set_session_permissions,
            delete_session,
            get_messages,
            send_prompt,
            pick_paths,
            list_files,
            find_files,
            stat_entries,
            read_file,
            create_entry,
            reveal_entry,
            get_diffs,
            interrupt_session,
            list_models,
            default_model,
            set_session_model,
            list_agents,
            set_session_agent,
            list_permissions,
            reply_permission,
            server_info,
            list_skills,
            list_integrations,
            connect_integration_key,
            reload_location,
            list_jobs,
            list_shells,
            list_forms,
            reply_form,
            cancel_form,
            pty_list,
            pty_create,
            pty_open,
            pty_write,
            pty_resize,
            pty_close,
            get_settings,
            save_settings,
            read_engine_config,
            write_engine_config,
            app_paths,
            legal_text,
            pick_workspace,
            list_workspaces,
            add_workspace,
            remove_workspace,
            rename_workspace,
            set_workspace_pinned,
            default_workspace,
            set_default_workspace,
            open_folder,
            open_external,
            read_clipboard_text,
            write_clipboard_text,
            list_releases,
            check_update,
            download_and_install_update,
            probe_update_endpoints
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一个临时工作区；测试结束自己清掉。
    fn temp_workspace() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("wancode-app-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        dir
    }

    fn cleanup(dir: &std::path::Path) {
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn create_entry_creates_file_in_workspace() {
        let root = temp_workspace();
        let res = create_entry_at(&root, "", "hello.txt", "file");
        assert!(res.ok, "应该建成功：{res:?}");
        assert_eq!(res.path.as_deref(), Some("hello.txt"));
        assert!(root.join("hello.txt").is_file());
        cleanup(&root);
    }

    #[test]
    fn create_entry_creates_directory() {
        let root = temp_workspace();
        let res = create_entry_at(&root, "", "sub", "directory");
        assert!(res.ok, "应该建成功：{res:?}");
        assert_eq!(res.path.as_deref(), Some("sub"));
        assert!(root.join("sub").is_dir());
        cleanup(&root);
    }

    #[test]
    fn create_entry_creates_inside_nested_directory() {
        let root = temp_workspace();
        std::fs::create_dir_all(root.join("a/b")).expect("建目录");
        let res = create_entry_at(&root, "a/b", "c.txt", "file");
        assert!(res.ok, "应该建成功：{res:?}");
        assert_eq!(res.path.as_deref(), Some("a/b/c.txt"));
        assert!(root.join("a/b/c.txt").is_file());
        cleanup(&root);
    }

    #[test]
    fn create_entry_refuses_to_overwrite() {
        let root = temp_workspace();
        std::fs::write(root.join("keep.txt"), "原来的内容").expect("写文件");
        let res = create_entry_at(&root, "", "keep.txt", "file");
        assert!(!res.ok);
        assert_eq!(res.reason.as_deref(), Some("exists"));
        // 原文件不能被动过
        assert_eq!(
            std::fs::read_to_string(root.join("keep.txt")).expect("读文件"),
            "原来的内容"
        );
        cleanup(&root);
    }

    #[test]
    fn create_entry_refuses_bad_name() {
        let root = temp_workspace();
        // 名字里带分隔符：只当名字，不当路径
        assert_eq!(
            create_entry_at(&root, "", "a/b.txt", "file").reason.as_deref(),
            Some("invalid-name")
        );
        assert_eq!(
            create_entry_at(&root, "", "  ", "file").reason.as_deref(),
            Some("invalid-name")
        );
        // 不认识的类型
        assert_eq!(
            create_entry_at(&root, "", "x", "symlink").reason.as_deref(),
            Some("invalid-kind")
        );
        cleanup(&root);
    }

    #[test]
    fn create_entry_refuses_path_escape() {
        let root = temp_workspace();
        // `..` 走不出工作区
        assert_eq!(
            create_entry_at(&root, "..", "evil.txt", "file").reason.as_deref(),
            Some("outside")
        );
        // 带盘符的路径也挡掉
        assert_eq!(
            create_entry_at(&root, "C:/Windows", "evil.txt", "file").reason.as_deref(),
            Some("outside")
        );
        // 目标目录不在：说清楚是找不到，不是越界
        assert_eq!(
            create_entry_at(&root, "nope", "x.txt", "file").reason.as_deref(),
            Some("not-found")
        );
        cleanup(&root);
    }

    #[test]
    fn reveal_target_only_accepts_workspace_entries() {
        let root = temp_workspace();
        std::fs::write(root.join("a.txt"), "x").expect("写文件");

        // 工作区里的文件：能定位到
        assert!(reveal_target(&root, "a.txt").is_some());

        // 越界的一律不行
        assert!(reveal_target(&root, "../a.txt").is_none());
        assert!(reveal_target(&root, "C:/Windows").is_none());

        // 不存在的条目：定位不了
        assert!(reveal_target(&root, "missing.txt").is_none());

        cleanup(&root);
    }

    #[test]
    fn stat_entries_reports_size_and_kind() {
        let root = temp_workspace();
        std::fs::write(root.join("a.txt"), "12345").expect("写文件");
        std::fs::create_dir_all(root.join("sub")).expect("建目录");

        let res = stat_entries_at(&root, &["a.txt".to_string(), "sub".to_string()]);
        assert!(res.ok);
        assert_eq!(res.entries.len(), 2);

        let file = res.entries.iter().find(|e| e.path == "a.txt").expect("文件条目");
        assert_eq!(file.kind, "file");
        assert_eq!(file.size, 5);
        assert!(file.mtime > 0);

        let dir = res.entries.iter().find(|e| e.path == "sub").expect("目录条目");
        assert_eq!(dir.kind, "directory");
        assert_eq!(dir.size, 0);

        cleanup(&root);
    }

    #[test]
    fn stat_entries_skips_outside_and_missing() {
        let root = temp_workspace();
        std::fs::write(root.join("a.txt"), "x").expect("写文件");

        let res = stat_entries_at(
            &root,
            &[
                "a.txt".to_string(),
                "../a.txt".to_string(),
                "C:/Windows".to_string(),
                "missing.txt".to_string(),
            ],
        );
        assert!(res.ok);
        // 只有工作区里真实存在的那个
        assert_eq!(res.entries.len(), 1);
        assert_eq!(res.entries[0].path, "a.txt");

        cleanup(&root);
    }

    #[test]
    fn stat_entries_rejects_too_many_paths() {
        let root = temp_workspace();
        let paths: Vec<String> = (0..=STAT_LIMIT).map(|i| format!("f{i}.txt")).collect();
        let res = stat_entries_at(&root, &paths);
        assert!(!res.ok);
        assert_eq!(res.reason.as_deref(), Some("invalid"));
        cleanup(&root);
    }
}
