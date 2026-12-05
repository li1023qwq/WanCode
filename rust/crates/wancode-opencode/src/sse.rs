//! SSE 事件流订阅（OpenCode v2 协议）。
//!
//! 事件信封：`{ id, created, type, location?, data: {...}, durable? }`。
//! 文本/思考按 `started → delta* → ended` 三段式推送，工具按
//! `input.started → input.delta* → input.ended → called → success/failed` 推进；
//! `ended` 事件携带完整文本，可作为增量拼接的权威校正。

use anyhow::Context;
use futures_util::StreamExt;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// 首次重连的等待：引擎刚起来时可能还在初始化，别急着连。
const INITIAL_BACKOFF: Duration = Duration::from_millis(500);
/// 退避上限：再慢也不该超过这个间隔。
const MAX_BACKOFF: Duration = Duration::from_secs(10);

/// 传给前端的 SSE 事件（serde tag = "type"，前端按 type 分发）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    SessionCreated {
        session_id: String,
    },
    /// 会话被删除：前端据此把会话从列表里去掉。
    SessionDeleted {
        session_id: String,
    },
    /// 助手文本增量。`part_id` 由消息 ID + ordinal 组成，前端按它聚合卡片。
    TextDelta {
        session_id: String,
        part_id: String,
        delta: String,
    },
    /// 文本段落结束，携带完整文本（权威值）。
    TextEnded {
        session_id: String,
        part_id: String,
        text: String,
    },
    ReasoningDelta {
        session_id: String,
        part_id: String,
        delta: String,
    },
    ReasoningEnded {
        session_id: String,
        part_id: String,
        text: String,
    },
    /// 工具调用开始（拿到工具名）。
    ToolStarted {
        session_id: String,
        part_id: String,
        tool_name: String,
    },
    /// 工具入参已就绪（命令、路径等摘要）+ 入参原样。
    ToolInput {
        session_id: String,
        part_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
        /// 入参原样（工具名对应的参数字典）：卡片里「输入」那一段就是它。
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<Value>,
    },
    /// 工具调用结束（done / failed），带工具输出。
    ToolFinished {
        session_id: String,
        part_id: String,
        state: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        output: Option<String>,
    },
    ExecutionStarted {
        session_id: String,
    },
    ExecutionFinished {
        session_id: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    UsageUpdated {
        session_id: String,
        tokens: Value,
        /// 本次累计花费（美元）；引擎有时不带这个字段。
        #[serde(skip_serializing_if = "Option::is_none")]
        cost: Option<f64>,
    },
    /// 权限请求：agent 想执行命令 / 读写文件等，需要用户确认后才能继续。
    PermissionAsked {
        session_id: String,
        request_id: String,
        action: String,
        resources: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    /// 权限请求已被回复（once / always / reject）。
    PermissionReplied {
        session_id: String,
        request_id: String,
        reply: String,
    },
    /// 待填表单有变化：新建、已回答或已取消。
    ///
    /// 前端收到后重新拉一次表单列表，不用在事件里带全量表单内容。
    FormChanged {
        session_id: String,
    },
}

/// 订阅 `/api/event`。闭包在流存活期间被反复调用；返回即表示流已结束。
pub async fn subscribe(
    base_url: String,
    password: String,
    mut on_event: impl FnMut(Event),
) -> anyhow::Result<()> {
    let url = format!("{}/api/event", base_url);
    let resp = reqwest::Client::new()
        .get(&url)
        .basic_auth("opencode", Some(&password))
        .send()
        .await?
        .error_for_status()?;
    let mut stream = resp.bytes_stream();

    let mut buf = Vec::<u8>::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.context("SSE 流中断")?;
        buf.extend_from_slice(&chunk);
        // SSE 以空行分隔事件块；兼容 \r\n\r\n 与 \n\n
        while let Some((pos, delim_len)) = find_block_end(&buf) {
            let block: Vec<u8> = buf.drain(..pos + delim_len).collect();
            let Ok(text) = String::from_utf8(block) else {
                continue;
            };
            let mut data = String::new();
            for line in text.lines() {
                let line = line.trim_end_matches('\r');
                let Some(rest) = line.strip_prefix("data:") else {
                    continue;
                };
                if !data.is_empty() {
                    data.push('\n');
                }
                data.push_str(rest.trim_start());
            }
            let Ok(v) = serde_json::from_str::<Value>(&data) else {
                continue;
            };
            if let Some(ev) = parse_event(&v) {
                on_event(ev);
            }
        }
    }
    Ok(())
}

/// 订阅 `/api/event` 并在断流后自动重连。
///
/// 引擎随时可能重启，网络也随时可能抖一下，流断了必须自己接回去 ——
/// 否则前端的实时更新会静默停摆（不报错，只是不动了）。
/// 这里按 500ms → 1s → 2s … 退避重连，封顶 10s；stop 置位后立即退出。
pub async fn subscribe_with_reconnect(
    base_url: String,
    password: String,
    stop: Arc<AtomicBool>,
    mut on_event: impl FnMut(Event),
) {
    let mut backoff = INITIAL_BACKOFF;
    loop {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        let result = subscribe(base_url.clone(), password.clone(), |ev| on_event(ev)).await;
        if stop.load(Ordering::Relaxed) {
            return;
        }
        match result {
            Ok(()) => tracing::info!("SSE 流已结束，准备重连"),
            Err(e) => tracing::warn!(error = %e, "SSE 订阅中断，准备重连"),
        }
        sleep_until_stop(&stop, backoff).await;
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// 等待，但可以被 stop 标志打断（引擎停了就不用干等重连）。
async fn sleep_until_stop(stop: &AtomicBool, total: Duration) {
    const STEP: Duration = Duration::from_millis(100);
    let mut left = total;
    while !left.is_zero() {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        let chunk = left.min(STEP);
        tokio::time::sleep(chunk).await;
        left -= chunk;
    }
}

fn find_block_end(buf: &[u8]) -> Option<(usize, usize)> {
    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
        return Some((pos, 4));
    }
    buf.windows(2).position(|w| w == b"\n\n").map(|p| (p, 2))
}

fn s(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

/// 消息片段 ID：`assistantMessageID` + 类型 + ordinal。
///
/// 与历史消息（`client.rs::messages`）的 ID 规则一致：实时流和重新打开会话
/// 落到同一张卡片上，不会出现两份重复内容。
fn part_id(v: &Value, kind: &str) -> Option<String> {
    let msg = s(v, "assistantMessageID")?;
    let ordinal = v.get("ordinal").and_then(Value::as_i64).unwrap_or(0);
    Some(format!("{msg}:{kind}:{ordinal}"))
}

fn session_id(v: &Value) -> Option<String> {
    s(v, "sessionID").or_else(|| s(v, "sessionId"))
}

fn parse_event(v: &Value) -> Option<Event> {
    let kind = v.get("type")?.as_str()?;
    let data = v.get("data").unwrap_or(&Value::Null);

    match kind {
        "session.created" | "session.updated" => {
            let id = session_id(data).or_else(|| s(data, "id"))?;
            Some(Event::SessionCreated { session_id: id })
        }
        "session.deleted" => {
            let id = session_id(data).or_else(|| s(data, "id"))?;
            Some(Event::SessionDeleted { session_id: id })
        }
        "session.text.started" | "session.reasoning.started" => None,
        "session.text.delta" => Some(Event::TextDelta {
            session_id: session_id(data)?,
            part_id: part_id(data, "text")?,
            delta: s(data, "delta")?,
        }),
        "session.text.ended" => Some(Event::TextEnded {
            session_id: session_id(data)?,
            part_id: part_id(data, "text")?,
            text: s(data, "text").unwrap_or_default(),
        }),
        "session.reasoning.delta" => Some(Event::ReasoningDelta {
            session_id: session_id(data)?,
            part_id: part_id(data, "reasoning")?,
            delta: s(data, "delta")?,
        }),
        "session.reasoning.ended" => Some(Event::ReasoningEnded {
            session_id: session_id(data)?,
            part_id: part_id(data, "reasoning")?,
            text: s(data, "text").unwrap_or_default(),
        }),
        "session.tool.input.started" => Some(Event::ToolStarted {
            session_id: session_id(data)?,
            part_id: s(data, "id")?,
            tool_name: s(data, "name").unwrap_or_else(|| "tool".into()),
        }),
        // 入参在这条事件里以 JSON 字符串给出
        "session.tool.input.ended" => {
            let raw = s(data, "text")?;
            let input: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
            Some(Event::ToolInput {
                session_id: session_id(data)?,
                part_id: s(data, "id")?,
                summary: crate::parts::summarize_input(&input),
                input: match input {
                    Value::Null => None,
                    other => Some(other),
                },
            })
        }
        "session.tool.called" => {
            // 入参已经是对象，作为 input.ended 缺失时的兜底
            let input = data.get("input").cloned().filter(|v| !v.is_null());
            Some(Event::ToolInput {
                session_id: session_id(data)?,
                part_id: s(data, "id")?,
                summary: input.as_ref().and_then(crate::parts::summarize_input),
                input,
            })
        }
        "session.tool.success" => Some(Event::ToolFinished {
            session_id: session_id(data)?,
            part_id: s(data, "id")?,
            state: "done".into(),
            output: data
                .get("content")
                .and_then(Value::as_array)
                .and_then(|items| crate::parts::output_text(items)),
        }),
        "session.tool.failed" => Some(Event::ToolFinished {
            session_id: session_id(data)?,
            part_id: s(data, "id")?,
            state: "failed".into(),
            output: data
                .get("content")
                .and_then(Value::as_array)
                .and_then(|items| crate::parts::output_text(items)),
        }),
        "session.execution.started" => Some(Event::ExecutionStarted {
            session_id: session_id(data)?,
        }),
        "session.execution.succeeded" => Some(Event::ExecutionFinished {
            session_id: session_id(data)?,
            ok: true,
            error: None,
        }),
        "session.execution.failed" => Some(Event::ExecutionFinished {
            session_id: session_id(data)?,
            ok: false,
            error: s(data, "error").or_else(|| s(data, "message")),
        }),
        "session.execution.interrupted" => Some(Event::ExecutionFinished {
            session_id: session_id(data)?,
            ok: false,
            error: Some("已中断".into()),
        }),
        "session.usage.updated" => Some(Event::UsageUpdated {
            session_id: session_id(data)?,
            tokens: data.get("tokens").cloned().unwrap_or(Value::Null),
            cost: data.get("cost").and_then(Value::as_f64),
        }),
        "permission.asked" => Some(Event::PermissionAsked {
            session_id: session_id(data)?,
            request_id: s(data, "id")?,
            action: s(data, "action").unwrap_or_default(),
            resources: data
                .get("resources")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default(),
            message: s(data, "message"),
        }),
        "permission.replied" => Some(Event::PermissionReplied {
            session_id: session_id(data)?,
            request_id: s(data, "requestID")
                .or_else(|| s(data, "requestId"))
                .or_else(|| s(data, "id"))?,
            reply: s(data, "reply").unwrap_or_default(),
        }),
        // 新建表单：会话 ID 藏在 form 里面
        "form.created" => Some(Event::FormChanged {
            session_id: data
                .get("form")
                .and_then(|f| session_id(f))
                .or_else(|| session_id(data))?,
        }),
        "form.replied" | "form.cancelled" => Some(Event::FormChanged {
            session_id: session_id(data)?,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_text_delta() {
        let v = json!({
            "id": "evt_1",
            "type": "session.text.delta",
            "data": {
                "sessionID": "ses_1",
                "assistantMessageID": "msg_1",
                "ordinal": 2,
                "delta": "你好"
            }
        });
        let ev = parse_event(&v).expect("event");
        match ev {
            Event::TextDelta {
                session_id,
                part_id,
                delta,
            } => {
                assert_eq!(session_id, "ses_1");
                assert_eq!(part_id, "msg_1:text:2");
                assert_eq!(delta, "你好");
            }
            _ => panic!("unexpected event: {ev:?}"),
        }
    }

    #[test]
    fn parses_tool_and_execution() {
        let started = json!({
            "type": "session.tool.input.started",
            "data": {"sessionID": "ses_1", "assistantMessageID": "msg_1", "id": "call_1", "name": "bash"}
        });
        assert!(matches!(
            parse_event(&started),
            Some(Event::ToolStarted { ref tool_name, .. }) if tool_name == "bash"
        ));

        let failed = json!({
            "type": "session.execution.failed",
            "data": {"sessionID": "ses_1", "error": "boom"}
        });
        assert!(matches!(
            parse_event(&failed),
            Some(Event::ExecutionFinished { ok: false, ref error, .. }) if error.as_deref() == Some("boom")
        ));
    }

    /// 工具入参摘要与输出：来自 v2.3.2 实测事件负载。
    #[test]
    fn parses_tool_input_and_output() {
        let input = json!({
            "type": "session.tool.input.ended",
            "data": {
                "sessionID": "ses_1",
                "assistantMessageID": "msg_1",
                "id": "call_1",
                "text": "{\"command\":\"echo hello\"}"
            }
        });
        assert!(matches!(
            parse_event(&input),
            Some(Event::ToolInput { ref part_id, ref summary, ref input, .. })
                if part_id == "call_1"
                    && summary.as_deref() == Some("echo hello")
                    && input.as_ref().and_then(|v| v.get("command")).and_then(Value::as_str)
                        == Some("echo hello")
        ));

        // called 事件里入参已经是对象：一样要带到前端
        let called = json!({
            "type": "session.tool.called",
            "data": {
                "sessionID": "ses_1",
                "assistantMessageID": "msg_1",
                "id": "call_1",
                "input": {"command": "echo hello"}
            }
        });
        assert!(matches!(
            parse_event(&called),
            Some(Event::ToolInput { ref input, .. })
                if input.as_ref().and_then(|v| v.get("command")).and_then(Value::as_str)
                    == Some("echo hello")
        ));

        let success = json!({
            "type": "session.tool.success",
            "data": {
                "sessionID": "ses_1",
                "assistantMessageID": "msg_1",
                "id": "call_1",
                "content": [{"type": "text", "text": "hello\n"}]
            }
        });
        match parse_event(&success).expect("event") {
            Event::ToolFinished {
                part_id, state, output, ..
            } => {
                assert_eq!(part_id, "call_1");
                assert_eq!(state, "done");
                assert_eq!(output.as_deref(), Some("hello\n"));
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[test]
    fn ignores_unknown_events() {
        let v = json!({"type": "server.connected", "data": {}});
        assert!(parse_event(&v).is_none());
    }

    /// 表单事件：新建时会话 ID 在 form 里面，回答/取消时在 data 上。
    #[test]
    fn parses_form_events() {
        let created = json!({
            "type": "form.created",
            "data": {
                "form": {
                    "id": "frm_1",
                    "sessionID": "ses_1",
                    "title": "请补充信息",
                    "fields": [{"key": "name", "type": "string"}]
                }
            }
        });
        assert!(matches!(
            parse_event(&created),
            Some(Event::FormChanged { ref session_id }) if session_id == "ses_1"
        ));

        let replied = json!({
            "type": "form.replied",
            "data": {"id": "frm_1", "sessionID": "ses_1", "answer": {"name": "张三"}}
        });
        assert!(matches!(
            parse_event(&replied),
            Some(Event::FormChanged { ref session_id }) if session_id == "ses_1"
        ));

        let cancelled = json!({
            "type": "form.cancelled",
            "data": {"id": "frm_1", "sessionID": "ses_1"}
        });
        assert!(matches!(
            parse_event(&cancelled),
            Some(Event::FormChanged { ref session_id }) if session_id == "ses_1"
        ));
    }

    #[test]
    fn parses_session_lifecycle_events() {
        let created = json!({
            "type": "session.created",
            "data": {"id": "ses_1"}
        });
        assert!(matches!(
            parse_event(&created),
            Some(Event::SessionCreated { ref session_id }) if session_id == "ses_1"
        ));

        let deleted = json!({
            "type": "session.deleted",
            "data": {"id": "ses_1"}
        });
        assert!(matches!(
            parse_event(&deleted),
            Some(Event::SessionDeleted { ref session_id }) if session_id == "ses_1"
        ));
    }

    #[test]
    fn parses_permission_events() {        let asked = json!({
            "type": "permission.asked",
            "data": {
                "id": "per_1",
                "sessionID": "ses_1",
                "action": "bash",
                "resources": ["D:/tmp/a.txt"],
                "message": "需要执行命令"
            }
        });
        match parse_event(&asked).expect("event") {
            Event::PermissionAsked {
                session_id,
                request_id,
                action,
                resources,
                message,
            } => {
                assert_eq!(session_id, "ses_1");
                assert_eq!(request_id, "per_1");
                assert_eq!(action, "bash");
                assert_eq!(resources, vec!["D:/tmp/a.txt".to_string()]);
                assert_eq!(message.as_deref(), Some("需要执行命令"));
            }
            other => panic!("unexpected event: {other:?}"),
        }

        let replied = json!({
            "type": "permission.replied",
            "data": {"sessionID": "ses_1", "requestID": "per_1", "reply": "once"}
        });
        assert!(matches!(
            parse_event(&replied),
            Some(Event::PermissionReplied { ref request_id, ref reply, .. })
                if request_id == "per_1" && reply == "once"
        ));
    }

    /// 断流要能自己接回去；stop 置位后要退出。
    ///
    /// 用一个只会立刻断开连接的假服务器：订阅必然失败，重连逻辑必然触发。
    #[tokio::test]
    async fn reconnect_retries_and_stops() {
        use std::sync::atomic::AtomicUsize;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("监听");
        let addr = listener.local_addr().expect("取地址");
        let count = Arc::new(AtomicUsize::new(0));
        let counter = count.clone();
        let server = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                counter.fetch_add(1, Ordering::Relaxed);
                drop(stream); // 立刻断开：模拟流被掐断
            }
        });

        let stop = Arc::new(AtomicBool::new(false));
        let stopper = stop.clone();
        let task = tokio::spawn(async move {
            subscribe_with_reconnect(format!("http://{addr}"), "pw".into(), stopper, |_| {}).await;
        });

        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while count.load(Ordering::Relaxed) < 2 && std::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(
            count.load(Ordering::Relaxed) >= 2,
            "断流后没有重连：只连了 {} 次",
            count.load(Ordering::Relaxed)
        );

        stop.store(true, Ordering::Relaxed);
        let stopped = tokio::time::timeout(Duration::from_secs(3), task).await;
        assert!(stopped.is_ok(), "stop 置位后订阅任务没有退出");
        server.abort();
    }
}
