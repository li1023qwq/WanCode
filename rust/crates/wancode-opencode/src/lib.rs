//! OpenCode CLI 进程管理与 HTTP/SSE 客户端。
//!
//! 职责：
//! 1. 启动/停止 OpenCode CLI 子进程（`opencode serve`）
//! 2. 通过 HTTP 调用会话、消息、工具接口
//! 3. 通过 SSE 订阅事件流（消息增量、工具调用状态、思考内容）
//! 4. 通过 WebSocket 接终端（PTY）线路

pub mod cli;
pub mod client;
pub mod parts;
pub mod pty;
pub mod sse;
