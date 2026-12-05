//! OpenCode CLI 子进程管理。

use std::time::Duration;
use tokio::process::{Child, Command};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub struct CliHandle {
    pub port: u16,
    child: Option<Child>,
}

impl CliHandle {
    /// 启动 `opencode serve --port <port>`，并等待端口就绪。
    ///
    /// 通过 `OPENCODE_SERVER_PASSWORD` 注入本次会话的 Basic 认证密码，
    /// 避免使用 CLI 自动生成并打印到 stdout 的随机密码。
    pub async fn start(
        cli_path: &str,
        workspace: &str,
        port: u16,
        password: &str,
        engine_home: Option<&std::path::Path>,
    ) -> anyhow::Result<Self> {
        let mut cmd = spawn_command(cli_path);
        cmd.args([
            "serve",
            "--hostname",
            "127.0.0.1",
            "--port",
            &port.to_string(),
        ])
        .current_dir(workspace)
        .env("OPENCODE_PASSWORD", password)
        .env("OPENCODE_SERVER_PASSWORD", password)
        // 句柄被丢弃时一并终止子进程，避免残留
        .kill_on_drop(true);

        // 引擎数据隔离：四个 XDG 根目录整体搬到 WanCode 自己的目录，
        // 与命令行 opencode 的 ~/.local/share/opencode 完全隔离。
        if let Some(home) = engine_home {
            for (key, subdir) in [
                ("XDG_DATA_HOME", "data"),
                ("XDG_STATE_HOME", "state"),
                ("XDG_CACHE_HOME", "cache"),
                ("XDG_CONFIG_HOME", "config"),
            ] {
                let dir = home.join(subdir);
                std::fs::create_dir_all(&dir)?;
                cmd.env(key, dir);
            }
        }

        let child = cmd
            .spawn()
            .map_err(|e| anyhow::anyhow!("无法启动 OpenCode CLI（{cli_path}）：{e}"))?;
        tracing::info!(
            pid = child.id(),
            cli = cli_path,
            port,
            "OpenCode CLI 已启动"
        );

        let handle = Self {
            port,
            child: Some(child),
        };
        handle.wait_ready(Duration::from_secs(20)).await?;
        Ok(handle)
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// 轮询 TCP 端口，直到 CLI 开始监听或超时。
    async fn wait_ready(&self, timeout: Duration) -> anyhow::Result<()> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            match tokio::net::TcpStream::connect(("127.0.0.1", self.port)).await {
                Ok(_) => {
                    tracing::info!(port = self.port, "OpenCode CLI 已就绪");
                    return Ok(());
                }
                Err(e) if tokio::time::Instant::now() >= deadline => {
                    anyhow::bail!("OpenCode CLI 在 {timeout:?} 内未就绪：{e}");
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
            }
        }
    }

    pub async fn stop(&mut self) {
        if let Some(mut c) = self.child.take() {
            #[cfg(windows)]
            {
                // node 子进程挂在 cmd.exe 下，按进程树整棵结束
                if let Some(pid) = c.id() {
                    let _ = std::process::Command::new("taskkill")
                        .args(["/PID", &pid.to_string(), "/T", "/F"])
                        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
                        .output();
                }
            }
            let _ = c.kill().await;
            tracing::info!("OpenCode CLI 已停止");
        }
    }
}

/// Windows 下 `.cmd` / `.bat` 无法被 CreateProcess 直接执行，需经 `cmd /C`；
/// 真实的 `.exe` 直接启动，避免 `cmd` 对 verbatim（`\\?\`）路径不兼容。
fn spawn_command(cli_path: &str) -> Command {
    #[cfg(windows)]
    {
        let lower = cli_path.to_ascii_lowercase();
        if lower.ends_with(".cmd") || lower.ends_with(".bat") {
            let mut cmd = Command::new("cmd");
            cmd.arg("/C").arg(cli_path);
            return cmd;
        }
        Command::new(cli_path)
    }
    #[cfg(not(windows))]
    {
        Command::new(cli_path)
    }
}
