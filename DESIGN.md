# DESIGN.md: mikampus Panel

Estado: aprobado por Elias (21 Dec 2026, ronda 4). Es el contrato recortado a lo que el código necesita; el diseño completo, los mocks (`mocks/r4/<pantalla>-{claro,oscuro}.html`) y las rondas anteriores viven en `Documents/Proyectos/mikampus/dev/plans/identidad/panel-v2/`. Si este archivo y el código no coinciden, se arregla el que esté equivocado en el mismo cambio.

Un instrumento bien hecho. mikampus como módulos planos sobre un chasis gris, cifras en mono y un solo naranja para la acción y la selección. Ninguna tarjeta lleva interruptor, hay un solo visor hundido por pantalla, el grosor físico queda solo en la tecla principal, y la navegación es real: barra lateral en escritorio, barra inferior con etiquetas en el teléfono.

Picked: "Sí, constrúyelo" (2026-12-21)
Display face: Archivo (OFL, variable wght 100 a 900, wdth 62 a 125) al 125 % de ancho y 800 solo en el título de sección y el título de la tarea de Ahora, autoalojada en `web/public/fonts/archivo.woff2`
Body face: Archivo al 100 % para todo el texto y los controles; Martian Mono (OFL, variable wght 100 a 800, wdth 75 a 112,5) solo para cifras, horas y montos, tabulares, en `web/public/fonts/martian.woff2`
Brand hue: #EC4C0A (naranja de tecla)
Neutrals: claro `--pv-bg #ECEBE7`, `--pv-sf #FAF9F7`, `--pv-sf2 #E3E1DC`, `--pv-ink #1C1B1A`, `--pv-body #3A3835`, `--pv-mute #625E58`; oscuro `--pv-bg #121211`, `--pv-sf #1C1B19`, `--pv-sf2 #292825`, `--pv-ink #EEECE8`, `--pv-body #D2CFC9`, `--pv-mute #A29E97`. Grises casi sin croma a propósito: el plástico es neutro y el naranja carga el color
Accent: #EC4C0A claro, #FF7440 oscuro, tinta encima (`--pv-on`); solo en acción (la tecla principal, una por vista) y selección (ícono de la sección activa, pista del interruptor encendido, anillo de la tarjeta tomada). Foco en `--pv-focus` #B83A07 claro, #FF8A5C oscuro
Radius: tarjeta 24 con padding 20 (16 en el teléfono); Ahora 26 con 16 en el teléfono y 38 con 28 en escritorio, así visor y teclas quedan en 10; teclas sueltas, filas de navegación y botones de cabecera 12; barra del teléfono 28 con indicador 22; bloques del horario 4; interruptor 999 con perilla 27; avatar 50 %
Signature: el visor hundido de Ahora con el tiempo en Martian Mono y la tecla naranja con 3 px de grosor que baja al pulsarla; son la única profundidad de la pantalla
Borrowed from: calculadora Braun ET66 (una tecla de color con grosor), Things 3 y Linear (barra lateral sobre el chasis con la sección activa levantada a superficie), barra de pestañas de iOS (4 destinos con etiqueta, Ajustes fuera), Teenage Engineering OP-1 (gris claro con naranja)
Rejected default: Inter con azul #2557D6, radio 6 en todo, barra superior de pestañas y tarjetas iguales con sombra difusa
Imagery: ninguna; el visor, las cifras y las teclas son la imagen

## Tokens

Viven en `web/src/index.css`, claro y oscuro (clase `.dark` en `<html>`). Las pantallas nuevas leen estos nombres; Tailwind los expone como `bg-pv-sf`, `text-pv-mute`, etc.

| Token | Rol |
|---|---|
| `--pv-bg` | el chasis |
| `--pv-sf` | la tarjeta |
| `--pv-sf2` | superficie sobre superficie: tecla secundaria, visor, pista |
| `--pv-ink`, `--pv-body`, `--pv-mute` | título y valor, texto corrido, metadato y etiqueta inactiva |
| `--pv-ac`, `--pv-on` | naranja de acción y selección, y la tinta encima |
| `--pv-acdeep` | el grosor de la tecla principal |
| `--pv-focus` | anillo de foco, 2 px por fuera |
| `--pv-red`, `--pv-redon` | rojo de lo irreversible y su texto |
| `--pv-ln`, `--pv-hover`, `--pv-cardln` | filo de fila (9 %), hover (5,5 %), filo de tarjeta (solo en oscuro) |
| `--pv-d1`, `--pv-d2`, `--pv-d3`, `--pv-don` | rampa neutra de datos (aprobado, en curso, pendiente) y la tinta sobre `--pv-d1` |
| `--pv-sunk`, `--pv-float`, `--pv-glass` | el visor hundido, la sombra de lo que flota, el vidrio de la barra |
| `--pv-r-card`, `-now`, `-key`, `-visor`, `-bar`, `-tab`, `-block` | los radios de arriba |

Los nombres viejos (`bg-surface`, `text-muted`, `text-accent`, `border-line`, `bg-surface-2`, `text-fg`, `bg-bg`) siguen existiendo y apuntan a estos tokens, para que las pantallas que todavía no se rehacen no se rompan. No se usan en pantallas nuevas.

## Contraste medido (WCAG 2)

| Par | Claro | Oscuro | Mínimo |
|---|---|---|---|
| Tinta sobre el chasis | 14,42 | 15,89 | 4,5 |
| Tinta sobre la tarjeta | 16,34 | 14,59 | 4,5 |
| Metadatos sobre la tarjeta | 6,12 | 6,45 | 4,5 |
| Etiquetas inactivas de la navegación sobre el chasis | 5,40 | 7,03 | 4,5 |
| Tinta sobre la tecla naranja | 4,59 | 6,98 | 4,5 |
| Naranja sobre la tarjeta (ícono, interruptor) | 3,56 | 6,41 | 3 |
| Naranja sobre el chasis (ícono activo) | 3,14 | 6,98 | 3 |
| Texto sobre la tecla roja | 7,20 | 6,03 | 4,5 |

El indicador de la barra del teléfono va sobre `--pv-bg`, no sobre `--pv-sf2`: el ícono naranja da 3,14 sobre `--pv-bg` y 2,87 sobre `--pv-sf2`, que no pasa.

El rojo vive en una sola cosa: la tecla que confirma algo que no se deshace (Dar de baja, Borrar todo). Es plana, sin grosor, y siempre pide escribir una palabra. Nunca en avisos, notas, deudas ni choques. La falla usa una tarjeta con anillo de tinta, el glifo de alerta y el texto.

## Tipografía

| Estilo | Tamaño / línea | Cara |
|---|---|---|
| Título de sección (h1) | 24 / 28 teléfono, 28 / 32 escritorio | Archivo 800, ancho 125 % |
| Título de la tarea en Ahora | 26 / 30 teléfono, 44 / 48 escritorio | Archivo 800, ancho 125 % |
| Título de tarjeta | 16 / 20 | Archivo 600 |
| Cuerpo | 16 / 24 | Archivo 400 |
| Metadato | 14 / 20 | Archivo 400, `--pv-mute` |
| Fila de navegación | 15 / 20 escritorio, 12 / 16 teléfono | Archivo 500, activa 650 y 700 |
| Visor | 34 / 40 teléfono, 44 / 52 escritorio | Martian Mono 600, ancho 87,5 % |
| Cifra de tarjeta | 30 / 34 | Martian Mono 600, ancho 87,5 % |
| Hora en lista | 13 / 20 | Martian Mono, ancho 75 % |

## Estructura y navegación

Siete flujos, cada uno una pregunta del estudiante: Ahora y Hoy (¿qué hago ya y qué me queda hoy?), Notas (¿voy bien?), Carrera (¿cuánto me falta?), Dinero (¿cuánto debo y para cuándo?), Inscripción (¿cuándo me toca y qué tomo?), Cambios (¿qué movió la universidad?) y Trámites (¿qué me pide que no sea estudiar?).

- Cuatro destinos, en este orden y con las teclas 1 a 4: Ahora, Hoy, Notas, Carrera. Dinero, Inscripción y Trámites son tarjetas de Hoy y se abren como páginas empujadas con "Atrás" a Hoy. Cambios es la línea "Desde ayer" de Ahora y su historial.
- Escritorio, desde 1024 px: barra lateral de 248 px sobre el chasis, sin borde. Marca arriba (lleva a Ahora), los cuatro destinos, y abajo el estado de sincronización y Ajustes. Fila de 44 px, radio 12. Activa: superficie de tarjeta, peso 650, ícono naranja en duotone, `aria-current="page"`. Hover: tinta al 5,5 % y el atajo 1 a 4. Foco: anillo de 2 px. Sin contador ni punto de novedades.
- Teléfono, por debajo de 1024 px: barra flotante a 12 px de los bordes, radio 28, 4 destinos con ícono de 24 y etiqueta de 12, 56 px de alto. Activo: indicador `--pv-bg` de radio 22 e ícono naranja. Ajustes y la sincronización van arriba a la derecha.
- Una página empujada conserva la barra con su destino padre activo y lleva "Atrás".
- Carrera lleva el porcentaje oficial en mono gris solo cuando el dato existe (créditos tomados entre requeridos de la raíz del pénsum); mientras no, la etiqueta va sola. No lleva color: es un dato, no un aviso.
- Sincronización: "Al día, leído a la 1:48 p. m." en gris; leyendo cambia el glifo; la falla cambia glifo y peso, nunca el color.

## Formatos (uno por tipo, `web/src/panel/format.ts`)

Moneda `RD$ 18,450`, también en la cifra grande; fecha corta `vie 22 ene`; fecha larga `viernes 22 de enero`; fecha relativa primero y exacta después `en 3 días, vie 22 ene`; hora `1:48 p. m.`; el tiempo académico siempre en ciclos, `2027-1`. Un dato que falta se dice (`sin dato`, `sin fecha`, `sin hora`), nunca se vuelve cero ni hoy.

## Estados de cada tarjeta

Primera vez, cargando (esqueleto con la forma real, solo después de 300 ms), vacío que dice el siguiente paso, sin conexión con la hora de la última lectura, falla parcial con la etiqueta en el dato viejo. Sin spinner.

## Espacio y elevación

Base 4: `4 8 12 16 20 24 32 40`. Margen del teléfono 16; contenido de escritorio a 20 de la barra lateral y 40 del borde derecho; entre tarjetas 16; entre secciones 20 a 24. Plano por defecto: la tarjeta se separa del chasis por tono, sin borde en claro y con un filo de 6 % en oscuro. Profundidad solo en tres sitios: el visor hundido (uno por pantalla), la tecla principal (`0 3px 0` de grosor, baja 2 px al pulsar) y lo que flota de verdad (barra del teléfono, hoja), con una sola sombra.

## Voz

Etiqueta de equipo: corta, verbos de control, de tú. Lo que no hace mikampus se dice en primera persona y sin disculpa. La salida de algo serio nombra lo que conservas ("Conservar la materia"), nunca "Cancelar".

## Reglas rotas a propósito

- Teclas rectangulares de radio 10 y 12, no píldoras de 54: la identidad de Panel.
- Una sola sombra en lo que flota: gana design-grammar sobre la capa múltiple.
- Sin orbe de acción junto a la barra del teléfono: la acción de Ahora ya es su tecla.
- `text-accent` de las pantallas viejas pinta naranja sobre el chasis a 3,14:1 en claro, por debajo de 4,5 para texto pequeño. Se tolera hasta que cada pantalla se rehaga con `--pv-ink` y la tecla; las nuevas no lo usan.

## Taste ledger

- Panel sobre Andén y Hoja, más simple, con mejores prácticas, profesional y seguro ("Panel es el que mas me gusta pero quiero algo mas simple y que quiero mejores practicas de UI/UX, quiero algo bien hecho y que se sienta profesional, seguro y no AI slop", 21 Dec 2026)
- Ningún interruptor en las tarjetas; personalizar vive en Ajustes ("Quita estos toggles, agregan demasiado clutter a la pagina", 21 Dec 2026)
- Navegación real, no un selector ("Crea un nav bar real, bien pensado y algo bonito util y facil de usar", 21 Dec 2026)
- Carrera es destino de la barra, con su porcentaje, y Dinero es una tarjeta de Hoy con su página ("Sí, Carrera a la barra", 21 Dec 2026)
- La barra es Ahora, Hoy, Notas y Carrera; lo nuevo va en "Desde ayer" y marcado en su pantalla (ronda 3, 21 Dec 2026)
- Seguir mejorando el panel con las leyes de UI/UX y las buenas prácticas de dashboard, en el flujo de datos, de UI y de todo (21 Dec 2026)
