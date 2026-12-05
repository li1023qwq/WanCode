//! 引擎的全局配置：默认模型、全局权限预设、回答语言。
//!
//! WanCode 只写自己隔离目录里的两份上游文件，不碰内核、不碰共用配置：
//!   <engine home>/config/opencode/opencode.json —— 上游配置（model / permissions）
//!   <engine home>/config/opencode/AGENTS.md     —— 上游全局指令文件
//!
//! 引擎只提供只读的 `GET /api/config`，没有写接口，所以设置只能落到文件上；
//! 好在引擎会监听这两个文件，改完即时生效，不用重启。
//!
//! 权限规则的形状与引擎一致（`action` / `resource` / `effect`），
//! 见上游 `Permission.Rule`：配置文件里的 `permissions` 是一条规则数组。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use thiserror::Error;

/// 托管块标记：AGENTS.md 里 WanCode 自己写的那段中文约定。
pub const MARK_BEGIN: &str = "<!-- WANCODE:BEGIN -->";
pub const MARK_END: &str = "<!-- WANCODE:END -->";

/// 中文回复约定：写进 AGENTS.md 的托管块。
const LANGUAGE_BLOCK: &str = concat!(
    "<!-- WANCODE:BEGIN -->\n",
    "## WanCode 回复约定\n",
    "\n",
    "- 始终使用简体中文回复用户，即使提问是英文也用中文回答。\n",
    "- 代码、命令、文件名、API 名称、报错原文保持原文，不要翻译。\n",
    "- 计划与总结用短句中文说明「做什么、为什么、怎么验证」。\n",
    "<!-- WANCODE:END -->"
);

/// 一条权限规则（与上游 `Permission.Rule` 同形）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PermissionRule {
    pub action: String,
    pub resource: String,
    pub effect: String,
}

/// 规则的字面量写法：预设表是编译期常量，用不着分配。
#[derive(Debug, Clone, Copy)]
pub struct RuleSpec {
    pub action: &'static str,
    pub resource: &'static str,
    pub effect: &'static str,
}

/// 一个全局权限预设。
#[derive(Debug, Clone, Copy)]
pub struct Preset {
    /// 预设 key：写进配置文件的是它，界面也用它选中。
    pub key: &'static str,
    /// 界面文案。
    pub label: &'static str,
    /// 规则集：空表示不额外拦截（配置文件里删掉 `permissions` 键）。
    pub rules: &'static [RuleSpec],
}

/// 全局权限预设表。顺序即优先级：先命中的先选。
pub const PRESETS: &[Preset] = &[
    Preset {
        key: "follow",
        label: "跟随默认（不额外拦截）",
        rules: &[],
    },
    Preset {
        key: "shell",
        label: "执行命令前先问我",
        rules: &[RuleSpec {
            action: "shell",
            resource: "*",
            effect: "ask",
        }],
    },
    Preset {
        key: "write",
        label: "改文件和执行命令都先问我",
        rules: &[
            RuleSpec {
                action: "edit",
                resource: "*",
                effect: "ask",
            },
            RuleSpec {
                action: "shell",
                resource: "*",
                effect: "ask",
            },
        ],
    },
];

/// 预设的规则集（引擎格式）。
pub fn preset_rules(key: &str) -> Option<Vec<PermissionRule>> {
    PRESETS
        .iter()
        .find(|p| p.key == key)
        .map(|p| {
            p.rules
                .iter()
                .map(|r| PermissionRule {
                    action: r.action.to_string(),
                    resource: r.resource.to_string(),
                    effect: r.effect.to_string(),
                })
                .collect()
        })
}

/// 引擎全局配置的读回结果。
#[derive(Debug, Clone, Default, Serialize)]
pub struct EngineConfig {
    /// 默认模型：`provider/model`；None = 引擎自己挑。
    pub model: Option<String>,
    /// 全局权限规则集（配置文件里的原文）。
    pub permissions: Vec<PermissionRule>,
    /// 命中的预设 key；`custom` 表示配置文件里是自定义规则。
    pub preset: String,
    /// 是否开启中文回复。
    pub language_on: bool,
    /// 配置文件损坏：界面要提示用户自己修。
    pub broken: bool,
}

/// 要改的字段：None = 不动。
#[derive(Debug, Clone, Default)]
pub struct Patch {
    /// 默认模型；Some("") = 改回自动选择。
    pub model: Option<String>,
    /// 全局权限预设 key。
    pub preset: Option<String>,
    /// 是否开启中文回复。
    pub language: Option<bool>,
}

/// 读写引擎全局配置时出的问题。
#[derive(Debug, Error)]
pub enum EngineConfigError {
    #[error("读写失败：{0}")]
    Io(#[from] std::io::Error),
    #[error("配置格式有误：{0}")]
    Json(#[from] serde_json::Error),
    #[error("未知的权限预设：{0}")]
    UnknownPreset(String),
    /// 配置文件解析不了：不覆盖，交给用户自己修。
    #[error("配置文件格式有误，请先修复 {0}")]
    BrokenConfig(PathBuf),
}

/// 上游配置目录：`<engine home>/config/opencode`。
pub fn config_dir(engine_home: &Path) -> PathBuf {
    engine_home.join("config").join("opencode")
}

/// 上游配置文件。
pub fn config_file(engine_home: &Path) -> PathBuf {
    config_dir(engine_home).join("opencode.json")
}

/// 上游全局指令文件。
pub fn agents_file(engine_home: &Path) -> PathBuf {
    config_dir(engine_home).join("AGENTS.md")
}

/// 读引擎的全局配置。
pub fn read(engine_home: &Path) -> EngineConfig {
    let file = config_file(engine_home);
    let (model, permissions, custom, broken) = read_json(&file);
    EngineConfig {
        model,
        preset: if custom {
            "custom".to_string()
        } else {
            match_preset(&permissions).unwrap_or("custom").to_string()
        },
        permissions,
        language_on: has_language_block(engine_home),
        broken,
    }
}

/// 写引擎的全局配置，返回写完之后的读回结果。
///
/// `model` / `preset` 落到上游配置文件，`language` 落到 AGENTS.md 的托管块。
/// 只有 patch 里明确带了 `language` 才动 AGENTS.md ——
/// 否则改个模型就会把中文约定误清掉。
pub fn write(engine_home: &Path, patch: &Patch) -> Result<EngineConfig, EngineConfigError> {
    let dir = config_dir(engine_home);
    std::fs::create_dir_all(&dir)?;

    let file = config_file(engine_home);
    let mut map = read_object(&file)?;

    if let Some(model) = &patch.model {
        let value = model.trim();
        if value.is_empty() {
            map.remove("model");
        } else {
            map.insert("model".to_string(), Value::String(value.to_string()));
        }
    }

    if let Some(key) = &patch.preset {
        let rules = preset_rules(key).ok_or_else(|| EngineConfigError::UnknownPreset(key.clone()))?;
        if rules.is_empty() {
            map.remove("permissions");
        } else {
            let items: Vec<Value> = rules
                .iter()
                .map(|r| {
                    serde_json::json!({
                        "action": r.action,
                        "resource": r.resource,
                        "effect": r.effect,
                    })
                })
                .collect();
            map.insert("permissions".to_string(), Value::Array(items));
        }
    }

    let text = serde_json::to_string_pretty(&Value::Object(map))?;
    std::fs::write(&file, format!("{text}\n"))?;

    if let Some(on) = patch.language {
        set_language_block(engine_home, on)?;
    }

    Ok(read(engine_home))
}

/// 首次启动时保证中文约定在位；已有托管块就不动用户内容。
pub fn ensure_language_block(engine_home: &Path) -> bool {
    if has_language_block(engine_home) {
        return false;
    }
    set_language_block(engine_home, true).is_ok()
}

/// AGENTS.md 里是否已有托管块。
pub fn has_language_block(engine_home: &Path) -> bool {
    let text = match std::fs::read_to_string(agents_file(engine_home)) {
        Ok(t) => t,
        Err(_) => return false,
    };
    block_range(&text).is_some()
}

/// 读上游配置文件：只取 model / permissions 两个键。
///
/// 返回 (model, rules, 自定义规则, 文件损坏)。
fn read_json(file: &Path) -> (Option<String>, Vec<PermissionRule>, bool, bool) {
    let text = match std::fs::read_to_string(file) {
        Ok(t) => t,
        // 文件还没有：这是干净状态，不是错误
        Err(_) => return (None, Vec::new(), false, false),
    };
    if text.trim().is_empty() {
        return (None, Vec::new(), false, false);
    }
    let value: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => return (None, Vec::new(), false, true),
    };
    let map = match value.as_object() {
        Some(m) => m,
        None => return (None, Vec::new(), false, true),
    };

    let model = match map.get("model") {
        Some(Value::String(s)) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        // { providerID, model } 形态：折回 "provider/model"
        Some(Value::Object(o)) => {
            let provider = o.get("providerID").and_then(|v| v.as_str());
            let id = o.get("model").and_then(|v| v.as_str());
            match (provider, id) {
                (Some(p), Some(m)) => Some(format!("{p}/{m}")),
                _ => None,
            }
        }
        _ => None,
    };

    let (permissions, custom) = match map.get("permissions") {
        Some(Value::Array(items)) => {
            let rules: Vec<PermissionRule> = items.iter().filter_map(parse_rule).collect();
            // 数组里有认不出的项：按自定义规则处理，不当成某个预设
            let custom = rules.len() != items.len();
            (rules, custom)
        }
        Some(_) => (Vec::new(), true),
        None => (Vec::new(), false),
    };

    (model, permissions, custom, false)
}

/// 读上游配置文件本体（写的时候要保留别的键）。
fn read_object(file: &Path) -> Result<Map<String, Value>, EngineConfigError> {
    let text = match std::fs::read_to_string(file) {
        Ok(t) => t,
        Err(_) => return Ok(Map::new()),
    };
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    let value: Value = serde_json::from_str(&text)
        // 解析不了就不覆盖：用户的密钥、MCP 配置都在这个文件里
        .map_err(|_| EngineConfigError::BrokenConfig(file.to_path_buf()))?;
    match value {
        Value::Object(map) => Ok(map),
        // 不是对象的配置：当成空的处理
        _ => Ok(Map::new()),
    }
}

/// 读一份规则；认不出的项返回 None。
fn parse_rule(value: &Value) -> Option<PermissionRule> {
    let obj = value.as_object()?;
    let action = obj.get("action").and_then(|v| v.as_str())?;
    let resource = obj.get("resource").and_then(|v| v.as_str()).unwrap_or("*");
    let effect = obj.get("effect").and_then(|v| v.as_str()).unwrap_or("ask");
    Some(PermissionRule {
        action: action.to_string(),
        resource: resource.to_string(),
        effect: effect.to_string(),
    })
}

/// 规则集命中哪个预设；命中不了就是自定义。
fn match_preset(rules: &[PermissionRule]) -> Option<&'static str> {
    PRESETS
        .iter()
        .find(|preset| {
            preset.rules.len() == rules.len()
                && preset
                    .rules
                    .iter()
                    .zip(rules)
                    .all(|(spec, rule)| {
                        spec.action == rule.action
                            && spec.resource == rule.resource
                            && spec.effect == rule.effect
                    })
        })
        .map(|preset| preset.key)
}

/// 只替换托管块，用户在 AGENTS.md 里自己写的内容原样保留。
fn set_language_block(engine_home: &Path, on: bool) -> Result<(), EngineConfigError> {
    let dir = config_dir(engine_home);
    std::fs::create_dir_all(&dir)?;
    let file = agents_file(engine_home);
    let current = std::fs::read_to_string(&file).unwrap_or_default();
    let rest = strip_block(&current);
    let trimmed = rest.trim();

    if !on {
        let out = if trimmed.is_empty() {
            String::new()
        } else {
            format!("{trimmed}\n")
        };
        std::fs::write(&file, out)?;
        return Ok(());
    }

    if has_language_block(engine_home) {
        return Ok(());
    }
    let out = if trimmed.is_empty() {
        format!("{LANGUAGE_BLOCK}\n")
    } else {
        format!("{trimmed}\n\n{LANGUAGE_BLOCK}\n")
    };
    std::fs::write(&file, out)?;
    Ok(())
}

/// 托管块的范围（字节下标，含标记本身）。
fn block_range(text: &str) -> Option<(usize, usize)> {
    let start = text.find(MARK_BEGIN)?;
    let end = text.find(MARK_END)? + MARK_END.len();
    if end <= start {
        return None;
    }
    Some((start, end))
}

/// 去掉托管块，顺手把留下的连续空行压回两行。
fn strip_block(text: &str) -> String {
    let Some((start, end)) = block_range(text) else {
        return text.to_string();
    };
    let mut joined = String::with_capacity(text.len());
    joined.push_str(&text[..start]);
    joined.push_str(&text[end..]);
    squeeze_blank_lines(&joined)
}

/// 三行以上的空行压成两行。
fn squeeze_blank_lines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut newlines = 0usize;
    for ch in text.chars() {
        if ch == '\n' {
            newlines += 1;
            continue;
        }
        if newlines > 0 {
            push_newlines(&mut out, newlines);
            newlines = 0;
        }
        out.push(ch);
    }
    if newlines > 0 {
        push_newlines(&mut out, newlines);
    }
    out
}

/// 写入 n 个换行；三行以上压成两行。
fn push_newlines(out: &mut String, n: usize) {
    let n = if n >= 3 { 2 } else { n };
    for _ in 0..n {
        out.push('\n');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("wancode-engine-config-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn empty_home_reads_as_defaults() {
        let home = temp_home("empty");
        let cfg = read(&home);
        assert!(cfg.model.is_none());
        assert_eq!(cfg.preset, "follow");
        assert!(!cfg.language_on);
        assert!(!cfg.broken);
    }

    #[test]
    fn write_model_and_preset_land_in_config_file() {
        let home = temp_home("write");
        let mut patch = Patch {
            model: Some("anthropic/claude-sonnet-4-5".to_string()),
            preset: Some("write".to_string()),
            ..Default::default()
        };
        let cfg = write(&home, &patch).unwrap();
        assert_eq!(cfg.model.as_deref(), Some("anthropic/claude-sonnet-4-5"));
        assert_eq!(cfg.preset, "write");
        assert_eq!(cfg.permissions.len(), 2);

        let raw = std::fs::read_to_string(config_file(&home)).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(value["model"], Value::String("anthropic/claude-sonnet-4-5".into()));
        assert_eq!(value["permissions"][0]["action"], Value::String("edit".into()));

        // 改回自动选择：删掉 model 键
        patch.model = Some(String::new());
        let cfg = write(&home, &patch).unwrap();
        assert!(cfg.model.is_none());
        let raw = std::fs::read_to_string(config_file(&home)).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert!(value.get("model").is_none());
        // 权限预设没动，还留着
        assert!(value.get("permissions").is_some());
    }

    #[test]
    fn follow_preset_removes_permissions_key() {
        let home = temp_home("follow");
        let _ = write(
            &home,
            &Patch {
                preset: Some("shell".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        let cfg = write(
            &home,
            &Patch {
                preset: Some("follow".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cfg.preset, "follow");
        let raw = std::fs::read_to_string(config_file(&home)).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert!(value.get("permissions").is_none());
    }

    #[test]
    fn unknown_preset_is_rejected() {
        let home = temp_home("unknown");
        let err = write(
            &home,
            &Patch {
                preset: Some("nope".to_string()),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert!(matches!(err, EngineConfigError::UnknownPreset(_)));
    }

    #[test]
    fn language_block_keeps_user_content() {
        let home = temp_home("language");
        let dir = config_dir(&home);
        std::fs::create_dir_all(&dir).unwrap();
        let agents = agents_file(&home);
        std::fs::write(&agents, "# 我的约定\n\n记得先跑测试。\n").unwrap();

        let cfg = write(
            &home,
            &Patch {
                language: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(cfg.language_on);

        let text = std::fs::read_to_string(&agents).unwrap();
        assert!(text.contains("记得先跑测试。"));
        assert!(text.contains(MARK_BEGIN));

        // 关掉：只摘掉托管块，用户内容留着
        let cfg = write(
            &home,
            &Patch {
                language: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!cfg.language_on);
        let text = std::fs::read_to_string(&agents).unwrap();
        assert!(text.contains("记得先跑测试。"));
        assert!(!text.contains(MARK_BEGIN));
    }

    #[test]
    fn writing_model_does_not_touch_language_block() {
        let home = temp_home("keep-language");
        write(
            &home,
            &Patch {
                language: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let cfg = write(
            &home,
            &Patch {
                model: Some("openai/gpt-5".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(cfg.language_on);
    }

    #[test]
    fn ensure_language_block_is_idempotent() {
        let home = temp_home("ensure");
        assert!(ensure_language_block(&home));
        assert!(!ensure_language_block(&home));
        assert!(read(&home).language_on);
    }

    #[test]
    fn broken_config_is_reported_and_not_overwritten() {
        let home = temp_home("broken");
        let dir = config_dir(&home);
        std::fs::create_dir_all(&dir).unwrap();
        let file = config_file(&home);
        std::fs::write(&file, "{ this is not json").unwrap();

        let cfg = read(&home);
        assert!(cfg.broken);

        let err = write(
            &home,
            &Patch {
                model: Some("a/b".to_string()),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert!(matches!(err, EngineConfigError::BrokenConfig(_)));
        // 原文件还在，没被冲掉
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "{ this is not json"
        );
    }

    #[test]
    fn custom_rules_are_not_matched_to_a_preset() {
        let home = temp_home("custom");
        let dir = config_dir(&home);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            config_file(&home),
            r#"{"permissions":[{"action":"webfetch","resource":"*","effect":"deny"}]}"#,
        )
        .unwrap();
        let cfg = read(&home);
        assert_eq!(cfg.preset, "custom");
        assert_eq!(cfg.permissions.len(), 1);
        assert_eq!(cfg.permissions[0].effect, "deny");
    }
}
