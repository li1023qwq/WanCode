<script setup lang="ts">
// 通用图标：基于 Lucide（细线性、圆头描边），保持 name 接口不变
import {
  Menu, PanelLeft, PanelRight, Home, Folder, FolderOpen, FolderPlus, Sun, Moon, Monitor, Settings,
  Plus, Minus, Square, X, Sparkles, Lightbulb, Wrench, User,
  MoreHorizontal, ChevronLeft, RefreshCw, Pin, Pencil, Archive, Trash2,
  ArchiveRestore, CheckSquare, Check, Download, Clock, History, LoaderCircle, ExternalLink,
  Fish, ChevronRight, ChevronDown, Copy, File, Paperclip, Terminal,
  Activity, MessageSquare, ShieldCheck, FilePen, ShieldAlert, Gauge, Brain,
  Bot, Cpu, KeyRound,
} from 'lucide-vue-next'
import { computed } from 'vue'

const props = defineProps<{ name: string; size?: number }>()

const map = {
  menu: Menu,
  panel: PanelLeft,
  'panel-right': PanelRight,
  home: Home,
  folder: Folder,
  theme: Sun,
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  settings: Settings,
  plus: Plus,
  min: Minus,
  max: Square,
  close: X,
  spark: Sparkles,
  think: Lightbulb,
  tool: Wrench,
  user: User,
  more: MoreHorizontal,
  back: ChevronLeft,
  refresh: RefreshCw,
  pin: Pin,
  edit: Pencil,
  'folder-open': FolderOpen,
  'folder-plus': FolderPlus,
  archive: Archive,
  'archive-restore': ArchiveRestore,
  trash: Trash2,
  batch: CheckSquare,
  check: Check,
  download: Download,
  clock: Clock,
  history: History,
  loader: LoaderCircle,
  'external-link': ExternalLink,
  fish: Fish,
  chevron: ChevronRight,
  'chevron-down': ChevronDown,
  copy: Copy,
  file: File,
  paperclip: Paperclip,
  terminal: Terminal,
  activity: Activity,
  session: MessageSquare,
  'shield-check': ShieldCheck,
  'file-pen': FilePen,
  'shield-alert': ShieldAlert,
  gauge: Gauge,
  brain: Brain,
  bot: Bot,
  cpu: Cpu,
  'key-round': KeyRound,
} as const

const Comp = computed(() => map[props.name as keyof typeof map] ?? Sparkles)
</script>

<template>
  <component
    :is="Comp"
    :size="size ?? 16"
    :stroke-width="1.75"
    absoluteStrokeWidth
  />
</template>
