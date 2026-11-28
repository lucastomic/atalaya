# Contributing to Atalaya

**English** · [Español](CONTRIBUTING.es.md)

Thanks for helping out. Atalaya is small on purpose: a simple interface for working with several Hermes agents at once. Before you propose something, ask whether it removes steps or adds noise.

## Before you start

1. Open an issue for any change that isn't small, and explain the problem it solves.
2. Follow the design system in [`docs/design-system`](docs/design-system/README.md). Above all:
   - `fuego` (orange) only means "an agent needs you".
   - UI copy exists in English and Spanish, in `src/i18n/<area>.ts`. Every key needs both languages.
   - English uses sentence case, with no exclamation marks or emoji. Spanish uses the informal *tú*, with no exclamation marks or emoji.
   - The states are always called **Working**, **Needs you**, **New reply** and **Ready** in English, and **Trabajando**, **Te necesita**, **Respuesta nueva** and **Lista** in Spanish.
3. Don't rely on Hermes internals that aren't part of its protocol. If you have to, document it in the protocol table in the README.

## Getting set up

```bash
npm install
npm run dev          # bridge + UI at http://127.0.0.1:5173
npm run typecheck    # before opening a pull request
```

You need a Hermes server you can reach over SSH. Configure it in `~/.config/atalaya/config.json` (see the [README](README.md)).

## Pull requests

- One change per pull request, with a short description of what changes and how you tested it.
- `npm run typecheck` must pass.
- If you change the interface, attach a screenshot.
- Never commit tickets, keys or data from your Hermes sessions.
