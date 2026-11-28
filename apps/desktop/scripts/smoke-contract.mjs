import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { withEngine } from "./engine-runner.mjs"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const baselineDir = resolve(scriptDir, "../../../docs/contract")

// WanCode 实际依赖的接口（设计文档 §5，方法按 2.3.2 契约实测校正）。这里漂移就是回归。
const CRITICAL = [
  ["get", "/api/info"],
  ["get", "/api/location"],
  ["post", "/api/location/reload"],
  ["get", "/api/session"],
  ["post", "/api/session"],
  ["get", "/api/session/{sessionID}"],
  ["patch", "/api/session/{sessionID}"],
  ["delete", "/api/session/{sessionID}"],
  ["get", "/api/session/{sessionID}/message"],
  ["post", "/api/session/{sessionID}/prompt"],
  ["post", "/api/session/{sessionID}/interrupt"],
  ["get", "/api/session/{sessionID}/diff"],
  ["get", "/api/session/{sessionID}/permission"],
  ["post", "/api/session/{sessionID}/permission/{requestID}/reply"],
  ["get", "/api/session/{sessionID}/form"],
  ["post", "/api/session/{sessionID}/form/{formID}/reply"],
  ["post", "/api/session/{sessionID}/revert/stage"],
  ["post", "/api/session/{sessionID}/revert/commit"],
  ["delete", "/api/session/{sessionID}/revert"],
  ["post", "/api/session/{sessionID}/model"],
  ["post", "/api/session/{sessionID}/agent"],
  ["get", "/api/model"],
  ["get", "/api/model/default"],
  ["get", "/api/agent"],
  ["get", "/api/integration"],
  ["post", "/api/integration/{integrationID}/connect/key"],
  ["get", "/api/event"],
  ["get", "/api/config"],
]

const update = process.argv.includes("--update")

function hash(value) {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex").slice(0, 12)
}

function methodsOf(item) {
  return Object.keys(item ?? {}).filter((key) => ["get", "post", "put", "patch", "delete"].includes(key))
}

function diffContract(previous, next) {
  const before = new Set(Object.keys(previous.paths ?? {}))
  const after = new Set(Object.keys(next.paths ?? {}))
  const added = [...after].filter((path) => !before.has(path))
  const removed = [...before].filter((path) => !after.has(path))

  const broken = []
  for (const [method, path] of CRITICAL) {
    const item = next.paths?.[path]
    if (!item) {
      broken.push(`缺失接口 ${method.toUpperCase()} ${path}`)
      continue
    }
    if (!methodsOf(item).includes(method)) broken.push(`方法消失 ${method.toUpperCase()} ${path}`)
  }

  const changed = CRITICAL.filter(([method, path]) => {
    const oldItem = previous.paths?.[path]?.[method]
    const newItem = next.paths?.[path]?.[method]
    return oldItem && newItem && hash(oldItem) !== hash(newItem)
  }).map(([method, path]) => `${method.toUpperCase()} ${path}`)

  const schemasBefore = Object.keys(previous.components?.schemas ?? {})
  const schemasAfter = Object.keys(next.components?.schemas ?? {})
  const schemaSet = new Set(schemasAfter)
  const schemaDropped = schemasBefore.filter((name) => !schemaSet.has(name))
  const schemaChanged = schemasBefore
    .filter((name) => schemaSet.has(name))
    .filter(
      (name) =>
        hash(previous.components.schemas[name]) !== hash(next.components.schemas[name]),
    )

  return {
    broken,
    changed,
    added,
    removed,
    schemaDropped,
    schemaChanged,
    totals: {
      paths: [before.size, after.size],
      schemas: [schemasBefore.length, schemasAfter.length],
    },
  }
}

const report = await withEngine(async ({ api, info }) => {
  const contract = await api("/openapi.json")
  mkdirSync(baselineDir, { recursive: true })
  const file = join(baselineDir, `opencode-${info.version}.openapi.json`)

  if (!existsSync(file) || update) {
    writeFileSync(file, JSON.stringify(contract, null, 2))
    return { version: info.version, mode: update ? "updated" : "created", file }
  }

  const previous = JSON.parse(readFileSync(file, "utf8"))
  return { version: info.version, mode: "diff", file, diff: diffContract(previous, contract) }
})

if (report.mode !== "diff") {
  console.log(`契约基线${report.mode === "updated" ? "已更新" : "已建立"}：opencode ${report.version}`)
  console.log(`  ${report.file}`)
  process.exit(0)
}

const { diff } = report
console.log(`契约对比：引擎 ${report.version} vs 基线 ${basenameVersion(report.file)}`)
console.log(`  接口 ${diff.totals.paths[0]} → ${diff.totals.paths[1]}（新增 ${diff.added.length}，移除 ${diff.removed.length}）`)
console.log(`  数据模型 ${diff.totals.schemas[0]} → ${diff.totals.schemas[1]}（移除 ${diff.schemaDropped.length}，变更 ${diff.schemaChanged.length}）`)
if (diff.changed.length) console.log(`  关键接口结构变更：${diff.changed.join(", ")}`)
if (diff.schemaChanged.length) console.log(`  变更模型示例：${diff.schemaChanged.slice(0, 8).join(", ")}`)

for (const line of diff.broken) console.error(`  ✗ ${line}`)
process.exitCode = diff.broken.length ? 1 : 0
console.log(
  diff.broken.length
    ? `结论：WanCode 依赖的接口有破坏性漂移，先别升级引擎。`
    : `结论：WanCode 依赖的 ${CRITICAL.length} 个接口全部可用${diff.changed.length ? "（有结构变更，需人工确认）" : "，无破坏性漂移"}。`,
)

function basenameVersion(file) {
  return file.split(/[\\/]/).pop().replace(/^opencode-/, "").replace(/\.openapi\.json$/, "")
}
