[English](README.md) · **Español**

Atalaya es la interfaz de escritorio propia para Hermes: todos tus agentes, a la vista. Una atalaya es la torre de la costa desde la que se vigila el horizonte; cuando algo necesita atención, se enciende un fuego en lo alto. La interfaz funciona igual: ves a todos tus agentes trabajando a la vez y solo se enciende el naranja cuando uno te necesita. Todo el sistema sale de esa idea: **calma neutra en la torre, un solo fuego cuando importa**.

## Principios

1. **El naranja es una señal, no una decoración.** `fuego` significa “un agente te necesita” y nada más. Si en una pantalla no hay nada que esperar, no hay naranja (salvo el punto del logo). Nunca en botones, enlaces, selección, foco, gráficos ni ilustraciones.
2. **Todo a la vista, nada a gritos.** Muchos agentes y muchos paneles a la vez: la base es neutra para que el orbe de cada agente y su estado se lean de un vistazo.
3. **Bordes finos, no sombras.** Las superficies se separan con hairlines de 1px (`line`). Solo flota lo que de verdad flota: paletas y menús con `shadow-pop`.
4. **El teclado primero.** Cada acción frecuente tiene atajo y el atajo se muestra donde está la acción (`Kbd`).
5. **Rápida y quieta.** El movimiento solo indica estado (trabajando, te necesita); nada se anima para adornar.

## Voz y textos

Atalaya habla poco y directo, tuteando, con frases cortas y verbos claros. La interfaz existe en inglés y en español (`src/i18n/<área>.ts`); cada clave lleva los dos idiomas. En inglés los estados son **Working**, **Needs you**, **New reply** y **Ready**. Es un panel de control, no un compañero: informa del estado y deja paso a los agentes, que tienen su propia voz.

- Estados, siempre con estas palabras: **Trabajando**, **Te necesita**, **Respuesta nueva**, **Lista**.
- Botones en infinitivo, mayúscula solo inicial: “Aprobar”, “Rechazar”, “Interrumpir”, “Nueva sesión”.
- Avisos en una frase que nombra al agente: “Teo quiere ejecutar un comando en tu servidor.” “Nora tiene una pregunta.”
- Números con dígitos y unidades cortas: “hace 2 min”, “4 agentes trabajando · 2 te necesitan”.
- El saludo, con hora y nombre y punto final: “Buenas tardes, Ana.” Es la única frase con algo de calidez.
- Errores con causa y salida: “Se perdió el túnel con la VPS. Reconectando…”; nunca “¡Ups!”.
- Sin emoji, sin exclamaciones, sin anglicismos que tengan equivalente (“sesión”, no “session”; “panel”, no “pane”). Los nombres propios técnicos se respetan: Hermes, gateway, cron, Tauri.

## Logo

Usar los SVG del grupo **Logos** tal cual; elegir la versión `-dark` o `-light` según el fondo. La marca (torre + fuego) va sola en el Dock, la barra de menú y la ventana; el logotipo con la palabra “atalaya” en minúsculas, en el README y en cualquier página para compartir. El nombre en texto corrido se escribe con mayúscula inicial: Atalaya.

## Color

Dos temas, oscuro (el principal) y claro, con los mismos nombres de token.

- Fondo de ventana y paneles en `surface`; barras laterales y código en `surface-sunken`; tarjetas, menús y la caja de escritura en `surface-raised`.
- Texto en `ink`; secundario, horas y atajos en `ink-muted`. Ambos superan 5:1 en las tres superficies y en los dos temas.
- Divisores en `line`; bordes de controles en `line-control` (≥3:1); `line-strong` para el panel activo y la rejilla.
- `fuego` como relleno (punto, contador con número en `on-fuego`), `fuego-ink` para la palabra “Te necesita”, `fuego-soft` de fondo en la fila o aviso que espera.
- `vigia` (azul) para “Trabajando”, el anillo de foco y los enlaces. El par azul/naranja se distingue también para quien no ve bien los matices.
- `listo` y `peligro` solo para resultados (aprobado, terminado / error, conexión perdida), siempre con palabra.
- El botón primario es `ink` con texto `on-ink`, no naranja.

## Agentes y orbes

Cada agente tiene un orbe de color fijo, de `orb-1` a `orb-12`, asignado por orden en la lista de perfiles de Hermes (a partir del decimotercero se repite la serie). Ningún orbe es naranja ni rojo anaranjado: ese lugar es del fuego.

- El orbe va siempre al lado del nombre del agente (componente `Orb`). El color solo nunca identifica.
- El orbe es la única aparición del color del agente: no se tiñen fondos, burbujas de chat ni texto con él.
- Cuando un agente te necesita, su orbe se enciende: aparece el punto `fuego` arriba a la derecha, como en el logo.

## Estados

Una conversación o un agente está siempre en uno de cuatro estados (`StatusDot`), con forma, color y palabra fijos:

| Estado | Marca | Color | Movimiento |
| --- | --- | --- | --- |
| Trabajando | punto lleno con anillo | `vigia` | pulso suave, 1,6 s |
| Te necesita | punto lleno con halo | `fuego` / `fuego-ink` | respira, 2,4 s |
| Respuesta nueva | punto lleno | `ink` | ninguno |
| Lista | anillo vacío | `line-control` | ninguno |

Con `prefers-reduced-motion` no se anima nada. Al abrir una conversación pasa a “Lista” y se marca como leída en Hermes.

## Tipografía

- **Geist** (`sans`) para toda la interfaz. Cuerpo en `body` (14/21); cabeceras de panel en `heading`; títulos de vista en `title`, uno por pantalla; fragmentos y avisos en `small`; etiquetas de sección y estado en `label`, en mayúsculas.
- **Instrument Serif** (`serif`) solo en `greeting`, el saludo de la pantalla de inicio. En ningún otro sitio.
- **Geist Mono** (`mono`) para código, salidas de herramientas, rutas (`~/development/atalaya`) y los atajos (`kbd`).
- Cifras tabulares en horas y contadores.

## Espacio, forma y profundidad

- Rejilla de 4px: `space-3` dentro de las filas, `space-4` dentro de paneles y tarjetas, `space-6` entre secciones, `space-8` en la pantalla de inicio.
- Esquinas pequeñas: `radius-sm` en Kbd y etiquetas, `radius-md` en botones, chips e inputs, `radius-lg` en paneles y tarjetas. Solo orbes, puntos y contador son redondos (`radius-full`).
- Todos los bordes con `border-hairline` (1px).
- Sombras: `shadow-pop` en las paletas ⌘K y ⌘N, menús y notificaciones; nada más tiene sombra.
- Foco de teclado: `focus-ring`, 2px del color de fondo y 2px de `vigia` sólido.

## Disposición

- Barra izquierda (⌘B) con la lista única de conversaciones (`ConversationRow`); barra derecha (⌘I) con la bandeja (`InboxItem`) y el visor de archivos.
- Arriba, la fila de chips de agentes (`AgentChip`): un clic abre una sesión en un panel nuevo.
- En el centro, la rejilla de hasta 6 paneles, cada uno con su `PanelHeader` y su atajo ⌘1–6. Abrir un panel nunca cierra otro.
- Las herramientas de los agentes van plegadas (`ToolCall`); el visor de archivos divide la pantalla, no abre ventanas.

## Iconografía

Iconos de trazo de 1,5px a 16px, en `ink-muted`, que pasan a `ink` en hover. Se recomienda Lucide por su trazo fino y neutro. El único símbolo con color es el fuego. Los atajos se escriben con los símbolos de macOS (⌘ ⇧ ⌥ ↵ esc), no con palabras. Sin emoji en la interfaz.

## Qué no hacer

- Usar `fuego` para algo que no espera respuesta: ni marca, ni acento, ni “destacado”.
- Pintar burbujas o fondos con el color del agente.
- Añadir sombras para separar paneles: para eso están las hairlines.
- Poner la serif en títulos o botones.
- Degradados, ilustraciones o glassmorphism.
