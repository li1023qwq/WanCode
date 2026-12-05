//! SSE 事件流的活体测试：对着真的 OpenCode v2 服务订阅事件。
//!
//! 默认跳过（需要外部服务），用环境变量指路后单独跑：
//!
//! ```sh
//! OPENCODE_TEST_URL=http://127.0.0.1:45993 \
//! OPENCODE_TEST_PASSWORD=xxx \
//! OPENCODE_TEST_DIR='D:\some\dir' \
//! cargo test -p wancode-opencode --test sse_api -- --ignored
//! ```

use std::time::Duration;

use wancode_opencode::client::Client;
use wancode_opencode::sse::{self, Event};

fn live() -> Option<(String, String, String)> {
    let url = std::env::var("OPENCODE_TEST_URL").ok()?;
    let password = std::env::var("OPENCODE_TEST_PASSWORD").ok()?;
    let dir = std::env::var("OPENCODE_TEST_DIR").ok()?;
    Some((url, password, dir))
}

/// 订阅事件流并等到第一条事件为止；订阅任务由调用方收回。
async fn wait_event(
    url: String,
    password: String,
    timeout: Duration,
) -> (Option<Event>, tokio::task::JoinHandle<()>) {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let task = tokio::spawn(async move {
        let _ = sse::subscribe(url, password, move |ev| {
            let _ = tx.send(ev);
        })
        .await;
    });
    let ev = tokio::time::timeout(timeout, rx.recv()).await.ok().flatten();
    (ev, task)
}

/// 订阅能收到服务端推来的会话事件。
#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn sse_delivers_session_events() {
    let Some((url, password, dir)) = live() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let sub_url = url.clone();
    let sub_pw = password.clone();
    let sub = tokio::spawn(async move {
        let _ = sse::subscribe(sub_url, sub_pw, move |ev| {
            let _ = tx.send(ev);
        })
        .await;
    });

    // 等订阅建立：连接本身是异步的，太早建会话会漏事件
    tokio::time::sleep(Duration::from_millis(800)).await;

    let client = Client::new(url, password);
    let created = client
        .create_session("SSE 活体会话", Some(&dir), None)
        .await
        .expect("创建会话");

    let ev = tokio::time::timeout(Duration::from_secs(10), rx.recv())
        .await
        .expect("等待事件超时")
        .expect("事件通道关闭");
    sub.abort();

    match ev {
        Event::SessionCreated { session_id } => assert_eq!(
            session_id, created.id,
            "推来的应当是刚建的会话"
        ),
        other => panic!("收到意外事件：{other:?}"),
    }
}

/// 断流后能重新订阅：重连逻辑依赖服务端接受第二条 SSE 连接。
#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn sse_can_resubscribe() {
    let Some((url, password, dir)) = live() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    // 第一次订阅：拿到事件就掐掉，模拟断线
    let (first, task) = wait_event(
        url.clone(),
        password.clone(),
        Duration::from_millis(1000),
    )
    .await;
    task.abort();
    // 没等到事件也不算失败（服务端可能推别的），关键是第二次能连上
    let _ = first;

    // 第二次订阅：这次要真的收到事件
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let sub_url = url.clone();
    let sub_pw = password.clone();
    let sub = tokio::spawn(async move {
        let _ = sse::subscribe(sub_url, sub_pw, move |ev| {
            let _ = tx.send(ev);
        })
        .await;
    });
    tokio::time::sleep(Duration::from_millis(800)).await;

    let client = Client::new(url, password);
    let created = client
        .create_session("SSE 重连会话", Some(&dir), None)
        .await
        .expect("创建会话");

    let ev = tokio::time::timeout(Duration::from_secs(10), rx.recv())
        .await
        .expect("重连后等待事件超时")
        .expect("事件通道关闭");
    sub.abort();

    match ev {
        Event::SessionCreated { session_id } => assert_eq!(session_id, created.id),
        other => panic!("重连后收到意外事件：{other:?}"),
    }
}
