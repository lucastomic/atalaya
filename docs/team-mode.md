# Team mode

Team mode is a second way to run the Atalaya bridge: **on the Hermes server**, serving the web UI to several named people in their browsers. Each person can use only the Hermes profiles (agents) listed for them, and the bridge writes an audit log.

The Hermes gateway has no notion of users. In team mode the bridge is the access-control point: every frame between a browser and the gateway goes through a default-deny filter.

Team mode is on **only when a team file exists**. Without one, the bridge behaves exactly as before: single user, frames forwarded verbatim, no login.

## Contents

- [Running it on the server](#running-it-on-the-server)
- [The team file](#the-team-file)
- [Managing users](#managing-users)
- [Logging in](#logging-in)
- [What the filter allows](#what-the-filter-allows)
- [The audit log](#the-audit-log)
- [Threat model](#threat-model)
- [What the gateway does (and what the bridge relies on)](#what-the-gateway-does-and-what-the-bridge-relies-on)
- [Known limits](#known-limits)

## Running it on the server

1. Clone Atalaya on the Hermes server, as the Unix user that runs Hermes, then run `npm install` and `npm run build`.
2. Point the bridge at the gateway on the same machine. In `~/.config/atalaya/config.json`:

   ```json
   { "sshHost": "local", "hermesBin": "$HOME/.local/bin/hermes" }
   ```

   With `"sshHost": "local"` (or `ATALAYA_SSH_HOST=local`) there is no SSH tunnel. The bridge runs `<hermesBin> gateway tickets --serve --json` itself and talks to the gateway at `127.0.0.1:9120` (`ATALAYA_REMOTE_PORT`). Everything else is unchanged.
3. Create the team file with the [user CLI](#managing-users), and add the public origin (see below).
4. Start the bridge: `npm start` (that is, `NODE_ENV=production tsx server/bridge.ts`). It listens on `127.0.0.1:4317` (`ATALAYA_BRIDGE_PORT`) and serves the built UI. It never listens on another interface.
5. Expose it to your tailnet over HTTPS, for example with:

   ```bash
   tailscale serve --bg --https=10002 http://127.0.0.1:4317
   ```

   Then put the resulting origin (`https://<host>.<tailnet>.ts.net:10002`) in `publicOrigins`. Browsers send it as `Origin`, and the bridge rejects any origin it does not know.

Keep it running with whatever you already use (a `systemd --user` unit, tmux…). A restart logs everyone out, because sessions live in memory.

## The team file

The team file is `~/.config/atalaya/team.json`, or the path in `ATALAYA_TEAM_CONFIG`, with mode 0600:

```json
{
  "publicOrigins": ["https://host.example.ts.net:10002"],
  "users": [
    { "name": "ana", "displayName": "Ana", "passwordHash": "scrypt$32768$8$1$…$…", "profiles": ["equipo"] },
    { "name": "leo", "displayName": "Leo", "passwordHash": "scrypt$32768$8$1$…$…", "profiles": ["*"], "admin": true }
  ],
  "fileRoots": { "equipo": ["~/.hermes/profiles/equipo/"] },
  "auditDir": "~/.local/state/atalaya/audit"
}
```

| Field | Meaning |
| --- | --- |
| `publicOrigins` | Extra origins allowed for `/api/*` and `/ws`, on top of the local ones. They must be exact origins (`https://host:port`, with no path). |
| `users[].name` | Login name: lowercase letters, digits, `-` and `_`, up to 32 characters. |
| `users[].displayName` | Shown in the UI greeting and top bar. Optional. |
| `users[].passwordHash` | `scrypt$N$r$p$salt$hash` (Node `crypto.scrypt`, N=32768, r=8, p=1, 16-byte salt). Write it with the CLI. |
| `users[].profiles` | The Hermes profiles this user may use. `["*"]` means every profile; use it for the owner only. |
| `users[].admin` | Admins may answer `sudo`/`secret` prompts, choose "always" on approvals, and read the audit log. |
| `fileRoots` | Per profile, the directories `/api/hermes/file` may serve from. The default is `~/.hermes/profiles/<profile>/`. The `default` profile lives in `~/.hermes/` itself, so do not give it to non-admins, or set its roots explicitly. |
| `auditDir` | Where the audit log goes. The default is `~/.local/state/atalaya/audit`, and `ATALAYA_AUDIT_DIR` overrides it. |

The bridge re-reads the file within about 2 s of any change. Removing a user, or changing their password, ends their sessions and closes their sockets. A change to their `profiles` applies to the next frame. A file that exists but is invalid stops the bridge at startup (fail closed). If a later edit breaks the file, the bridge keeps the previous version and logs the error. If the file is deleted, nobody can log in until it is back: team mode never turns itself off.

## Managing users

```bash
npm run team -- add ana --profiles equipo --display-name "Ana"    # asks for the password twice, without echo
printf '%s\n' "$PW" | npm run team -- add leo --profiles '*' --admin --password-stdin
npm run team -- set ana --profiles equipo,soporte                   # also --display-name, --admin / --no-admin
npm run team -- passwd ana
npm run team -- remove ana
npm run team -- list
```

Passwords need at least 8 characters. The CLI writes the file atomically with mode 0600 and never prints hashes. Edit `publicOrigins` and `fileRoots` by hand.

## Logging in

- `POST /api/atalaya/login` with `{name, password}` sets an `atalaya_session` cookie. The cookie holds a random 256-bit token kept only in the bridge's memory, and is marked `HttpOnly`, `SameSite=Strict` and `Max-Age` 12 h. It is also `Secure` when the request came over https (directly, via `X-Forwarded-Proto: https`, or with an `https://` Origin).
- `POST /api/atalaya/logout` ends the session and closes its sockets.
- `GET /api/atalaya/me` returns `{team: true, user: {name, displayName, admin, profiles} | null}`. A bridge without a team file answers `{team: false}`.
- **Throttling.** Each login name gets 5 free failures. After that, each attempt waits 30 s, doubling up to 1 h. Each client address gets 20 free failures with the same backoff. Behind `tailscale serve` the address is the first `X-Forwarded-For` hop, which is trusted only when the peer is loopback. Attempts are counted before the scrypt check, so parallel guesses cannot all slip through, and at most 4 checks run at once (`503` otherwise). Unknown names cost the same scrypt time as known ones.
- In team mode **every** `/api/hermes/*` route and the `/ws` upgrade need a valid session (`401` otherwise). The UI shows a login screen when `/me` says team mode and no user. `/api/hermes/config` returns the user's display name as `name`.

## What the filter allows

The filter is in `server/team/filter.ts`. It is pure and unit-tested, and each browser socket gets its own instance. Each socket also gets its own upstream gateway socket, so subscriptions are never shared between users.

### Browser → gateway

Only these methods are forwarded. They are exactly the ones `src/` calls, and each has a **closed** parameter set: any other key is refused.

| Method | Needs | Restriction |
| --- | --- | --- |
| `client.capabilities`, `gateway.ping`, `profiles.list` | nothing | No params besides `server_requests` (bool) on `client.capabilities`. `profiles.list` takes none (its `include_sessions` would list other profiles' sessions). |
| `session.list`, `model.options` | allowed `profile` | `limit` 1–200 only (no `scope`, `query`, `title`…). |
| `session.create` | allowed `profile` | `source: "gui"`, `request_id`, `client`. |
| `session.resume` | allowed `profile`, `session_id` | `source`, `display_projection`, `omit_messages` only (no `title`/`latest`/`editor`). Refused if the bridge saw that id only under another profile. |
| `session.detach`, `prompt.cancel`, `session.interrupt`, `subagent.list`, `process.list`, `subagent.interrupt`, `process.kill` | allowed `profile`, attached `session_id` | The UI's params only. |
| `prompt.submit` | allowed `profile`, attached `session_id` | `attachments[].path` must be a path that `/api/hermes/image-upload` returned to this same user. |
| `file.attach` | allowed `profile`, attached `session_id` | Only the `data_url` form: the gateway's `path` form would copy any file it can read. `name` may not contain `/`, `\` or NUL. |
| `approval.respond`, `clarify.respond` | allowed `profile`, attached `session_id` | `choice: "always"` (a permanent approval) is admin-only. |
| `session.mutate` | allowed `profile`, attached `session_id` | `operation: "model"` only. |
| `cron.manage` | allowed `profile` | `action: "list"` only. |

"Attached" means this socket's own `session.create` or `session.resume` for that session id **under that same profile** went through the bridge. Everything else (other methods, a missing or foreign `profile`, unknown params) is answered with a JSON-RPC error (`code 4003`, `data.reason` naming the rule) and never forwarded. The same applies to batches, non-JSON frames, frames over 1 MB (48 MB for `file.attach`), and requests without a string or integer id. Accepted frames are re-serialised, never passed through raw.

A browser frame that answers a server request (`{id, result|error}`, no method) is forwarded only if the bridge forwarded that exact id to **this** socket and has not seen an answer or a `request.cancel` for it yet.

### Gateway → browser

- **Replies:** only to ids this socket sent. `profiles.list` is filtered to the user's profiles. `session.resume` replies are filtered: `open_requests` go through the server-request rule below, and for non-admins "always" is removed from pending approval prompts.
- **Session events** (`session_id` set): only for sessions this socket attached to, under a profile the user may still use. Anything else is dropped.
- **Session-less events:** only `gateway.ready` and `sessions.changed`, which has an empty payload. Everything else is dropped (`skin.changed`, `connection.update`, `display.*`, `cron.changed`, `approval.cancelled`…).
- **Server requests:** `approval` and `clarify` are forwarded for attached sessions (non-admins do not see "always"). `sudo` and `secret` go to admins only. For everyone else the bridge answers `{value: ""}` itself (the prompt counts as skipped) and logs a `denied` entry. Other server requests (desktop window verbs the UI does not implement) get the same empty answer the UI would give. Server requests for sessions not attached here are dropped.

### HTTP routes

| Route | Rule |
| --- | --- |
| `GET /api/hermes/conversations` | `profile` must be allowed. |
| `POST /api/hermes/read` | `profile` must be allowed; refused when the bridge saw the `session_id` only under another profile. The gateway's ticket is bound to that profile too. |
| `POST /api/hermes/image-upload` | `profile` must be allowed. The returned path is remembered for that user's `prompt.submit`. |
| `GET /api/hermes/file` | `profile` is required and must be allowed. The path must be absolute or `~/`, and must not contain NUL or any `..` segment. After `~` expansion and normalisation it must sit strictly under one of the profile's `fileRoots`. In local mode the bridge then resolves symlinks (`realpath`) on both sides and checks again. |
| `POST /api/hermes/client-log` | Kept, tagged with the user. |
| `GET /api/hermes/config` | The user's display name, no SSH host. |

## The audit log

The log is JSONL, one file per UTC day (`YYYY-MM-DD.jsonl`), under `auditDir`. Files are mode 0600 in a 0700 directory. Each entry has `ts`, `user`, `addr`, `kind` and, when relevant, `method`, `profile`, `session_id`, `path` and `reason`:

| `kind` | Written when |
| --- | --- |
| `login`, `login_failed`, `logout` | Authentication. `login_failed` carries `reason` (`bad_password`, `unknown_user`, `throttled`) and the name that was tried. |
| `rpc` | A forwarded call. For `prompt.submit`, the `text` (first 4 000 characters) and `attachments` (file names). For `file.attach`, the name. Heartbeats (`gateway.ping`, `client.capabilities`) are not logged. |
| `denied` | Anything the filter or an HTTP rule refused, with `reason`. |
| `http` | An allowed `read`, `image-upload` or `file` request (the file path in `attachments`). |
| `server_request` | An approval or clarify prompt forwarded to the user. |
| `response` | The user's answer: `choice` for approvals, `answer` for clarify (truncated). `sudo`/`secret` values are never logged. |

The log never contains tickets, passwords, cookies, password hashes or streaming deltas.

Admins can read a day: `GET /api/atalaya/audit?date=2026-12-20&user=ana` (both parameters optional) returns `{date, entries}`. There is no UI for it in v1.

## Threat model

**What the bridge protects.** A logged-in user's browser can only:

- see and use the profiles listed for them;
- see the sessions they opened or resumed in those profiles;
- answer prompts for those sessions;
- read files under those profiles' file roots.

Unauthenticated requests get nothing but the static UI and the login route. Guessing passwords is slow (scrypt plus throttling). Cross-site requests are refused by the origin check and `SameSite=Strict`. Everything a user does is in the audit log.

**What it does NOT protect.**

- **The agents themselves.** Every profile runs as the same Unix user. An agent with terminal, code-execution or broad file tools can read other profiles' files (`~/.hermes/profiles/*`, `.env` files with API keys) and anything else that user can read. A team member who can prompt such an agent can ask it to. **Profiles shared with a team must run without terminal/code-execution tools and without file tools that reach outside their own directory.** The bridge cannot enforce this. It is the profile's configuration.
- **The interactive ticket.** The bridge holds a host-scoped `interactive` ticket that is valid for every profile. The filter is what narrows it. A bug in the filter, or anyone with a shell on the server, goes around it.
- **Shared profiles.** Two users of the same profile see each other's sessions in that profile (the conversation list is per profile, not per user), and can resume and prompt them.
- **Symlinks in remote mode.** The file check resolves symlinks only when the bridge runs on the server (`sshHost: "local"`). Over SSH the check is lexical, and the gateway resolves symlinks on its side. The gateway's own file policy still applies (`hermes_cli/web_routers/files.py:941`).
- **Approvals.** A user allowed on a profile can approve the commands its agent asks to run (once or for the session). Choose who gets which profile accordingly.

## What the gateway does (and what the bridge relies on)

These answers come from reading the Hermes source (`~/.hermes/hermes-agent`, commit `caafe5389a`, 2026-11-19). They hold for that version; re-check them after a Hermes upgrade.

### a. A `session_id` from another profile with `profile: "equipo"`: does the gateway refuse it?

**Yes.** A `profile` param routes the request to *that profile's* session authority before anything else:

- `gateway/session_controls.py:339` calls `_sibling_for(profile)` (defined at `:197`). A host-scoped ticket gets the sibling authority for that profile; a profile nobody serves is `profile_mismatch` (`:206`, `:223`).
- The session reference is then built from that authority's profile: `SessionRef(self.actor.profile_id, params.get('session_id'))` at `:350`.
- Every handler calls `authorize` (`gateway/session_authority.py:215`). It refuses a profile mismatch (`:221`), and looks the id up in that authority's own live sessions and then its own store (`:225-229`, `not_found`). The store is per profile home (`persistence.scope.hermes_home_key`, `gateway/session_authority.py:1532`). History mounts also check the row's `profile_name` (`gateway/session_history_mount.py:40`).
- The ancillary verbs the UI uses (`subagent.*`, `process.*`, `file.attach`) check `connection.authority.sessions` too (`gateway/session_ancillary.py:45`, `:137`). `prompt.submit` additionally requires the session to be in this connection's subscriptions (`submission`, `gateway/session_controls.py:886`).

The bridge still tracks session ids itself (defense in depth, and because the brief asks for it). Every session verb except `session.resume` needs a session this socket attached to under the same profile. `session.resume` is refused for ids the bridge has seen only under other profiles. Session ids are only unique *per profile* (`gateway/session_server_requests.py:57`), so the bridge keys everything by (profile, id).

### b. Are events and server requests delivered only for subscribed sessions? Do they carry a profile?

**Session events go only to subscribers, and carry no profile.** `session.resume`/`create` add the connection to the live session's subscribers (`gateway/session_authority.py:394`). Events are published through that session's `event_stream.fanout` (`gateway/session_events.py:75`, `:101`), and the frame has `session_id` but no profile.

**Server requests go to the same subscribers.** `_ask` writes the request to `events.fanout` (`gateway/session_server_requests.py:178`), with `params.session_id` but no profile. Only a subscribed viewer on that same profile's stream may settle it (`may_settle`, `:55`; `is_response_frame`, `:72`; `_resolve_response`, `gateway/session_controls.py:979`).

**Session-less events are broadcast to every socket.** `_broadcast_global_event` (`tui_gateway/server.py:620`) writes to every live transport, and every WebSocket is registered as one (`tui_gateway/ws.py:673`). These include `sessions.changed`, whose payload is an empty dict (`tui_gateway/change_watcher.py:461`), and others such as `skin.changed`, `connection.update` and `display.lease`, some with data about other profiles.

**The bridge's rule:** an event or server request is forwarded only when its `session_id` is one this socket attached to under a profile the user may use. Session-less events pass only from the two-item allowlist. Anything that cannot be attributed is dropped.

### c. Allowed methods whose params can reach outside the profile

- `file.attach` has a `path` form: the gateway copies any file it can read into the session (`tui_gateway/prompt_attachments.py:279`, `:291`). **Blocked:** only `data_url` + `name` pass.
- `prompt.submit` `attachments[].path`: the gateway accepts only files directly in its image cache directory (`gateway/session_ingress_media.py:167`). The bridge also requires the path to come from this user's own upload.
- `session.resume` with `title`/`latest` resolves sessions by title or recency. **Blocked** (closed param set).
- `session.list` `scope: "stored"`, `query`, `workspace`: these stay inside the profile, but the UI does not use them. **Blocked.**
- `profiles.list` `include_sessions` (`gateway/session_group_controls.py:58`) would attach sessions across profiles. **Blocked.** The reply is also filtered to the user's profiles.
- `session.mutate`: only `operation: "model"`. Workspace and other mutations are blocked.
- `cron.manage`: only `action: "list"`. Create, edit, run and delete are blocked.
- `approval.respond` `choice: "always"` writes a permanent allowlist entry into the profile (`tools/approval_prompt.py:72`). **Admin-only.**

### d. `sudo` and `secret` server requests

**Auto-denied for non-admins; forwarded to admins.**

- `sudo` asks the viewer for the Unix user's sudo password, and the agent then runs the command with it (`gateway/session_sudo_prompt.py:22`). A team member should never type, or be asked for, that password.
- `secret` stores the answer in the profile's `.env` (`gateway/session_secret_prompt.py:43` and the `save_env_value_secure` call below it). That is configuration the owner should control, and it invites people to paste credentials into a shared agent.

For non-admins the bridge answers `{value: ""}` at once. Hermes treats that as skipped ("Secret setup was skipped", or no sudo password), so the agent does not hang for 120 s. The bridge also writes a `denied` entry with `reason: "admin_only"`.

## Known limits

- **No per-user privacy inside a profile.** Everyone allowed on a profile sees all of its conversations.
- **Lost session ids.** If Hermes rotates a session's id mid-conversation (for example, a compression continuation that is not reported through `session.resume`), events for the new id are dropped until the UI resumes the session again (it does so on reconnect).
- **Sessions are in memory.** A bridge restart logs everyone out. There is no "remember me".
- **No audit UI** and no log rotation beyond one file per day. Prune old files with your usual tools.
- **Symlink check in local mode only** (see the threat model). There is still a small race between the bridge's `realpath` and the gateway's read.
- **Tool access is not limited.** The bridge does not read or limit a profile's tool configuration: that is the owner's responsibility (see the threat model).
