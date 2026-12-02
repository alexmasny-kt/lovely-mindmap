import { KeymapContext, KeymapEventHandler, Modifier, Scope } from 'obsidian'
import { Node } from './node'
import LovelyMindmap from '../main'
import autobind from 'autobind-decorator'
import { convertHotkey2Array, debounce } from '../tool'

// Actions report acceptance synchronously, including actions that queue an edit.
type ShortcutAction = (event: KeyboardEvent, context: KeymapContext) => boolean

const INPUT_TARGETS = [
  'input', 'textarea', 'select',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]', '[role="searchbox"]', '[role="combobox"]',
  'iframe', 'webview', '.pdf-embed',
].join(', ')

const INTERACTIVE_TARGETS = [
  INPUT_TARGETS, 'button', 'a[href]',
  '[role="button"]', '[role="toolbar"]', '[role="menuitem"]',
].join(', ')


/**
 * Register and manage your keymap
 */
@autobind
class Keymap {
  hotkeys: KeymapEventHandler[] = []
  main: LovelyMindmap
  node: Node

  constructor(main: LovelyMindmap) {
    this.main = main
    this.node = main.node
  }

  @debounce()
  async help() {
    if (this.main.view.isCreating()) return

    console.debug('this:\n', this)
    console.debug('app:\n', this.main.app)
    console.debug('canvas:\n', this.main.canvas)
    console.debug('selections:\n', this.main.canvas.selection.values().next())
  }

  nodeNavigation(_: unknown, context: KeymapContext): boolean {
    type Key = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
    const { key } = context as Omit<KeymapContext, 'key'> & { key: Key }

    const selection = this.node.getSingleSelection()
    if (!selection || selection.isEditing) {
      // const notice = new Notice('')
      // notice.setMessage('Press `cmd + Esc` to exit creating view')
      return false
    }
    const { OFFSET_WEIGHT } = this.main.setting

    const data = this.main.canvas.getViewportNodes()


    const offsetX = (a: M.Node, b: M.Node) => Math.abs(b.x - a.x)
    const offsetY = (a: M.Node, b: M.Node) => Math.abs(b.y - a.y)
    // fixed: 复数的非整次方为 NaN
    // @see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/pow#return_value:~:text=base%20%3C%200%20and%20exponent%20is%20not%20an%20integer.
    const endpointOffset = (a: M.Node, b: M.Node) => Math.min(
      Math.abs(b.y - a.y + 2 / a.height),
      Math.abs(b.y + b.height - a.y - 2 / a.height),
      Math.abs(b.x - a.x + 2 / a.width),
      Math.abs(b.x + b.width - a.x + 2 / a.width),
    )
    const calcDistance = (a: M.Node, b: M.Node) => (key === 'ArrowLeft' || key === 'ArrowRight')
      ? offsetX(a, b) + endpointOffset(a, b) ** OFFSET_WEIGHT
      : offsetY(a, b) + endpointOffset(a, b) ** OFFSET_WEIGHT
    const isSameDirection = (node: M.Node) => {
      const notSelf = node.id !== selection.id
      const strategies = {
        ArrowRight: notSelf && node.x > selection.x + selection.width,
        ArrowLeft: notSelf && node.x + node.width < selection.x,
        ArrowUp: notSelf && node.y + node.height < selection.y,
        ArrowDown: notSelf && node.y > selection.y + selection.height,
      }
      return strategies[key]
    }

    const midpoints = data
      .filter(isSameDirection)
      .map((node: M.Node) => ({
        node,
        offsetX: offsetX(selection, node),
        offsetY: offsetY(selection, node),
        endpointOffset: endpointOffset(selection, node),
        distance: calcDistance(selection, node)
      }))
      .sort((a: { distance: number }, b: { distance: number }) => a.distance - b.distance)

    if (midpoints.length > 0) {
      this.main.view.zoomToNode(midpoints[0].node)
      return true
    }
    return false
  }

  blurNode() {
    if (this.main.view.isCreating()) {
      this.main.view.creation2Navigation()
      return
    }

    if (this.main.view.isNavigating()) {
      this.main.view.useTouch()
      return
    }
  }


  focusNode(): boolean {
    if (this.main.view.isTouching()) {
      return this.main.view.touch2Navigation()
    }

    const navigationNode = this.main.node.getNavigationNode()
    if (navigationNode) {
      return this.main.view.useCreation(navigationNode)
    }
    return false
  }

  private isInteractiveTarget(event: KeyboardEvent, allowCanvasMenuButton = false): boolean {
    // composedPath also covers an editable/control inside a shadow root. Avoid
    // instanceof checks so shortcuts behave consistently in pop-out windows.
    // Canvas can relay an iframe event with its original target but a path that
    // contains only the outer window, so always inspect the target as well.
    const targets = [event.target, ...(typeof event.composedPath === 'function' ? event.composedPath() : [])]
    const elements = targets.filter((target): target is HTMLElement =>
      !!target && typeof (target as HTMLElement).closest === 'function')

    // Delete still removes the selected card when focus is on its floating
    // toolbar (for example the Remove button). Text fields and viewers always
    // keep their native behavior, including controls nested in a toolbar.
    const menu = this.main.canvas?.menu?.menuEl as HTMLElement | undefined
    const isCanvasMenuButton = allowCanvasMenuButton && !!menu && elements.some(element => {
      const button = element.closest('.canvas-menu button')
      return !!button && menu.contains(button)
    })
    if (isCanvasMenuButton &&
      !elements.some(element => element.isContentEditable || element.closest(INPUT_TARGETS))) return false

    return elements.some(element => element.isContentEditable || !!element.closest(INTERACTIVE_TARGETS))
  }

  private isCanvasEvent(event: KeyboardEvent): boolean {
    const wrapper = this.main.canvas?.wrapperEl as HTMLElement | undefined
    if (!wrapper) return false

    // An active Canvas leaf can retain its selection while a sidebar has DOM
    // focus. Only navigation events from this Canvas may change its cards.
    // Embedded frames keep their own keyboard behavior; the separate Blur node
    // command still handles Cmd/Ctrl+Escape from Canvas's editor iframe.
    const targets = [event.target, ...(typeof event.composedPath === 'function' ? event.composedPath() : [])]
    return targets.some(target => {
      const node = target as globalThis.Node | null
      return !!node && typeof node.nodeType === 'number' && wrapper.contains(node)
    })
  }

  register(
    modifiers: Modifier[],
    key: string | null,
    func: ShortcutAction,
    options: { allowCanvasMenuButton?: boolean } = {}
  ): KeymapEventHandler | null {
    const scope = this.getCanvasScope()
    if (!scope) return null
    // Let Obsidian normalize platform modifiers (especially Mod) through its
    // public API, without installing a matcher into any live scope.
    const matcherScope = new Scope()
    const matcher = matcherScope.register(modifiers, key, () => {})
    const compiledModifiers = matcher.modifiers
    const compiledKey = matcher.key
    matcherScope.unregister(matcher)

    // View scopes run before the application scope. A global exact-key handler
    // in another plugin (Tasks 8.4.0's Tab handler, for example) otherwise stops
    // dispatch before Canvas receives the key, even when it performs no action.
    // A wildcard must be used here too: returning undefined from an exact-key
    // handler stops parent-scope dispatch. The wildcard lets editors, Tasks
    // suggestions and other commands receive keys that Canvas does not accept.
    return scope.register(null, null, (event, context) => {
      if (compiledModifiers !== null && compiledModifiers !== context.modifiers) return
      if (compiledKey && compiledKey !== context.vkey &&
        compiledKey.toLowerCase() !== context.key?.toLowerCase()) return
      if (!this.main.isCanvasActive() || event.defaultPrevented || event.isComposing ||
        !this.isCanvasEvent(event) || this.isInteractiveTarget(event, options.allowCanvasMenuButton)) return

      // Obsidian's Scope cancels native keyboard handling only for a synchronous
      // false result. In particular, Tab must not move DOM focus before a queued
      // node creation runs. Unavailable actions leave normal keyboard input alone.
      if (func(event, context)) return false
    })
  }

  getCanvasScope(): Scope | null {
    if (!this.main.isCanvasActive()) return null
    return this.main.app.workspace.activeLeaf?.view.scope ?? null
  }

  /**
   * priority: options > config > default
   * 1. options: function argument
   * 2. config: `options.hotkeys`
   * 3. default: this.register
   * @param options 
   */
  registerAll(options?: {
    [key in M.NodeActionName]?: () => KeymapEventHandler | null
  }) {
    this.unregisterAll()
    if (!this.main.isCanvasActive()) return
    const { hotkeys } = this.main.setting

    const registerHotkey = (action: M.NodeActionName, callback: ShortcutAction) => {
      let handler: KeymapEventHandler | null
      if (options?.[action]) {
        handler = options[action]();
      } else {
        const [modifier, key] = convertHotkey2Array(hotkeys[action]);
        handler = this.register(modifier, key, callback);
      }
      if (handler) this.hotkeys.push(handler);
    };

    registerHotkey('Focus', this.focusNode);
    registerHotkey('CreateChild', this.main.node.createChildren);
    registerHotkey('CreateBeforeSib', this.main.node.createBeforeSibNode);
    registerHotkey('CreateAfterSib', this.main.node.createAfterSibNode);
    registerHotkey('ArrowLeft', this.nodeNavigation);
    registerHotkey('ArrowRight', this.nodeNavigation);
    registerHotkey('ArrowUp', this.nodeNavigation);
    registerHotkey('ArrowDown', this.nodeNavigation);
    for (const key of ['Backspace', 'Delete']) {
      const handler = this.register([], key, this.node.deleteSelectedNode, { allowCanvasMenuButton: true })
      if (handler) this.hotkeys.push(handler)
    }
  }

  unregisterAll() {
    this.hotkeys.splice(0).forEach(key => key.scope.unregister(key))
  }
}

export { Keymap }
