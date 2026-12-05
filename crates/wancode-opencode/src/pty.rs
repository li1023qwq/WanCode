//! 终端线路的 WebSocket 一半。
//!
//! `/api/pty/{id}/connect` 不是普通 HTTP，是 WebSocket。实测（2.3.2）：
//! 出站帧是原始 UTF-8 文本；二进制帧只用来送 `0x00 + {"cursor"}` 控制信息，
//! 不是终端内容。输入也是文本帧，尺寸调整不走这里（走 `PUT /api/pty/{id}`）。
//!
//! 为什么连接放在 Rust 侧而不是前端：
//! 1. Tauri 的 webview 有跨域限制，前端连不上引擎的 WebSocket；
//! 2. 票据 60 秒就过期，每次连接都得现取，放在后端更稳。

use anyhow::Result;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::client::Client;

/// 底层连接：引擎只监听 127.0.0.1，不上 TLS。
type Stream = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 引擎推来的一帧终端数据。
#[derive(Debug, Clone)]
pub enum PtyFrame {
    /// 终端输出（原始字节）
    Output(Vec<u8>),
    /// 引擎把连接关了
    Closed,
}

/// 终端连接的写半边：往前端的方向。
pub struct PtyWriter(SplitSink<Stream, Message>);

/// 终端连接的读半边：往引擎的方向。
pub struct PtyReader(SplitStream<Stream>);

/// 连到某个终端：先取票据，再开 WebSocket。
///
/// 票据 60 秒就过期，所以每连一次都要现取一张。
///
/// 读、写拆成两半返回：两个任务各管一头，互不干扰。
pub async fn open(
    client: &Client,
    directory: &str,
    pty_id: &str,
) -> Result<(PtyWriter, PtyReader)> {
    let ticket = client.pty_connect_token(directory, pty_id).await?;
    let url = client.ws_url(
        &format!("/pty/{pty_id}/connect"),
        &[
            ("location[directory]", directory.to_string()),
            ("ticket", ticket.ticket),
        ],
    )?;
    let (ws, _) = tokio_tungstenite::connect_async(url.as_str())
        .await
        .map_err(|e| anyhow::anyhow!("终端连接失败：{e}"))?;
    let (writer, reader) = ws.split();
    Ok((PtyWriter(writer), PtyReader(reader)))
}

impl PtyWriter {
    /// 送一段输入给终端（文本帧）。
    pub async fn write_text(&mut self, data: &str) -> Result<()> {
        self.0
            .send(Message::Text(data.into()))
            .await
            .map_err(|e| anyhow::anyhow!("终端写入失败：{e}"))
    }
}

impl PtyReader {
    /// 等下一帧输出；连接断了返回 None。
    pub async fn next_frame(&mut self) -> Option<PtyFrame> {
        loop {
            // 流上读到的是 `Result`：一帧读坏了不代表整条线断了，跳过继续读。
            let msg = match self.0.next().await? {
                Ok(msg) => msg,
                Err(_) => continue,
            };
            match msg {
                Message::Text(text) => return Some(PtyFrame::Output(text.as_bytes().to_vec())),
                Message::Binary(bytes) => {
                    // 0x00 打头的是游标控制帧，不是终端内容
                    if bytes.first() == Some(&0) {
                        continue;
                    }
                    return Some(PtyFrame::Output(bytes.to_vec()));
                }
                Message::Close(_) => return Some(PtyFrame::Closed),
                Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => continue,
            }
        }
    }
}

/// 把字节流切成能安全交给前端的一段段 UTF-8 文本。
///
/// 终端输出是按字节来的，一个中文字符可能被拆到两帧里，
/// 直接按帧转字符串会切坏半个字。这里攒着不完整的尾巴，等下一帧补齐。
#[derive(Debug, Default)]
pub struct Utf8Tail {
    pending: Vec<u8>,
}

impl Utf8Tail {
    /// 吃进一段字节，吐出能安全解码的文本。
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(text) => {
                    out.push_str(text);
                    self.pending.clear();
                    break;
                }
                Err(err) => {
                    let valid = err.valid_up_to();
                    if valid > 0 {
                        // SAFETY：valid_up_to 之前一定是合法 UTF-8
                        out.push_str(unsafe { std::str::from_utf8_unchecked(&self.pending[..valid]) });
                        self.pending.drain(..valid);
                    }
                    match err.error_len() {
                        // 末尾是不完整的字符：留着等下一帧
                        None => break,
                        // 中间有坏字节：丢掉它，不然会一直攒着
                        // （合法前缀上面已经丢掉了，这里从坏字节开始丢）
                        Some(bad) => {
                            self.pending.drain(..bad);
                        }
                    }
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 拆开的中文字符不会被切坏() {
        let mut tail = Utf8Tail::default();
        let text = "终端";
        let bytes = text.as_bytes();
        // 第一个字的前两个字节单独来
        let first = tail.push(&bytes[..2]);
        assert_eq!(first, "");
        // 剩下的补齐
        let second = tail.push(&bytes[2..]);
        assert_eq!(second, "终端");
    }

    #[test]
    fn 坏字节会被丢掉() {
        let mut tail = Utf8Tail::default();
        let out = tail.push(&[b'a', 0xff, b'b']);
        assert_eq!(out, "ab");
    }
}
