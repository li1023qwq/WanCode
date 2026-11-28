import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = dirname(fileURLToPath(import.meta.url))
export const appDir = resolve(scriptDir, "..")
export const rootDir = resolve(appDir, "../..")
export const docsDir = resolve(rootDir, "docs")

const pkg = JSON.parse(readFileSync(resolve(appDir, "package.json"), "utf8"))

// electron-builder 的产物目录带版本号（release/${version}），脚本按同一规则找文件，
// 避免每次升版本都要改脚本，也避免旧版本目录被系统占用时卡住新构建。
export function releasePath(...parts) {
  return resolve(appDir, "release", pkg.version, ...parts)
}

export function packagedExe() {
  return process.env.WANCODE_PACKAGED_EXE
    ? resolve(appDir, process.env.WANCODE_PACKAGED_EXE)
    : releasePath("win-unpacked", "WanCode.exe")
}

export function portableExe() {
  return process.env.WANCODE_PACKAGED_EXE
    ? resolve(appDir, process.env.WANCODE_PACKAGED_EXE)
    : releasePath(`WanCode-${pkg.version}-portable.exe`)
}

export const appVersion = pkg.version
