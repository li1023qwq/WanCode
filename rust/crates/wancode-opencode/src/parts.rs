//! 工具调用片段的公共解析。
//!
//! 历史消息（`client.rs::messages`）与实时事件（`sse.rs`）对同一个工具调用
//! 给出的字段位置不同，但语义一致：入参在 `input`、输出在 `content`、状态在 `status`。
//! 这里把两边的取值规则收敛到同一处，保证「重新打开会话」和「实时流」渲染出的
//! 工具卡片长得一样。

use serde_json::Value;

/// 工具状态归一化：completed → done，error/failed → failed，其余按原样保留。
pub fn tool_state(status: Option<&str>) -> String {
    match status {
        Some("running") => "running".into(),
        Some("pending") => "pending".into(),
        Some("error") | Some("failed") => "failed".into(),
        Some("cancelled") | Some("canceled") => "failed".into(),
        _ => "done".into(),
    }
}

/// 从工具入参里挑一句人话摘要（命令、路径等），用作卡片的副标题。
pub fn summarize_input(input: &Value) -> Option<String> {
    const KEYS: [&str; 8] = [
        "command",
        "path",
        "filePath",
        "pattern",
        "url",
        "query",
        "description",
        "prompt",
    ];
    for key in KEYS {
        if let Some(value) = input.get(key).and_then(Value::as_str) {
            if !value.trim().is_empty() {
                return Some(value.trim().to_string());
            }
        }
    }
    None
}

/// 工具输出：`content` 里的文本片段拼起来（忽略图片等非文本内容）。
pub fn output_text(content: &[Value]) -> Option<String> {
    let text = content
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n");
    if text.trim().is_empty() {
        None
    } else {
        Some(text)
    }
}
