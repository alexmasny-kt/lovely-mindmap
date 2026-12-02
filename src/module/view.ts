import LovelyMindmap from '../main'
import {findClosestNodeByBbox} from '../tool'

/**
 * A friendly way to manage your attention
 * Three ways to interaction
 *  - Touch
 *  - Navigation
 *  - Creation
 *
 */
class View {
  main: LovelyMindmap

  constructor(main: LovelyMindmap) {
    this.main = main
  }

  isTouching() {
    return this.main.isCanvasActive() && this.main.node.getSelection().size === 0
  }

  isNavigating() {
    const node = this.main.node.getSingleSelection()
    if (!node) return false

    return node.isFocused && !node.isEditing
  }

  isCreating() {
    const node = this.main.node.getSingleSelection()
    if (!node) return false

    return node.isFocused && node.isEditing
  }

  useTouch() {
    if (this.main.isCanvasActive()) this.main.canvas.deselectAll()
  }

  useCreation(node: M.Node): boolean {
    const canvas = this.main.canvas
    if (!this.main.isCanvasActive(canvas) || canvas.readonly || node.destroyed) return false
    this.main.scheduleCanvasTask(
      () => {
        if (!canvas.readonly && !node.destroyed && canvas.selection?.has(node)) node.startEditing()
      },
      this.main.setting.MACRO_TASK_DELAY
    )
    return true
  }

  creation2Navigation() {
    const selection = this.main.node.getSingleSelection()
    if (!selection || !this.isCreating()) return

    selection.blur()
    // magic: blur will lose selection style
    selection.focus()
  }

  touch2Navigation(): boolean {
    if (!this.main.isCanvasActive()) return false
    const viewportBBox = this.main.canvas.getViewportBBox()
    const centerPoint: M.Position = [
      (viewportBBox.minX + viewportBBox.maxX) / 2,
      (viewportBBox.minY + viewportBBox.maxY) / 2,
    ]

    const viewportNodes = this.main.canvas.getViewportNodes()
    const res = findClosestNodeByBbox(centerPoint, viewportNodes)
    if (!res.node) return false
    this.zoomToNode(res.node)
    return true
  }

  zoomToNode(node: M.Node) {
    if (!node || node.destroyed || !this.main.isCanvasActive()) return
    this.main.canvas.selectOnly(node)
    this.main.canvas.zoomToSelection()

    if (this.main.setting.autoFocus) {
      this.useCreation(node)
    }
  }
}

export {View}
