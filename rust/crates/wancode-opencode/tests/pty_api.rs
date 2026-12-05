//! 终端线路的活体测试：对着真的 OpenCode v2 服务跑一遍。
//!
//! 默认跳过（需要外部服务），用环境变量指路后单独跑：
//!
//! ```sh
//! OPENCODE_TEST_URL=http://127.0.0.1:45992 \
//! OPENCODE_TEST_PASSWORD=xxx \
//! OPENCODE_TEST_DIR='D:\some\dir' \
//! cargo test -p wancode-opencode --test pty_api -- --ignored
//! ```

use std::time::Duration;

use wancode_opencode::client::{Client, PtyCreateInput, PtySize};
use wancode_opencode::pty::{self, PtyFrame, Utf8Tail};

/// 三个环境变量缺一不可；没配就跳过。
fn live_client() -> Option<(Client, String)> {
    let url = std::env::var("OPENCODE_TEST_URL").ok()?;
    let password = std::env::var("OPENCODE_TEST_PASSWORD").ok()?;
    let dir = std::env::var("OPENCODE_TEST_DIR").ok()?;
    Some((Client::new(url, password), dir))
}

/// 平台上的 shell 与启动参数。
fn default_shell() -> (String, Vec<String>) {
    if cfg!(windows) {
        ("cmd.exe".to_string(), vec!["/Q".to_string()])
    } else {
        ("/bin/sh".to_string(), vec![])
    }
}

/// 等回显出现；最多等 6 秒。
async fn wait_for(reader: &mut pty::PtyReader, needle: &str) -> String {
    let mut tail = Utf8Tail::default();
    let mut seen = String::new();
    for _ in 0..30 {
        match tokio::time::timeout(Duration::from_millis(200), reader.next_frame()).await {
            Ok(Some(PtyFrame::Output(bytes))) => {
                seen.push_str(&tail.push(&bytes));
                if seen.contains(needle) {
                    break;
                }
            }
            // 引擎关了连接 / 超时：拿到多少算多少
            Ok(Some(PtyFrame::Closed)) | Ok(None) | Err(_) => break,
        }
    }
    seen
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn pty_round_trip() {
    let Some((client, dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    let (command, args) = default_shell();
    let input = PtyCreateInput {
        command: Some(command),
        args,
        cwd: Some(dir.clone()),
        title: "活体测试终端".to_string(),
        env: Default::default(),
    };

    // 1. 建终端
    let info = client
        .create_pty(&dir, &input)
        .await
        .expect("创建终端");
    assert!(!info.id.is_empty(), "终端要有 id");

    // 2. 按目录能列出来
    let listed = client.list_ptys(&dir).await.expect("列终端");
    assert!(
        listed.iter().any(|p| p.id == info.id),
        "新建的终端应当出现在目录的列表里"
    );

    // 3. 接上（票据 + WebSocket）
    let (mut writer, mut reader) = pty::open(&client, &dir, &info.id).await.expect("接终端");

    // 4. 敲一条命令，等它的回显
    let marker = "wancode-pty-ok";
    writer
        .write_text(&format!("echo {marker}\r\n"))
        .await
        .expect("写输入");
    let seen = wait_for(&mut reader, marker).await;
    assert!(
        seen.contains(marker),
        "终端输出里没有回显，实际收到：{seen:?}"
    );

    // 5. 改尺寸
    client
        .update_pty(&dir, &info.id, None, Some(PtySize { cols: 100, rows: 30 }))
        .await
        .expect("改尺寸");

    // 6. 关掉：关完就不该再出现在列表里
    client.delete_pty(&dir, &info.id).await.expect("关终端");
    let after = client.list_ptys(&dir).await.expect("再列终端");
    assert!(
        !after.iter().any(|p| p.id == info.id),
        "关掉的终端不该还在列表里"
    );
}
