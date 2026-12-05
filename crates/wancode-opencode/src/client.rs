//! OpenCode HTTP 客户端（v2 API，实测对齐 v2.3.2）。
//!
//! 与旧版 v1 SDK 不同，v2 的 API 挂在 `/api` 命名空间下，并要求 HTTP Basic 认证：
//! 用户名固定 `opencode`，密码由服务端启动时的 `OPENCODE_SERVER_PASSWORD` 指定。
//!
//! 实测端点：
//! - `GET  /api/session`                 列出会话 → `{ data: [SessionInfo], cursor }`
//! - `POST /api/session`                 创建会话 → `{ data: SessionInfo }`
//! - `GET  /api/session/{id}`            读取会话 → `{ data: SessionInfo }`
//! - `PATCH /api/session/{id}`           更新会话（标题 / 归档 / 元数据）→ 204
//! - `DELETE /api/session/{id}`          删除会话 → 204
//! - `POST /api/session/{id}/prompt`     发送消息 → `{ data: 用户消息 }`
//! - `GET  /api/session/{id}/message`    历史消息 → `{ data: [消息], cursor }`
//! - `GET  /api/model`                   模型列表 → `{ data: [ModelInfo] }`
//! - `GET  /api/model/default`           默认模型 → `{ data: ModelInfo }`
//! - `POST /api/session/{id}/model`      切换模型 → 204
//! - `GET  /api/agent`                   agent 列表 → `{ data: [AgentInfo] }`
//! - `POST /api/session/{id}/agent`      切换 agent → 204
//! - `GET  /api/session/{id}/diff`       会话改动过的文件 → `{ data: [FileDiff] }`
//! - `PATCH /api/session/{id}`           写会话权限规则集 → 204（`permissions` 必须是数组）
//! - `GET  /api/fs/list`                 列目录 → `{ data: [FsEntry] }`
//! - `GET  /api/fs/find`                 搜文件 → `{ data: [FsEntry] }`
//! - `GET  /api/fs/read/{path}`          读文件 → 原始字节
//! - `GET  /api/info`                    引擎信息 → `{ version, pid, urls, … }`
//! - `GET  /api/skill`                   技能列表 → `{ location, data: [SkillInfo] }`
//! - `GET  /api/integration`             集成列表 → `{ location, data: [IntegrationInfo] }`
//! - `GET  /api/config/shell`            可用 shell → 裸数组 `[ShellOption]`
//! - `GET  /api/session/{id}/form`       待填表单 → `{ data: [FormInfo] }`
//! - `POST /api/session/{id}/form/{fid}/reply` 回答表单 → 204
//! - `DELETE /api/session/{id}/form/{fid}`   取消表单 → 204
//!
//! 会话按目录归属工作区：创建时写 `location.directory`，列表用 `?directory=` 过滤。
//! 文件系统相关的端点用 deepObject 查询参数 `location[directory]` 指向工作区。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::parts;

/// 文本预览的大小上限：超过这个大小只报「文件太大」，不把内容塞进界面。
const TEXT_PREVIEW_LIMIT: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: String,
    #[serde(default, deserialize_with = "null_to_default")]
    pub title: String,
    #[serde(rename = "parentID", default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// 会话归属的位置（工作区目录）
    #[serde(default)]
    pub location: SessionLocation,
    #[serde(default)]
    pub time: SessionTime,
    /// 会话级元数据：WanCode 把置顶时间戳写在这里，跟着会话走
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<Value>,
    /// 会话当前用的模型；建会话时没指定就是 None（走引擎默认）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<ModelRef>,
    /// 会话当前用的 agent（模式）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// 会话级权限规则集：引擎按 action + resource 判定某个操作要不要问用户。
    /// 缺省就是 None（走模式默认，动手前先问）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permissions: Option<Vec<PermissionRule>>,
    /// 会话累计的 token 用量
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens: Option<TokenUsage>,
    /// 会话累计花费（美元）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
}

/// 一条权限规则。
///
/// `effect` 取 allow / deny / ask；`action` 与 `resource` 都是引擎侧的字符串，
/// `*` 表示不限（`{"action":"*","resource":"*","effect":"allow"}` 就是完全访问）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionRule {
    pub action: String,
    pub resource: String,
    pub effect: String,
}

/// 会话累计的 token 用量。
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct TokenUsage {
    #[serde(default)]
    pub input: i64,
    #[serde(default)]
    pub output: i64,
    #[serde(default)]
    pub reasoning: i64,
    #[serde(default)]
    pub cache: TokenCache,
}

/// 缓存命中的 token 数。
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct TokenCache {
    #[serde(default)]
    pub read: i64,
    #[serde(default)]
    pub write: i64,
}

impl SessionInfo {
    /// 会话此刻是否仍在执行。
    ///
    /// 引擎执行开始写 `time.busy`、结束写 `time.idle`，只有 busy 晚于 idle
    /// 才说明还在跑。不能看「最后一条消息是不是 idle」：切模型、切 agent 都会
    /// 产生更靠后的消息，旧会话打开时几乎总会被误判成正在执行。
    pub fn busy(&self) -> bool {
        match (self.time.busy, self.time.idle) {
            (Some(busy), Some(idle)) => busy > idle,
            (Some(_), None) => true,
            _ => false,
        }
    }

    /// 是否已归档（归档时间戳存在即为归档）。
    pub fn archived(&self) -> bool {
        self.time.archived.is_some()
    }
}

/// 会话归属的位置。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SessionLocation {
    #[serde(default)]
    pub directory: String,
}

/// 会话时间戳（毫秒）。
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct SessionTime {
    #[serde(default)]
    pub created: i64,
    #[serde(default)]
    pub updated: i64,
    /// 归档时间；未归档为 None
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub busy: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle: Option<i64>,
}

/// 会话列表的一页：`items` 是本页数据，`next_cursor` 指向更旧的会话。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SessionsPage {
    pub items: Vec<SessionInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Deserialize)]
struct SessionsEnvelope {
    data: Vec<SessionInfo>,
    #[serde(default)]
    cursor: Option<SessionsCursor>,
}

#[derive(Deserialize)]
struct SessionsCursor {
    #[serde(default)]
    next: Option<String>,
}

/// 模型引用：引擎靠「服务商 + 模型 id」定位一个模型。
///
/// 字段名跟引擎保持一致（`providerID`）：服务端只认这套名字，
/// 传 `modelID` 会被判 `Missing key at ["model"]["id"]`。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelRef {
    /// 模型 id（与 provider_id 一起定位模型）
    pub id: String,
    /// 服务商标识
    #[serde(rename = "providerID")]
    pub provider_id: String,
    /// 推理档位（low / high / max …）：来自模型自己的 variants，不预设
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
}

/// 引擎可用的一个模型。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    /// 模型 id（与 provider_id 一起定位模型）
    pub id: String,
    /// 服务商标识
    #[serde(rename = "providerID", default)]
    pub provider_id: String,
    /// 模型在服务商那边的真实 id
    #[serde(rename = "modelID", default)]
    pub model_id: String,
    /// 展示名
    #[serde(default)]
    pub name: Option<String>,
    /// 模型家族（同一家族通常共享档位）
    #[serde(default)]
    pub family: Option<String>,
    /// 服务商是否启用
    #[serde(default)]
    pub enabled: Option<bool>,
    /// 可用状态（active / error …）
    #[serde(default)]
    pub status: Option<String>,
    /// 推理档位：档数完全由服务商定义
    #[serde(default)]
    pub variants: Vec<ModelVariant>,
    /// 上下文与输出上限：输入框的「上下文」胶囊靠它算占比
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<ModelLimit>,
}

/// 模型的上下文窗口与单次输出上限。
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct ModelLimit {
    #[serde(default)]
    pub context: i64,
    #[serde(default)]
    pub output: i64,
}

/// 一个推理档位。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelVariant {
    pub id: String,
    /// 档位附带的设置（如 reasoningEffort / thinkingLevel）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<Value>,
}

/// agent（模式）：主模式可切，子代理由引擎自己调度。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentInfo {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    /// primary（主模式）/ subagent（子代理）
    #[serde(default)]
    pub mode: Option<String>,
    /// 隐藏的 agent 不给用户看（内部用）
    #[serde(default)]
    pub hidden: Option<bool>,
}

/// 提示词附件：引擎 2.3.2 契约里的 `files` 项。
///
/// `uri` 必须是 `file://` 绝对路径，引擎自己读文件内容；
/// `name` 只是给模型看的名字，缺省时引擎会用路径末段。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptFile {
    pub uri: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// 提示词附件：引擎 2.3.2 契约里的 `skills` 项，只要技能 id。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptSkill {
    pub id: String,
}

/// 提示词附件：引擎 2.3.2 契约里的 `agents` 项，只要 agent 名。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptAgent {
    pub name: String,
}

/// 工作区里的一个文件或目录（`/api/fs/list` 与 `/api/fs/find` 的条目）。
///
/// `path` 相对工作区目录；目录条目带结尾分隔符（Windows 上是 `\`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FsEntry {
    pub path: String,
    /// file | directory
    #[serde(rename = "type")]
    pub kind: String,
}

impl FsEntry {
    /// 是否是目录。
    pub fn is_dir(&self) -> bool {
        self.kind == "directory"
    }
}

/// 会话里被改动过的文件（`/api/session/{id}/diff`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiff {
    /// 相对工作区目录的文件路径
    pub file: String,
    /// 统一 diff 文本
    #[serde(default)]
    pub patch: String,
    #[serde(default)]
    pub additions: i64,
    #[serde(default)]
    pub deletions: i64,
    /// added | deleted | modified
    #[serde(default)]
    pub status: String,
    /// 补丁太长时引擎会截断，此时为 true
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<bool>,
}

/// 读到的文件内容。
///
/// 二进制与超长文件只回原因，不把内容塞进界面。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileContent {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "binary")]
    Binary { size: usize },
    #[serde(rename = "too-large")]
    TooLarge { size: usize },
}

/// 一段时间的起止（毫秒）。
///
/// 引擎给每个内容块都带了这个：推理块是「思考了多久」，
/// 工具块是「跑了多久」，文本块一般不给。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PartTime {
    /// 开始时刻
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<i64>,
    /// 结束时刻；没有就是还在进行
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed: Option<i64>,
}

/// 历史消息拍平后的片段，供前端直接渲染卡片。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPart {
    pub id: String,
    /// user | assistant | thinking | tool | status
    pub kind: String,
    /// user/assistant 是正文；tool 是工具输出；status 是本轮执行的结论
    #[serde(default)]
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    /// 工具入参摘要（命令、路径等）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_summary: Option<String>,
    /// 工具入参原样：卡片里「输入」那一段就是它
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_input: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_state: Option<String>,
    /// status 片段的级别：error（失败）/ info（已停止）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// 这一段的时间：思考时长就靠它算
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<PartTime>,
}

/// 待用户授权的请求（执行命令、读写文件等）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionRequest {
    pub id: String,
    /// API 字段名是 `sessionID`，对外统一用 `session_id`。
    #[serde(alias = "sessionID", default)]
    pub session_id: String,
    /// 动作类型，例如 shell / edit / read
    pub action: String,
    #[serde(default)]
    pub resources: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 授权回复：允许一次 / 始终允许 / 拒绝。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PermissionDecision {
    Once,
    Always,
    Reject,
}

impl PermissionDecision {
    /// 从前端传来的字符串解析授权决定。
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "once" => Some(Self::Once),
            "always" => Some(Self::Always),
            "reject" => Some(Self::Reject),
            _ => None,
        }
    }
}

/// 引擎自身的信息（`GET /api/info`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerInfo {
    pub version: String,
    #[serde(default)]
    pub pid: u32,
    #[serde(default)]
    pub hostname: Option<String>,
    #[serde(default)]
    pub urls: Vec<String>,
    /// 引擎的临时目录
    #[serde(default)]
    pub tmp: String,
    /// 引擎是否支持持久 PTY（终端功能可用与否）
    #[serde(default)]
    pub persistent_pty: Option<bool>,
}

/// 一个技能（`GET /api/skill`）。
///
/// 技能是工作区或全局目录里的 Markdown 文件，引擎把正文一起返回。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// 引擎是否会在合适的时机自动调用这个技能
    #[serde(default)]
    pub autoinvoke: Option<bool>,
    pub path: String,
    #[serde(default)]
    pub content: String,
}

/// 一个集成的接入方式（`key` / `oauth` / `command` / `external` / `env`）。
///
/// 引擎的契约里这几种方式字段各不相同，这里统一成一个结构，
/// 用 `kind` 分派，用不到的字段留空。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationMethod {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    /// command 方式要执行的命令
    #[serde(default)]
    pub command: Option<String>,
    /// env 方式要读的环境变量名
    #[serde(default)]
    pub names: Vec<String>,
    /// key 方式的表单（让用户填 API Key）
    #[serde(default)]
    pub form: Option<Value>,
}

/// 一个已有的连接（已填好的凭据或环境变量）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionInfo {
    /// credential | env
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub id: Option<String>,
    /// env 连接是变量名，credential 连接是显示名
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    /// 凭据的接入方式（key / oauth / external）
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub status: Option<Value>,
}

/// 一个集成（`GET /api/integration`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub metadata: Option<Value>,
    #[serde(default)]
    pub methods: Vec<IntegrationMethod>,
    #[serde(default)]
    pub connections: Vec<ConnectionInfo>,
}

/// 系统里可用的 shell（`GET /api/config/shell`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellOption {
    pub path: String,
    pub name: String,
    /// 引擎是否认可这个 shell（不认可就只是列出来）
    #[serde(default)]
    pub acceptable: bool,
}

/// 终端尺寸（行列）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct PtySize {
    pub cols: u32,
    pub rows: u32,
}

/// 一个终端实例（`/api/pty` 系列端点的返回）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PtyInfo {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: String,
    /// running | exited
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub pid: u32,
    /// 退出码：进程结束才有
    #[serde(alias = "exitCode", default)]
    pub exit_code: Option<u32>,
    /// 终端大小：老版本接口可能不带这个字段
    #[serde(default)]
    pub size: Option<PtySize>,
}

/// 新建终端的入参。
///
/// 契约里 `args` / `title` / `env` 是必填，`command` / `cwd` 可选。
#[derive(Debug, Clone, Default, Serialize)]
pub struct PtyCreateInput {
    /// 要跑的程序；不给就是引擎默认的 shell
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    pub title: String,
    #[serde(default)]
    pub env: std::collections::HashMap<String, String>,
}

/// 连接票据（`POST /api/pty/{id}/connect-token`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PtyTicket {
    pub ticket: String,
    /// 有效期（秒）：票据过期后要重新取
    #[serde(default)]
    pub expires_in: u64,
}

/// 后台任务（`GET /api/experimental/job`）。
///
/// 图片生成这类活儿引擎放在后台跑：工具调用返回了不代表任务做完了，
/// 得另外查这份列表才知道进度。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobInfo {
    /// shell | subagent | image | codemode
    pub kind: String,
    pub id: String,
    #[serde(rename = "sessionID")]
    pub session_id: String,
    /// running | completed | error | cancelled
    pub status: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub time: Option<JobTime>,
    /// 图片任务的产物路径（只有 image 任务有）
    #[serde(default)]
    pub path: Option<String>,
    /// 图片任务用的模型
    #[serde(default)]
    pub model: Option<String>,
}

/// 后台任务的时间点。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct JobTime {
    pub started: u64,
    /// 结束时间：还在跑就没有
    #[serde(default)]
    pub completed: Option<u64>,
}

/// 表单里的一个选项。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormOption {
    pub value: String,
    pub label: String,
    #[serde(default)]
    pub description: Option<String>,
}

/// 字段的显示条件：另一个字段等于（或不等于）某个值时才显示这个字段。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormWhen {
    /// 判断依据的字段 key。
    pub key: String,
    /// eq | neq
    pub op: String,
    pub value: Value,
}

/// 表单里的一个字段。
///
/// 六种类型（string / number / integer / boolean / multiselect / external）
/// 共用一个结构：类型相关的字段缺失就是空，前端按 `kind` 分派渲染。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormField {
    pub key: String,
    /// string | number | integer | boolean | multiselect | external
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub required: bool,
    /// 隐藏字段不进界面，但引擎仍可能用它的默认值
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub placeholder: Option<String>,
    #[serde(default)]
    pub options: Vec<FormOption>,
    /// 默认值，类型随 `kind` 变化
    #[serde(default)]
    pub default: Option<Value>,
    /// external 类型的跳转地址
    #[serde(default)]
    pub url: Option<String>,
    /// 字符串字段的格式提示（email / uri / date / date-time）
    #[serde(default)]
    pub format: Option<String>,
    /// 显示条件：全满足才显示这个字段。
    #[serde(default)]
    pub when: Vec<FormWhen>,
    /// 带选项的字段是否允许用户填自己的值（string / multiselect）
    #[serde(default)]
    pub custom: bool,
    /// 字符串字段的长度下限
    #[serde(alias = "minLength", default)]
    pub min_length: Option<u32>,
    /// 字符串字段的长度上限
    #[serde(alias = "maxLength", default)]
    pub max_length: Option<u32>,
    /// 字符串字段要匹配的正则
    #[serde(default)]
    pub pattern: Option<String>,
    /// 数值字段的下限（可能是 "Infinity" 这种字符串）
    #[serde(default)]
    pub minimum: Option<Value>,
    /// 数值字段的上限
    #[serde(default)]
    pub maximum: Option<Value>,
    /// 多选的最少项数
    #[serde(alias = "minItems", default)]
    pub min_items: Option<u32>,
    /// 多选的最多项数
    #[serde(alias = "maxItems", default)]
    pub max_items: Option<u32>,
}

/// 引擎要用户填的表单（`GET /api/session/{id}/form`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormInfo {
    pub id: String,
    /// API 字段名是 `sessionID`，对外统一用 `session_id`。
    #[serde(alias = "sessionID", default)]
    pub session_id: String,
    pub title: String,
    #[serde(default)]
    pub metadata: Option<Value>,
    #[serde(default)]
    pub fields: Vec<FormField>,
}

#[derive(Deserialize)]
struct Envelope<T> {
    data: T,
}

/// 带 `location` 的列表响应（技能、集成）。
///
/// 响应里还有一段 `location`（服务端解析后的工作区位置），前端用不上，忽略即可。
#[derive(Deserialize)]
struct LocatedEnvelope<T> {
    data: T,
}

/// 引擎信息的原始响应：`paths.tmp` 与 `capabilities.persistentPty` 是嵌套的。
#[derive(Deserialize)]
struct RawServerInfo {
    version: String,
    #[serde(default)]
    pid: u32,
    #[serde(default)]
    hostname: Option<String>,
    #[serde(default)]
    urls: Vec<String>,
    #[serde(default)]
    paths: Option<ServerPaths>,
    #[serde(default)]
    capabilities: Option<ServerCapabilities>,
}

#[derive(Deserialize)]
struct ServerPaths {
    #[serde(default)]
    tmp: String,
}

#[derive(Deserialize)]
struct ServerCapabilities {
    #[serde(default)]
    #[serde(rename = "persistentPty")]
    persistent_pty: Option<bool>,
}

/// `null` 与字段缺失都按默认值处理（标题等字段服务端可能显式给 null）。
fn null_to_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::Deserialize<'de> + Default,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Deserialize)]
struct InterruptResponse {
    interrupted: bool,
}

#[derive(Deserialize)]
struct RawMessage {
    id: String,
    #[serde(rename = "type")]
    typ: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    content: Option<Vec<RawContent>>,
    /// idle 消息才有：这轮执行的结果（succeeded / failed / interrupted）
    #[serde(default)]
    outcome: Option<String>,
    /// idle 消息才有：失败时的结构化错误
    #[serde(default)]
    error: Option<RawStructuredError>,
}

/// 引擎给的结构化错误：只有 message 是这里用得上的。
#[derive(Deserialize)]
struct RawStructuredError {
    #[serde(default)]
    message: Option<String>,
}

#[derive(Deserialize)]
struct RawContent {
    #[serde(rename = "type")]
    typ: String,
    #[serde(default)]
    text: Option<String>,
    /// 工具调用 ID（call_xxx），与实时事件的 part_id 同源
    #[serde(default)]
    id: Option<String>,
    /// 工具名（shell / read / edit …）
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    state: Option<RawToolState>,
    /// 这一块的起止时间：推理块与工具块都有，文本块一般没有
    #[serde(default)]
    time: Option<PartTime>,
}

#[derive(Deserialize)]
struct RawToolState {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    input: Option<Value>,
    #[serde(default)]
    content: Option<Vec<Value>>,
}

/// 把一条消息拍平成卡片片段。
///
/// 单独拆成函数是为了能直接测：拍平规则（片段 id、类型、分段时间）不该依赖网络。
fn flatten_message(msg: RawMessage, parts: &mut Vec<HistoryPart>) {
    match msg.typ.as_str() {
        "user" => parts.push(HistoryPart {
            id: msg.id,
            kind: "user".into(),
            text: msg.text.unwrap_or_default(),
            tool_name: None,
            tool_summary: None,
            tool_input: None,
            tool_state: None,
            status: None,
            time: None,
        }),
        "assistant" => {
            for (i, content) in msg.content.unwrap_or_default().into_iter().enumerate() {
                match content.typ.as_str() {
                    "text" => parts.push(HistoryPart {
                        id: format!("{}:text:{i}", msg.id),
                        kind: "assistant".into(),
                        text: content.text.unwrap_or_default(),
                        tool_name: None,
                        tool_summary: None,
                        tool_input: None,
                        tool_state: None,
                        status: None,
                        time: content.time,
                    }),
                    "reasoning" => parts.push(HistoryPart {
                        id: format!("{}:reasoning:{i}", msg.id),
                        kind: "thinking".into(),
                        text: content.text.unwrap_or_default(),
                        tool_name: None,
                        tool_summary: None,
                        tool_input: None,
                        tool_state: None,
                        status: None,
                        // 推理块自带起止时间：思考时长直接用它
                        time: content.time,
                    }),
                    "tool" => {
                        let state = content.state.as_ref();
                        let output = state
                            .and_then(|s| s.content.as_deref())
                            .and_then(parts::output_text)
                            .unwrap_or_default();
                        let summary = state
                            .and_then(|s| s.input.as_ref())
                            .and_then(parts::summarize_input);
                        // 入参原样带着：卡片展开后要能看见「输入」
                        let tool_input = state
                            .and_then(|s| s.input.clone())
                            .filter(|v| !v.is_null() && v.as_object().is_some());
                        parts.push(HistoryPart {
                            // 工具用 call ID，和实时事件对得上
                            id: content
                                .id
                                .clone()
                                .unwrap_or_else(|| format!("{}:tool:{i}", msg.id)),
                            kind: "tool".into(),
                            text: output,
                            tool_name: content.name,
                            tool_summary: summary,
                            tool_input,
                            tool_state: Some(parts::tool_state(
                                state.and_then(|s| s.status.as_deref()),
                            )),
                            status: None,
                            time: content.time,
                        });
                    }
                    _ => {}
                }
            }
        }
        // 每轮结束引擎都会写一条 idle 消息，outcome 说明这轮的结果。
        // 失败与中断要留在时间线上，别让人以为助手只是没回话。
        "idle" => {
            let level = match msg.outcome.as_deref().unwrap_or_default() {
                "failed" => "error",
                "interrupted" => "info",
                _ => return,
            };
            parts.push(HistoryPart {
                id: msg.id,
                kind: "status".into(),
                text: msg.error.and_then(|e| e.message).unwrap_or_default(),
                tool_name: None,
                tool_summary: None,
                tool_input: None,
                tool_state: None,
                status: Some(level.into()),
                time: None,
            });
        }
        _ => {}
    }
}

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
    base_url: String,
    password: String,
}

impl Client {
    pub fn new(base_url: String, password: String) -> Self {
        Self {
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(300))
                .build()
                .unwrap_or_default(),
            base_url,
            password,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}/api{}", self.base_url, path)
    }

    async fn get<T: serde::de::DeserializeOwned>(&self, path: &str) -> anyhow::Result<T> {
        self.get_at(&self.url(path)).await
    }

    /// 请求一个拼好的完整地址（带查询参数的端点用）。
    async fn get_at<T: serde::de::DeserializeOwned>(&self, url: &str) -> anyhow::Result<T> {
        let resp = self
            .http
            .get(url)
            .basic_auth("opencode", Some(&self.password))
            .send()
            .await?
            .error_for_status()?;
        Ok(resp.json().await?)
    }

    /// 取原始字节（文件预览用的不是 JSON）。
    async fn get_bytes(&self, url: &str) -> anyhow::Result<Vec<u8>> {
        let resp = self
            .http
            .get(url)
            .basic_auth("opencode", Some(&self.password))
            .send()
            .await?
            .error_for_status()?;
        Ok(resp.bytes().await?.to_vec())
    }

    async fn post<B: Serialize, T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        body: &B,
    ) -> anyhow::Result<T> {
        self.post_at(&self.url(path), body).await
    }

    /// POST 到一个拼好的完整地址（带查询参数的端点用）。
    async fn post_at<B: Serialize, T: serde::de::DeserializeOwned>(
        &self,
        url: &str,
        body: &B,
    ) -> anyhow::Result<T> {
        let resp = self
            .http
            .post(url)
            .basic_auth("opencode", Some(&self.password))
            .json(body)
            .send()
            .await?
            .error_for_status()?;
        Ok(resp.json().await?)
    }

    /// PUT 到一个拼好的完整地址（带查询参数的端点用）。
    async fn put_at<T: serde::de::DeserializeOwned>(
        &self,
        url: &str,
        body: &Value,
    ) -> anyhow::Result<T> {
        let resp = self
            .http
            .put(url)
            .basic_auth("opencode", Some(&self.password))
            .json(body)
            .send()
            .await?
            .error_for_status()?;
        Ok(resp.json().await?)
    }

    /// 发送一个期望空响应体（204）的请求。
    ///
    /// 204 没有响应体，但必须把连接读完，否则 keep-alive 连接会卡住。
    async fn empty_request(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
    ) -> anyhow::Result<()> {
        self.empty_request_at(method, &self.url(path), body).await
    }

    /// 同上，但地址是拼好的完整 URL（带查询参数的端点用）。
    async fn empty_request_at(
        &self,
        method: reqwest::Method,
        url: &str,
        body: Option<&Value>,
    ) -> anyhow::Result<()> {
        let mut req = self
            .http
            .request(method, url)
            .basic_auth("opencode", Some(&self.password));
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await?.error_for_status()?;
        let _ = resp.bytes().await?;
        Ok(())
    }

    /// 拼一个带查询参数的 API 地址。
    fn url_with_query(&self, path: &str, query: &[(&str, String)]) -> anyhow::Result<String> {
        let mut url = reqwest::Url::parse(&format!("{}/api{}", self.base_url, path))?;
        if !query.is_empty() {
            let mut pairs = url.query_pairs_mut();
            for (key, value) in query {
                pairs.append_pair(key, value);
            }
        }
        Ok(url.to_string())
    }

    /// 拼一个 WebSocket 地址：把 http(s) 换成 ws(s)。
    ///
    /// 终端线路（`/api/pty/{id}/connect`）不是普通 HTTP，得换协议。
    pub fn ws_url(&self, path: &str, query: &[(&str, String)]) -> anyhow::Result<String> {
        let url = self.url_with_query(path, query)?;
        Ok(url
            .replacen("https://", "wss://", 1)
            .replacen("http://", "ws://", 1))
    }

    /// 列出会话。
    ///
    /// - `archived`：Some(true) 只看已归档，Some(false) 只看未归档，None 不筛
    /// - `directory`：限定工作区目录（服务端会做路径归一化）
    /// - `cursor`：上一页返回的游标，用来取更旧的会话
    /// - `limit`：单页条数上限
    pub async fn list_sessions(
        &self,
        archived: Option<bool>,
        directory: Option<&str>,
        cursor: Option<&str>,
        limit: Option<u32>,
    ) -> anyhow::Result<SessionsPage> {
        let mut query: Vec<(&str, String)> = Vec::new();
        if let Some(a) = archived {
            query.push(("archived", a.to_string()));
        }
        if let Some(d) = directory {
            query.push(("directory", d.to_string()));
        }
        if let Some(c) = cursor {
            query.push(("cursor", c.to_string()));
        }
        if let Some(l) = limit {
            query.push(("limit", l.to_string()));
        }
        let url = self.url_with_query("/session", &query)?;
        let resp = self
            .http
            .get(url)
            .basic_auth("opencode", Some(&self.password))
            .send()
            .await?
            .error_for_status()?;
        let env: SessionsEnvelope = resp.json().await?;
        Ok(SessionsPage {
            items: env.data,
            next_cursor: env.cursor.and_then(|c| c.next),
        })
    }

    /// 创建会话；`directory` 决定会话归属的工作区，`model` 决定起始模型。
    pub async fn create_session(
        &self,
        title: &str,
        directory: Option<&str>,
        model: Option<&ModelRef>,
    ) -> anyhow::Result<SessionInfo> {
        let mut body = json!({ "title": title });
        if let Some(dir) = directory {
            body["location"] = json!({ "directory": dir });
        }
        if let Some(m) = model {
            body["model"] = json!(m);
        }
        let env: Envelope<SessionInfo> = self.post("/session", &body).await?;
        Ok(env.data)
    }

    /// 读取单个会话（刷新运行态 / 归档状态用）。
    pub async fn get_session(&self, session_id: &str) -> anyhow::Result<SessionInfo> {
        let env: Envelope<SessionInfo> = self.get(&format!("/session/{session_id}")).await?;
        Ok(env.data)
    }

    /// 改会话的权限规则集（`session.permissions`）。
    ///
    /// 服务端按字段覆盖：传空数组就是清空规则（回到「每次都问」）。
    /// 传 `null` 是「不修改」，所以清空必须用空数组。
    pub async fn set_session_permissions(
        &self,
        session_id: &str,
        rules: &[PermissionRule],
    ) -> anyhow::Result<()> {
        let body = json!({ "permissions": rules });
        self.empty_request(
            reqwest::Method::PATCH,
            &format!("/session/{session_id}"),
            Some(&body),
        )
        .await
    }

    /// 更新会话（标题 / 归档状态 / 元数据）。服务端返回 204。
    pub async fn update_session(
        &self,
        session_id: &str,
        title: Option<&str>,
        archived: Option<bool>,
        metadata: Option<&Value>,
    ) -> anyhow::Result<()> {
        // 只发送真正要改的字段：服务端按字段覆盖，省略的保持原值
        let mut body = serde_json::Map::new();
        if let Some(t) = title {
            body.insert("title".into(), json!(t));
        }
        if let Some(a) = archived {
            body.insert("archived".into(), json!(a));
        }
        if let Some(m) = metadata {
            body.insert("metadata".into(), m.clone());
        }
        self.empty_request(
            reqwest::Method::PATCH,
            &format!("/session/{session_id}"),
            Some(&Value::Object(body)),
        )
        .await
    }

    /// 删除会话。服务端返回 204。
    pub async fn delete_session(&self, session_id: &str) -> anyhow::Result<()> {
        self.empty_request(reqwest::Method::DELETE, &format!("/session/{session_id}"), None)
            .await
    }

    /// 发送一条用户消息。服务端立即受理并异步调度 agent loop，
    /// 生成内容通过 `/api/event` 的 `session.text.delta` 等事件推送。
    ///
    /// `files` 走引擎 2.3.2 的附件契约：`uri` 必须是 `file://` 绝对路径，
    /// `name` 只是给模型看的名字。空数组不写进请求体。
    ///
    /// `skills` / `agents` 是引擎 2.3.2 契约里的可选挂载项：
    /// 技能按 id 挂载、agent 按名字挂载，同样为空就不写进请求体。
    pub async fn send_prompt(
        &self,
        session_id: &str,
        text: &str,
        files: Option<&[PromptFile]>,
        skills: Option<&[PromptSkill]>,
        agents: Option<&[PromptAgent]>,
    ) -> anyhow::Result<Value> {
        let mut body = json!({ "text": text });
        if let Some(files) = files {
            if !files.is_empty() {
                body["files"] = json!(files);
            }
        }
        if let Some(skills) = skills {
            if !skills.is_empty() {
                body["skills"] = json!(skills);
            }
        }
        if let Some(agents) = agents {
            if !agents.is_empty() {
                body["agents"] = json!(agents);
            }
        }
        let env: Envelope<Value> = self
            .post(&format!("/session/{session_id}/prompt"), &body)
            .await?;
        Ok(env.data)
    }

    /// 中断当前会话正在执行的 agent loop。空闲会话会返回成功的 no-op。
    pub async fn interrupt(&self, session_id: &str) -> anyhow::Result<bool> {
        let env: Envelope<InterruptResponse> = self
            .post(
                &format!("/session/{session_id}/interrupt"),
                &json!({}),
            )
            .await?;
        Ok(env.data.interrupted)
    }

    /// 列出引擎可用的模型。
    pub async fn list_models(&self) -> anyhow::Result<Vec<ModelInfo>> {
        let env: Envelope<Vec<ModelInfo>> = self.get("/model").await?;
        Ok(env.data)
    }

    /// 引擎的默认模型（没配置时为 None）。
    pub async fn default_model(&self) -> anyhow::Result<Option<ModelInfo>> {
        let env: Envelope<Option<ModelInfo>> = self.get("/model/default").await?;
        Ok(env.data)
    }

    /// 切换会话使用的模型（可带推理档位）。服务端返回 204。
    ///
    /// 引擎不校验模型 id：传了不存在的 id 也照样收下，
    /// 真正用的时候才会在调用服务商那一步失败。
    pub async fn set_session_model(&self, session_id: &str, model: &ModelRef) -> anyhow::Result<()> {
        self.empty_request(
            reqwest::Method::POST,
            &format!("/session/{session_id}/model"),
            Some(&json!({ "model": model })),
        )
        .await
    }

    /// 列出 agent（模式）。
    pub async fn list_agents(&self) -> anyhow::Result<Vec<AgentInfo>> {
        let env: Envelope<Vec<AgentInfo>> = self.get("/agent").await?;
        Ok(env.data)
    }

    /// 切换会话使用的 agent（模式）。服务端返回 204。
    pub async fn set_session_agent(&self, session_id: &str, agent: &str) -> anyhow::Result<()> {
        self.empty_request(
            reqwest::Method::POST,
            &format!("/session/{session_id}/agent"),
            Some(&json!({ "agent": agent })),
        )
        .await
    }

    /// 列出会话中待用户授权的请求（执行命令、读写文件等）。
    pub async fn list_permissions(
        &self,
        session_id: &str,
    ) -> anyhow::Result<Vec<PermissionRequest>> {
        let env: Envelope<Vec<PermissionRequest>> =
            self.get(&format!("/session/{session_id}/permission")).await?;
        Ok(env.data)
    }

    /// 回复授权请求。服务端返回 204（无响应体），所以不能走 JSON 解析的 `post`。
    pub async fn reply_permission(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
        message: Option<String>,
    ) -> anyhow::Result<()> {
        let mut body = json!({ "decision": decision });
        if let Some(m) = message {
            body["message"] = json!(m);
        }
        self.empty_request(
            reqwest::Method::POST,
            &format!("/session/{session_id}/permission/{request_id}/reply"),
            Some(&body),
        )
        .await
    }

    /// 列出工作区里被改动过的文件。
    pub async fn session_diffs(&self, session_id: &str) -> anyhow::Result<Vec<FileDiff>> {
        let env: Envelope<Vec<FileDiff>> = self.get(&format!("/session/{session_id}/diff")).await?;
        Ok(env.data)
    }

    /// 引擎自身的信息（版本、监听地址、是否支持持久 PTY）。
    pub async fn server_info(&self) -> anyhow::Result<ServerInfo> {
        let raw: RawServerInfo = self.get("/info").await?;
        Ok(ServerInfo {
            version: raw.version,
            pid: raw.pid,
            hostname: raw.hostname,
            urls: raw.urls,
            tmp: raw.paths.map(|p| p.tmp).unwrap_or_default(),
            persistent_pty: raw
                .capabilities
                .and_then(|c| c.persistent_pty),
        })
    }

    /// 列出工作区里的技能。
    pub async fn list_skills(&self, directory: &str) -> anyhow::Result<Vec<SkillInfo>> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query("/skill", &query)?;
        let env: LocatedEnvelope<Vec<SkillInfo>> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 列出工作区里可用的集成（模型服务商等）。
    pub async fn list_integrations(&self, directory: &str) -> anyhow::Result<Vec<IntegrationInfo>> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query("/integration", &query)?;
        let env: LocatedEnvelope<Vec<IntegrationInfo>> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 列出系统里可用的 shell。
    ///
    /// 这个端点没有 `{ data }` 外壳，直接就是一个数组。
    pub async fn list_shells(&self) -> anyhow::Result<Vec<ShellOption>> {
        self.get("/config/shell").await
    }

    /// 列出会话里等着用户填的表单。
    pub async fn list_forms(&self, session_id: &str) -> anyhow::Result<Vec<FormInfo>> {
        let env: Envelope<Vec<FormInfo>> = self.get(&format!("/session/{session_id}/form")).await?;
        Ok(env.data)
    }

    /// 回答表单。服务端返回 204（无响应体）。
    ///
    /// 答案必须包在 `answer` 里，字段名是表单字段的 key。
    pub async fn reply_form(
        &self,
        session_id: &str,
        form_id: &str,
        answer: serde_json::Map<String, Value>,
    ) -> anyhow::Result<()> {
        self.empty_request(
            reqwest::Method::POST,
            &format!("/session/{session_id}/form/{form_id}/reply"),
            Some(&json!({ "answer": Value::Object(answer) })),
        )
        .await
    }

    /// 取消表单：不回答，直接作废。服务端返回 204。
    ///
    /// `message` 是给 agent 的说明（可选），走 query 参数。
    pub async fn cancel_form(
        &self,
        session_id: &str,
        form_id: &str,
        message: Option<&str>,
    ) -> anyhow::Result<()> {
        let query: Vec<(&str, String)> = message
            .filter(|m| !m.is_empty())
            .map(|m| vec![("message", m.to_string())])
            .unwrap_or_default();
        let url = self.url_with_query(&format!("/session/{session_id}/form/{form_id}"), &query)?;
        self.empty_request_at(reqwest::Method::DELETE, &url, None).await
    }

    /// 列出工作区目录下的内容。
    ///
    /// `path` 为 None 表示工作区根目录：契约里根目录就是不传 path，
    /// 传空串会被当成一个相对路径。
    pub async fn list_dir(
        &self,
        directory: &str,
        path: Option<&str>,
    ) -> anyhow::Result<Vec<FsEntry>> {
        let mut query: Vec<(&str, String)> = vec![("location[directory]", directory.to_string())];
        if let Some(p) = path {
            if !p.is_empty() {
                query.push(("path", p.to_string()));
            }
        }
        let url = self.url_with_query("/fs/list", &query)?;
        let env: Envelope<Vec<FsEntry>> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 在工作区里按名字搜文件。
    pub async fn find_files(
        &self,
        directory: &str,
        query: &str,
        limit: u32,
    ) -> anyhow::Result<Vec<FsEntry>> {
        let q: Vec<(&str, String)> = vec![
            ("location[directory]", directory.to_string()),
            ("query", query.to_string()),
            ("limit", limit.to_string()),
        ];
        let url = self.url_with_query("/fs/find", &q)?;
        let env: Envelope<Vec<FsEntry>> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 读一个文件的内容。
    ///
    /// 二进制（带 NUL 字节）与超长文件都不进预览，只回原因给界面说清楚。
    pub async fn read_file(&self, directory: &str, path: &str) -> anyhow::Result<FileContent> {
        let mut url = reqwest::Url::parse(&format!("{}/api/fs/read", self.base_url))?;
        {
            let mut segments = url
                .path_segments_mut()
                .map_err(|_| anyhow::anyhow!("拼不出文件地址"))?;
            // 路径按段拼：每一段单独编码，中文与空格才不会把 URL 弄坏
            for seg in path.split(['/', '\\']).filter(|s| !s.is_empty()) {
                segments.push(seg);
            }
        }
        url.query_pairs_mut()
            .append_pair("location[directory]", directory);
        let bytes = self.get_bytes(url.as_str()).await?;
        let size = bytes.len();
        if size > TEXT_PREVIEW_LIMIT {
            return Ok(FileContent::TooLarge { size });
        }
        if bytes.contains(&0) {
            return Ok(FileContent::Binary { size });
        }
        match String::from_utf8(bytes) {
            Ok(text) => Ok(FileContent::Text { text }),
            Err(_) => Ok(FileContent::Binary { size }),
        }
    }

    /// 读取会话历史并拍平为卡片片段。
    ///
    /// 片段 ID 与实时事件保持一致（`{消息ID}:{类型}:{序号}` / 工具用 call ID），
    /// 这样会话进行中重新打开也不会出现两张重复卡片。
    pub async fn messages(&self, session_id: &str) -> anyhow::Result<Vec<HistoryPart>> {
        let mut env: Envelope<Vec<RawMessage>> =
            self.get(&format!("/session/{session_id}/message")).await?;

        // API 按最新在前返回，前端时间线需要正序
        env.data.reverse();

        let mut parts = Vec::new();
        for msg in env.data {
            flatten_message(msg, &mut parts);
        }
        Ok(parts)
    }

    // ── 终端（PTY）──────────────────────────────────────────────────────

    /// 列出工作区里的终端。
    pub async fn list_ptys(&self, directory: &str) -> anyhow::Result<Vec<PtyInfo>> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query("/pty", &query)?;
        let env: LocatedEnvelope<Vec<PtyInfo>> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 新建一个终端。
    pub async fn create_pty(
        &self,
        directory: &str,
        input: &PtyCreateInput,
    ) -> anyhow::Result<PtyInfo> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query("/pty", &query)?;
        let env: LocatedEnvelope<PtyInfo> = self.post_at(&url, input).await?;
        Ok(env.data)
    }

    /// 读一个终端的状态。
    pub async fn get_pty(&self, directory: &str, pty_id: &str) -> anyhow::Result<PtyInfo> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query(&format!("/pty/{pty_id}"), &query)?;
        let env: LocatedEnvelope<PtyInfo> = self.get_at(&url).await?;
        Ok(env.data)
    }

    /// 改终端：标题与尺寸（尺寸变了要重画，终端才知道该折行到哪）。
    ///
    /// 服务端返回 200 与最新的终端信息。
    pub async fn update_pty(
        &self,
        directory: &str,
        pty_id: &str,
        title: Option<&str>,
        size: Option<PtySize>,
    ) -> anyhow::Result<PtyInfo> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query(&format!("/pty/{pty_id}"), &query)?;
        // 只发真正要改的字段：契约里 title / size 都是可选的
        let mut body = serde_json::Map::new();
        if let Some(t) = title {
            body.insert("title".into(), json!(t));
        }
        if let Some(s) = size {
            body.insert("size".into(), json!({ "cols": s.cols, "rows": s.rows }));
        }
        let env: LocatedEnvelope<PtyInfo> = self.put_at(&url, &Value::Object(body)).await?;
        Ok(env.data)
    }

    /// 关掉一个终端（服务端返回 204）。
    pub async fn delete_pty(&self, directory: &str, pty_id: &str) -> anyhow::Result<()> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query(&format!("/pty/{pty_id}"), &query)?;
        self.empty_request_at(reqwest::Method::DELETE, &url, None).await
    }

    /// 取一次终端连接票据。
    ///
    /// 这个端点必须带 `x-opencode-ticket: 1` 头：引擎靠它区分
    /// 「普通 HTTP 调用」与「准备开 WebSocket 的调用」，没有这个头会被拒。
    /// 票据只有 60 秒有效，每次连接前都要现取。
    pub async fn pty_connect_token(
        &self,
        directory: &str,
        pty_id: &str,
    ) -> anyhow::Result<PtyTicket> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query(&format!("/pty/{pty_id}/connect-token"), &query)?;
        let resp = self
            .http
            .post(url)
            .basic_auth("opencode", Some(&self.password))
            .header("x-opencode-ticket", "1")
            .send()
            .await?
            .error_for_status()?;
        let env: LocatedEnvelope<PtyTicket> = resp.json().await?;
        Ok(env.data)
    }

    // ── 集成与后台任务 ────────────────────────────────────────────────

    /// 用 API Key 接上一个集成（`POST /api/integration/{id}/connect/key`）。
    ///
    /// 引擎把密钥收进自己的凭据库，成功返回 204。
    pub async fn connect_key(
        &self,
        directory: &str,
        integration_id: &str,
        key: &str,
    ) -> anyhow::Result<()> {
        let query = vec![("location[directory]", directory.to_string())];
        let url = self.url_with_query(
            &format!("/integration/{integration_id}/connect/key"),
            &query,
        )?;
        self.empty_request_at(
            reqwest::Method::POST,
            &url,
            Some(&json!({ "key": key })),
        )
        .await
    }

    /// 重新加载工作区配置（`POST /api/location/reload`）。
    ///
    /// 改了工作区里的配置文件（AGENTS.md 之类）之后调它，引擎才会重新读一遍。
    /// 这个端点不接受目录参数：它重建的是所有已加载的工作区。
    pub async fn reload_location(&self) -> anyhow::Result<()> {
        self.empty_request(reqwest::Method::POST, "/location/reload", None)
            .await
    }

    /// 列出后台任务（`GET /api/experimental/job`）。
    ///
    /// 这个接口属于引擎的 experimental 契约：旧引擎会 404，调用方要能降级为空列表。
    ///
    /// `session_id` 给了就只查这个会话的，并且带上子代理的任务 ——
    /// 图片任务常常跑在子会话里，只查主会话会漏掉。
    pub async fn list_jobs(
        &self,
        session_id: Option<&str>,
        kind: Option<&str>,
        status: Option<&str>,
    ) -> anyhow::Result<Vec<JobInfo>> {
        let mut query: Vec<(&str, String)> = Vec::new();
        if let Some(id) = session_id {
            query.push(("sessionID", id.to_string()));
            query.push(("descendants", "true".to_string()));
        }
        if let Some(k) = kind {
            query.push(("kind", k.to_string()));
        }
        if let Some(s) = status {
            query.push(("status", s.to_string()));
        }
        let url = self.url_with_query("/experimental/job", &query)?;
        let env: Envelope<Vec<JobInfo>> = self.get_at(&url).await?;
        Ok(env.data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 拍平一条助手消息：文本、推理、工具各成一段。
    fn flatten_assistant(json: &str) -> Vec<HistoryPart> {
        let msg: RawMessage = serde_json::from_str(json).expect("消息 JSON 应当能解析");
        let mut parts = Vec::new();
        flatten_message(msg, &mut parts);
        parts
    }

    /// 推理块自带起止时间：思考时长直接用它，不用自己估。
    #[test]
    fn 推理块带着分段时间() {
        let parts = flatten_assistant(
            r#"{
                "id": "msg_1",
                "type": "assistant",
                "content": [
                    {
                        "type": "reasoning",
                        "text": "先看看目录",
                        "time": { "created": 1000, "completed": 3500 }
                    }
                ]
            }"#,
        );
        assert_eq!(parts.len(), 1);
        let p = &parts[0];
        assert_eq!(p.kind, "thinking");
        assert_eq!(p.text, "先看看目录");
        let time = p.time.as_ref().expect("推理块应当带时间");
        assert_eq!(time.created, Some(1000));
        assert_eq!(time.completed, Some(3500));
    }

    /// 还没跑完的推理块只有 created：前端据此把时长一直往上加。
    #[test]
    fn 推理块进行中没有结束时间() {
        let parts = flatten_assistant(
            r#"{
                "id": "msg_2",
                "type": "assistant",
                "content": [
                    { "type": "reasoning", "text": "还在想", "time": { "created": 42 } }
                ]
            }"#,
        );
        assert_eq!(parts.len(), 1);
        let time = parts[0].time.as_ref().expect("推理块应当带时间");
        assert_eq!(time.created, Some(42));
        assert_eq!(time.completed, None);
    }

    /// 工具块也带时间，工具名与摘要照旧。
    #[test]
    fn 工具块带着分段时间与摘要() {
        let parts = flatten_assistant(
            r#"{
                "id": "msg_3",
                "type": "assistant",
                "content": [
                    {
                        "type": "tool",
                        "id": "call_1",
                        "name": "shell",
                        "state": {
                            "status": "completed",
                            "input": { "command": "ls" }
                        },
                        "time": { "created": 10, "completed": 20 }
                    }
                ]
            }"#,
        );
        assert_eq!(parts.len(), 1);
        let p = &parts[0];
        assert_eq!(p.kind, "tool");
        assert_eq!(p.id, "call_1");
        assert_eq!(p.tool_name.as_deref(), Some("shell"));
        assert_eq!(p.tool_summary.as_deref(), Some("ls"));
        // 入参原样带着：卡片里「输入」那一段直接用它
        let input = p.tool_input.as_ref().expect("工具块应当带着入参");
        assert_eq!(input.get("command").and_then(Value::as_str), Some("ls"));
        let time = p.time.as_ref().expect("工具块应当带时间");
        assert_eq!(time.created, Some(10));
        assert_eq!(time.completed, Some(20));
    }

    /// 文本块一般不带时间：没有就给 None，别编一个出来。
    #[test]
    fn 文本块没有时间() {
        let parts = flatten_assistant(
            r#"{
                "id": "msg_4",
                "type": "assistant",
                "content": [{ "type": "text", "text": "好了" }]
            }"#,
        );
        assert_eq!(parts.len(), 1);
        assert_eq!(parts[0].kind, "assistant");
        assert!(parts[0].time.is_none());
    }

    /// 失败的回合要留在时间线上，并标成 error。
    #[test]
    fn 失败回合变成状态片段() {
        let msg: RawMessage = serde_json::from_str(
            r#"{
                "id": "msg_5",
                "type": "idle",
                "outcome": "failed",
                "error": { "message": "模型不可用" }
            }"#,
        )
        .expect("消息 JSON 应当能解析");
        let mut parts = Vec::new();
        flatten_message(msg, &mut parts);
        assert_eq!(parts.len(), 1);
        assert_eq!(parts[0].kind, "status");
        assert_eq!(parts[0].status.as_deref(), Some("error"));
        assert_eq!(parts[0].text, "模型不可用");
    }

    /// 正常结束的回合不留片段：时间线上不该多出一行。
    #[test]
    fn 正常回合不留片段() {
        let msg: RawMessage =
            serde_json::from_str(r#"{ "id": "msg_6", "type": "idle", "outcome": "succeeded" }"#)
                .expect("消息 JSON 应当能解析");
        let mut parts = Vec::new();
        flatten_message(msg, &mut parts);
        assert!(parts.is_empty());
    }
}
