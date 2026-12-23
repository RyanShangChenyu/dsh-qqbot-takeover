# DSH QQ Session Takeover

An unofficial MIT-licensed extension of [Tencent Connect's dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot) v0.5.6 for DeepSeek Harness Desktop. Resume existing desktop agent sessions via QQ private messages, receive completed replies and explicitly presented images/videos, and quote a forwarded message to continue its original session.

See the [Chinese documentation](README.md) for full instructions, commands, limitations and privacy details.

## Find a command

Takeover reuses the live desktop agent. For a closed session the plugin checks the original preset before resuming. If it cannot load the same preset, it stops before submitting the message. Open the session in DSH and check its preset before retrying.

Send `/help` to see grouped commands, `/help push` or `/help resume` for examples, and `/help keyword` to search. Use `/workspace`, `/workspace 2` and `/switch 1` to select by workspace. Use `/sync` for a recent recap of the selected session and `/media`, `/images` or `/videos` for explicitly presented workspace attachments. These manual requests read only complete turns within the last 512 non-inherited events.

## Find a session

Use `/resume` for recent sessions or `/resume keywords` to filter workspace names and titles. Quote numeric searches, e.g. `/resume "2026"`. Use `/resume next` and `/resume prev` to browse ten results per page. Only displayed numbers can be selected. They stay fixed for 30 minutes or until a new search. Old shortcuts expire on refresh. Typed numbers use the newest list. Use `/resume current` or `/resume help` for details. The legacy `/sessions` and `/switch` commands keep separate numbering.

## Quick start

1. Download the [installable package](dist/tencent-connect-dsh-qqbot-0.5.6-takeover.6.tgz).
2. In DSH Desktop, open Plugins → Add Plugin and enter the absolute local path of the downloaded archive. It replaces the same upstream package; do not run two instances.
3. Bind your QQ bot in Settings if needed. Set private access to an allowlist containing exactly your own account and disable group access.
4. Send `/resume` in QQ, tap a command or type `/resume 2`, check the selected title, then send your next prompt. Use `/exit` to return to the original QQ session.
5. For a safe push trial, create a workspace called `QQ-DSH-Takeover-Test` and send `/push test`. Use `/push status` to inspect settings or `/push off` to disable push and clear quote mappings. `/push all confirm` opts in to sending future eligible desktop replies across all registered workspaces to your QQ account. Do not use that mode with content you are not authorized to share.

DSH must be running on an online computer. The desktop QQ client is not required. The extension does not bypass DSH agent permissions. Push is disabled by default. Media must be explicitly presented, within the original workspace, and meet format/size limits. Quote mappings are retained locally for up to 7 days; manual selection resets after a plugin restart.

Tested on Windows with DSH Desktop 0.3.0-rc.2 and upstream plugin 0.5.6. Real-world desktop session takeover, text/image/video push and quoted continuation were verified; a full reboot/reconnect and every possible media quote variant have not been independently tested.

## Development

This repository contains the editable JavaScript of the published npm runtime, not the upstream TypeScript development tree. Upstream docs and license remain in `package/`.

```sh
node --test takeover.test.mjs autopush.test.mjs media.test.mjs
npm pack ./package --ignore-scripts --pack-destination ./dist
```

MIT; see [LICENSE](LICENSE). Not affiliated with or endorsed by Tencent or DeepSeek.
