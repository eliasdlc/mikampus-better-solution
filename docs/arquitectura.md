# Cómo funciona por dentro

Para quien va a cambiar el código. Las reglas del repo (qué no se hace nunca, cómo
se prueba) están en [AGENTS.md](../AGENTS.md); el diseño de las pantallas, en
[DESIGN.md](../DESIGN.md).

## El recorrido de un dato

```mermaid
flowchart LR
  subgraph universidad[La universidad]
    MC[MiCampus<br/>PeopleSoft]
    PVA[PVA<br/>Moodle]
  end
  subgraph equipo[Tu equipo]
    S[Lectores<br/>src/peoplesoft, src/moodle]
    O[Orquestador<br/>src/syncOrchestrator.js]
    DB[(SQLite<br/>mikampus.db)]
    API[API local<br/>src/server.js]
    MCP[Servidor MCP<br/>src/mcp]
    W[Escrituras<br/>src/writeLane.js]
  end
  MC -->|Playwright| S
  PVA -->|REST| S
  O --> S
  S --> DB
  DB --> API --> UI[Panel en el navegador]
  DB --> MCP --> IA[Tu agente de IA]
  UI --> W
  IA -.->|con tu permiso y tu sí| W
  W --> MC
  W --> PVA
```

1. El **orquestador** pregunta cada minuto qué está viejo. Cada fuente declara de
   qué depende, cuánto dura su dato y cuándo aplica.
2. Un **lector** entra a la plataforma y devuelve datos validados con Zod. Un campo
   que no encuentra queda como desconocido; nunca se inventa.
3. Todo se guarda en **SQLite**. Las pantallas y el MCP leen solo de ahí, así que
   abren al instante y funcionan sin internet.
4. Lo que **escribe** en la universidad pasa por un solo archivo, con una vista
   previa y una confirmación de un solo uso.

## Mapa

| Carpeta | Qué hay |
| --- | --- |
| `src/peoplesoft/` | Un lector por página de MiCampus, y los asistentes de inscripción y baja |
| `src/moodle/` | El cliente REST de la PVA: materias, tareas, notas, foros, materiales |
| `src/teams/` | Transcripciones de clases en Teams (opcional) |
| `src/mcp/` | El servidor MCP: herramientas, permisos por área y registro |
| `src/shared/` | Lógica de dominio en TypeScript, la misma en el servidor y en la web |
| `src/` | API, base, migraciones, sesiones, llavero, copias, avisos y CLI |
| `web/src/panel/` | Las pantallas |
| `scripts/test-*.mjs` | Una prueba por comportamiento; `npm test` las corre en paralelo |
| `scripts/demo/` | La estudiante inventada que usan las capturas |
| `fixtures/` | Fragmentos sintéticos de las dos plataformas |

## Decisiones que conviene conocer

- **Una sola sesión de MiCampus, en fila.** `src/session.js` nunca corre dos
  acciones a la vez. Una inscripción en curso manda sobre cualquier lectura.
- **La PVA no usa navegador.** Habla con los servicios web oficiales de Moodle, con
  dos llamadas a la vez como máximo y espera ante un 429.
- **Nada se borra en duro.** Lo que deja de venir de la plataforma se marca.
- **No saber advierte, nunca apaga.** Un control solo se desactiva cuando una fecha
  real lo dice.
- **Una base más nueva detiene el arranque.** Cada migración declara qué versión
  anterior todavía puede leerla.

## De dónde sale el nombre de cada materia

El catálogo son dos páginas de MiCampus y ninguna alcanza sola. *Class Search* da
secciones, horarios y cupos, pero no el título. *Browse Course Catalog* da el
título, pero no las secciones. Se unen por el código canónico (`ICC-223`), que
calcula `src/shared/courseCode.ts`:

| Código | Qué es | La trampa |
| --- | --- | --- |
| `ICC223` | Bases de Datos | El caso normal |
| `ICCE01` | Electiva de ICC | El número lleva letras |
| `ITE326` | Introducción a Sistemas Digitales | Aparece bajo ICC, pero es de ITE |
| `1ITE326` | Laboratorio de ITE-326 | El dígito de delante es otra materia |

Una lectura del catálogo nunca pisa un título real con un hueco.

```bash
node scripts/sync-catalog.mjs --subjects   # la lista de áreas
node scripts/sync-catalog.mjs ICC MAT      # títulos y secciones de esas áreas
```

## Ver las pantallas sin una cuenta

```bash
npm run panel:shots -- --serve             # abre el Panel con datos inventados
npm run panel:shots -- /hoy --sizes 390    # captura una pantalla
```

Nunca entra a la universidad: el navegador no puede salir de tu equipo.

## Llevarlo a otra universidad

Hoy PUCMM está dentro de los lectores. Lo que otra universidad con PeopleSoft o
Moodle tendría que cambiar es la dirección de cada plataforma, los selectores de
`src/peoplesoft/` y el calendario académico; la base, las pantallas y el MCP no
dependen de ella. Separarlo en una carpeta por universidad está pendiente: si
quieres probar con la tuya, abre un issue antes de empezar.
