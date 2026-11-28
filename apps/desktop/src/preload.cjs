const { contextBridge, ipcRenderer } = require("electron")

// 只暴露两个窄接口：读/写 WanCode 自己的配置。渲染层拿不到 fs、拿不到引擎凭据。
contextBridge.exposeInMainWorld("wancodeBridge", {
  readConfig: () => ipcRenderer.invoke("wancode:config:read"),
  writeConfig: (patch) => ipcRenderer.invoke("wancode:config:write", patch),
})

// 功能舱与 📎 需要的系统能力，同样只给动作不给实例。
contextBridge.exposeInMainWorld("wancodeShell", {
  openDirectory: (target) => ipcRenderer.invoke("wancode:shell:openDirectory", target),
  // mode: "file" | "directory"；不传保持旧的混合选择
  pickPaths: (mode) => ipcRenderer.invoke("wancode:dialog:pickPaths", mode),
  probeDirectory: (target) => ipcRenderer.invoke("wancode:fs:probe", target),
  createEntry: (input) => ipcRenderer.invoke("wancode:fs:create", input),
  statEntries: (input) => ipcRenderer.invoke("wancode:fs:stat", input),
  revealEntry: (input) => ipcRenderer.invoke("wancode:shell:reveal", input),
})

// 顶栏菜单的编辑与视图动作，白名单在主进程侧校验。
contextBridge.exposeInMainWorld("wancodeMenu", {
  edit: (role) => ipcRenderer.invoke("wancode:edit", role),
  view: (role) => ipcRenderer.invoke("wancode:view", role),
})

// 无边框外框的窗口控制。只给动作，不给 BrowserWindow 实例。
contextBridge.exposeInMainWorld("wancodeWindow", {
  minimize: () => ipcRenderer.invoke("wancode:window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("wancode:window:toggleMaximize"),
  close: () => ipcRenderer.invoke("wancode:window:close"),
  state: () => ipcRenderer.invoke("wancode:window:state"),
  onMaximized: (listener) => {
    const handler = (_event, maximized) => listener(Boolean(maximized))
    ipcRenderer.on("wancode:window:maximized", handler)
    return () => ipcRenderer.removeListener("wancode:window:maximized", handler)
  },
})
