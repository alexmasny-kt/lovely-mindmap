# Targeted security and reliability review

Review date: 2026-12-02.

## Scope

The review covered the original runtime source, dependency lockfiles, build
configuration, and release workflow at upstream commit
`9383b248f0fca4c0ae622c2ba682e6ecb182e07a`, together with the published `1.0.4`
release. The original source was rebuilt with esbuild 0.17.3 and
autobind-decorator 2.4.0. The resulting `main.js` matched the published file
byte for byte:

```text
SHA-256 9101570507890167b4a495b3e98d42d22035d9321baffb782c84d9bb1ab2577c
```

No direct network requests, telemetry, shell execution, dynamic code evaluation,
or note-content HTML injection were found in the reviewed plugin runtime.
Obsidian and its bundled components were outside the review scope.

## Findings addressed in 1.0.5

| Original problem | Correction |
| --- | --- |
| The first open Canvas was used instead of the active one. | Resolve the active view and check it before handling commands or applying delayed work. |
| Repeated activation created timers whose handles were lost. | Remove polling and synchronize through workspace/layout events. |
| An unmanaged workspace listener could re-register shortcuts after disable. | Use Obsidian-managed event registration and explicit inactive-state checks. |
| Shortcut registrations and retained handler references accumulated. | Make registration idempotent and clear stored handlers on unregister. |
| Debounced edits and delayed focus could outlive their Canvas or plugin. | Track, cancel, and validate delayed actions against their originating Canvas/selection. |
| A command availability check could change the current selection. | Respect the `checking` argument before performing any mutation. |
| Empty canvases, missing selections, and parentless nodes could throw. | Guard these states before navigating or creating nodes. |
| Shallow settings merging could remove required hotkey defaults. | Merge and validate the known settings and hotkeys. |
| Re-importing nodes/edges discarded other Canvas data fields. | Preserve the complete data object when adding an edge. |
| Different Yarn and pnpm locks made the actual release dependency tree unclear. | Replace them with one npm lockfile and use `npm ci`. |
| Outdated build/lint packages matched published advisories. | Refresh and pin development dependencies; check the resulting dependency tree. |
| Release jobs used mutable action tags and broad shared credentials. | Pin actions and separate read-only verification from the release publishing job. |

These runtime findings primarily concern integrity, availability, and cleanup.
They are not evidence of an attacker-controlled remote-code-execution path or
intentional data theft.

## Keyboard follow-up in 1.0.6

An installed-copy report identified `Tab` moving focus through the Canvas card
toolbar instead of creating a child. The shortcut callback returned `undefined`
after queuing a debounced edit. Both the public `Scope` contract and the keyboard
dispatcher in the official Obsidian 1.15.1 release confirm that only a synchronous
`false` return value cancels the normal key action.

Accepted Canvas actions now cancel that action immediately, while retaining the
existing cancellation checks on delayed edits. Text editing, input fields,
toolbar buttons, composition events, and already handled keys keep their native
behavior. Read-only canvases reject creation and editing before scheduling and
again before a queued change executes.

The focused regression suite contains 18 tests. Seven fail when the same suite
is run against the exact 1.0.5 source; all pass with this correction. The focus
transition is simulated in the tests. This is not a full Obsidian/Electron UI
test and does not establish that every installed-plugin conflict is resolved.

## Verification

Regression tests compile the actual plugin and run it with mocked Obsidian APIs
and deterministic timers. They exercise multiple canvases, delayed actions,
disable/reload behavior, command checks, empty/root-node cases, and settings
recovery. CI also runs lint, TypeScript checking, and the production build.

The refreshed npm dependency tree returned no known vulnerabilities from
`npm audit` on the review date. This is a package-version database check, not
a guarantee that the packages or the plugin contain no bugs.

The old esbuild advisory concerned its development HTTP server, which this
plugin's original scripts did not start. Other old lockfile warnings were in
development tooling. They were not treated as demonstrated exploits of the
installed plugin.

## Limits and operation

- Tests do not run a real Obsidian/Electron installation. Canvas exposes internal
  APIs that can change between Obsidian versions.
- Community plugins inherit Obsidian's access; this patch does not add a sandbox.
- An old plugin instance can retain listeners until Obsidian is restarted.
  Restart once when replacing the original version.
- Keep backups before testing edits to valuable canvases.
- The review applies to the examined code and dependency versions, not to
  future updates or other plugins installed in the same vault.

## References

- [Original reviewed source](https://github.com/shaunhurryup/lovely-mindmap/tree/9383b248f0fca4c0ae622c2ba682e6ecb182e07a)
- [Original 1.0.4 release](https://github.com/shaunhurryup/lovely-mindmap/releases/tag/1.0.4)
- [Obsidian plugin security](https://obsidian.md/help/Extending%2BObsidian/Plugin%2Bsecurity)
- [Obsidian 1.1.9 public Canvas release](https://obsidian.md/changelog/2022-12-23-desktop-v1.1.9/)
- [Official Obsidian 1.15.1 release inspected for keyboard dispatch](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.15.1)
- [esbuild development-server advisory](https://github.com/evanw/esbuild/security/advisories/GHSA-67mh-4wv8-2f99)
