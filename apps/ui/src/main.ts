import { createApp } from "vue"
import { createPinia } from "pinia"
import TDesign from "tdesign-vue-next"
import "tdesign-vue-next/es/style/index.css"
import "./styles.css"
import App from "./App.vue"

// 挂载前先把主题落到 <html>，否则会先闪一帧深色。真正的维护在 stores/theme.ts。
const storedTheme = localStorage.getItem("wancode.theme")
const initialTheme =
  storedTheme === "light" || storedTheme === "dark"
    ? storedTheme
    : window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark"
document.documentElement.dataset.theme = initialTheme
document.documentElement.setAttribute("theme-mode", initialTheme)
document.documentElement.style.colorScheme = initialTheme

const app = createApp(App)
app.use(createPinia())
app.use(TDesign)
app.mount("#app")
