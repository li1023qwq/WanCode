//! 应用配置：主题、模型提供商、工作区。

use serde::{Deserialize, Serialize};

/// 设计令牌：深浅色两套，Apple/Codex 卡片风格。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Theme {
    pub name: &'static str,
    /// 窗口背景（低饱和度底色）
    pub background: &'static str,
    /// 卡片背景
    pub card: &'static str,
    /// 卡片描边
    pub card_stroke: &'static str,
    /// 主文字 / 次要文字
    pub text_primary: &'static str,
    pub text_secondary: &'static str,
    /// 强调色
    pub accent: &'static str,
    /// 卡片圆角（px）
    pub radius_card: f32,
    /// 基础间距（8pt 网格）
    pub spacing_unit: f32,
}

pub const LIGHT: Theme = Theme {
    name: "light",
    background: "#F5F5F7",
    card: "#FFFFFF",
    card_stroke: "rgba(0, 0, 0, 0.08)",
    text_primary: "#1D1D1F",
    text_secondary: "#6E6E73",
    accent: "#0A84FF",
    radius_card: 14.0,
    spacing_unit: 8.0,
};

pub const DARK: Theme = Theme {
    name: "dark",
    background: "#1C1C1E",
    card: "#2C2C2E",
    card_stroke: "rgba(255, 255, 255, 0.10)",
    text_primary: "#F5F5F7",
    text_secondary: "#98989D",
    accent: "#0A84FF",
    radius_card: 14.0,
    spacing_unit: 8.0,
};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    pub theme: ThemeChoice,
    pub opencode_cli_path: Option<String>,
    pub default_workspace: Option<String>,
    /// 用户添加的工作区目录列表（有序）
    #[serde(default)]
    pub workspaces: Vec<String>,
    /// 工作区的本地显示名称，键为绝对路径。
    #[serde(default)]
    pub workspace_names: std::collections::BTreeMap<String, String>,
    /// 置顶的工作区绝对路径。
    #[serde(default)]
    pub pinned_workspaces: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ThemeChoice {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("IO: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON: {0}")]
    Json(#[from] serde_json::Error),
}

impl Settings {
    pub fn load(path: &std::path::Path) -> Result<Self, ConfigError> {
        if !path.exists() {
            return Ok(Self::default());
        }
        Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
    }

    pub fn save(&self, path: &std::path::Path) -> Result<(), ConfigError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(std::fs::write(path, serde_json::to_string_pretty(self)?)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_roundtrip() {
        let dir = std::env::temp_dir().join("wancode-core-test");
        let path = dir.join("settings.json");
        let _ = std::fs::remove_file(&path);
        let s = Settings::load(&path).unwrap();
        assert_eq!(s.theme, ThemeChoice::System);
        s.save(&path).unwrap();
        let s2 = Settings::load(&path).unwrap();
        assert_eq!(s2.theme, ThemeChoice::System);
    }
}
