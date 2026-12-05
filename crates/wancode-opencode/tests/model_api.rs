//! 模型与模式（agent）接口的活体测试：对着真的 OpenCode v2 服务跑一遍。
//!
//! 默认跳过（需要外部服务），用环境变量指路后单独跑：
//!
//! ```sh
//! OPENCODE_TEST_URL=http://127.0.0.1:45992 \
//! OPENCODE_TEST_PASSWORD=xxx \
//! OPENCODE_TEST_DIR='D:\some\dir' \
//! cargo test -p wancode-opencode --test model_api -- --ignored
//! ```

use wancode_opencode::client::{Client, ModelRef};

/// 三个环境变量缺一不可；没配就跳过。
fn live_client() -> Option<(Client, String)> {
    let url = std::env::var("OPENCODE_TEST_URL").ok()?;
    let password = std::env::var("OPENCODE_TEST_PASSWORD").ok()?;
    let dir = std::env::var("OPENCODE_TEST_DIR").ok()?;
    Some((Client::new(url, password), dir))
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn model_catalog() {
    let Some((client, _dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    let models = client.list_models().await.expect("列模型");
    assert!(!models.is_empty(), "模型目录不该是空的");
    for m in &models {
        assert!(!m.id.is_empty(), "模型必须有 id");
        assert!(!m.provider_id.is_empty(), "模型必须有 providerID");
    }

    let default_model = client.default_model().await.expect("读默认模型");
    let default_model = default_model.expect("引擎总该有个默认模型");
    assert!(!default_model.id.is_empty());
}

#[tokio::test]
#[ignore = "需要活的 OpenCode 服务"]
async fn set_session_model_and_agent() {
    let Some((client, dir)) = live_client() else {
        eprintln!("缺少 OPENCODE_TEST_URL / OPENCODE_TEST_PASSWORD / OPENCODE_TEST_DIR，跳过");
        return;
    };

    // 1. 建会话时就能定模型：首条消息就该跑在这个模型上
    let models = client.list_models().await.expect("列模型");
    let target = models.first().expect("至少一个模型");
    let wanted = ModelRef {
        id: target.id.clone(),
        provider_id: target.provider_id.clone(),
        variant: target.variants.first().map(|v| v.id.clone()),
    };
    let created = client
        .create_session("模型活体测试", Some(&dir), Some(&wanted))
        .await
        .expect("建会话");
    let model = created.model.as_ref().expect("会话应当带上模型");
    assert_eq!(model.id, wanted.id);
    assert_eq!(model.provider_id, wanted.provider_id);
    if let Some(variant) = &wanted.variant {
        assert_eq!(model.variant.as_deref(), Some(variant.as_str()));
    }

    // 2. 换模型（带档位）
    let other = models
        .iter()
        .find(|m| m.id != target.id)
        .expect("至少两个模型才能换");
    let other_ref = ModelRef {
        id: other.id.clone(),
        provider_id: other.provider_id.clone(),
        variant: other.variants.first().map(|v| v.id.clone()),
    };
    client
        .set_session_model(&created.id, &other_ref)
        .await
        .expect("换模型");
    let after = client.get_session(&created.id).await.expect("读会话");
    let model = after.model.as_ref().expect("换完模型应当还在");
    assert_eq!(model.id, other_ref.id);
    assert_eq!(model.provider_id, other_ref.provider_id);

    // 3. 模式（agent）：主模式才能被用户切
    let agents = client.list_agents().await.expect("列模式");
    assert!(!agents.is_empty());
    let primary = agents
        .iter()
        .find(|a| !a.hidden.unwrap_or(false) && a.mode.as_deref() == Some("primary"))
        .expect("总该有主模式");
    client
        .set_session_agent(&created.id, &primary.id)
        .await
        .expect("切模式");
    let after = client.get_session(&created.id).await.expect("读会话");
    assert_eq!(
        after.agent.as_deref(),
        Some(primary.id.as_str()),
        "模式应当落到会话上"
    );

    client.delete_session(&created.id).await.expect("删会话");
}
