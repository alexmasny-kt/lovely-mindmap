import { uuid, debounce } from '../tool'
import LovelyMindmap from '../main'
import autobind from 'autobind-decorator'


@autobind
class Node {
  main: LovelyMindmap

  constructor(main: LovelyMindmap) {
    this.main = main
  }

  getNavigationNode(): M.Node | null {
    const node = this.getSingleSelection()
    if (!node || !node.isFocused || node.isEditing) return null

    return node
  }

  getCreationNode(): M.Node | null {
    const node = this.getSingleSelection()
    if (!node || !node.isFocused || !node.isEditing) return null

    return node
  }

  getSelection(): Set<M.Node> {
    return (this.main.isCanvasActive() ? this.main.canvas?.selection : null) ?? new Set()
  }

  getSingleSelection(): M.Node | null {
    const selections = this.getSelection()

    if (selections.size === 0 || selections.size > 1) {
      return null
    }

    return selections.values().next().value ?? null
  }

  deleteSelectedNode(): boolean {
    const canvas = this.main.canvas
    const selection = this.getSingleSelection()
    // Canvas selections may also contain edges. Only remove a single card,
    // leaving text editing and other native keyboard actions untouched.
    if (!selection || selection.isEditing || selection.destroyed || canvas.readonly ||
      typeof selection.x !== 'number' || typeof selection.y !== 'number' ||
      typeof selection.width !== 'number' || typeof selection.height !== 'number' ||
      typeof canvas.deleteSelection !== 'function') return false

    // Canvas owns card removal, attached edges and undo history. This does not
    // delete the vault file represented by a file card.
    canvas.deleteSelection()
    this.main.view.focusCanvas()
    return true
  }

  getFromNodes(node: M.Node | null | undefined): M.Node[] {
    if (!node || !this.main.isCanvasActive()) return []
    const fromNodeFilter = (edge: M.Edge) => edge.to.node.id === node.id

    return this.main.canvas
      .getEdgesForNode(node)
      .filter(fromNodeFilter)
      .map((edge: M.Edge) => edge.from.node)
  }

  getToNodes(node: M.Node | null | undefined): M.Node[] {
    if (!node || !this.main.isCanvasActive()) return []
    const toNodeFilter = (edge: M.Edge) => edge.from.node.id === node.id

    return this.main.canvas
      .getEdgesForNode(node)
      .filter(toNodeFilter)
      .map((edge: M.Edge) => edge.to.node)
  }

  getSibNodes(target: M.Node) {
    const fromNodes = this.getFromNodes(target)
    const toNodes = this.getToNodes(fromNodes[0])
    return toNodes.filter((node: M.Node) => node.id !== target.id)
  }

  private getWritableNavigationNode(): M.Node | null {
    return this.main.canvas?.readonly ? null : this.getNavigationNode()
  }

  createChildren(): boolean {
    if (!this.getWritableNavigationNode()) return false
    this.createChildrenDebounced()
    return true
  }

  @debounce()
  private createChildrenDebounced() {
    const selection = this.getWritableNavigationNode()
    if (!selection) return

    const {
      x,
      y,
      width,
      height,
    } = selection


    // node with from and to attrs we called `Edge`
    // node without from and to but has x,y,width,height attrs we called `Node`
    const rightSideNodeFilter = (node: M.Edge) => node?.to?.side === 'left' && selection.id !== node?.to?.node?.id


    const sibNodes = this.main.canvas
      .getEdgesForNode(selection)
      .filter(rightSideNodeFilter)
      .map((node: M.Edge) => node.to.node)
    

    const nextNodeY = sibNodes.length > 0
      ? Math.max(...sibNodes.map((node: M.Node) => node.y)) + this.main.setting.EPSILON
      : y

    const childNode = this.main.canvas.createTextNode({
      pos: {
        x: x + width + 200,
        y: nextNodeY,
      },
      size: {
        height: height,
        width: width
      },
      text: '',
      focus: false,
      save: false,
    })

    const data = this.main.canvas.getData()

    this.main.canvas.importData({
      ...data,
      'edges': [
        ...data.edges,
        {
          'id': uuid(),
          'fromNode': selection.id,
          'fromSide': 'right',
          'toNode': childNode.id,
          'toSide': 'left',
        }
      ],
      'nodes': data.nodes,
    })

    this.main.layout.useSide(selection, sibNodes.concat(childNode))

    // Save the card, its edge and final positions together. Saving inside
    // createTextNode would omit the later edge/layout from disk and undo history.
    this.main.canvas.requestSave()

    this.main.view.zoomToNode(childNode)
  }

  createBeforeSibNode(): boolean {
    if (!this.canCreateSibling()) return false
    this.createBeforeSibNodeDebounced()
    return true
  }

  @debounce()
  private createBeforeSibNodeDebounced() {
    this.createSibNodeHelper(true);
  }

  createAfterSibNode(): boolean {
    if (!this.canCreateSibling()) return false
    this.createAfterSibNodeDebounced()
    return true
  }

  @debounce()
  private createAfterSibNodeDebounced() {
    this.createSibNodeHelper(false);
  }

  private canCreateSibling(): boolean {
    const selection = this.getWritableNavigationNode()
    return !!selection && this.getFromNodes(selection).length > 0
  }

  private createSibNodeHelper(isBefore: boolean) {
    const selection = this.getWritableNavigationNode();
    if (!selection) return;

    const {
      x,
      y,
      width,
      height,
    } = selection;
    const { EPSILON } = this.main.setting;

    const fromNode = this.getFromNodes(selection)[0];
    if (!fromNode) return;
    const toNodes = this.getToNodes(fromNode);

    const willInsertedNode = this.main.canvas.createTextNode({
      pos: {
        x: x,
        y: isBefore ? y - EPSILON : y + EPSILON,
      },
      size: {
        height,
        width,
      },
      text: '',
      focus: false,
      save: false,
    });

    const data = this.main.canvas.getData();

    this.main.canvas.importData({
      ...data,
      'edges': [
        ...data.edges,
        {
          'id': uuid(),
          'fromNode': fromNode.id,
          'fromSide': 'right',
          'toNode': willInsertedNode.id,
          'toSide': 'left',
        }
      ],
      'nodes': data.nodes,
    });

    this.main.layout.useSide(fromNode, toNodes.concat(willInsertedNode));
    this.main.canvas.requestSave();
    this.main.view.zoomToNode(willInsertedNode);
  }
}

export { Node }
