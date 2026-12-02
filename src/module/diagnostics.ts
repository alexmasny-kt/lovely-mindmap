import { apiVersion, Modal } from 'obsidian'
import { version as codeBuild } from '../../package.json'
import type LovelyMindmap from '../main'

export { codeBuild }

type FocusArea = 'canvas' | 'editor' | 'sidebar' | 'dialog' | 'other'
type RecordValue = Record<string, unknown>

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue : null
}

function focusArea(main: LovelyMindmap): FocusArea {
  const view = main.app.workspace.activeLeaf?.view
  const wrapper = main.canvas?.wrapperEl as HTMLElement | undefined
  const ownerDocument = view?.containerEl?.ownerDocument ?? wrapper?.ownerDocument ??
    (typeof document === 'undefined' ? null : document)
  const element = ownerDocument?.activeElement as HTMLElement | null
  if (!element || typeof element.closest !== 'function') return 'other'
  if (element.closest('.modal-container, [role="dialog"]')) return 'dialog'
  if (element.closest('.workspace-split.mod-left-split, .workspace-split.mod-right-split, .workspace-ribbon')) return 'sidebar'
  if (element.isContentEditable || element.closest('input, textarea, .cm-editor, [role="textbox"], [contenteditable]:not([contenteditable="false"])')) return 'editor'
  return wrapper?.contains(element) ? 'canvas' : 'other'
}

function hotkeyList(value: unknown) {
  if (!Array.isArray(value)) return null
  return value.flatMap(entry => {
    const hotkey = record(entry)
    if (!hotkey || typeof hotkey.key !== 'string' || !Array.isArray(hotkey.modifiers)) return []
    return [{
      key: hotkey.key,
      modifiers: hotkey.modifiers.filter((modifier): modifier is string =>
        typeof modifier === 'string' && ['Mod', 'Ctrl', 'Meta', 'Shift', 'Alt'].includes(modifier)),
    }]
  })
}

function commandHotkeys(manager: RecordValue | null, method: string, commandId: string) {
  const read = manager?.[method]
  if (typeof read !== 'function') return { available: false, value: undefined }
  try {
    return { available: true, value: read.call(manager, commandId) as unknown }
  } catch {
    return { available: false, value: undefined }
  }
}

/** Read only a small allowlist of state; never serialize host objects or note data. */
export function collectShortcutDiagnostics(main: LovelyMindmap) {
  const canvas = main.canvas as {
    selection?: Set<{ isEditing?: boolean, isFocused?: boolean }>
    readonly?: boolean
  } | null
  const selection = canvas?.selection
  const selected = selection && typeof selection.values === 'function' ? [...selection.values()] : []
  const scope = record(main.app.scope)
  const globalHandlers = Array.isArray(scope?.keys) ? scope.keys : null
  const ownHandlers = new Set<unknown>(main.keymap.hotkeys)
  const canvasScope = main.keymap.getCanvasScope()
  const matchingTabHandlers = globalHandlers?.flatMap(handler => {
    const entry = record(handler)
    if (!entry || (entry.key !== null && (typeof entry.key !== 'string' || entry.key.toLowerCase() !== 'tab'))) return []
    const noModifiers = entry.modifiers === '' || (Array.isArray(entry.modifiers) && entry.modifiers.length === 0)
    if (!noModifiers && entry.modifiers !== null) return []
    return [{
      owner: ownHandlers.has(handler) ? 'lovely-mindmap' : 'other',
      key: entry.key === null ? 'any' : 'Tab',
      modifiers: entry.modifiers === null ? 'any' : 'none',
    }]
  }) ?? null

  // These optional private APIs are read-only and were checked against 1.15.1.
  // An unsupported host reports null instead of guessing that a command is absent.
  const app = record(main.app)
  const registry = record(record(app?.commands)?.commands)
  const manager = record(app?.hotkeyManager)
  const commandId = `${main.manifest.id}:blurNode`
  const custom = commandHotkeys(manager, 'getHotkeys', commandId)
  const defaults = commandHotkeys(manager, 'getDefaultHotkeys', commandId)
  const configured = main.setting.hotkeys

  return {
    snapshotContext: 'Current state before opening diagnostics; focus may reflect the command palette.',
    codeBuild,
    manifestVersion: main.manifest.version ?? null,
    obsidianApiVersion: typeof apiVersion === 'string' ? apiVersion : null,
    activeViewType: main.app.workspace.activeLeaf?.view.getViewType() ?? null,
    focusArea: focusArea(main),
    canvas: {
      bound: !!canvas,
      active: main.isCanvasActive(),
      readonly: typeof canvas?.readonly === 'boolean' ? canvas.readonly : null,
      selectionCount: typeof selection?.size === 'number' ? selection.size : 0,
      editingCount: selected.filter(node => node?.isEditing === true).length,
      focusedCount: selected.filter(node => node?.isFocused === true).length,
    },
    registeredHandlerCount: main.keymap.hotkeys.length,
    canvasScopeAvailable: !!canvasScope,
    canvasScopeHandlerCount: main.keymap.hotkeys.filter(handler => handler.scope === canvasScope).length,
    configuredHotkeys: {
      Focus: configured.Focus,
      CreateChild: configured.CreateChild,
      CreateBeforeSib: configured.CreateBeforeSib,
      CreateAfterSib: configured.CreateAfterSib,
      ArrowUp: configured.ArrowUp,
      ArrowDown: configured.ArrowDown,
      ArrowLeft: configured.ArrowLeft,
      ArrowRight: configured.ArrowRight,
    },
    fixedDeleteKeys: ['Backspace', 'Delete'],
    matchingGlobalPlainTabHandlers: matchingTabHandlers,
    blurNodeCommand: {
      registered: registry ? !!registry[commandId] : null,
      defaultHotkeys: defaults.available ? hotkeyList(defaults.value) : null,
      customOverridePresent: custom.available ? custom.value !== undefined : null,
      customHotkeys: custom.available ? hotkeyList(custom.value) : null,
    },
  }
}

export function showShortcutDiagnostics(main: LovelyMindmap): void {
  // Capture before Modal construction/opening changes the focused DOM element.
  const snapshot = collectShortcutDiagnostics(main)
  const modal = new Modal(main.app)
  modal.titleEl.setText('Shortcut diagnostics')
  modal.contentEl.createEl('p', {
    text: 'Select the report below and copy it with Ctrl+C or Cmd+C. It contains shortcut state, not note content. Focus is captured before this dialog opens and may reflect the command palette.',
  })
  const report = modal.contentEl.createEl('textarea')
  report.readOnly = true
  report.rows = 20
  report.style.width = '100%'
  report.setAttribute('aria-label', 'Shortcut diagnostics JSON')
  report.value = JSON.stringify(snapshot, null, 2)
  modal.open()
  report.focus()
  report.select()
}
