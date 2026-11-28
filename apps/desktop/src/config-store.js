import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// WanCode 只写自己隔离目录里的两份上游文件，不碰内核、不碰共用配置：
//   <config>/opencode.json  —— 上游配置（model / permissions / instructions 等键）
//   <config>/AGENTS.md      —— 上游全局指令文件（discovery.global 默认为 true）
const MARK_BEGIN = "<!-- WANCODE:BEGIN -->"
const MARK_END = "<!-- WANCODE:END -->"

const LANGUAGE_BLOCK = [
  MARK_BEGIN,
  "## WanCode 回复约定",
  "",
  "- 始终使用简体中文回复用户，即使提问是英文也用中文回答。",
  "- 代码、命令、文件名、API 名称、报错原文保持原文，不要翻译。",
  "- 计划与总结用短句中文说明「做什么、为什么、怎么验证」。",
  MARK_END,
].join("\n")

export function configDir(engineHome) {
  return join(engineHome, "config", "opencode")
}

export function paths(engineHome) {
  const dir = configDir(engineHome)
  return { dir, json: join(dir, "opencode.json"), agents: join(dir, "AGENTS.md") }
}

function readJson(file) {
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"))
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch {
    // 上游配置文件损坏时不覆盖，交给用户自己处理
    return null
  }
}

export function readConfig(engineHome) {
  const { json } = paths(engineHome)
  const config = readJson(json)
  return {
    config: config ?? {},
    broken: config === null,
    languageOn: hasLanguageBlock(engineHome),
  }
}

export function writeConfig(engineHome, patch) {
  const { dir, json } = paths(engineHome)
  mkdirSync(dir, { recursive: true })
  const current = readJson(json) ?? {}
  const next = { ...current }

  for (const key of ["model", "permissions"]) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) delete next[key]
    else next[key] = value
  }

  writeFileSync(json, JSON.stringify(next, null, 2) + "\n", "utf8")
  // 只有 patch 明确带 language 时才动 AGENTS.md，否则保存模型/权限会把中文约定误清掉
  if ("language" in patch) setLanguageBlock(engineHome, Boolean(patch.language))
  return { config: next, languageOn: hasLanguageBlock(engineHome) }
}

function hasLanguageBlock(engineHome) {
  const { agents } = paths(engineHome)
  if (!existsSync(agents)) return false
  const text = readFileSync(agents, "utf8")
  const start = text.indexOf(MARK_BEGIN)
  const end = text.indexOf(MARK_END)
  return start >= 0 && end > start
}

// 只替换托管块，用户在 AGENTS.md 里自己写的内容原样保留。
function setLanguageBlock(engineHome, on) {
  const { dir, agents } = paths(engineHome)
  mkdirSync(dir, { recursive: true })
  const current = existsSync(agents) ? readFileSync(agents, "utf8") : ""
  const start = current.indexOf(MARK_BEGIN)
  const end = current.indexOf(MARK_END)
  const withoutBlock =
    start >= 0 && end > start
      ? (current.slice(0, start) + current.slice(end + MARK_END.length)).replace(/^\n+|\n{3,}/g, (m) => (m.length > 2 ? "\n\n" : ""))
      : current

  if (!on) {
    const rest = withoutBlock.trim()
    if (rest) writeFileSync(agents, rest + "\n", "utf8")
    else if (existsSync(agents)) writeFileSync(agents, "", "utf8")
    return
  }
  if (hasLanguageBlock(engineHome)) return
  const rest = withoutBlock.trim()
  writeFileSync(agents, (rest ? rest + "\n\n" : "") + LANGUAGE_BLOCK + "\n", "utf8")
}

// 首次启动时保证中文约定在位；已有文件不覆盖用户内容。
export function ensureLanguageBlock(engineHome) {
  if (hasLanguageBlock(engineHome)) return false
  setLanguageBlock(engineHome, true)
  return true
}
