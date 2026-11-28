# Contribuir a Atalaya

[English](CONTRIBUTING.md) · **Español**

Gracias por echar una mano. Atalaya es pequeña a propósito: una interfaz sencilla para trabajar con varios agentes de Hermes a la vez. Antes de proponer algo, piensa si quita pasos o si añade ruido.

## Antes de empezar

1. Abre un *issue* para cualquier cambio que no sea pequeño, y cuenta qué problema resuelve.
2. Sigue el sistema de diseño de [`docs/design-system`](docs/design-system/README.es.md). Sobre todo:
   - `fuego` (naranja) solo significa "un agente te necesita".
   - Los textos de la interfaz existen en inglés y en español, en `src/i18n/<área>.ts`. Cada clave necesita los dos idiomas.
   - En español, tuteando, sin exclamaciones ni emoji. En inglés, mayúscula solo inicial (*sentence case*), sin exclamaciones ni emoji.
   - Los estados se llaman siempre **Trabajando**, **Te necesita**, **Respuesta nueva** y **Lista** en español, y **Working**, **Needs you**, **New reply** y **Ready** en inglés.
3. No dependas de detalles internos de Hermes que no estén en su protocolo. Si tienes que hacerlo, documéntalo en la tabla de protocolo del README.

## Puesta en marcha

```bash
npm install
npm run dev          # puente + interfaz en http://127.0.0.1:5173
npm run typecheck    # antes de abrir un pull request
```

Necesitas un Hermes al que llegues por SSH; configúralo en `~/.config/atalaya/config.json` (ver el [README](README.es.md)).

## Pull requests

- Un cambio por *pull request*, con una descripción corta de qué cambia y cómo lo has probado.
- `npm run typecheck` debe pasar.
- Si cambias la interfaz, adjunta una captura.
- Nunca subas tickets, claves ni datos de tus sesiones de Hermes.
