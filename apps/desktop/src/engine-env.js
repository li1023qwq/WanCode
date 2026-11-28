import { mkdirSync } from "node:fs"
import { join } from "node:path"

// 引擎数据隔离开关。
// true  = WanCode 使用自己的 XDG 根目录（默认 %LOCALAPPDATA%\WanCode\engine），
//         本机已有的 ~/.local/share/opencode 既不被读也不被写。
// false = 与命令行 opencode 共用同一份会话数据（M1/M2 的旧行为）。
// 也可用环境变量临时切换：WANCODE_ENGINE_HOME=<目录> 换位置，WANCODE_ENGINE_SHARED=1 临时共用。
export const ISOLATE_ENGINE_HOME = true

const APP_HOME_DIRNAME = "WanCode"

export function defaultEngineHome(env = process.env) {
  const base = env.LOCALAPPDATA || env.APPDATA || env.HOME || "."
  return join(base, APP_HOME_DIRNAME, "engine")
}

export function resolveEngineHome(env = process.env) {
  if (truthy(env.WANCODE_ENGINE_SHARED)) return null
  const override = env.WANCODE_ENGINE_HOME
  if (override) return override
  return ISOLATE_ENGINE_HOME ? defaultEngineHome(env) : null
}

// 上游 Global 的四个根目录全部走 XDG（packages/util/src/global-roots.ts:5-8），
// Windows 上同样生效，所以只改这四个变量就能整体搬家。
const XDG = {
  XDG_DATA_HOME: "data",
  XDG_STATE_HOME: "state",
  XDG_CACHE_HOME: "cache",
  XDG_CONFIG_HOME: "config",
}

export function buildEngineEnv({ baseEnv = process.env, password, home = resolveEngineHome(baseEnv) } = {}) {
  const env = { ...baseEnv }
  if (password) env.OPENCODE_PASSWORD = password
  if (!home) return { env, home: null }

  for (const [key, subdir] of Object.entries(XDG)) {
    const dir = join(home, subdir)
    mkdirSync(dir, { recursive: true })
    env[key] = dir
  }
  return { env, home }
}

function truthy(value) {
  return value === "1" || value === "true" || value === "yes"
}
