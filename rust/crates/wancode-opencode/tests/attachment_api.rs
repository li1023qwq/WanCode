//! 附件（file:// 附件）的活体测试：对着真的 OpenCode v2 服务跑一遍。
//!
//! 默认跳过（需要外部服务），用环境变量指路后单独跑：
//!
//! ```sh
//! OPENCODE_TEST_URL=http://127.0.0.1:45992 \
//! OPENCODE_TEST_PASSWORD=xxx \
//! OPENCODE_TEST_DIR='D:\some\dir' \
//! cargo test -p wancode-opencode --test attachment_api -- --ignored
//! ```

use serde_json::Value;
use wancode_opencode::client::{Client, PromptFile};

/// 三个环境变量缺一不可；没配就跳过。
fn live_client() -> Option<(Client, String)> {
    let url = std::env::var("OPENCODE_TEST_URL").ok()?;
    let password = std::env::var("OPENCODE_TEST_PASSWORD").ok()?;
    let dir = std::env::var("OPENCODE_TEST_DIR").ok()?;
    Some((Client::new(url, password), dir))
}

/// 直接问服务端要原始消息：附件是原样回显在用户消息上的，
/// 客户端的拍平接口会把它丢掉，所以这里绕开客户端自己拉。
async fn raw_messages(session_id: &str) -> Vec<Value> {
    let url = std::env::var("OPENCODE_TEST_URL").expect("OPENCODE_TEST_URL");
    let password = std::env::var("OPENCODE_TEST_PASSWORD").expect("OPENCODE_TEST_PASSWORD");
    let res = reqwest::Client::new()
        .get(format!("{url}/api/session/{session_id}/message"))
        .basic_auth("opencode", Some(password))
        .send()
        .await
        .expect("拉消息");
    assert!(res.status().is_success(), "拉消息失败：{}", res.status());
    let body: Value = res.json().await.expect("解析消息");
    body["data"].as_array().cloned().unwrap_or_default()
}

/// 消息是异步落库的：轮询到出现带附件的用户消息为止。
async fn wait_for_attachment(session_id: &str) -> Value {
    for _ in 0..40 {
        let messages = raw_messages(session_id).await;
        if let Some(user) = messages
            .iter()
            .find(|m| m["type"].as_str() == Some("user") && m["files"].is_array())
        {
            return user.clone();
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    panic!("等不到带附件的用户消息");
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn prompt_carries_file_attachment() {
    let Some((client, dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    // 1. 造一个真实文件，附件必须能被引擎读到
    let path = std::path::Path::new(&dir).join("wc-attach-test.txt");
    std::fs::write(&path, "wancode attach probe").expect("写临时文件");
    let uri = format!("file:///{}", path.to_string_lossy().replace('\\', "/"));

    // 2. 带附件发一条消息
    let created = client
        .create_session("附件活体测试", Some(&dir), None)
        .await
        .expect("建会话");
    let attachment = PromptFile {
        uri: uri.clone(),
        name: Some("wc-attach-test.txt".to_string()),
    };
    client
        .send_prompt(&created.id, "看看附件", Some(&[attachment]), None, None)
        .await
        .expect("发消息");

    // 3. 服务端把附件回显在用户消息上：uri 与文件名都要对得上
    let user = wait_for_attachment(&created.id).await;
    let files = user["files"].as_array().expect("用户消息应当带上附件");
    assert_eq!(files.len(), 1, "附件数量不对");
    assert_eq!(
        files[0]["source"]["uri"].as_str(),
        Some(uri.as_str()),
        "附件 uri 必须原样送达"
    );
    assert_eq!(
        files[0]["name"].as_str(),
        Some("wc-attach-test.txt"),
        "附件文件名必须原样送达"
    );
    assert!(
        files[0]["data"].as_str().map(|d| !d.is_empty()).unwrap_or(false),
        "引擎应当把文件内容读成 base64 内联"
    );

    client.delete_session(&created.id).await.expect("删会话");
    let _ = std::fs::remove_file(&path);
}
