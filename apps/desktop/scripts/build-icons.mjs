import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(scriptDir, "..")
const rootDir = resolve(appDir, "../..")
const buildDir = join(appDir, "build")
const uiPublicDir = resolve(rootDir, "apps/ui/public/brand")

const fullSvg = readFileSync(join(buildDir, "icon.svg"), "utf8")
const smallSvg = readFileSync(join(buildDir, "icon-sm.svg"), "utf8")

// 小尺寸下提示符尖角和光标会糊成一团，48px 以下换用只留主体的版本。
const SMALL_BELOW = 48
const ICO_SIZES = [16, 20, 24, 32, 48, 64, 128, 256]

async function raster(source, size) {
  const svg = source.replace('width="256"', `width="${size}"`).replace('height="256"', `height="${size}"`)
  return sharp(Buffer.from(svg), { density: 384 })
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer()
}

// ICO 容器允许可变体直接内嵌 PNG（Vista+），比 BMP 负载小得多。
function ico(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = 6 + 16 * entries.length
  const directory = Buffer.alloc(16 * entries.length)
  const bodies = []
  entries.forEach((entry, index) => {
    const size = entry.size >= 256 ? 0 : entry.size
    directory.writeUInt8(size, index * 16)
    directory.writeUInt8(size, index * 16 + 1)
    directory.writeUInt8(0, index * 16 + 2)
    directory.writeUInt8(0, index * 16 + 3)
    directory.writeUInt16LE(1, index * 16 + 4)
    directory.writeUInt16LE(32, index * 16 + 6)
    directory.writeUInt32LE(entry.data.length, index * 16 + 8)
    directory.writeUInt32LE(offset, index * 16 + 12)
    offset += entry.data.length
    bodies.push(entry.data)
  })
  return Buffer.concat([header, directory, ...bodies])
}

async function main() {
  mkdirSync(buildDir, { recursive: true })
  mkdirSync(uiPublicDir, { recursive: true })

  const iconPng = await raster(fullSvg, 1024)
  writeFileSync(join(buildDir, "icon.png"), iconPng)

  const icoEntries = []
  for (const size of ICO_SIZES) {
    const data = await raster(size < SMALL_BELOW ? smallSvg : fullSvg, size)
    icoEntries.push({ size, data })
  }
  writeFileSync(join(buildDir, "icon.ico"), ico(icoEntries))

  const favEntries = []
  for (const size of [16, 32, 48]) {
    favEntries.push({ size, data: await raster(size < SMALL_BELOW ? smallSvg : fullSvg, size) })
  }
  writeFileSync(join(uiPublicDir, "favicon.ico"), ico(favEntries))
  writeFileSync(join(uiPublicDir, "icon-192.png"), await raster(smallSvg, 192))
  writeFileSync(join(uiPublicDir, "icon-512.png"), await raster(fullSvg, 512))
  copyFileSync(join(buildDir, "icon.svg"), join(uiPublicDir, "icon.svg"))

  // 拼一张尺寸对照图，肉眼检查 16/24/32 是否还认得出。
  const checks = [16, 24, 32, 48, 128, 256]
  const strips = await Promise.all(
    checks.map(async (size) => ({ size, data: await raster(size < SMALL_BELOW ? smallSvg : fullSvg, size) })),
  )
  const gap = 16
  const height = 256 + gap * 2
  const width = checks.reduce((sum, size) => sum + size + gap, gap)
  const canvas = sharp({
    create: { width, height, channels: 4, background: { r: 11, g: 13, b: 17, alpha: 1 } },
  })
  await canvas
    .composite(strips.map((strip, index) => ({
      input: strip.data,
      top: height - strip.size - gap,
      left: gap + strips.slice(0, index).reduce((sum, item) => sum + item.size + gap, 0),
    })))
    .png()
    .toFile(join(buildDir, "preview.png"))

  console.log(`icons: build/icon.ico (${icoEntries.length} sizes), ui/public/brand/*, preview.png (${width}x${height})`)
}

await main()
