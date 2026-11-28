import { app } from "electron"

export const PRODUCT = "WanCode"

// 关于页与设置页需要的元信息。凭据（端口、密码）一律不往外给，只给版本与数据位置。
export function appMeta(engine = {}) {
  const isolated = Boolean(engine.dataHome)
  return {
    product: PRODUCT,
    version: app.getVersion(),
    engineVersion: engine.version ?? "",
    electron: process.versions.electron,
    isolated,
    dataHome: engine.dataHome ?? "",
    // 共用模式下不写任何配置文件，设置页相应区块留空
    configWritable: isolated,
  }
}
