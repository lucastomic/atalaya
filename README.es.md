<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logos/atalaya-wordmark-dark.svg">
    <img src="public/logos/atalaya-wordmark-light.svg" alt="atalaya" width="260">
  </picture>
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

<p align="center"><b>Todo tu equipo de agentes de Hermes, en una sola ventana.</b></p>

<p align="center">
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B-121211?style=flat-square&logo=apple&logoColor=ecebe7&labelColor=1a1a18">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-121211?style=flat-square&logo=tauri&logoColor=ecebe7&labelColor=1a1a18">
  <img alt="Hermes Agent" src="https://img.shields.io/badge/Hermes%20Agent-v0.23%2B-121211?style=flat-square&labelColor=1a1a18">
  <img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-ff7a1a?style=flat-square&labelColor=1a1a18">
  <img alt="Estado: beta" src="https://img.shields.io/badge/estado-beta-6fa0f2?style=flat-square&labelColor=1a1a18">
</p>

<p align="center">
  <img src="docs/assets/banner.png" alt="Atalaya: la torre sobre el mar, con los agentes flotando alrededor y un fuego en lo alto" width="100%">
</p>

Atalaya es una interfaz de escritorio sencilla para [Hermes Agent](https://github.com/NousResearch/hermes-agent). Está hecha para quien trabaja con **varios agentes a la vez**: abres una sesión con cualquiera en un segundo, tienes varias a la vista y solo te enteras cuando alguno te necesita.

Una atalaya es la torre de la costa desde la que se vigila todo el horizonte. Cuando algo necesita atención, se enciende un fuego en lo alto. Atalaya funciona igual: **calma en la torre, un solo fuego cuando importa**.

<p align="center">
  <img src="docs/assets/app.png" alt="Atalaya con un equipo de ejemplo: conversaciones de todos los agentes a la izquierda, chips de agentes arriba y dos paneles en paralelo. Teo pide aprobación para un comando mientras Nora revisa una factura." width="100%">
  <br><sub>Atalaya con un equipo de ejemplo.</sub>
</p>

## Por qué

Hermes te da un equipo: agentes especializados en finanzas, ingeniería, ventas o como asistente. Pero los clientes de chat están pensados para hablar con uno cada vez, y ahí aparecen tres huecos:

| | El hueco | En Atalaya |
|---|---|---|
| 1 | **Cambiar de agente es cambiar de pantalla.** Sales de la conversación en la que estabas y pierdes el hilo. | ⌘N, el nombre y ↵. La sesión se abre en un panel al lado. Nada se cierra. |
| 2 | **No ves quién te espera.** Un agente pide aprobación y otro termina, pero no te enteras hasta que entras. | Cada conversación muestra su estado. Un fuego naranja marca a quien te necesita. |
| 3 | **Las conversaciones, repartidas.** Cada agente guarda las suyas y tienes que recordar con quién hablaste. | Una sola lista con las conversaciones de todos los agentes, ordenada por actividad. |

## Así de sencillo

1. **Abre.** Pulsa <kbd>⌘</kbd> <kbd>N</kbd> y escribe las primeras letras del agente. La sesión se abre al lado de las demás.
2. **Mira.** Todas las conversaciones, de todos los agentes, con su estado: **Trabajando**, **Te necesita**, **Respuesta nueva** o **Lista**.
3. **Responde.** Cuando un agente pide aprobación o te hace una pregunta, se enciende el fuego. Respondes desde ahí y vuelves a lo tuyo.

## Qué incluye

- **Paneles en paralelo.** Hasta seis conversaciones a la vez, cada una con su agente, con las respuestas en directo y las herramientas plegadas en una línea.
- **Lista única de conversaciones** con filtros (Todas, Activas, Sin leer). Al abrir una, Hermes la marca como leída.
- **Bandeja.** Aprobaciones y preguntas de cualquier agente, respuestas sin leer, lo que está trabajando y las tareas programadas de todos los perfiles.
- **Visor de archivos.** Lo que generan tus agentes se abre al lado: PDF, imágenes, vídeo, HTML aislado, markdown, CSV como tabla y código.
- **Adjuntos.** Arrastra archivos a la ventana, pégalos o usa el clip. Las imágenes llegan al modelo y el resto se copia a la sesión.
- **Modelo por sesión.** Cambia el modelo de una conversación sin tocar el que el agente tiene por defecto.
- **App nativa.** Notificaciones de macOS, contador en el Dock, una sola instancia y modo oscuro y claro.
- **En inglés y en español.** La interfaz sigue el idioma del sistema y puedes fijarlo en la configuración.

## Instalar

Atalaya está en beta y de momento se compila desde el código.

**Requisitos:** macOS 13 o posterior, [Node](https://nodejs.org) 20+, [Rust](https://rustup.rs), [Deno](https://deno.com) y las Command Line Tools de Xcode. Y un Hermes Agent v0.23 o posterior en un servidor al que llegues por SSH con clave.

```bash
git clone https://github.com/lucastomic/atalaya.git
cd atalaya
npm install
npm run app        # → src-tauri/target/release/bundle/macos/Atalaya.app
```

Copia `Atalaya.app` a tu carpeta de Aplicaciones.

### Configurar

Crea `~/.config/atalaya/config.json`:

```json
{
  "sshHost": "mi-servidor",
  "name": "Ana"
}
```

| Campo | Para qué | Por defecto |
|---|---|---|
| `sshHost` | Host o alias de `~/.ssh/config` donde corre Hermes. La clave no debe pedir contraseña (o tiene que estar en el agente SSH). `"local"` si el puente corre en el propio servidor de Hermes (sin túnel). | `hermes` |
| `hermesBin` | Ruta del ejecutable de Hermes en el servidor. | `$HOME/.local/bin/hermes` |
| `name` | Tu nombre para el saludo de la pantalla de inicio. | sin nombre |
| `language` | Idioma de la interfaz: `"en"` o `"es"`. | el del sistema |

Las variables `ATALAYA_SSH_HOST`, `ATALAYA_HERMES_BIN`, `ATALAYA_NAME` y `ATALAYA_LANG` mandan sobre el archivo.

### Desarrollo

```bash
npm run dev        # puente + interfaz con recarga en http://127.0.0.1:5173
npm run build && npm start   # versión compilada en http://127.0.0.1:4317
npm test           # pruebas unitarias (modo equipo)
```

### Modo equipo

Atalaya también puede correr **en el servidor de Hermes** y servir la interfaz web a varias personas. Cada una entra con su nombre y contraseña, solo ve los agentes (perfiles) que le permitas, y todo lo que hace queda en un registro de auditoría. Está apagado salvo que exista `~/.config/atalaya/team.json`. Los usuarios se gestionan con `npm run team -- add ana --profiles equipo`. Cómo ponerlo en marcha, el archivo de equipo, qué filtra el puente y qué **no** protege (un agente con herramientas de terminal o de archivos puede leer los datos de otros perfiles) están en [docs/team-mode.md](docs/team-mode.md) (en inglés).

## Cómo funciona

Atalaya no sustituye a Hermes: es otra ventana al mismo gateway. Telegram, Slack y el cron siguen funcionando igual.

```mermaid
flowchart LR
  A["Atalaya<br/><sub>Tauri · ventana nativa</sub>"] --> B["Puente local<br/><sub>127.0.0.1:4319</sub>"]
  B -- "1 túnel SSH fijo" --> C["Gateway de Hermes<br/><sub>127.0.0.1:9120 en tu servidor</sub>"]
  B -. "1 canal de tickets" .-> C
  C --> D["Tus agentes<br/><sub>todos los perfiles</sub>"]
```

- **Un solo socket para todos los perfiles.** El puente pide un ticket `interactive` y abre un único WebSocket con el gateway. Cada llamada lleva su `profile`.
- **Un túnel y un canal fijos.** Sin una conexión SSH nueva por cada petición.
- **Seguro por defecto.** El puente solo escucha en tu Mac, rechaza cualquier otro origen y nunca registra tickets. Los HTML que generan los agentes se abren aislados.

| Pieza | Dónde |
|---|---|
| Puente: túnel, tickets, WebSocket y rutas HTTP | `server/bridge.ts` |
| Modo equipo: accesos, filtro, auditoría y CLI de usuarios | `server/team/` |
| Cliente JSON-RPC, estado y eventos | `src/lib/gateway.ts`, `src/lib/store.ts` |
| Interfaz | `src/components/`, `src/ui/ds.tsx` |
| App nativa (lanza el puente como *sidecar*) | `src-tauri/` |

<details>
<summary><b>Protocolo de Hermes que usa Atalaya</b> (v0.23)</summary>

| Qué | Método |
|---|---|
| Perfiles | `profiles.list` |
| Conversaciones | HTTP `GET /api/profiles/sessions/sidebar?recents_profile=<p>` con un ticket `native-http` de ese perfil. Trae `unread`, `is_active`, `last_active` y `runtime_revision` |
| Quién está trabajando | `session.list {profile}` (sesiones vivas, campo `running`) |
| Marcar leída | HTTP `PATCH /api/sessions/<id>` `{unread, profile, request_id, expected_revision}` |
| Nueva sesión | `session.create {profile, source:'gui', request_id, client}` |
| Abrir sesión | `session.resume {session_id, profile, display_projection:true}` |
| Enviar | `prompt.submit {session_id, profile, text, input_id, attachments?}` |
| Adjuntar imagen | HTTP `POST /api/chat/image-upload` → `path`, que viaja en `attachments: [{path, mime}]` |
| Adjuntar archivo | `file.attach {session_id, profile, data_url, name}` → referencia `@file:` en el texto |
| Cambiar modelo | `session.mutate {operation:'model', payload:{model, provider}, expected_revision, expected_generation}` |
| Modelos | `model.options {profile}` |
| Tareas programadas | `cron.manage {profile, action:'list'}` |
| Archivos | HTTP `GET /api/files/download?path=` |
| Directo | eventos `message.start`, `message.delta`, `tool.start`, `tool.complete`, `message.complete`… |
| Te necesita | peticiones del servidor `approval`, `clarify`, `sudo` y `secret` |
| El modo equipo depende de | que las sesiones estén aisladas por perfil y que eventos y peticiones del servidor solo lleguen a quien sigue la sesión (ver [docs/team-mode.md](docs/team-mode.md#what-the-gateway-does-and-what-the-bridge-relies-on)) |

</details>

## Atajos

| | |
|---|---|
| <kbd>⌘</kbd> <kbd>N</kbd> | Nueva sesión con cualquier agente (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>N</kbd> sustituye el panel activo) |
| <kbd>⌘</kbd> <kbd>K</kbd> | Buscar entre todas las conversaciones |
| <kbd>⌘</kbd> <kbd>1</kbd>…<kbd>6</kbd> | Saltar entre paneles |
| <kbd>⌘</kbd> <kbd>.</kbd> | Interrumpir al agente |
| <kbd>⌘</kbd> <kbd>W</kbd> | Cerrar el panel |
| <kbd>⌘</kbd> <kbd>B</kbd> / <kbd>⌘</kbd> <kbd>I</kbd> | Mostrar u ocultar las conversaciones o la bandeja |
| <kbd>↵</kbd> / <kbd>⇧</kbd> <kbd>↵</kbd> | Enviar / salto de línea |

## Diseño

Atalaya tiene su propio sistema de diseño en [`docs/design-system`](docs/design-system/README.es.md). Cinco principios:

1. **El naranja es una señal, no una decoración.** `fuego` significa "un agente te necesita" y nada más.
2. **Todo a la vista, nada a gritos.** Base neutra para que cada agente y su estado se lean de un vistazo.
3. **Bordes finos, no sombras.** Solo flota lo que de verdad flota.
4. **El teclado primero.** Cada acción frecuente tiene su atajo, visible donde está la acción.
5. **Rápida y quieta.** El movimiento solo indica estado.

| | Token | Uso |
|---|---|---|
| <img src="https://img.shields.io/badge/-%20%20%20%20-121211?style=flat-square" alt=""> | `surface` `#121211` | Fondo de la ventana y de los paneles |
| <img src="https://img.shields.io/badge/-%20%20%20%20-ecebe7?style=flat-square" alt=""> | `ink` `#ecebe7` | Texto y botón principal |
| <img src="https://img.shields.io/badge/-%20%20%20%20-ff7a1a?style=flat-square" alt=""> | `fuego` `#ff7a1a` | Solo "Te necesita" |
| <img src="https://img.shields.io/badge/-%20%20%20%20-6fa0f2?style=flat-square" alt=""> | `vigia` `#6fa0f2` | "Trabajando", foco y enlaces |
| <img src="https://img.shields.io/badge/-%20%20%20%20-7fbf8a?style=flat-square" alt=""> | `listo` `#7fbf8a` | Resultados correctos |

Tipografía: **Geist** para la interfaz, **Geist Mono** para código y atajos, e **Instrument Serif** solo para el saludo. Iconos de [Lucide](https://lucide.dev). Los logos están en [`public/logos`](public/logos) y la landing en [`docs/landing`](docs/landing/es.html).

## Hoja de ruta

- [ ] Pantalla de primera conexión, sin editar archivos.
- [ ] Modo local: Hermes en el mismo Mac, sin túnel SSH.
- [ ] Comprobar la versión de Hermes al conectar.
- [ ] Previsualizar documentos de Office.
- [ ] Crear y editar tareas programadas desde la bandeja.
- [ ] App firmada y notarizada, para Intel y Apple Silicon, con actualizaciones automáticas.

## Contribuir

Las propuestas y los *pull requests* son bienvenidos. Lee [CONTRIBUTING.es.md](CONTRIBUTING.es.md) antes de empezar.

## Licencia

[MIT](LICENSE).

Atalaya es un proyecto independiente. No está afiliado a Nous Research ni a Hermes Agent.
