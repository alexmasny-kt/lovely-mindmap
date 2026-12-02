import { App, Plugin, PluginManifest, WorkspaceLeaf } from 'obsidian'
import { Keymap, Layout, Node, Setting, View } from './module'
import { normalizeSettings, PluginSettings } from './module/setting'
import { showShortcutDiagnostics } from './module/diagnostics'


export default class LovelyMindmap extends Plugin{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Obsidian has no public Canvas type.
  canvas: any = null
  private active = false
  private pendingTasks = new Set<ReturnType<typeof setTimeout>>()
  node: Node
  keymap: Keymap
  view: View
  setting: PluginSettings = normalizeSettings(null)
  layout: Layout

  constructor(app: App, manifest: PluginManifest) {
    super(app, manifest)
    this.node = new Node(this)
    this.keymap = new Keymap(this)
    this.view = new View(this)
    this.layout = new Layout(this)
  }

  private getActiveCanvas() {
    // Canvas is not part of Obsidian's public API. Resolve it from the active
    // view instead of the first open Canvas, which may be a different file.
    const view = this.app.workspace.activeLeaf?.view as
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Private Canvas API boundary.
      (WorkspaceLeaf['view'] & { canvas?: any }) | undefined
    return view?.getViewType() === 'canvas' ? view.canvas ?? null : null
  }

  isCanvasActive(canvas = this.canvas): boolean {
    return this.active && !!canvas && this.getActiveCanvas() === canvas
  }

  syncActiveCanvas() {
    const canvas = this.active ? this.getActiveCanvas() : null
    if (canvas === this.canvas) return

    this.cancelPendingTasks()
    this.keymap.unregisterAll()
    this.canvas = canvas
    if (canvas) this.keymap.registerAll()
  }

  /** Delayed edits belong to the Canvas that scheduled them. */
  scheduleCanvasTask(callback: () => void, delay: number, canvas = this.canvas): () => void {
    if (!this.isCanvasActive(canvas)) return () => {}

    const timer = setTimeout(() => {
      this.pendingTasks.delete(timer)
      if (this.isCanvasActive(canvas)) callback()
    }, delay)
    this.pendingTasks.add(timer)

    return () => {
      clearTimeout(timer)
      this.pendingTasks.delete(timer)
    }
  }

  private cancelPendingTasks() {
    this.pendingTasks.forEach(timer => clearTimeout(timer))
    this.pendingTasks.clear()
  }

  async onload() {
    this.active = true
    this.setting = normalizeSettings(await this.loadData())
    if (!this.active) return
    this.addSettingTab(new Setting(this))

    this.addCommand({
      id: 'blurNode',
      name: 'Blur node',
      hotkeys: [{ modifiers: ['Mod'], key: 'Escape' }],
      checkCallback: (checking: boolean) => {
        const available = this.view.isCreating() || this.view.isNavigating()
        if (available && !checking) this.keymap.blurNode()
        return available
      },
    })

    this.addCommand({
      id: 'show-shortcut-diagnostics',
      name: 'Show shortcut diagnostics',
      callback: () => showShortcutDiagnostics(this),
    })

    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncActiveCanvas()))
    this.registerEvent(this.app.workspace.on('layout-change', () => this.syncActiveCanvas()))
    this.app.workspace.onLayoutReady(() => this.syncActiveCanvas())
    this.syncActiveCanvas()
  }

  onunload() {
    this.active = false
    this.cancelPendingTasks()
    this.keymap.unregisterAll()
    this.canvas = null
  }
}
