import { readFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { defineConfig } from "vite"
import type { Plugin, ViteDevServer } from "vite"
import vue from "@vitejs/plugin-vue"

const appDir = dirname(fileURLToPath(import.meta.url))

function readDevServerInfo() {
  try {
    const raw = readFileSync(resolve(appDir, ".wancode-dev.json"), "utf8")
    return JSON.parse(raw) as { baseUrl: string; password: string; engineHome?: string }
  } catch {
    return { baseUrl: "http://127.0.0.1:4197", password: process.env.OPENCODE_PASSWORD ?? "", engineHome: "" }
  }
}

const devServer = readDevServerInfo()
const authorization = "Basic " + Buffer.from(`opencode:${devServer.password}`).toString("base64")
const uiVersion = (JSON.parse(readFileSync(resolve(appDir, "package.json"), "utf8")) as { version: string }).version

// 开发态下对齐桌面壳的 /wancode/meta：只输出白名单字段，端口与密码留在代理层。
function wancodeMeta(): Plugin {
  return {
    name: "wancode-meta",
    configureServer(server: ViteDevServer) {
      server.middlewares.use("/wancode/meta", async (_req: IncomingMessage, res: ServerResponse) => {
        let engineVersion = ""
        try {
          const info = await fetch(`${devServer.baseUrl}/api/info`, { headers: { authorization } })
          engineVersion = String(((await info.json()) as { version?: string }).version ?? "")
        } catch {
          // 引擎还没起来，版本留空
        }
        res.setHeader("content-type", "application/json; charset=utf-8")
        res.setHeader("cache-control", "no-store")
        res.end(
          JSON.stringify({
            product: "WanCode",
            version: uiVersion,
            engineVersion,
            electron: "",
            isolated: Boolean(devServer.engineHome),
            dataHome: devServer.engineHome ?? "",
            // 纯 Vite 开发态没有 preload 桥，配置区块留空
            configWritable: false,
          }),
        )
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(), wancodeMeta()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: devServer.baseUrl,
        changeOrigin: false,
        headers: { authorization },
        // 终端的数据通道是 WS；开发态必须把 upgrade 一起转给引擎
        ws: true,
      },
    },
  },
})
