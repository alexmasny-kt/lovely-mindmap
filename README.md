# Lovely-Mindmap

Obsidian canvas plugin to build your own knowledge graph with smiles : )

## Shortcut fix 1.0.6

Canvas shortcuts now stop their default keyboard action as soon as the plugin
accepts them. This prevents `Tab` from moving focus to the card's toolbar before
the delayed child-card creation runs. Editing text and using toolbar controls
keep their normal keyboard behavior.

### Getting started in Canvas

1. Enable Lovely-Mindmap and open a `.canvas` file.
2. Double-click empty space to create the first text card, then enter its text.
3. Click empty space to stop editing, then click the card once to select it.
   There should be no text caret inside the card.
4. Press `Tab` to create a connected child card to its right.
5. Press `F` to edit the selected card. For this shortcut, use a keyboard layout
   that produces the Latin letter `f`.

| Shortcut | Action outside text editing |
| --- | --- |
| `Tab` | Create a child of the selected card. |
| `Enter` | Create the next sibling; the selected card must already have a parent. |
| `Shift + Enter` | Create the previous sibling. |
| `F` | Edit the selected card, or select a visible card if none is selected. |
| `Option/Alt + Arrow keys` | Navigate between visible cards. |
| `Cmd/Ctrl + Escape` | Leave text editing; press again to clear the selection. |

While a text card is being edited, `Tab` keeps its normal indentation behavior
and `Enter` adds a new line. A root card has no siblings until it is connected to
a parent. In the plugin settings, enable **Auto Focus** if new cards should enter
text editing automatically; it is off by default. The three card-creation
shortcuts can also be changed there.

## Maintenance update 1.0.5

This update fixes Canvas lifecycle and data-integrity problems in the original
[Lovely-Mindmap](https://github.com/shaunhurryup/lovely-mindmap) plugin:

- Commands target the active Canvas, including when several canvases are open.
- Switching views or disabling the plugin removes its shortcuts and cancels pending edits.
- Workspace events are registered with Obsidian's lifecycle; polling intervals are no longer needed.
- Opening the command palette does not execute the command's availability check as an edit.
- Empty canvases, missing selections, and root nodes without a parent are handled safely.
- Partial or malformed saved settings fall back to valid defaults.
- Canvas metadata is preserved when a new edge is added.

Build dependencies are pinned in one npm lockfile. CI runs lint, regression tests,
type checking, and the production build before preparing release assets. See
[the security review](SECURITY_REVIEW.md) for the scope and limitations of the checks.

### Build and verify

Use Node.js 24 or newer and npm:

```sh
npm ci --ignore-scripts
npm run lint
npm test
npm run build
```

The build produces `main.js`. Install that file together with `manifest.json`
and `styles.css` in your vault's `.obsidian/plugins/lovely-mindmap/` directory,
then reload Obsidian and enable the plugin. Preserve your existing `data.json`
when replacing an installed copy. Back up the vault before replacing a plugin.

If an older copy of Lovely-Mindmap was enabled during the current Obsidian
session, fully restart Obsidian once after replacing it: the old version can leave
workspace listeners and timers alive even after it is disabled.

The plugin ID remains `lovely-mindmap`, so Obsidian's community-plugin update
mechanism may still point to the original repository. Keep track of which build
you install. This update adds no network requests or telemetry.

The manifest now requires Obsidian 1.1.9 or later, a public release with Canvas.
Use an up-to-date Obsidian installation. Canvas internals are not a stable public
API; automated tests use a mocked host and do not replace testing inside Obsidian.

---

![DEMO](./DEMO.gif)

It is named mindmap, but not only mindmap.
We will continue to introduce new features!
**Your unique and innovative idea has a good chance of being adopted by us.**

Feel free to leave feature suggestions but please don't open issues for bugs or support requests just yet.

Any suggestion or question 👉 [Discord](https://discord.gg/gSdhPNeG)

# 📕 Feature

As a plugin of mindmap, you can find basic mindmap feature in this plugin.

- `Tab` create child node and zoom to fit
- `Enter` create sibling node and zoom to fit
- `Shift + Enter` create sibling before and zoom to fit
- `cmd + Esc` blur selection node and start navigating. [Why not `Esc`](https://github.com/xincan1949/lovely-mindmap#-qa:~:text=exit%20creating%20view%3F-,For%20two%20reasons%3A,-Individual%20Esc%20keyboard) ?
- `opt + ↑↓←→` move around nodes with smart intention

# 🐮 Advanced

## 🕹 View

We declare three views in Lovely-Mindmap, they look similar, but have different interactions.

> Touch: No nodes are selected

> Navigation: One _or more_ nodes are selected, you can do something

In the current scene, we just find the need to create and change the selection of a node.

We believe that in the feature, there will be various needs for multiple node interactions, such as layout.

> Creation: One node is selected, and you can find the cursor inside the node

When you are creating, we don't want your thoughts and inspiration to be interrupted.

So at the plugin level, we only provide `cmd + Esc` to exit.

That means the modifier will do its original job,
`Enter` can wrap lines,
`cmd + ←→` can move the cursor to the beginning/end of the line.

## Dive into

As an accessibility enthusiast, I don't want to take my hands off the keyboard.

The keyboard `f` may be the first step to start your creation.

In touch view, `f` select the node closest to the center of the viewport.

In Navigation view, `f` activate selection node and start editing.


## 🚧 TODO

- [ ] Canvas should only be applied in active graph

- [ ] Double `f` create node in the middle if no node in viewport

Not sure

- [ ] Automatically expand node while creating

Not sure

- [ ] Find node by keyword and zoom to fit

Woah!

- [ ] Import file like lark, XMind, and so on

Woah!

- [ ] Export obsidian mindmap to specified file format

Woah!

- [ ] Organize graph in a neat manner

Woah! I have both flexibility and practicality!

- [ ] Collision detection to avoid overlap

Woah!

- [ ] Create different layout by shortcut or option

Woah!

- [ ] `opt + ↑↓←→` will move to next node out of the viewport if you confirm

Woah!

- [ ] 🥰 User suggestion

As mentioned at the beginning, **Your unique and innovative idea has a good chance of being adopted by us.**

# ✨ Change Log

- 09/21/2024 Fix shortcut key conflicts and allow customizable hotkeys
- 06/20/2024 Remove keymaps when viewport switched to non-canvas
- 07/06/2023 Debounce is support when nodes are created by `Enter` or `Tab`
- 07/05/2023 Fix the first time you enter the editor canvas instance may be undefined
- 07/04/2023 Fix keyboard F fail to focus the nearest central node in viewport
- 07/04/2023 Fix node generated by Tab shortcut position error


# 🤔 Q&A

> Why do I need press `cmd + Esc` instead of `Esc` to exit creating view?

For two reasons:

1. Individual `Esc` keyboard events cannot be listened
2. Focus mode should be hard to interrupt

If needed, we'll consider putting it in the setting as a switch.


# ☕️ Donate

If you are interested in the project, you can ⭐STAR️⭐️ it~

If you think the project is lovely and enjoy creation, you can donate it~

> [By Me a Coffee](https://www.buymeacoffee.com/xincan1949)

> 当您通过以下方式进行捐赠时，请务必留下备注【Lovely-Mindmap】和姓名、GitHub 账号、其他社交媒体账号之一，以便我将其添加到捐赠者名单中，以表谢意。

支付宝

<img alt="Alipay" height="200" src="https://cdn.jsdelivr.net/gh/xincan1949/xincan1949.github.io@master/Alipay.jpeg" width="200"/>


微信

<img alt="WeChatPay" height="200" src="https://cdn.jsdelivr.net/gh/xincan1949/xincan1949.github.io@master/WeChatPay.png" title="123" width="200"/>


Thanks for the sponsorship below
1. *云（微信）
2. Shiki（微信）
3. *春（微信）
4. Tony何（微信）
