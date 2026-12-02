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
  const canvas = {
    name,
    nodes,
    edges: [],
    selection: new Set(nodes),
    created: [],
    imported: [],
    zooms: 0,
    getEdgesForNode(node) {
      assert.ok(node, 'Canvas must not receive an undefined parent')
      return this.edges.filter(edge => edge.from.node === node || edge.to.node === node)
    },
    createTextNode(options) {
      const node = makeNode(`${name}-node-${this.created.length}`, options.pos.x, options.pos.y)
      this.created.push(options)
      this.nodes.push(node)
      return node
    },
    getData() {
      return { nodes: this.nodes.map(node => ({ id: node.id })), edges: [], customMetadata: { retained: true } }
    },
    importData(data) { this.imported.push(data) },
    selectOnly(node) {
      assert.ok(this.nodes.includes(node), 'Only a real node in this Canvas may be selected')
      this.selection = new Set([node])
    },
    deselectAll() { this.selection.clear() },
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
  const viewFor = canvas => ({ getViewType: () => canvas ? 'canvas' : 'markdown', canvas })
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
    scope: {
      register(modifiers, key, callback) {
        const handler = { modifiers, key, callback }
        keys.add(handler)
        return handler
      },
      unregister(handler) { keys.delete(handler) },
    },
  }
  class Plugin {
    constructor(app) { this.app = app; this.events = []; this.commands = [] }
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
  const obsidian = { Plugin, PluginSettingTab, Notice: class {}, Setting: class {} }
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
    plugin, app, keys, timers, listeners,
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
    press(key, { modifiers = [], target = null, nativeDefault = () => {}, ...eventState } = {}) {
      const handler = [...keys].find(handler => handler.key === key &&
        handler.modifiers.join('+') === modifiers.join('+'))
      assert.ok(handler, `Expected a registered ${key} shortcut`)
      const event = {
        target,
        defaultPrevented: false,
        isComposing: false,
        preventDefault() { this.defaultPrevented = true },
        ...eventState,
      }
      const result = handler.callback(event, { key })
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
  assert.equal(h.keys.size, 8)

  for (let index = 0; index < 10; index++) {
    h.activate(index % 2 ? a : b)
    h.app.workspace.emit('layout-change')
    assert.equal(h.keys.size, 8)
    assert.equal(h.plugin.keymap.hotkeys.length, 8)
  }
  h.activate(b)
  h.press('Tab')
  h.flush()
  assert.equal(a.created.length, 0)
  assert.equal(b.created.length, 1)
  assert.equal(b.imported[0].customMetadata.retained, true)
  assert.equal(h.plugin.commands.length, 1)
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
  const view = { getViewType: () => 'canvas' }
  h.app.workspace.activeLeaf = { view }
  h.app.workspace.emit('active-leaf-change')
  assert.equal(h.keys.size, 0)
  view.canvas = canvas
  h.app.workspace.emit('layout-change')
  assert.equal(h.plugin.canvas, canvas)
  assert.equal(h.keys.size, 8)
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
  assert.equal(h.keys.size, 8)
  h.plugin.keymap.registerAll()
  assert.equal(h.keys.size, 8)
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

test('Tab, Enter and F preserve native input while a card is being edited', async () => {
  const canvas = makeCanvas('A')
  canvas.nodes[0].isEditing = true
  const h = createHarness(canvas)
  await h.plugin.onload()
  const nativeKeys = []
  for (const key of ['Tab', 'Enter', 'F']) {
    const { result, event } = h.press(key, { nativeDefault() { nativeKeys.push(key) } })
    assert.equal(result, undefined)
    assert.equal(event.defaultPrevented, false)
  }
  assert.deepEqual(nativeKeys, ['Tab', 'Enter', 'F'])
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.created.length, 0)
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
  ]
  for (const selector of selectors) {
    // Stub the standard DOM closest() result for each interactive ancestor,
    // including descendants such as the icon inside a toolbar button.
    const target = { closest: query => query.split(',').some(part => part.trim() === selector) ? target : null }
    const nativeKeys = []
    for (const key of ['Tab', 'Enter', 'F']) {
      const { result } = h.press(key, { target, nativeDefault() { nativeKeys.push(key) } })
      assert.equal(result, undefined, `${selector} must retain ${key}`)
    }
    assert.deepEqual(nativeKeys, ['Tab', 'Enter', 'F'])
  }
  assert.equal(h.timers.size, 0)
  assert.equal(canvas.created.length, 0)
  assert.equal(child.edits, 0)
})

test('composed editable targets, IME composition and handled events are not intercepted', async () => {
  const canvas = makeCanvas('A')
  const h = createHarness(canvas)
  await h.plugin.onload()
  const editor = { isContentEditable: true, closest: () => null }
  const host = { closest: () => null }
  const eventStates = [
    { target: host, composedPath: () => [editor, host] },
    { isComposing: true },
    { defaultPrevented: true },
  ]
  for (const eventState of eventStates) {
    assert.equal(h.press('Tab', eventState).result, undefined)
  }
  assert.equal(h.timers.size, 0)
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

test('read-only Canvas rejects creating/editing and rechecks queued mutations', async () => {
  const canvas = makeCanvas('A')
  const child = makeNode('child', 300, 0)
  canvas.nodes.push(child)
  canvas.edges.push({ from: { node: canvas.nodes[0] }, to: { node: child } })
  canvas.selection = new Set([child])
  canvas.readonly = true
  const h = createHarness(canvas)
  await h.plugin.onload()
  for (const key of ['Tab', 'Enter', 'F']) {
    assert.equal(h.press(key).result, undefined)
  }
  assert.equal(h.timers.size, 0)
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
