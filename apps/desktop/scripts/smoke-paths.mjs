import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { withEngine } from "./engine-runner.mjs"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const workspace = resolve(scriptDir, "../../../spike/m3-smoke-workspace")
const LOCAL_PROVIDERS = ["ollama", "lmstudio", "vllm"]

const checks = []
const sessions = []

function record(name, ok, detail = "") {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`)
}

async function waitUntil(fn, { timeoutMs = 240000, everyMs = 2000, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) {
      last = String(error)
    }
    await new Promise((resume) => setTimeout(resume, everyMs))
  }
  throw new Error(`超时等待${label}`)
}

function prepareWorkspace() {
  rmSync(workspace, { recursive: true, force: true })
  mkdirSync(workspace, { recursive: true })
  writeFileSync(join(workspace, "app.js"), 'export const greet = () => "Hello"\n')
  execFileSync("git", ["init", "-q"], { cwd: workspace })
  execFileSync("git", ["add", "app.js"], { cwd: workspace })
  execFileSync(
    "git",
    ["-c", "user.email=smoke@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"],
    { cwd: workspace },
  )
}

const outcome = await withEngine(async ({ api, info }) => {
  prepareWorkspace()

  // 1) 目录可用 + 默认模型选择（本地优先）
  const models = (await api("/api/model")).data
  const local = models.find((model) => LOCAL_PROVIDERS.includes(model.providerID))
  const gateway = models.find((model) => model.providerID === "opencode")
  const picked = local ?? gateway ?? models[0]
  record("模型目录非空", models.length > 0, `${models.length} 个，默认 ${picked?.providerID}/${picked?.id}`)

  async function createSession(title, permissions) {
    const res = await api("/api/session", {
      method: "POST",
      body: JSON.stringify({
        location: { directory: workspace },
        model: { id: picked.id, providerID: picked.providerID },
        title,
        ...(permissions ? { permissions } : {}),
      }),
    })
    sessions.push(res.data.id)
    return res.data.id
  }

  async function waitIdle(sessionID, label) {
    return waitUntil(
      async () => {
        const messages = (await api(`/api/session/${sessionID}/message`)).data
        const newest = messages[0]
        return newest?.type === "idle" ? newest.outcome : null
      },
      { label },
    )
  }

  // 2) 编辑文件：prompt → 工具执行 → 落盘
  const writeSession = await createSession(`smoke-edit-${Date.now()}`)
  await api(`/api/session/${writeSession}/prompt`, {
    method: "POST",
    body: JSON.stringify({
      text: '用 edit 工具把 app.js 里的字符串 "Hello" 改成 "Hello WanCode"，只改这一处。',
    }),
  })
  const writeOutcome = await waitIdle(writeSession, "编辑执行结束")
  const edited = readFileSync(join(workspace, "app.js"), "utf8").includes("Hello WanCode")
  record("编辑工具落盘", writeOutcome === "succeeded" && edited, `outcome=${writeOutcome}`)

  // 3) diff：Git 仓库里应返回改动
  const diff = (await api(`/api/session/${writeSession}/diff`)).data
  record("会话 diff 可取", Array.isArray(diff) && diff.length > 0, `${diff.length} 个文件`)

  // 4) 权限审批：ask 规则 → 弹窗数据 → 回复 once → 执行成功
  const askSession = await createSession(`smoke-permission-${Date.now()}`, [
    { action: "shell", resource: "*", effect: "ask" },
  ])
  await api(`/api/session/${askSession}/prompt`, {
    method: "POST",
    body: JSON.stringify({ text: "用 shell 工具执行这一条命令：echo permission-smoke" }),
  })
  const pending = await waitUntil(
    async () => {
      const list = (await api(`/api/session/${askSession}/permission`)).data
      return list[0] ?? null
    },
    { timeoutMs: 120000, label: "权限请求" },
  )
  await api(`/api/session/${askSession}/permission/${pending.id}/reply`, {
    method: "POST",
    body: JSON.stringify({ decision: "once" }),
  })
  const askOutcome = await waitIdle(askSession, "审批后执行结束")
  record("权限审批闭环", askOutcome === "succeeded", `action=${pending.action}，outcome=${askOutcome}`)

  // 5) 中断：长命令 → interrupt → 非 succeeded 收尾
  const slowSession = await createSession(`smoke-interrupt-${Date.now()}`)
  await api(`/api/session/${slowSession}/prompt`, {
    method: "POST",
    body: JSON.stringify({ text: "用 shell 工具执行这一条命令：sleep 40" }),
  })
  await new Promise((resume) => setTimeout(resume, 6000))
  await api(`/api/session/${slowSession}/interrupt`, { method: "POST", body: "{}" })
  const slowOutcome = await waitIdle(slowSession, "中断收尾")
  record("中断生效", slowOutcome !== "succeeded", `outcome=${slowOutcome}`)

  // 6) 清理本次冒烟建的会话
  for (const sessionID of sessions) {
    try {
      await api(`/api/session/${sessionID}`, { method: "DELETE" })
    } catch {
      // 清理失败不影响结论
    }
  }

  return { engine: info.version, model: `${picked?.providerID}/${picked?.id}` }
})

console.log(`\n引擎 ${outcome.engine}，模型 ${outcome.model}；${checks.filter((c) => c.ok).length}/${checks.length} 项通过`)
process.exitCode = checks.every((c) => c.ok) ? 0 : 1
