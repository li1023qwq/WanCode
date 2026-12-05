//! 会话接口的活体测试：对着真的 OpenCode v2 服务跑一遍。
//!
//! 默认跳过（需要外部服务），用环境变量指路后单独跑：
//!
//! ```sh
//! OPENCODE_TEST_URL=http://127.0.0.1:45992 \
//! OPENCODE_TEST_PASSWORD=xxx \
//! OPENCODE_TEST_DIR='D:\some\dir' \
//! cargo test -p wancode-opencode --test session_api -- --ignored
//! ```

use wancode_opencode::client::Client;

/// 三个环境变量缺一不可；没配就跳过。
fn live_client() -> Option<(Client, String)> {
    let url = std::env::var("OPENCODE_TEST_URL").ok()?;
    let password = std::env::var("OPENCODE_TEST_PASSWORD").ok()?;
    let dir = std::env::var("OPENCODE_TEST_DIR").ok()?;
    Some((Client::new(url, password), dir))
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn session_lifecycle() {
    let Some((client, dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    // 1. 创建会话：目录要落到会话自己身上
    let created = client
        .create_session("活体测试会话", Some(&dir), None)
        .await
        .expect("创建会话");
    assert!(!created.id.is_empty());
    assert!(
        !created.location.directory.is_empty(),
        "会话必须带上归属目录，实际是 {:?}",
        created.location.directory
    );

    // 2. 按目录能列出来
    let listed = client
        .list_sessions(Some(false), Some(&dir), None, Some(100))
        .await
        .expect("列会话");
    assert!(
        listed.items.iter().any(|s| s.id == created.id),
        "新建的会话应当出现在所属目录的列表里"
    );
    assert!(
        !listed.items.iter().any(|s| s.archived()),
        "archived=false 不该带出已归档会话"
    );

    // 3. 改标题
    client
        .update_session(&created.id, Some("改过的标题"), None, None)
        .await
        .expect("改标题");
    let after_title = client.get_session(&created.id).await.expect("读会话");
    assert_eq!(after_title.title, "改过的标题");

    // 4. 写元数据（置顶时间戳就靠它）
    let metadata = serde_json::json!({ "wancode": { "globalPinnedAt": 1234 } });
    client
        .update_session(&created.id, None, None, Some(&metadata))
        .await
        .expect("写元数据");
    let after_meta = client.get_session(&created.id).await.expect("读会话");
    assert_eq!(
        after_meta.metadata.as_ref().and_then(|m| m.get("wancode")).and_then(|w| w.get("globalPinnedAt")),
        Some(&serde_json::json!(1234)),
        "元数据应当原样落库"
    );

    // 5. 归档：会话挪到已归档列表，未归档列表里不再出现
    client
        .update_session(&created.id, None, Some(true), None)
        .await
        .expect("归档");
    let archived = client
        .list_sessions(Some(true), Some(&dir), None, Some(100))
        .await
        .expect("列已归档");
    assert!(
        archived.items.iter().any(|s| s.id == created.id),
        "归档后应当出现在已归档列表里"
    );
    let active = client
        .list_sessions(Some(false), Some(&dir), None, Some(100))
        .await
        .expect("列未归档");
    assert!(
        !active.items.iter().any(|s| s.id == created.id),
        "归档后不该再出现在未归档列表里"
    );

    // 6. 取消归档
    client
        .update_session(&created.id, None, Some(false), None)
        .await
        .expect("取消归档");
    let restored = client.get_session(&created.id).await.expect("读会话");
    assert!(!restored.archived(), "取消归档后不该再带 archived 时间戳");

    // 7. 删除后读不到
    client.delete_session(&created.id).await.expect("删除会话");
    assert!(
        client.get_session(&created.id).await.is_err(),
        "删除之后再读应当失败"
    );
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn list_paging_terminates() {
    let Some((client, dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    // 服务端的末页可能是「0 条 + 游标仍非空」，翻页必须以空页收尾。
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let page = client
            .list_sessions(None, Some(&dir), cursor.as_deref(), Some(2))
            .await
            .expect("列会话");
        pages += 1;
        if page.items.is_empty() || page.next_cursor.is_none() {
            break;
        }
        cursor = page.next_cursor;
        assert!(pages < 100, "翻页没有收住");
    }
    assert!(pages >= 1);
}
