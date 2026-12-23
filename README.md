# Clay Sidebar

Group threads by project, spot unread replies and see your selection immediately while messages load.

On touch screens, compact rows and continuous branch lines make child threads easier to follow. Long titles leave room for timestamps.

![BB preview with demo threads](./screenshots/light.jpg)

## Installation

Add the marketplace once, then install the plugin.

```sh
bb marketplace add git:github.com/markovpavel32/bb-plugins@main
bb plugin install clay-sidebar@pavel-plugins
```

Choose **Clay Sidebar** as the thread list in BB sidebar settings. Pin active conversations, park or snooze threads, and find unread replies from their project group. Clicking a row highlights it immediately.

If you use Spaces, the list follows the active space. Without Spaces all projects remain available. Disable the older Space Scope and Unread Threads Highlight plugins first. To switch back, choose the built-in thread list.

Based on [BB Sidebar by Yusuf Akbulut](https://github.com/yusuf8834/bb-sidebar) 0.3.22. See LICENSE and THIRD_PARTY_NOTICES.md for attribution. Includes host-side port discovery and manual port actions from the upstream plugin. This version does not schedule automatic archiving or settling.

Requires BB 0.52 or later. No additional paid service is required.

## Development

Use BB 0.52 and the matching plugin SDK. Run `npm ci`, `npm run typecheck` and `bb plugin build`. Screenshots use demonstration data.
