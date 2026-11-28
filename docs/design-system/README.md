**English** · [Español](README.es.md)

Atalaya is the dedicated desktop interface for Hermes: all your agents, in view. *Atalaya* is Spanish for "watchtower", the coastal tower that keeps watch over the horizon. When something needs attention, a fire is lit at the top. The interface works the same way: you see all your agents working at once, and orange only lights up when one needs you. The whole system comes from that idea: **neutral calm in the tower, a single fire when it matters**.

## Principles

1. **Orange is a signal, not decoration.** `fuego` means "an agent needs you" and nothing else. If nothing on a screen is waiting, there is no orange (except the dot in the logo). Never on buttons, links, selection, focus, charts or illustrations.
2. **Everything in view, nothing shouting.** Many agents and many panels at once: the base is neutral so each agent's orb and state read at a glance.
3. **Thin borders, not shadows.** Surfaces are separated by 1px hairlines (`line`). Only what really floats gets to float: palettes and menus use `shadow-pop`.
4. **Keyboard first.** Every frequent action has a shortcut, and the shortcut is shown where the action lives (`Kbd`).
5. **Fast and still.** Motion only signals state (working, needs you). Nothing animates for decoration.

## Voice and copy

Atalaya speaks briefly and directly, in the second person, with short sentences and clear verbs. It is a control panel, not a companion: it reports state and steps aside for the agents, who have their own voice.

The interface exists in English and Spanish (`src/i18n/<area>.ts`), and every key carries both languages. The Spanish rules are in [README.es.md](README.es.md).

- States, always with these words: **Working**, **Needs you**, **New reply**, **Ready**.
- Buttons in the imperative, sentence case: "Approve", "Reject", "Interrupt", "New session".
- Notices in one sentence that names the agent: "Teo wants to run a command on your server." "Nora has a question."
- Numbers as digits with short units: "2 min ago", "4 agents working · 2 need you".
- The greeting, with time of day, name and a period: "Good afternoon, Ana." It is the only sentence with some warmth.
- Errors give the cause and the way out: "Lost the connection to Hermes. Reconnecting…". Never "Oops!".
- No emoji, no exclamation marks. Technical proper names stay as they are: Hermes, gateway, cron, Tauri.

## Logo

Use the SVGs in the **Logos** group as they are, picking the `-dark` or `-light` version for the background. The mark (tower and fire) goes alone in the Dock, the menu bar and the window. The wordmark, with "atalaya" in lowercase, goes in the README and on any page meant for sharing. In running text the name is capitalized: Atalaya.

## Color

Two themes, dark (the main one) and light, with the same token names.

- Window and panel background in `surface`; sidebars and code in `surface-sunken`; cards, menus and the composer in `surface-raised`.
- Text in `ink`; secondary text, times and shortcuts in `ink-muted`. Both exceed 5:1 on all three surfaces in both themes.
- Dividers in `line`; control borders in `line-control` (≥3:1); `line-strong` for the active panel and the grid.
- `fuego` as a fill (dot, counter with its number in `on-fuego`), `fuego-ink` for the words "Needs you", `fuego-soft` as the background of a waiting row or notice.
- `vigia` (blue) for "Working", the focus ring and links. The blue and orange pair stays distinguishable for people who don't see hues well.
- `listo` and `peligro` only for results (approved, finished / error, connection lost), always with a word.
- The primary button is `ink` with `on-ink` text, not orange.

## Agents and orbs

Each agent has a fixed orb color, from `orb-1` to `orb-12`, assigned by order in the Hermes profile list (from the thirteenth on, the series repeats). No orb is orange or orange-red: that place belongs to the fire.

- The orb always sits next to the agent's name (the `Orb` component). Color alone never identifies an agent.
- The orb is the only place the agent's color appears: backgrounds, chat bubbles and text are never tinted with it.
- When an agent needs you, its orb lights up: the `fuego` dot appears at the top right, as in the logo.

## States

A conversation or an agent is always in one of four states (`StatusDot`), each with a fixed shape, color and word:

| State | Mark | Color | Motion |
| --- | --- | --- | --- |
| Working | filled dot with ring | `vigia` | soft pulse, 1.6 s |
| Needs you | filled dot with halo | `fuego` / `fuego-ink` | breathes, 2.4 s |
| New reply | filled dot | `ink` | none |
| Ready | empty ring | `line-control` | none |

With `prefers-reduced-motion`, nothing animates. Opening a conversation moves it to "Ready" and marks it as read in Hermes.

## Typography

- **Geist** (`sans`) for the whole interface. Body in `body` (14/21); panel headers in `heading`; view titles in `title`, one per screen; snippets and notices in `small`; section and state labels in `label`, uppercase.
- **Instrument Serif** (`serif`) only in `greeting`, the home screen greeting. Nowhere else.
- **Geist Mono** (`mono`) for code, tool output, paths (`~/development/atalaya`) and shortcuts (`kbd`).
- Tabular figures in times and counters.

## Space, shape and depth

- 4px grid: `space-3` inside rows, `space-4` inside panels and cards, `space-6` between sections, `space-8` on the home screen.
- Small corners: `radius-sm` on Kbd and tags, `radius-md` on buttons, chips and inputs, `radius-lg` on panels and cards. Only orbs, dots and the counter are round (`radius-full`).
- Every border uses `border-hairline` (1px).
- Shadows: `shadow-pop` on the ⌘K and ⌘N palettes, menus and notifications. Nothing else has a shadow.
- Keyboard focus: `focus-ring`, 2px of the background color and 2px of solid `vigia`.

## Layout

- Left sidebar (⌘B) with the single conversation list (`ConversationRow`); right sidebar (⌘I) with the inbox (`InboxItem`) and the file viewer.
- At the top, the row of agent chips (`AgentChip`): one click opens a session in a new panel.
- In the center, the grid of up to 6 panels, each with its `PanelHeader` and its ⌘1–6 shortcut. Opening a panel never closes another.
- Agent tool calls are folded (`ToolCall`). The file viewer splits the screen and never opens new windows.

## Iconography

Stroke icons at 1.5px and 16px, in `ink-muted`, turning `ink` on hover. Lucide is recommended for its thin, neutral stroke. The only colored symbol is the fire. Shortcuts use the macOS symbols (⌘ ⇧ ⌥ ↵ esc), not words. No emoji in the interface.

## Don'ts

- Using `fuego` for anything that isn't waiting for a reply: not as a brand mark, an accent or a "highlight".
- Painting bubbles or backgrounds with the agent's color.
- Adding shadows to separate panels: that's what hairlines are for.
- Using the serif in titles or buttons.
- Gradients, illustrations or glassmorphism.
