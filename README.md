<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logos/atalaya-wordmark-dark.svg">
    <img src="public/logos/atalaya-wordmark-light.svg" alt="atalaya" width="260">
  </picture>
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

<p align="center"><b>Your whole team of Hermes agents, in one window.</b></p>

<p align="center">
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B-121211?style=flat-square&logo=apple&logoColor=ecebe7&labelColor=1a1a18">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-121211?style=flat-square&logo=tauri&logoColor=ecebe7&labelColor=1a1a18">
  <img alt="Hermes Agent" src="https://img.shields.io/badge/Hermes%20Agent-v0.23%2B-121211?style=flat-square&labelColor=1a1a18">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-ff7a1a?style=flat-square&labelColor=1a1a18">
  <img alt="Status: beta" src="https://img.shields.io/badge/status-beta-6fa0f2?style=flat-square&labelColor=1a1a18">
</p>

<p align="center">
  <img src="docs/assets/banner.png" alt="Atalaya: the tower above the sea, with the agents floating around it and a fire at the top" width="100%">
</p>

Atalaya is a simple desktop interface for [Hermes Agent](https://github.com/NousResearch/hermes-agent). It is built for people who work with **several agents at once**: open a session with any of them in a second, keep several in view, and only hear about it when one needs you.

*Atalaya* is Spanish for "watchtower": the coastal tower that keeps watch over the whole horizon. When something needs attention, a fire is lit at the top. Atalaya works the same way: **calm in the tower, a single fire when it matters**.

<p align="center">
  <img src="docs/assets/app.png" alt="Atalaya with a sample team: every agent's conversations on the left, agent chips at the top and two panels side by side. Teo asks for approval to run a command while Nora reviews an invoice." width="100%">
  <br><sub>Atalaya with a sample team.</sub>
</p>

## Why

Hermes gives you a team: agents that specialize in finance, engineering, sales or personal assistance. But chat clients are built to talk to one agent at a time, and that leaves three gaps:

| | The gap | In Atalaya |
|---|---|---|
| 1 | **Switching agents means switching screens.** You leave the conversation you were in and lose the thread. | ⌘N, the name and ↵. The session opens in a panel alongside. Nothing closes. |
| 2 | **You can't see who is waiting on you.** One agent asks for approval and another finishes, but you don't find out until you go in. | Every conversation shows its state. An orange fire marks whoever needs you. |
| 3 | **Conversations are scattered.** Each agent keeps its own, and you have to remember who you talked to. | One list with every agent's conversations, sorted by activity. |

## That simple

1. **Open.** Press <kbd>⌘</kbd> <kbd>N</kbd> and type the first letters of the agent. The session opens next to the others.
2. **Look.** Every conversation from every agent, with its state: **Working**, **Needs you**, **New reply** or **Ready**.
3. **Reply.** When an agent asks for approval or has a question, the fire lights up. Answer from there and get back to your work.

## What's included

- **Side-by-side panels.** Up to six conversations at once, each with its own agent, with live replies and tool calls folded into a single line.
- **One conversation list** with filters (All, Active, Unread). Opening a conversation marks it as read in Hermes.
- **Inbox.** Approvals and questions from any agent, unread replies, what's running and the scheduled tasks of every profile.
- **File viewer.** What your agents produce opens alongside: PDF, images, video, sandboxed HTML, markdown, CSV as a table, and code.
- **Attachments.** Drag files into the window, paste them or use the paperclip. Images reach the model and everything else is copied to the session.
- **Per-session model.** Change a conversation's model without touching the agent's default.
- **Native app.** macOS notifications, a Dock badge, a single instance, and dark and light modes.
- **English and Spanish.** The interface follows your system language, and you can set it in the config.

## Install

Atalaya is in beta and, for now, you build it from source.

**Requirements:** macOS 13 or later, [Node](https://nodejs.org) 20+, [Rust](https://rustup.rs), [Deno](https://deno.com) and the Xcode Command Line Tools. Plus Hermes Agent v0.23 or later on a server you can reach over SSH with a key.

```bash
git clone https://github.com/lucastomic/atalaya.git
cd atalaya
npm install
npm run app        # → src-tauri/target/release/bundle/macos/Atalaya.app
```

Copy `Atalaya.app` to your Applications folder.

### Configure

Create `~/.config/atalaya/config.json`:

```json
{
  "sshHost": "my-server",
  "name": "Ana"
}
```

| Field | What it does | Default |
|---|---|---|
| `sshHost` | Host or `~/.ssh/config` alias where Hermes runs. The key must not ask for a passphrase (or must be loaded in the SSH agent). `"local"` when the bridge runs on the Hermes server itself (no tunnel). | `hermes` |
| `hermesBin` | Path to the Hermes executable on the server. | `$HOME/.local/bin/hermes` |
| `name` | Your name, for the greeting on the home screen. | no name |
| `language` | Interface language: `"en"` or `"es"`. | system language |

The `ATALAYA_SSH_HOST`, `ATALAYA_HERMES_BIN`, `ATALAYA_NAME` and `ATALAYA_LANG` environment variables override the file.

### Development

```bash
npm run dev        # bridge + UI with hot reload at http://127.0.0.1:5173
npm run build && npm start   # production build at http://127.0.0.1:4317
npm test           # unit tests (team mode)
```

### Team mode

Atalaya can also run **on the Hermes server** and serve the web UI to several people. Each person logs in with their own name and password and sees only the agents (profiles) you allow them, and everything they do goes to an audit log. It is off unless `~/.config/atalaya/team.json` exists. Manage users with `npm run team -- add ana --profiles equipo`. Setup, the team file, what the bridge filters, and what it does **not** protect (agents with terminal or file tools can read other profiles' data) are in [docs/team-mode.md](docs/team-mode.md).

## How it works

Atalaya doesn't replace Hermes. It is another window onto the same gateway. Telegram, Slack and cron keep working as before.

```mermaid
flowchart LR
  A["Atalaya<br/><sub>Tauri · native window</sub>"] --> B["Local bridge<br/><sub>127.0.0.1:4319</sub>"]
  B -- "1 persistent SSH tunnel" --> C["Hermes gateway<br/><sub>127.0.0.1:9120 on your server</sub>"]
  B -. "1 ticket channel" .-> C
  C --> D["Your agents<br/><sub>every profile</sub>"]
```

- **One socket for every profile.** The bridge requests an `interactive` ticket and opens a single WebSocket to the gateway. Each call carries its `profile`.
- **One persistent tunnel and channel.** No new SSH connection per request.
- **Secure by default.** The bridge only listens on your Mac, rejects any other origin and never logs tickets. HTML produced by agents opens sandboxed.

| Part | Where |
|---|---|
| Bridge: tunnel, tickets, WebSocket and HTTP routes | `server/bridge.ts` |
| Team mode: logins, filter, audit log, user CLI | `server/team/` |
| JSON-RPC client, state and events | `src/lib/gateway.ts`, `src/lib/store.ts` |
| Interface | `src/components/`, `src/ui/ds.tsx` |
| Native app (launches the bridge as a *sidecar*) | `src-tauri/` |

<details>
<summary><b>Hermes protocol used by Atalaya</b> (v0.23)</summary>

| What | Method |
|---|---|
| Profiles | `profiles.list` |
| Conversations | HTTP `GET /api/profiles/sessions/sidebar?recents_profile=<p>` with a `native-http` ticket for that profile. Returns `unread`, `is_active`, `last_active` and `runtime_revision` |
| Who is working | `session.list {profile}` (live sessions, `running` field) |
| Mark as read | HTTP `PATCH /api/sessions/<id>` `{unread, profile, request_id, expected_revision}` |
| New session | `session.create {profile, source:'gui', request_id, client}` |
| Open session | `session.resume {session_id, profile, display_projection:true}` |
| Send | `prompt.submit {session_id, profile, text, input_id, attachments?}` |
| Attach image | HTTP `POST /api/chat/image-upload` → `path`, sent in `attachments: [{path, mime}]` |
| Attach file | `file.attach {session_id, profile, data_url, name}` → `@file:` reference in the text |
| Change model | `session.mutate {operation:'model', payload:{model, provider}, expected_revision, expected_generation}` |
| Models | `model.options {profile}` |
| Scheduled tasks | `cron.manage {profile, action:'list'}` |
| Files | HTTP `GET /api/files/download?path=` |
| Live | events `message.start`, `message.delta`, `tool.start`, `tool.complete`, `message.complete`… |
| Needs you | server requests `approval`, `clarify`, `sudo` and `secret` |
| Team mode relies on | per-profile session scoping, events and server requests sent only to a session's subscribers (see [docs/team-mode.md](docs/team-mode.md#what-the-gateway-does-and-what-the-bridge-relies-on)) |

</details>

## Shortcuts

| | |
|---|---|
| <kbd>⌘</kbd> <kbd>N</kbd> | New session with any agent (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>N</kbd> replaces the active panel) |
| <kbd>⌘</kbd> <kbd>K</kbd> | Search all conversations |
| <kbd>⌘</kbd> <kbd>1</kbd>…<kbd>6</kbd> | Jump between panels |
| <kbd>⌘</kbd> <kbd>.</kbd> | Interrupt the agent |
| <kbd>⌘</kbd> <kbd>W</kbd> | Close the panel |
| <kbd>⌘</kbd> <kbd>B</kbd> / <kbd>⌘</kbd> <kbd>I</kbd> | Show or hide the conversations or the inbox |
| <kbd>↵</kbd> / <kbd>⇧</kbd> <kbd>↵</kbd> | Send / new line |

## Design

Atalaya has its own design system in [`docs/design-system`](docs/design-system/README.md). Five principles:

1. **Orange is a signal, not decoration.** `fuego` means "an agent needs you" and nothing else.
2. **Everything in view, nothing shouting.** A neutral base so each agent and its state read at a glance.
3. **Thin borders, not shadows.** Only what really floats gets to float.
4. **Keyboard first.** Every frequent action has a shortcut, shown where the action lives.
5. **Fast and still.** Motion only signals state.

| | Token | Use |
|---|---|---|
| <img src="https://img.shields.io/badge/-%20%20%20%20-121211?style=flat-square" alt=""> | `surface` `#121211` | Window and panel background |
| <img src="https://img.shields.io/badge/-%20%20%20%20-ecebe7?style=flat-square" alt=""> | `ink` `#ecebe7` | Text and primary button |
| <img src="https://img.shields.io/badge/-%20%20%20%20-ff7a1a?style=flat-square" alt=""> | `fuego` `#ff7a1a` | "Needs you" only |
| <img src="https://img.shields.io/badge/-%20%20%20%20-6fa0f2?style=flat-square" alt=""> | `vigia` `#6fa0f2` | "Working", focus and links |
| <img src="https://img.shields.io/badge/-%20%20%20%20-7fbf8a?style=flat-square" alt=""> | `listo` `#7fbf8a` | Successful results |

Type: **Geist** for the interface, **Geist Mono** for code and shortcuts, and **Instrument Serif** only for the greeting. Icons from [Lucide](https://lucide.dev). The logos live in [`public/logos`](public/logos) and the landing page in [`docs/landing`](docs/landing/index.html).

## Roadmap

- [ ] First-run connection screen, no file editing.
- [ ] Local mode: Hermes on the same Mac, no SSH tunnel.
- [ ] Check the Hermes version on connect.
- [ ] Preview Office documents.
- [ ] Create and edit scheduled tasks from the inbox.
- [ ] Signed and notarized app for Intel and Apple Silicon, with automatic updates.

## Contributing

Ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you start.

## License

[MIT](LICENSE).

Atalaya is an independent project. It is not affiliated with Nous Research or Hermes Agent.
