import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import test from 'node:test'
import { buildSync } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = buildSync({
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  external: ['obsidian'],
  write: false,
}).outputFiles[0].text

function makeNode(id, x = 0, y = 0) {
  return {
    id, x, y, width: 100, height: 50,
    bbox: { minX: x, minY: y, maxX: x + 100, maxY: y + 50 },
    isFocused: true,
    isEditing: false,
    destroyed: false,
    edits: 0,
    blurs: 0,
    startEditing() { this.edits++; this.isEditing = true },
    blur() { this.blurs++; this.isFocused = false; this.isEditing = false },
    focus() { this.isFocused = true },
    moveTo(position) { Object.assign(this, position) },
  }
}

function makeCanvas(name, empty = false) {
  const nodes = empty ? [] : [makeNode(`${name}-root`)]
  const wrapperEl = {
    nodeType: 1,
    focusCalls: 0,
    contains(target) { return target === this || target?.canvasOwner === this },
    focus() { this.focusCalls++ },
  }
  const canvas = {
    name,
    wrapperEl,
    menu: { menuEl: { contains(target) { return target?.canvasMenuOwner === this } } },
    nodes,
    edges: [],
    selection: new Set(nodes),
    created: [],
    imported: [],
    savedSnapshots: [],
    deletions: 0,
    zooms: 0,
    getEdgesForNode(node) {
      assert.ok(node, 'Canvas must not receive an undefined parent')
      return this.edges.filter(edge => edge.from.node === node || edge.to.node === node)
    },
    createTextNode(options) {
      const node = makeNode(`${name}-node-${this.created.length}`, options.pos.x, options.pos.y)
      this.created.push(options)
      this.nodes.push(node)
      if (options.save) this.requestSave()
      return node
    },
    getData() {
      return {
        nodes: this.nodes.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })),
        edges: this.edges.map(edge => ({
          id: edge.id,
          fromNode: edge.from.node.id,
          fromSide: edge.from.side,
          toNode: edge.to.node.id,
          toSide: edge.to.side,
        })),
        customMetadata: { retained: true },
      }
    },
    importData(data) {
      this.imported.push(data)
      this.edges = data.edges.map(edge => ({
        id: edge.id,
        from: { node: this.nodes.find(node => node.id === edge.fromNode), side: edge.fromSide },
        to: { node: this.nodes.find(node => node.id === edge.toNode), side: edge.toSide },
      }))
    },
    requestSave() { this.savedSnapshots.push(structuredClone(this.getData())) },
    selectOnly(node) {
      assert.ok(this.nodes.includes(node), 'Only a real node in this Canvas may be selected')
      this.selection = new Set([node])
    },
    deselectAll() { this.selection.clear() },
    deleteSelection() {
      this.deletions++
      for (const node of this.selection) {
        const index = this.nodes.indexOf(node)
        if (index >= 0) this.nodes.splice(index, 1)
        node.destroyed = true
      }
      this.selection.clear()
    },
    zoomToSelection() { this.zooms++ },
    getViewportBBox() { return { minX: 0, minY: 0, maxX: 400, maxY: 400 } },
    getViewportNodes() { return this.nodes },
  }
  return canvas
}

function createHarness(initialCanvas = null, savedSettings = null) {
  const timers = new Map()
  let nextTimer = 1
  const listeners = new Map()
  const readyCallbacks = []
  const keys = new Set()
  const modals = []
  const compileModifiers = modifiers => modifiers === null ? null : modifiers.map(modifier =>
    modifier === 'Mod' ? 'Ctrl' : modifier).sort().join(',')
  class Scope {
    constructor(parent = null) { this.parent = parent; this.keys = [] }
    register(modifiers, key, callback) {
      const handler = { scope: this, modifiers: compileModifiers(modifiers), key, callback }
      this.keys.push(handler)
      keys.add(handler)
      return handler
    }
    unregister(handler) {
      assert.equal(handler.scope, this, 'Handlers must be removed from their original scope')
      this.keys = this.keys.filter(item => item !== handler)
      keys.delete(handler)
    }
    handle(event, context) {
      for (const handler of this.keys) {
        if (handler.modifiers !== null && handler.modifiers !== context.modifiers) continue
        if (handler.key && handler.key !== context.vkey && handler.key.toLowerCase() !== context.key?.toLowerCase()) continue
        const result = handler.callback(event, context)
        // The real Obsidian Scope stops at an exact match, even for undefined.
        if (result !== undefined || handler.key !== null || handler.modifiers !== null) return result
      }
      return this.parent?.handle(event, context)
    }
  }
  const appScope = new Scope()
  const canvasScopes = new Map()
  const viewFor = canvas => {
    if (canvas && !canvasScopes.has(canvas)) canvasScopes.set(canvas, new Scope(appScope))
    return { getViewType: () => canvas ? 'canvas' : 'markdown', canvas, scope: canvas ? canvasScopes.get(canvas) : appScope }
  }
  const workspace = {
    activeLeaf: { view: viewFor(initialCanvas) },
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(callback)
      return { event, callback }
    },
    offref(ref) { listeners.get(ref.event)?.delete(ref.callback) },
    emit(event) { for (const callback of [...(listeners.get(event) ?? [])]) callback(this.activeLeaf) },
    onLayoutReady(callback) { readyCallbacks.push(callback) },
    getLeavesOfType() { throw new Error('Must resolve the active Canvas, not the first Canvas') },
  }
  const app = {
    workspace,
    scope: appScope,
  }
  class Plugin {
    constructor(app, manifest) { this.app = app; this.manifest = manifest; this.events = []; this.commands = [] }
    loadData() { return Promise.resolve(savedSettings) }
    saveData(value) { this.saved = value; return Promise.resolve() }
    addSettingTab() {}
    addCommand(command) { this.commands.push(command) }
    registerEvent(event) { this.events.push(event) }
    unload() {
      this.onunload()
      this.events.splice(0).forEach(event => workspace.offref(event))
      this.commands = []
    }
  }
  class PluginSettingTab {
    constructor(app, plugin) { this.app = app; this.plugin = plugin }
  }
  class Modal {
    constructor(app) {
      this.app = app
      this.titleEl = { setText: text => { this.title = text } }
      this.contentEl = {
        children: [],
        createEl(tag, options = {}) {
          const element = {
            tag, ...options, style: {}, attributes: {},
            setAttribute(name, value) { this.attributes[name] = value },
            focus() { this.focused = true },
            select() { this.selected = true },
          }
          this.children.push(element)
          return element
        },
      }
    }
    open() { this.opened = true; modals.push(this); this.app.onModalOpen?.() }
  }
  const obsidian = { Plugin, PluginSettingTab, Modal, Scope, apiVersion: '1.15.1', Notice: class {}, Setting: class {} }
  const module = { exports: {} }
  const context = {
    module, exports: module.exports, console,
    require(name) {
      assert.equal(name, 'obsidian')
      return obsidian
    },
    setTimeout(callback, delay) {
      const id = nextTimer++
      timers.set(id, { callback, delay })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    setInterval() { throw new Error('Canvas lifecycle must not create polling intervals') },
    clearInterval() { throw new Error('Canvas lifecycle must not use polling intervals') },
  }
  vm.runInNewContext(bundle, context)
  const plugin = new module.exports.default(app, { id: 'lovely-mindmap' })

  return {
    plugin, app, keys, timers, listeners, modals, canvasScopes,
    activate(canvas) {
      workspace.activeLeaf = { view: viewFor(canvas) }
      workspace.emit('active-leaf-change')
    },
    ready() { readyCallbacks.forEach(callback => callback()) },
    flush() {
      let iterations = 0
      while (timers.size) {
        assert.ok(++iterations < 20, 'Delayed work must terminate')
        const callbacks = [...timers.values()]
        timers.clear()
        callbacks.forEach(timer => timer.callback())
      }
    },
    press(key, { modifiers = [], vkey = key, target = plugin.canvas?.wrapperEl ?? null, nativeDefault = () => {}, ...eventState } = {}) {
      const event = {
        target,
        defaultPrevented: false,
        isComposing: false,
        preventDefault() { this.defaultPrevented = true },
        ...eventState,
      }
      const result = (workspace.activeLeaf.view.scope ?? appScope).handle(event, { key, vkey, modifiers: compileModifiers(modifiers) })
      // Match Obsidian's Scope/Keymap contract, then the browser default action.
      if (result === false) event.preventDefault()
      if (!event.defaultPrevented) nativeDefault()
      return { result, event }
    },
  }
}

test('switches to the active Canvas without duplicate handlers or polling', async () => {
  const a = makeCanvas('A')
  const b = makeCanvas('B')
  const h = createHarness(a)
  await h.plugin.onload()
  assert.equal(h.plugin.canvas, a)
  assert.equal(h.keys.size, 10)

  for (let index = 0; index < 10; index++) {
    h.activate(index % 2 ? a : b)
    h.app.workspace.emit('layout-change')
    assert.equal(h.keys.size, 10)
    assert.equal(h.plugin.keymap.hotkeys.length, 10)
  }
  h.activate(b)
  h.press('Tab')
  h.flush()
  assert.equal(a.created.length, 0)
  assert.equal(b.created.length, 1)
  assert.equal(b.imported[0].customMetadata.retained, true)
  assert.equal(h.plugin.commands.length, 2)
  assert.equal(h.timers.size, 0)
})

test('leaving Canvas removes shortcuts and disabling disposes workspace events', async () => {
  const a = makeCanvas('A')
  const h = createHarness(a)
  await h.plugin.onload()
  h.activate(null)
  assert.equal(h.plugin.canvas, null)
  assert.equal(h.keys.size, 0)
  assert.equal(h.plugin.keymap.hotkeys.length, 0)
  h.plugin.keymap.registerAll()
  assert.equal(h.keys.size, 0, 'Settings updates outside Canvas must not install global shortcuts')

  h.activate(a)
  h.press('Tab')
  h.plugin.unload()
  assert.equal(h.timers.size, 0)
  assert.equal(h.keys.size, 0)
  assert.equal([...h.listeners.values()].reduce((count, set) => count + set.size, 0), 0)
  h.activate(a)
  h.ready()
  h.flush()
  assert.equal(h.keys.size, 0)
  assert.equal(h.plugin.canvas, null)
  assert.equal(a.created.length, 0)
})

test('delayed node creation cannot cross Canvas or selection changes', async () => {
  const a = makeCanvas('A')
  const b = makeCanvas('B')
  const h = createHarness(a)
  await h.plugin.onload()
  h.press('Tab')
  h.activate(b)
  h.flush()
  assert.equal(a.created.length + b.created.length, 0)

  h.press('Tab')
  const other = makeNode('B-other')
  b.nodes.push(other)
  b.selection = new Set([other])
  h.flush()
  assert.equal(b.created.length, 0, 'A delayed action must retain its original selection')
})

test('delayed work checks the actual active view even before its event is delivered', async () => {
  const a = makeCanvas('A')
  const b = makeCanvas('B')
  const h = createHarness(a)
  await h.plugin.onload()
  h.press('Tab')
  h.app.workspace.activeLeaf = { view: { getViewType: () => 'canvas', canvas: b } }
  h.flush()
  assert.equal(a.created.length + b.created.length, 0)
  h.press('Tab')
  assert.equal(h.timers.size, 0)
})

test('delayed editing is cancelled on switch, unload, and selection changes', async () => {
  const a = makeCanvas('A')
  const b = makeCanvas('B')
  const h = createHarness(a)
  await h.plugin.onload()
  h.plugin.view.useCreation(a.nodes[0])
  h.activate(b)
  h.flush()
  assert.equal(a.nodes[0].edits, 0)

  h.plugin.view.useCreation(b.nodes[0])
  b.selection.clear()
  h.flush()
  assert.equal(b.nodes[0].edits, 0)
  b.selection.add(b.nodes[0])
  h.plugin.view.useCreation(b.nodes[0])
  h.plugin.unload()
  h.flush()
  assert.equal(b.nodes[0].edits, 0)
})

test('command availability checks never mutate node editing or focus', async () => {
  const a = makeCanvas('A')
  const h = createHarness(a)
  await h.plugin.onload()
  const command = h.plugin.commands[0]
  const node = a.nodes[0]
  node.isEditing = true
  assert.equal(command.checkCallback(true), true)
  assert.equal(node.blurs, 0)
  assert.equal(node.isEditing, true)
  assert.equal(command.checkCallback(false), true)
  assert.equal(node.blurs, 1)
  assert.equal(node.isEditing, false)
  assert.equal(a.wrapperEl.focusCalls, 1, 'Leaving the editor returns DOM focus to Canvas')
  h.activate(null)
  assert.equal(command.checkCallback(true), false)
})

test('empty Canvas, uninitialized Canvas and root siblings are safe no-ops', async () => {
  const h = createHarness(null)
  await h.plugin.onload()
  assert.equal(h.plugin.node.getSingleSelection(), null)
  assert.doesNotThrow(() => h.plugin.keymap.focusNode())
  const empty = makeCanvas('empty', true)
  h.activate(empty)
  h.press('F')
  assert.equal(empty.zooms, 0)
  h.press('Tab')
  h.flush()
  assert.equal(empty.created.length, 0)
  empty.selection = null
  assert.equal(h.plugin.node.getSingleSelection(), null)
  assert.doesNotThrow(() => h.plugin.keymap.focusNode())

  const root = makeCanvas('root')
  h.activate(root)
  h.plugin.node.createAfterSibNode()
  h.flush()
  h.plugin.node.createBeforeSibNode()
  h.flush()
  assert.equal(root.created.length, 0)
})

test('layout events initialize a Canvas that was not ready at activation', async () => {
  const h = createHarness(null)
  await h.plugin.onload()
  const canvas = makeCanvas('late')
  const view = { getViewType: () => 'canvas', scope: h.app.scope }
  h.app.workspace.activeLeaf = { view }
  h.app.workspace.emit('active-leaf-change')
  assert.equal(h.keys.size, 0)
  view.canvas = canvas
  h.app.workspace.emit('layout-change')
  assert.equal(h.plugin.canvas, canvas)
  assert.equal(h.keys.size, 10)
})

test('partial or malformed saved settings retain safe hotkey and numeric defaults', async () => {
  const h = createHarness(makeCanvas('A'), {
    hotkeys: { CreateChild: 'Ctrl + K', ArrowDown: '<invalid>' },
    ROW_GAP: 'invalid', EPSILON: -1, MACRO_TASK_DELAY: Infinity,
  })
  await h.plugin.onload()
  assert.equal(h.plugin.setting.hotkeys.CreateChild, 'Ctrl + K')
  assert.equal(h.plugin.setting.hotkeys.Focus, 'F')
  assert.equal(h.plugin.setting.hotkeys.ArrowDown, 'Alt + ArrowDown')
  assert.equal(h.plugin.setting.ROW_GAP, 20)
  assert.equal(h.plugin.setting.EPSILON, 1)
  assert.equal(h.plugin.setting.MACRO_TASK_DELAY, 50)
  assert.equal(h.keys.size, 10)
  h.plugin.keymap.registerAll()
  assert.equal(h.keys.size, 10)
})

test('disabling during asynchronous settings load prevents later activation', async () => {
  const h = createHarness(makeCanvas('A'))
  let resolveSettings
  h.plugin.loadData = () => new Promise(resolve => { resolveSettings = resolve })
  const loading = h.plugin.onload()
  h.plugin.unload()
  resolveSettings(null)
  await loading
  assert.equal(h.plugin.canvas, null)
  assert.equal(h.keys.size, 0)
  assert.equal(h.plugin.commands.length, 0)
  assert.equal(h.listeners.size, 0)
})

test('Tab cancels native focus traversal before delayed child creation', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const selection = canvas.nodes[0]
  let nativeFocusMoves = 0
  const { result, event } = h.press('Tab', {
    nativeDefault() {
      // Model native focus traversal before debounce, including a host that
      // clears node focus. Obsidian's CSS focus and DOM focus are distinct.
      nativeFocusMoves++
      selection.isFocused = false
    },
  })
  assert.equal(result, false)
  assert.equal(event.defaultPrevented, true)
  assert.equal(nativeFocusMoves, 0)
  assert.equal(canvas.created.length, 0, 'Creation is still queued')
  h.flush()
  assert.equal(canvas.created.length, 1)
})

test('Enter and Shift+Enter consume accepted sibling shortcuts synchronously', async () => {
  for (const modifiers of [[], ['Shift']]) {
    const canvas = makeCanvas('A')
    const child = makeNode('child', 300, 0)
    canvas.nodes.push(child)
    canvas.edges.push({ from: { node: canvas.nodes[0] }, to: { node: child } })
    canvas.selection = new Set([child])
    const h = createHarness(canvas)
    await h.plugin.onload()
    let nativeActions = 0
    const { result } = h.press('Enter', { modifiers, nativeDefault() { nativeActions++ } })
    assert.equal(result, false)
    assert.equal(nativeActions, 0)
    h.flush()
    assert.equal(canvas.created.length, 1)
  }
})

test('unavailable Canvas shortcuts leave native handling alone', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  let nativeActions = 0
  const nativeDefault = () => { nativeActions++ }
  assert.equal(h.press('Enter', { nativeDefault }).result, undefined, 'A root node has no sibling parent')
  assert.equal(h.press('ArrowRight', { modifiers: ['Alt'], nativeDefault }).result, undefined, 'No navigation target')
  canvas.selection.clear()
  assert.equal(h.press('Tab', { nativeDefault }).result, undefined, 'No node selected')
  h.activate(makeCanvas('empty', true))
  assert.equal(h.press('F', { nativeDefault }).result, undefined, 'No visible node to focus')
  assert.equal(nativeActions, 4)
  assert.equal(h.timers.size, 0)
})

test('Canvas shortcuts preserve native input while a card is being edited', async () => {
  const canvas = makeCanvas('A')
  canvas.nodes[0].isEditing = true
  const h = createHarness(canvas)
  await h.plugin.onload()
  const nativeKeys = []
  for (const key of ['Tab', 'Enter', 'F', 'Backspace', 'Delete']) {
    const { result, event } = h.press(key, { nativeDefault() { nativeKeys.push(key) } })
    assert.equal(result, undefined)
    assert.equal(event.defaultPrevented, false)
  }
  assert.deepEqual(nativeKeys, ['Tab', 'Enter', 'F', 'Backspace', 'Delete'])
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.created.length, 0)
  assert.equal(canvas.deletions, 0)
})

test('editable fields, search and toolbar controls retain their keyboard behavior', async () => {
  const canvas = makeCanvas('A')
  const child = makeNode('child', 300, 0)
  canvas.nodes.push(child)
  canvas.edges.push({ from: { node: canvas.nodes[0] }, to: { node: child } })
  canvas.selection = new Set([child])
  const h = createHarness(canvas)
  await h.plugin.onload()
  const selectors = [
    'input', 'textarea', 'select', 'button', 'a[href]',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="searchbox"]', '[role="textbox"]', '[role="toolbar"]',
    'iframe', 'webview', '.pdf-embed',
  ]
  for (const selector of selectors) {
    // Stub the standard DOM closest() result for each interactive ancestor,
    // including descendants such as the icon inside a toolbar button.
    const target = {
      nodeType: 1,
      canvasOwner: canvas.wrapperEl,
      closest: query => query.split(',').some(part => part.trim() === selector) ? target : null,
    }
    const nativeKeys = []
    for (const key of ['Tab', 'Enter', 'F', 'Backspace', 'Delete']) {
      const { result } = h.press(key, { target, nativeDefault() { nativeKeys.push(key) } })
      assert.equal(result, undefined, `${selector} must retain ${key}`)
    }
    assert.deepEqual(nativeKeys, ['Tab', 'Enter', 'F', 'Backspace', 'Delete'])
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.created.length, 0)
  assert.equal(canvas.deletions, 0)
  assert.equal(child.edits, 0)
})

test('composed editable targets, IME composition and handled events are not intercepted', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const editor = { nodeType: 1, isContentEditable: true, closest: () => null }
  const host = { nodeType: 1, canvasOwner: canvas.wrapperEl, closest: () => null }
  const eventStates = [
    { target: host, composedPath: () => [editor, host] },
    { isComposing: true },
    { defaultPrevented: true },
  ]
  for (const eventState of eventStates) {
    for (const key of ['Tab', 'Backspace', 'Delete']) {
      assert.equal(h.press(key, eventState).result, undefined)
    }
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.deletions, 0)
})

test('F and directional navigation consume only the actions they perform', async () => {
  const canvas = makeCanvas('A')
  const right = makeNode('right', 300, 0)
  canvas.nodes.push(right)
  const h = createHarness(canvas)
  await h.plugin.onload()
  assert.equal(h.press('ArrowRight', { modifiers: ['Alt'] }).result, false)
  assert.equal(canvas.selection.has(right), true)
  assert.equal(h.press('F').result, false)
  h.flush()
  assert.equal(right.edits, 1)
  assert.equal(h.press('F').result, undefined, 'F remains ordinary input while editing')
})

test('read-only Canvas rejects creating/editing/deleting and rechecks queued mutations', async () => {
  const canvas = makeCanvas('A')
  const child = makeNode('child', 300, 0)
  canvas.nodes.push(child)
  canvas.edges.push({ from: { node: canvas.nodes[0] }, to: { node: child } })
  canvas.selection = new Set([child])
  canvas.readonly = true
  const h = createHarness(canvas)
  await h.plugin.onload()
  for (const key of ['Tab', 'Enter', 'F', 'Backspace', 'Delete']) {
    assert.equal(h.press(key).result, undefined)
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.deletions, 0)
  canvas.readonly = false
  assert.equal(h.press('Tab').result, false)
  canvas.readonly = true
  h.flush()
  assert.equal(canvas.created.length, 0)
  canvas.readonly = false
  assert.equal(h.press('F').result, false)
  canvas.readonly = true
  h.flush()
  assert.equal(child.edits, 0)
})

test('Backspace and Delete remove a selected card through native Canvas deletion', async () => {
  for (const key of ['Backspace', 'Delete']) {
    const canvas = makeCanvas('A')
    const node = canvas.nodes[0]
    const file = { path: 'Keep this note.md' }
    node.file = file
    node.isFocused = false
    const h = createHarness(canvas)
    h.app.vault = {
      delete() { assert.fail('Deleting a Canvas card must not delete its vault file') },
      trash() { assert.fail('Deleting a Canvas card must not trash its vault file') },
    }
    await h.plugin.onload()
    let nativeActions = 0
    const { result, event } = h.press(key, { nativeDefault() { nativeActions++ } })
    assert.equal(result, false, 'Accepted deletion must consume the key synchronously')
    assert.equal(event.defaultPrevented, true)
    assert.equal(nativeActions, 0)
    assert.equal(canvas.deletions, 1)
    assert.equal(canvas.nodes.length, 0)
    assert.equal(canvas.selection.size, 0)
    assert.equal(node.file, file)
    assert.equal(h.timers.size, 0)
  }
})

test('deletion preserves native behavior without a single live card or native delete API', async () => {
  const canvas = makeCanvas('A')
  const node = canvas.nodes[0]
  const h = createHarness(canvas)
  await h.plugin.onload()
  let nativeActions = 0
  const nativeDefault = () => { nativeActions++ }
  const edge = { id: 'edge', from: { node }, to: { node } }
  for (const selection of [new Set(), new Set([edge]), new Set([node, makeNode('other')])]) {
    canvas.selection = selection
    for (const key of ['Backspace', 'Delete']) {
      assert.equal(h.press(key, { nativeDefault }).result, undefined)
    }
  }
  canvas.selection = new Set([node])
  node.destroyed = true
  assert.equal(h.press('Backspace', { nativeDefault }).result, undefined)
  node.destroyed = false
  delete canvas.deleteSelection
  assert.equal(h.press('Delete', { nativeDefault }).result, undefined)
  assert.equal(nativeActions, 8)
  assert.equal(canvas.deletions, 0)
})

test('deleting a card prevents its queued child creation from running', async () => {
  for (const key of ['Backspace', 'Delete']) {
    const canvas = makeCanvas('A')
    const other = makeNode('other')
    canvas.nodes.push(other)
    const h = createHarness(canvas)
    await h.plugin.onload()
    assert.equal(h.press('Tab').result, false)
    assert.equal(h.timers.size, 1)
    assert.equal(h.press(key).result, false)
    canvas.selectOnly(other)
    h.flush()
    assert.equal(canvas.created.length, 0)
    assert.equal(canvas.imported.length, 0)
    assert.equal(canvas.deletions, 1)
    assert.equal(h.timers.size, 0)
  }
})

test('diagnostics capture shortcut state before the modal without mutating or leaking note data', async () => {
  const canvas = makeCanvas('PRIVATE_CANVAS_NAME')
  const node = canvas.nodes[0]
  Object.assign(node, {
    id: 'PRIVATE_NODE_ID', text: 'PRIVATE_NOTE_TEXT',
    file: { path: 'PRIVATE_NOTE_PATH.md', basename: 'PRIVATE_NOTE_TITLE' },
    isEditing: true,
  })
  canvas.readonly = false
  canvas.getData = () => { assert.fail('Diagnostics must not request Canvas content') }
  const editor = { isContentEditable: true, closest: () => null }
  const dialog = { closest: selector => selector.includes('.modal-container') ? dialog : null }
  const ownerDocument = { activeElement: editor }
  canvas.wrapperEl = { ownerDocument, contains: element => element === editor }
  const h = createHarness(canvas)
  await h.plugin.onload()
  h.app.workspace.activeLeaf.view.containerEl = { ownerDocument }
  h.plugin.manifest.version = 'manifest-only-version'
  h.plugin.setting.unrelatedSecret = 'PRIVATE_SETTING'
  h.app.scope.register([], 'Tab', () => 'PRIVATE_CALLBACK_SOURCE')
  h.app.scope.register(null, null, () => {})
  h.app.commands = { commands: { 'lovely-mindmap:blurNode': h.plugin.commands[0] } }
  h.app.hotkeyManager = {
    getHotkeys(id) { assert.equal(id, 'lovely-mindmap:blurNode'); return [] },
    getDefaultHotkeys(id) {
      assert.equal(id, 'lovely-mindmap:blurNode')
      return [{ modifiers: ['Mod'], key: 'Escape' }]
    },
    unrelatedSecret: 'PRIVATE_HOTKEY_SETTINGS',
  }
  h.app.onModalOpen = () => { ownerDocument.activeElement = dialog }
  const selection = canvas.selection
  const registeredKeys = [...h.keys]
  const command = h.plugin.commands.find(command => command.id === 'show-shortcut-diagnostics')
  assert.equal(command.checkCallback, undefined, 'Diagnostics must always be available while loaded')
  command.callback()
  const modal = h.modals[0]
  const report = modal.contentEl.children.find(element => element.tag === 'textarea')
  const snapshot = JSON.parse(report.value)
  assert.equal(modal.opened, true)
  assert.equal(report.readOnly, true)
  assert.equal(report.selected, true)
  assert.match(snapshot.codeBuild, /^\d+\.\d+\.\d+$/)
  assert.equal(snapshot.manifestVersion, 'manifest-only-version')
  assert.equal(snapshot.obsidianApiVersion, '1.15.1')
  assert.equal(snapshot.activeViewType, 'canvas')
  assert.equal(snapshot.focusArea, 'editor', 'Snapshot must precede modal focus changes')
  assert.equal(ownerDocument.activeElement, dialog)
  assert.deepEqual(snapshot.canvas, {
    bound: true, active: true, readonly: false, selectionCount: 1, editingCount: 1, focusedCount: 1,
  })
  assert.deepEqual(snapshot.matchingGlobalPlainTabHandlers, [
    { owner: 'other', key: 'Tab', modifiers: 'none' },
    { owner: 'other', key: 'any', modifiers: 'any' },
  ])
  assert.equal(snapshot.registeredHandlerCount, 10)
  assert.equal(snapshot.canvasScopeHandlerCount, 10)
  assert.equal(snapshot.canvasScopeAvailable, true)
  assert.equal(snapshot.configuredHotkeys.CreateChild, 'Tab')
  assert.deepEqual(snapshot.blurNodeCommand, {
    registered: true,
    defaultHotkeys: [{ modifiers: ['Mod'], key: 'Escape' }],
    customOverridePresent: true,
    customHotkeys: [],
  })
  assert.doesNotMatch(report.value, /PRIVATE_/)
  assert.equal(canvas.selection, selection)
  assert.equal(node.isEditing, true)
  assert.equal(node.edits + node.blurs, 0)
  assert.equal(canvas.created.length + canvas.imported.length + canvas.deletions, 0)
  assert.deepEqual([...h.keys], registeredKeys)
  assert.equal(h.timers.size, 0)
})

test('diagnostics remain available outside Canvas and tolerate unavailable private host APIs', async () => {
  const h = createHarness(null)
  await h.plugin.onload()
  const command = h.plugin.commands.find(command => command.id === 'show-shortcut-diagnostics')
  assert.equal(command.checkCallback, undefined)
  assert.doesNotThrow(() => command.callback())
  const report = h.modals[0].contentEl.children.find(element => element.tag === 'textarea')
  const snapshot = JSON.parse(report.value)
  assert.equal(snapshot.activeViewType, 'markdown')
  assert.equal(snapshot.canvas.bound, false)
  assert.equal(snapshot.canvas.active, false)
  assert.equal(snapshot.canvas.selectionCount, 0)
  assert.equal(snapshot.registeredHandlerCount, 0)
  assert.equal(snapshot.blurNodeCommand.registered, null)
  assert.equal(snapshot.blurNodeCommand.customOverridePresent, null)
  assert.equal(h.keys.size, 0)
  assert.equal(h.timers.size, 0)
})

test('a sidebar or document body cannot change cards in an otherwise active Canvas', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const sidebar = { nodeType: 1, closest: () => null }
  const body = { nodeType: 1, closest: () => null }
  let nativeActions = 0
  for (const target of [sidebar, body, null]) {
    for (const key of ['Tab', 'F', 'Backspace', 'Delete']) {
      const { result, event } = h.press(key, { target, nativeDefault() { nativeActions++ } })
      assert.equal(result, undefined)
      assert.equal(event.defaultPrevented, false)
    }
  }
  assert.equal(nativeActions, 12)
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.created.length, 0)
  assert.equal(canvas.deletions, 0)
  assert.equal(canvas.nodes[0].edits, 0)
})

test('embedded iframe key events preserve native handling, including noneditable viewers', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const iframe = { nodeType: 1, canvasOwner: canvas.wrapperEl }
  const frameDocument = { defaultView: { frameElement: iframe } }
  const frameBody = { nodeType: 1, ownerDocument: frameDocument, closest: () => null }
  const frameEditor = { ...frameBody, isContentEditable: true }
  for (const target of [frameBody, frameEditor]) {
    for (const key of ['Tab', 'Enter', 'F', 'Backspace', 'Delete']) {
      assert.equal(h.press(key, { target, composedPath: () => [{}] }).result, undefined)
    }
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.deletions, 0)
})

test('interactive event targets are checked even when the composed path omits them', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const target = {
    nodeType: 1,
    canvasOwner: canvas.wrapperEl,
    isContentEditable: true,
    closest: () => null,
  }
  for (const key of ['Tab', 'Backspace', 'Delete']) {
    assert.equal(h.press(key, { target, composedPath: () => [{}] }).result, undefined)
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.deletions, 0)
})

test('Delete and Backspace remove a card when its floating toolbar button has focus', async () => {
  for (const key of ['Backspace', 'Delete']) {
    const canvas = makeCanvas('A')
    const h = createHarness(canvas)
    await h.plugin.onload()
    const button = {
      nodeType: 1,
      canvasOwner: canvas.wrapperEl,
      canvasMenuOwner: canvas.menu.menuEl,
      closest(query) {
        return query === '.canvas-menu button' || query.split(',').some(part => part.trim() === 'button')
          ? this : null
      },
    }
    const toolbar = { nodeType: 1, canvasOwner: canvas.wrapperEl, closest: query => query.includes('[role="toolbar"]') ? toolbar : null }
    const eventState = { target: button, composedPath: () => [button, toolbar, canvas.wrapperEl] }
    assert.equal(h.press('Tab', eventState).result, undefined, 'Toolbar Tab navigation stays native')
    assert.equal(h.press('Enter', eventState).result, undefined, 'Toolbar Enter activation stays native')
    assert.equal(h.press(key, eventState).result, false)
    assert.equal(canvas.deletions, 1)
    assert.equal(canvas.wrapperEl.focusCalls, 1, 'Deletion returns focus to Canvas after the toolbar disappears')
    assert.equal(h.timers.size, 0)
  }
})

test('the toolbar deletion exception never intercepts an editable descendant', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const target = {
    nodeType: 1,
    canvasOwner: canvas.wrapperEl,
    canvasMenuOwner: canvas.menu.menuEl,
    isContentEditable: true,
    closest(query) { return query === '.canvas-menu button' ? this : null },
  }
  for (const key of ['Backspace', 'Delete']) {
    assert.equal(h.press(key, { target }).result, undefined)
  }
  assert.equal(canvas.deletions, 0)
})

test('a toolbar-like button in card content does not gain permission to delete the card', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const target = {
    nodeType: 1,
    canvasOwner: canvas.wrapperEl,
    closest(query) {
      return query === '.canvas-menu button' || query.split(',').some(part => part.trim() === 'button')
        ? this : null
    },
  }
  for (const key of ['Backspace', 'Delete']) {
    assert.equal(h.press(key, { target }).result, undefined)
  }
  assert.equal(canvas.deletions, 0)
})

test('child and sibling creation save a complete card, edge and layout in one history snapshot', async () => {
  for (const [key, modifiers] of [['Tab', []], ['Enter', []], ['Enter', ['Shift']]]) {
    const canvas = makeCanvas('A')
    const root = canvas.nodes[0]
    const existing = makeNode('existing-child', 300, 0)
    canvas.nodes.push(existing)
    canvas.edges.push({ id: 'existing-edge', from: { node: root, side: 'right' }, to: { node: existing, side: 'left' } })
    canvas.selection = new Set([key === 'Tab' ? root : existing])
    const h = createHarness(canvas)
    await h.plugin.onload()
    assert.equal(h.press(key, { modifiers }).result, false)
    h.flush()

    assert.equal(canvas.savedSnapshots.length, 1, 'No incomplete intermediate save or history entry')
    const saved = canvas.savedSnapshots[0]
    assert.deepEqual(saved, structuredClone(canvas.getData()), 'The saved state must include the final in-memory layout and edges')
    assert.equal(saved.nodes.length, 3)
    assert.equal(saved.edges.length, 2)
    const created = canvas.nodes[2]
    assert.ok(saved.edges.some(edge => edge.fromNode === root.id && edge.toNode === created.id))
    assert.notEqual(existing.y, 0, 'This case must exercise relayout of an existing card')
    assert.equal(saved.customMetadata.retained, true)
  }
})

test('Canvas Tab wins over an earlier global Tasks-style handler without altering that handler', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  let taskCalls = 0
  const tasksHandler = h.app.scope.register([], 'Tab', () => { taskCalls++; return true })
  await h.plugin.onload()
  assert.deepEqual(h.app.scope.keys, [tasksHandler], 'Lovely must not add global keyboard handlers')
  assert.equal(h.canvasScopes.get(canvas).keys.length, 10)
  let nativeFocusMoves = 0
  assert.equal(h.press('Tab', { nativeDefault() { nativeFocusMoves++ } }).result, false)
  h.flush()
  assert.equal(canvas.created.length, 1)
  assert.equal(taskCalls, 0)
  assert.equal(nativeFocusMoves, 0)

  h.activate(null)
  assert.equal(h.canvasScopes.get(canvas).keys.length, 0, 'Leaving a Canvas removes its local handlers')
  assert.equal(h.press('Tab').result, true)
  assert.equal(taskCalls, 1)
  h.plugin.unload()
  assert.deepEqual(h.app.scope.keys, [tasksHandler], 'Disabling Lovely must preserve another plugin’s handlers')
  assert.equal(h.keys.size, 1)
})

test('unhandled Canvas keys still reach parent-scope editor suggestions and sidebar handlers', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  let suggestionOpen = true
  let taskCalls = 0
  h.app.scope.register([], 'Tab', () => { taskCalls++; return suggestionOpen ? false : true })
  await h.plugin.onload()
  const iframeEditor = { nodeType: 1, isContentEditable: true, closest: () => null }
  canvas.nodes[0].isEditing = true
  assert.equal(h.press('Tab', { target: iframeEditor, composedPath: () => [{}] }).result, false)
  assert.equal(taskCalls, 1, 'The Tasks suggestion must still be able to accept Tab inside the editor')
  canvas.nodes[0].isEditing = false
  suggestionOpen = false
  const sidebar = { nodeType: 1, closest: () => null }
  let nativeKeys = 0
  assert.equal(h.press('Tab', { target: sidebar, nativeDefault() { nativeKeys++ } }).result, true)
  assert.equal(taskCalls, 2)
  assert.equal(nativeKeys, 1)
  assert.equal(canvas.created.length, 0)
  assert.equal(h.timers.size, 0)
})

test('scoped matching retains exact modifiers, virtual keys and case-insensitive letters', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  let parentCalls = 0
  h.app.scope.register(['Shift'], 'Tab', () => { parentCalls++; return false })
  assert.equal(h.press('Tab', { modifiers: ['Shift'] }).result, false)
  assert.equal(parentCalls, 1, 'Shift+Tab must not be interpreted as the configured plain Tab')
  assert.equal(h.timers.size, 0)
  assert.equal(h.press('f', { vkey: '' }).result, false)
  h.flush()
  assert.equal(canvas.nodes[0].edits, 1)
  h.plugin.keymap.blurNode()
  assert.equal(h.press('unmapped-character', { vkey: 'F' }).result, false)
  h.flush()
  assert.equal(canvas.nodes[0].edits, 2)
  assert.equal(canvas.created.length, 0)
})
