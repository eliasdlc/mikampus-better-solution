# mikampus

> Estado: migración en curso a una herramienta open source, local y single-user.
> Fases 0–5 implementadas: mikampus no ofrece ni soporta despliegues hosted o
> multiusuario, tiene distribución Linux x64 y paquete npm candidatos. La
> publicación de releases permanece protegida por los gates de CI y no se hace
> desde un checkout local.

mikampus busca convertirse en una herramienta que cada estudiante ejecuta en
su propio hardware con su propia cuenta. No está afiliada, autorizada ni
respaldada por PUCMM. Usarla puede violar términos institucionales y tener
consecuencias académicas; la licencia MIT no garantiza legalidad ni seguridad.
No uses ni compartas credenciales de otra persona.

La política de privacidad, egress, amenazas y fixtures, y por qué mikampus es
local y single-user, está en [`docs/local-security.md`](./docs/local-security.md).

Consulta la [matriz de plataformas](./docs/platform-support.md), la
[guía de Home Server](./deploy/home-server/README.md), la
[guía de release](./docs/releasing.md), la [política de fixtures](./docs/fixtures-policy.md)
y la [guía de contribución](./CONTRIBUTING.md) antes de instalar o aportar.

Hoy funciona:

1. **Inicio** — la clase en curso o la próxima con su aula, la agenda del día y
   el calendario académico oficial de PUCMM como línea de tiempo: lo que pasó,
   lo que está pasando hoy y lo que viene.
2. **Mi horario** — lista en móvil, grilla semanal en desktop, detalle por clase
   accesible con teclado y touch, impresión apaisada y export ICS.
3. **Inscripción** — un solo recorrido de tres etapas (plan → grupos → carrito y
   ejecución) sobre un ciclo elegido una vez. La unidad que se guarda es la
   materia con su grupo y la práctica de ese grupo: el portal nunca elige el
   laboratorio en silencio. Watcher de cupos que solo avisa, inscripción que
   confirmas tú y la hoja para llevar a secretaría. Nada se inscribe solo.
4. **Notas y avance** — histórico, pénsum, trayectoria del índice acumulado y
   proyecciones que se suspenden si no reconcilian con el acumulado oficial.
5. **Buscar materias** — ⌘K, resultados instantáneos del catálogo cacheado
   (índice MiniSearch en el cliente, insensible a acentos).
6. **Actividad en vivo** — cada operación Playwright reporta su progreso por SSE.
7. **Tu agente de IA**: un servidor MCP sobre la base local, con herramientas
   mapeadas a preguntas y no a tablas. De fábrica solo lee; escribir en MiCampus
   o en la PVA se enciende aparte. Ver
   [Tu agente de IA (MCP)](#tu-agente-de-ia-mcp).

Dos cosas que el portal no puede hacer, porque no corre en tu máquina y no
recuerda:

- **El ritmo de un cupo.** mikampus anota cada observación de cupo, así que
  puede decirte que una sección perdió nueve asientos en las últimas cuatro
  horas. micampus solo sabe cuántos hay ahora. Son hechos observados, nunca una
  predicción de cuándo se va a llenar.
- **El aviso antes de clase.** El agente conoce tu horario y sobrevive al
  navegador cerrado: te avisa unos minutos antes con el aula. Nace apagado y no
  avisa de una clase que ya empezó.

**La etapa del ciclo decide la pantalla.** Las fechas salen del calendario
académico público de PUCMM y de la ventana que el portal publica para tu cuenta,
y cada control apagado dice por cuál de las dos y desde cuándo. Una capacidad
solo se apaga cuando existe una fecha real que lo diga: no saber advierte, nunca
apaga.

**Frescura.** Un solo orquestador decide qué está viejo: cada fuente declara sus
dependencias, su TTL y cuándo aplica, y el control global explica qué actualizó,
qué omitió y por qué. Una inscripción en curso manda sobre todo lo demás — un
refresh nunca se encola delante de un submit. Sin sesión, las fuentes quedan en
pausa con su último dato bueno en vez de ampliar la custodia de la credencial.

Todo corre sobre una única sesión de Playwright (headless) del operador. Si la
sesión expira puede re-login solo mientras exista una autorización de
credencial vigente; ante password rechazado, MFA o CAPTCHA se detiene y pide
intervención, sin martillar el portal. Los datos estables (catálogo) viven en
SQLite y se sirven desde disco; solo lo volátil (cupos, carrito) va en vivo.

## Desarrollo (no es instalación de usuario final)

```bash
npm install
# Solo si no tenés Chrome/Chromium compatible:
npm run install-browsers
cp .env.example .env
npm run build              # compila la SPA (web/ → public/dist)
npm start                  # backend local de desarrollo en http://localhost:4173
```

Abrí `http://localhost:4173`. Para desarrollar el frontend con hot-reload:
`npm run dev` (Vite en :5173 con proxy de `/api` al backend en :4173, que debe
estar corriendo con `npm start`). El servidor se fija a loopback y rechaza
orígenes y hosts ajenos: no expongas este proceso a una LAN o Internet.

## Instalación Linux (RC1)

El release candidate soportado hoy es **Linux x64 (Ubuntu 24.04/Debian 12)**.
El tarball standalone trae su propio runtime Node, core y launcher: verificá el
SHA-256 publicado, extraelo y ejecutá `install.sh`. Instala el servicio de
usuario y el acceso `mikampus`; `uninstall.sh` retira ambos y pregunta si querés
preservar los datos. Si ya tenés Chrome o Chromium, mikampus lo reutiliza en
segundo plano y no instala otro navegador. Si no hay uno compatible, el
onboarding ofrece descargar Chromium aislado a app-data; también podés hacerlo
con `mikampus install-browser`.

Windows, macOS y ARM **no están soportados**: necesitan smoke nativo; macOS y
Windows además requieren resolver firma/notarización. El binario Linux aún no
está firmado: verificá su SHA-256 y `provenance.json` antes de ejecutarlo. No
presentamos esos avisos como un detalle invisible.

Para construir y probar localmente el artefacto:

```bash
npm run build:distribution
npm run smoke:distribution
npm run smoke:npm-package
```

El paquete npm conserva Node >=24 y `npx mikampus` se ejecuta en foreground:
cerrar la terminal lo detiene. Una instalación global seguida de
`mikampus install-service` habilita el agente durable. El paquete público se
llama `mikampus`; su publicación queda reservada al flujo de releases, nunca a
un comando de desarrollo local.

**Compatibilidad del scraper.** Un release de corrección puede arrancar con
`MIKAMPUS_SCRAPER_MUTATIONS=blocked` cuando el portal cambió: así se detienen
inscripción, baja y envío al carrito, sin borrar la base local
ni las copias. Actualizá con un release cuya integridad hayas verificado o
conservá tus datos y esperá la corrección.

El artifact usa `~/.local/share/mikampus` en Linux, `~/Library/Application Support/mikampus`
en macOS y `%APPDATA%\\mikampus` en Windows. Definí `MIKAMPUS_DATA_DIR` para
Home Server o para elegir otra ubicación; nunca usa el CWD para datos.

## Primer uso, operación y salida

El primer arranque no necesita terminal: al abrir `http://localhost:4173` la app
guía cuatro pasos en orden — elegir modo (Local Desktop u Home Server, con las
garantías reales de cada uno), verificar prerequisitos, **descargar el browser
administrado con barra de progreso** y recién entonces pedir tu cuenta de PUCMM.
La contraseña se pide solo cuando mikampus ya puede verificarla; la descarga la
hace el agente, así que cerrar la pestaña no la interrumpe.

Durante el uso, una barra siempre visible responde si mikampus está trabajando:
estado del agente, del watcher, último check, fallos consecutivos, intervalo no
vigilado, vencimiento de la credencial guardada y si el equipo tiene que seguir
despierto. La versión larga vive en *Ajustes → Estado de mikampus*.

**Notificaciones.** En Desktop llegan como notificación nativa desde el agente,
aunque el navegador esté cerrado; en Linux traen un botón que abre la pantalla
correspondiente (macOS y Windows no exponen ese click sin app firmada, así que
ahí el enlace va en el texto). El feed queda guardado y el dedupe sobrevive a un
reinicio. Home Server no tiene escritorio: su base es el feed local, y cualquier
adaptador externo (ntfy, webhook) se agrega **apagado** mostrando destino,
dependencia y payload exacto antes de encenderse.

**Datos.** El esquema tiene versión y migraciones numeradas y transaccionales;
antes de migrar una base con datos se guarda una copia `pre-upgrade-*`, y una
migración fallida se revierte entera indicando qué restaurar. Las copias diarias
se deciden contra la última copia verificada —si el equipo estuvo apagado a la
hora programada, se hace al volver—, se verifican con `integrity_check` y se
pueden exportar a otro disco. **Una copia en el mismo disco no protege de robo ni
de un disco muerto**; no hay respaldo a ninguna nube.

```bash
mikampus status              # agente, watcher, esquema, copias, política de updates y fuentes atrasadas
mikampus doctor              # prerequisitos, browser instalado, copias disponibles
mikampus backup              # copia verificada en app-data
mikampus backup --to /media/usb/mikampus   # exportar a otro disco
mikampus restore <archivo>   # verifica integridad y esquema antes de sobrescribir
mikampus diagnostics         # listar; --export <carpeta> para sacarlos
mikampus update              # consulta manual; --policy off la desactiva del todo
mikampus erase-data          # muestra qué borraría; --yes confirma, --keep-backups conserva copias
mikampus uninstall           # retira el servicio del OS y ofrece el mismo borrado
```

**Diagnósticos.** Las capturas de una falla van a `app-data/diagnostics` con
permisos propios y redactadas en su parte textual, nunca al directorio desde el
que arrancaste el proceso. Solo salen de ahí si las exportás a mano.

**Actualizaciones.** mikampus nunca consulta versiones por su cuenta: el chequeo
es manual y se puede apagar. Lo que se descargue se verifica por SHA-256, y el
flujo de update detiene el agente y respalda la base antes de tocar nada. El
instalador por plataforma llega con la fase de distribución (ver
[`docs/adr/0002-data-lifecycle.md`](./docs/adr/0002-data-lifecycle.md)).

## Tu agente de IA (MCP)

mikampus expone sus datos por [Model Context Protocol](https://modelcontextprotocol.io),
así que Claude Code —o cualquier cliente MCP— puede contestar "¿qué entrego esta
semana?" o "resumime la lectura de cálculo" leyendo tu base local. El servidor es
un **proceso aparte**: habla por stdio con el cliente que lo lanza y no necesita
que el agente de mikampus esté corriendo ni que haya un puerto abierto.

**De fábrica solo lee.** La conexión a SQLite se abre sin permiso de escritura y
con `PRAGMA query_only`, cada consulta se valida contra una allowlist de tabla y
columna, y toda respuesta pasa por una redacción final. Ni la contraseña de
MiCampus, ni la llave de la PVA, ni tu matrícula salen por aquí.

Escribir es otra cosa: hay dos carriles que pueden cambiar algo en MiCampus o en
la PVA, los dos nacen apagados, y ninguno ejecuta en la primera llamada. Están en
[Lo que puede escribir](#lo-que-puede-escribir).

### Instalar

El servidor lee la base que llenó **tu** mikampus, así que el orden importa:
primero instalá mikampus en esa máquina, entrá con tu cuenta y dejá que
sincronice al menos una vez. Sin base, el servidor arranca y avisa que no la
encuentra.

Desde un checkout del repo:

```bash
npm ci
claude mcp add -s user mikampus -- node /ruta/al/repo/src/mcp/stdio.js
```

`-s user` lo deja disponible en cualquier proyecto; sin esa bandera queda solo
en el directorio desde el que lo agregaste.

El paquete `mikampus` todavía no está publicado en npm: mientras tanto, una
instalación global se arma desde el checkout (`npm run prepack && npm i -g .`) y
deja el binario `mikampus-mcp`, que hace lo mismo sin depender de la ruta del
repo:

```bash
claude mcp add mikampus -- mikampus-mcp
```

Cualquier otro cliente MCP usa la misma forma. La configuración equivalente:

```json
{
  "mcpServers": {
    "mikampus": {
      "command": "node",
      "args": ["/ruta/al/repo/src/mcp/stdio.js"]
    }
  }
}
```

Si tus datos no están en la ubicación por defecto, pasale `MIKAMPUS_DATA_DIR` en
el entorno del servidor: resuelve rutas igual que el agente y nunca usa el CWD.

Para comprobar que quedó vivo, `claude mcp list` tiene que mostrarlo conectado;
el propio proceso escribe a stderr si arrancó en solo lectura o con acciones.

### Cuando mikampus corre en otra máquina

El servidor habla por stdio, y stdio no exige que el proceso sea local: exige
que haya una tubería. SSH es una tubería. Así que si mikampus vive en un equipo
que siempre está encendido y vos trabajás en otro, el cliente lanza el servidor
**allá** y lee la base de allá, sin copiar datos ni abrir un puerto:

```bash
claude mcp add -s user mikampus -- ssh -T <equipo> /ruta/al/node /ruta/al/repo/src/mcp/stdio.js
```

Tres detalles que deciden si funciona a la primera:

- **La ruta absoluta del `node`.** Una sesión SSH no interactiva no carga tu
  shell de login, así que un gestor de versiones (mise, nvm, asdf) no está
  activo y `node` puede resolver a otra versión, o a ninguna. Comprobalo con
  `ssh <equipo> /ruta/al/node --version` antes de agregarlo.
- **`-T` y stdout limpio.** El canal del protocolo es stdout: un banner o un MOTD
  lo corrompen. `ssh <equipo> true | cat -A` tiene que no imprimir nada.
- **Llave sin passphrase.** El cliente lanza el proceso solo; si SSH pide algo,
  la conexión no llega a levantar. `ControlMaster` en tu `~/.ssh/config` hace que
  la segunda conexión entre al instante.

Lo que ganás es que los datos no se duplican y el equipo que scrapea es el mismo
que contesta. Lo que pagás es que si ese equipo está apagado o fuera de alcance,
el MCP no responde: es un cambio de "la base vive conmigo" a "la base vive allá".

### Lo que puede leer

Estas herramientas están siempre en la lista, y ninguna escribe. Cada una
contesta solo si su área está permitida ([área por área](#lo-que-le-permites-área-por-área)). Todas devuelven el mismo
sobre: `data`, `freshness` (qué tan viejo es lo que estás leyendo), `warnings` y
`unknown` (lo que **no** se sabe y por qué). Ese último campo es lo que hace
estructuralmente imposible que el agente rellene un hueco con un invento.

**Saber cómo vas en la carrera**

| Herramienta | Qué contesta |
| --- | --- |
| `get_overview` | El resumen: carrera, ciclo, materias inscritas, índice y créditos que faltan |
| `get_academics` | Tu índice, tus notas oficiales y si llegas a tu meta |
| `get_degree_progress` | Qué te falta del pénsum y cuándo saldrías |

**Organizar tu día y tus fechas**

| Herramienta | Qué contesta |
| --- | --- |
| `get_schedule` | Qué clases tienes hoy o esta semana, con hora y salón |
| `get_cycle` | En qué etapa va el ciclo y hasta cuándo puedes retirar |
| `get_upcoming` | Todo lo que viene en los próximos días, listo para un calendario |

**Preparar la inscripción**

| Herramienta | Qué contesta |
| --- | --- |
| `find_courses` | Qué secciones hay, con cupo, profesor y si chocan con tu horario |
| `suggest_load` | Qué te conviene inscribir y que quepa junto |
| `get_blockers` | Qué te está frenando: holds, ventana cerrada, datos viejos |

**No dejar pasar una entrega**

| Herramienta | Qué contesta |
| --- | --- |
| `get_pending` | Lo que tienes que entregar y lo que se te venció |
| `get_pva_due` | Lo que vence en la PVA de hoy en adelante |
| `get_pva_assignment` | Si una tarea está entregada, hasta cuándo se acepta y qué nota sacó |

**Seguir tus materias en la PVA**

| Herramienta | Qué contesta |
| --- | --- |
| `get_pva_courses` | Tus materias en la PVA y sus profesores |
| `get_pva_news` | Lo nuevo desde una fecha: anuncios, tareas, notas y material |
| `get_pva_announcements` | Los avisos de la campanita y lo que publicó el profesor |
| `get_pva_forum` | Un foro con lo que dijeron tus compañeros y si ya participaste |
| `get_pva_grades` | Las notas que el profesor lleva en la PVA, ítem por ítem |

**Estudiar el material**

| Herramienta | Qué contesta |
| --- | --- |
| `get_pva_section` | Qué hay en cada unidad de una materia |
| `search_pva_files` | En qué documento del profesor se habla de un tema |
| `get_pva_file` | El texto completo de un material, por partes |

**Comprobar qué hizo mikampus**

| Herramienta | Qué contesta |
| --- | --- |
| `get_activity` | Las acciones y sincronizaciones, con la respuesta literal de MiCampus |

Para un recordatorio diario: `get_pending` (lo que vence y lo vencido sin hacer,
con hora de Santo Domingo y enlace), `get_pva_news` (anuncios con su texto y lo
nuevo del aula desde una fecha) y `get_cycle` (retiro, modificación y fechas del
calendario académico). Las herramientas del aula aceptan `term`; sin él usan el
ciclo que corre o, entre ciclos, el próximo, y lo dicen en el resumen.

El recurso `mikampus://about` trae el glosario y la lista de lo que mikampus no
sabe; conviene que el cliente lo cargue antes de la primera pregunta.

La nota del aula y la del expediente **no** son la misma, y el servidor lo repite
en cada respuesta que las toca: `get_pva_grades` es el libro que el profesor
lleva en su Moodle, `get_academics` es el expediente oficial.

**Leer un material.** `search_pva_files` busca por dentro de los PDF,
presentaciones y documentos ya descargados y devuelve el fragmento con su
`fileId`; `get_pva_file` toma ese id y devuelve el texto completo en partes de
20 000 caracteres (mientras el sobre traiga `nextOffset`, el documento sigue).
Sale **texto extraído**, nunca el fichero ni su ruta en tu disco. Un material que
la PVA declara pero que todavía no se bajó lo dice en `unknown` en vez de
contestar vacío.

### Lo que puede escribir

Son dos carriles, según cómo se conecta tu cliente. Los dos están **apagados** y
apagados sus herramientas ni se listan. Para ejecutar, los dos necesitan el
agente de mikampus corriendo, y lo ejecutado queda en `action_log`.

| | Carril de escritura | Carril de acción |
| --- | --- | --- |
| Conexión | HTTP (`npm run mcp:http`) | stdio |
| Se enciende con | `MIKAMPUS_MCP_WRITE_TOKEN` | `--allow-actions` |
| Primera llamada | Un preview que no toca nada | Una propuesta que no ejecuta |
| Para ejecutar | Tu sí y el `confirmToken` del preview | El código de seis dígitos que llega a tu teléfono |
| Vence en | 10 minutos | 3 minutos |

Ninguno paga ni acepta términos por ti: si al inscribir o dar de baja MiCampus
pide aceptar algo, se detiene y lo haces tú. Tampoco aceptan la declaración de
autoría de una tarea: si la PVA la exige, la entrega no sale y la aceptas tú.

#### El carril de escritura

El servidor HTTP escucha solo en `127.0.0.1:8793` y elige el carril por el token
con que llega el cliente: con `MIKAMPUS_MCP_TOKEN` lee, y con
`MIKAMPUS_MCP_WRITE_TOKEN` lee y escribe. Son dos valores distintos, de 32
caracteres o más. Sin el segundo, el servidor no puede escribir.

Cada escritura son dos llamadas a la misma herramienta. La primera devuelve el
preview: qué se manda, a dónde y si se puede deshacer, con un `confirmToken` de
un solo uso atado a ese contenido. La segunda ejecuta con los mismos argumentos y
ese token, y tu agente solo debe hacerla después de que digas que sí a **ese**
preview. Este carril no manda un código al teléfono: quien tiene el token de
escritura puede confirmar, así que dáselo solo a un cliente en el que confíes. Al
terminar, mikampus relee la plataforma y dice si el cambio quedó.

**Tener el dato al día** (en un solo paso, sin preview)

| Herramienta | Qué hace | Escribe en |
| --- | --- | --- |
| `sync_now` | Relee ahora MiCampus o la PVA | Tu base local |
| `get_pva_discussions` | Lee un foro en vivo para elegir a qué responder | Nada |

**Entregar y participar en la PVA**

| Herramienta | Qué hace | Escribe en |
| --- | --- | --- |
| `pva_save_submission` | Guarda tu entrega; si la tarea no tiene borrador, ya es la final | La PVA |
| `pva_submit_for_grading` | Envía el borrador para calificar; no se deshace | La PVA |
| `pva_forum_reply` | Responde en un foro; lo ve todo el curso | La PVA |
| `pva_forum_new_discussion` | Abre un tema nuevo en un foro | La PVA |
| `pva_message_teacher` | Le manda un mensaje privado a tu profesor | La PVA |
| `pva_mark_notifications_read` | Marca avisos como leídos | La PVA |

**Inscribirte y mover tu carga**

| Herramienta | Qué hace | Escribe en |
| --- | --- | --- |
| `micampus_add_to_cart` | Manda una sección al carrito, sin inscribirla | MiCampus |
| `micampus_remove_from_cart` | Quita una materia del carrito | MiCampus |
| `micampus_enroll` | Inscribe **todo** el carrito; no se deshace | MiCampus |
| `micampus_drop` | Da de baja una materia; puede dejar una W | MiCampus |
| `micampus_watch` | Vigila el cupo y te avisa; nunca inscribe | Los ajustes de mikampus |

Ningún agente inscribe por su cuenta: no hay inscripción programada ni
automática por el MCP, y el carril de escritura la rechaza aunque se la pidan
directo. Inscribir lo preparas con `micampus_enroll` y lo confirmas tú.

**Elegir qué te avisa**

| Herramienta | Qué hace | Escribe en |
| --- | --- | --- |
| `pva_alerts` | Escoge qué novedades de la PVA te llegan al teléfono | Los ajustes de mikampus |

#### El carril de acción

Se enciende con una bandera. Sin ella, el proceso ni siquiera importa el módulo
de acciones ni abre una conexión de escritura:

```bash
claude mcp add mikampus -- node /ruta/al/repo/src/mcp/stdio.js --allow-actions
```

**Proponer algo y confirmarlo desde el teléfono**

| Herramienta | Qué hace | Escribe en |
| --- | --- | --- |
| `propose_action` | Deja una propuesta esperando; nunca la ejecuta | Tu base local |
| `confirm_action` | Ejecuta la propuesta con tu código | MiCampus o la PVA |
| `cancel_action` | Descarta la propuesta | Tu base local |
| `list_pending_actions` | Lista las propuestas sin resolver | Nada |

Se puede proponer agregar al carrito, inscribir el carrito, dar de baja, guardar
o enviar una entrega y responder en un foro. Todas exigen el código, que es de un
solo uso, viaja por push fuera de la conversación y se cancela al tercer intento
errado. Sincronizar también se propone, pero no pide código porque solo lee. Si
no hay un dispositivo suscrito, el proceso lo dice al arrancar en vez de
descubrirlo cuando ya haya una baja esperando confirmación.

Ese push necesita las llaves VAPID (`MIKAMPUS_VAPID_PUBLIC` y
`MIKAMPUS_VAPID_PRIVATE`) en el entorno del servidor. `dotenv` las lee del `.env`
del directorio desde el que arranque el proceso, que no tiene por qué ser el
repo: si tu cliente no las hereda, pasáselas con `-e` al agregarlo. El carril de
lectura no las necesita para nada.

### Lo que le permites, área por área

Encima de los tokens y los carriles, tú decides qué puede hacer cada agente, por
área y por conexión: `laptop` es el cliente por stdio en esta máquina y
`connector` es el conector por HTTP. Cada herramienta pertenece a una sola área.
Una herramienta sin permiso sigue en la lista, pero su llamada vuelve con un
error que nombra el área y te dice dónde darla. Se revisa en **cada** llamada,
así que quitar un permiso rige desde la llamada siguiente.

| Área | Clave | Qué cubre | Vence |
| --- | --- | --- | --- |
| Horario y clases | `schedule` | Horario, lo que viene, el ciclo de fechas | No |
| Tareas y notas | `tasks_grades` | La PVA entera y tus notas oficiales | No |
| Correo y Teams | `mail_teams` | Todavía ninguna herramienta | No |
| Pénsum e inscripción | `curriculum_enrollment` | Pénsum, secciones, carrito, holds | No |
| Pagos | `payments` | Todavía ninguna herramienta | No |
| Borradores de correo | `mail_drafts` | Todavía ninguna herramienta | A los 7 días |
| Recordatorios | `calendar_reminders` | Qué avisos de la PVA te llegan al teléfono | A los 7 días |
| Tarjetas de Hoy | `panel_cards` | Todavía ninguna herramienta | A los 7 días |
| Escribir en la PVA | `pva_write` | Entregas, foros, mensajes, avisos leídos | A los 7 días |
| Escribir en MiCampus | `micampus_write` | Carrito, inscribir, dar de baja, vigía, carril de acción | A los 7 días |

Al actualizar, mikampus conserva lo que ya funcionaba: las áreas de lectura
quedan permitidas para las dos conexiones, menos Pagos. Ninguna de escritura
queda encendida, aunque la conexión tenga el token de escritura: la das tú. El
permiso nunca reemplaza el token, el preview ni el `confirmToken`; los suma.
Vencido, quitado, ausente o ilegible es un no.

Solo tú das y quitas permisos: en la app, en Ajustes, Agentes de IA, o con el
CLI, que es el camino en un equipo sin navegador. Ninguna herramienta del MCP ni
el token del agente llega a esas rutas.

```bash
mikampus permisos                                  # qué tiene cada conexión
mikampus permisos dar connector pva_write          # 7 días
mikampus permisos quitar connector pva_write       # desde la próxima llamada
```

El detalle, con la lista de herramientas de cada área, está en
[docs/permisos-de-agentes.md](docs/permisos-de-agentes.md).

## Garantías y límites operativos

| Tema | Lo que mikampus hace | Límite que no oculta |
| --- | --- | --- |
| Cuenta y datos | Corre single-user en tu hardware; no hay base central ni telemetría. | Usa solo tu propia cuenta; la licencia MIT no elimina riesgos de ToS o académicos. |
| Desktop local | El agente sigue al cerrar la pestaña y muestra gaps/estado. | No vigila si el equipo duerme, se apaga, se queda sin red o el agente se detiene. |
| Home Server | Puede continuar en un equipo tuyo encendido, con datos en su volumen. | Solo es continuo si ese hardware sigue encendido y conectado; no expongas el servicio a Internet. |
| Credenciales | Las contraseñas y el token de la PVA quedan en el llavero del sistema; sin llavero, en un archivo `.env` solo legible por ti. | El llavero no protege de otro programa que corre como tú. MFA, CAPTCHA o contraseña rechazada detienen el trabajo; un rechazo borra esa contraseña y cierra la sesión. No reintenta logins en bucle. |
| Red y updates | PUCMM es el destino de runtime; browser/updates son explícitos y verificables. | GitHub, npm y CDN de Playwright reciben datos normales de distribución (IP/plataforma), nunca datos académicos. |
| Salida | Puedes parar el agente, hacer/exportar copias y previsualizar el borrado. | Un backup en el mismo disco no salva de robo, incendio o fallo físico. |

Para recuperar datos, ejecutá `mikampus backup --to <otro-disco>` antes de
desinstalar. `mikampus uninstall` ofrece conservarlos; `mikampus erase-data`
primero muestra qué eliminará y exige confirmación. No hay soporte para
recuperar datos borrados ni copias enviadas automáticamente a la nube.

Para que la búsqueda tenga contra qué buscar, llená el catálogo desde el portal: `node scripts/sync-catalog.mjs ICC` (ver [De dónde sale el nombre de cada materia](#de-dónde-sale-el-nombre-de-cada-materia)). Tarda unos minutos por subject y solo hace falta una vez por término. `scripts/seed-catalog.mjs` siembra 4 materias **inventadas** y es solo para probar la UI sin portal — no lo corras contra la base real.

## Stack

- **Backend** — Node + Express, Playwright para el scraping, `node:sqlite` (built-in, sin compilación nativa) para el catálogo y los planes en app-data del usuario.
- **Frontend** — Vite + React + TypeScript + Tailwind v4, TanStack Query (stale-while-revalidate), React Router, MiniSearch. SPA en `web/`, build servido por el mismo Express.
- **Contratos** — Zod en `src/shared/schemas.ts`, importado tal cual por backend (TS nativo de Node) y frontend: todo output de scraper se valida en el borde.

## Verificación (gate de cada fase)

```bash
npm test                                         # parsers + DB + grid + ICS, sin tocar el portal
npm run typecheck                                 # contratos TypeScript de frontend/shared
npm run lint                                      # errores estáticos de JavaScript
npm run audit:public                              # secretos/PII conocidos en HEAD
npm run build && node scripts/check-budget.mjs   # bundle inicial < 250KB gz
node scripts/bench-search.mjs                    # keystroke → resultados < 16ms
npm run smoke                                    # 7 rutas × 390/768/1440px, ⌘K por teclado, PWA e impresión; falla si algo desborda
npm run smoke:lifecycle                          # agente real: primer uso sin terminal, origen ajeno rechazado, datos en app-data
npm run smoke:package                            # artifact compilado: SPA, SQLite en app-data, payload mínimo
```

`npm test` corre los parsers contra fixtures sanitizados y revisados (sin tokens
ni datos personales — ver `scripts/make-fixture.mjs` y
`fixtures/manifest.json`). Es la red de los selectores: PeopleSoft cambia IDs
entre parches y esto falla antes que un barrido en vivo. Los fixtures nuevos
deben ser fragmentos sintéticos mínimos; no subas una página completa. Para
preparar un fragmento desde recon local:

```bash
npm run recon:catalog                            # RECON_PREFIX=ICC3 acota la búsqueda
npm run recon:schedule
node scripts/make-fixture.mjs screenshots/recon-schedule-list.html  # revisar y reducir antes de commitear
```

## Cómo funciona por dentro

- `src/login.js` — login contra el signon real de PUCMM.
- `src/session.js` — la única sesión del operador, en fila (nunca dos acciones de Playwright en paralelo), con re-login solo si la credencial autorizada sigue vigente.
- `src/moodle/`: la PVA por sus Web Services oficiales, sin navegador. `client.js` (parámetros aplanados, excepciones que llegan con HTTP 200, reintentos ante 429 y 5xx, tope de dos llamadas en vuelo) y `session.js` (el token como credencial: se saca de la contraseña guardada, se renueva cuando el sitio dice que murió y se descarta al cerrar sesión). Encima, la lectura del aula hacia las tablas `pva_*`: identidad y catálogo de funciones, materias con sus secciones y módulos, tareas con su estado de entrega, libro de calificaciones, calendario de lo que vence, foros y campanita. El delta lo da el servidor (`core_course_get_updates_since`) y nada se borra en duro: lo que deja de venir se marca. Los materiales se bajan aparte, con presupuesto: `files.js` (descarga condicional por ETag, deduplicada por sha256, con tope por archivo y por disco) y `extract.js` (texto de PDF, Word, PowerPoint y páginas, con FTS5 encima). Lo que no deja texto se guarda igual y se dice por qué, en vez de fingir que se indexó. Encima, `alerts.js`: tarea nueva, tarea por vencer, nota publicada y anuncio del profesor, cada uno con el disparo que la plataforma permite y todos apagados hasta que los enciendas.
- `src/peoplesoft/cart.js` — lee el carrito y el estado (Open/Closed/Wait List) de cada materia.
- `src/peoplesoft/enroll.js` — corre el asistente de inscripción (Step 1→2→3) sobre todo el carrito y reporta éxito/error por materia.
- `src/peoplesoft/classSearch.js` — busca clases por término/carrera/código y las agrega al carrito, incluyendo los pasos intermedios que PeopleSoft pida (sección relacionada, preferencias de inscripción).
- `src/scheduler.js`: watcher periódico de cupos que solo avisa, con notificaciones de escritorio (`notify-send`). Al arrancar apaga, una vez y con un aviso, lo que una versión vieja dejó programado.
- `src/enrollments.js`: la inscripción manual del carrito, que solo llaman las rutas que el estudiante confirma y la write lane (`scripts/test-enroll-guard.mjs`).
- `src/peoplesoft/catalog.js` — lee/escribe el catálogo en SQLite y barre el class search de un término. `GET /api/catalog` lo sirve cacheado con ETag. El portal corta en 50 secciones por búsqueda y no pagina, así que el barrido trocea por prefijo de `catalog_nbr` y subdivide cuando un trozo excede.
- `src/peoplesoft/mySchedule.js` — horario inscrito. `GET /api/my-schedule` lo sirve desde SQLite (no dispara scraping); el refresh en vivo es `POST /api/my-schedule/sync`. Ojo: `/api/schedule` es otra cosa, el scheduler de inscripción.
- `src/db.js` — SQLite (`node:sqlite`): catálogo, secciones, snapshots de cupo, inscripciones, planes, notas, holds y `sync_log`.
- `src/server.js` — API REST, SSE de actividad en vivo, y sirve la SPA compilada (`public/dist`) con fallback de ruteo.
- `web/` — la SPA React (rutas, componentes transversales `CourseChip`/`SeatBadge`/`StalenessTag`/`LiveOpBanner`/`WeeklyGrid`, sistema de diseño).

### De dónde sale el nombre de cada materia

El catálogo son **dos pantallas del portal**, y ninguna alcanza sola:

- **Class Search** da secciones, horarios y cupos, pero no el título: su header
  viene como `ICC     ICC321 - ` con el título vacío.
- **Browse Course Catalog** (`SSS_BROWSE_CATLG`, la pestaña hermana en la misma
  carpeta) da lo contrario: la lista de subjects y el título de cada materia
  (`ICC223` → "Bases de Datos"), sin secciones. No tiene el límite de 50 porque
  lista materias, no secciones.

Las dos escriben en `courses` y se unen por el **código canónico** (`ICC-223`).
Que ese código salga idéntico de las dos es lo único que hace que el join
funcione, así que la regla vive en un solo lugar, `src/shared/courseCode.ts`, y
no dentro de cada parser. No es trivial, porque el catálogo real de PUCMM trae:

| Código    | Qué es                          | Trampa                                              |
|-----------|---------------------------------|-----------------------------------------------------|
| `ICC223`  | Bases de Datos                  | el caso normal: el subject va pegado al número      |
| `ICCE01`  | Electiva de ICC                 | el "número" lleva letras                            |
| `ITE326`  | Introducción Sistemas Digitales | aparece listado bajo ICC, pero es de ITE            |
| `1ITE326` | Lab. ITE-326                    | el dígito de delante es **otra materia**, no una variante |

De ahí que el subject se derive del código y nunca del grupo donde apareció, y
que el dígito de prefijo se conserve: quitarlo fusionaba el lab con su teoría.

La otra regla que sostiene esto: **un barrido de catálogo nunca puede pisar un
título real con un placeholder** (`scripts/test-catalog-db.mjs`). Si el título
todavía no llegó, el código hace de título y la materia igual es buscable.

Para llenar el catálogo:

```bash
node scripts/sync-catalog.mjs --subjects    # la lista de subjects (~3 min)
node scripts/sync-catalog.mjs ICC MAT       # títulos + secciones de un subject
```

## Riesgos a tener en cuenta

- **Materiales del aula**: la copia local de lo que el profesor subió a la PVA vive en `pva/` dentro de la carpeta de datos, nunca en la base ni en las copias de seguridad. Tiene tope por archivo y por disco (25 MB y 500 MB por defecto) y se borra con el resto de tus datos.
- **Credenciales**: se ingresan en la UI una vez. Son dos fuentes con el mismo usuario: MiCampus (PeopleSoft) y la PVA, cada una con su contraseña, más el token de Web Service que mikampus obtiene con la de la PVA. Los secretos van al llavero del sistema (Secret Service en Linux, Keychain en macOS, el almacén de credenciales en Windows); el usuario y el índice de qué está en el llavero quedan en `credenciales.env` dentro de la carpeta de datos (`~/.local/share/mikampus/` en Linux, permisos 0600). Donde no hay llavero, como un servidor sin escritorio, o con `MIKAMPUS_KEYCHAIN=off`, los secretos siguen en ese archivo en texto claro. Una instalación anterior no se mueve sola: `mikampus llavero mover` lo hace y `mikampus llavero estado` dice dónde vive cada uno. Cerrar sesión los borra de los dos lugares; si el llavero está bloqueado y no deja borrar, quedan anotados para borrarse después y mikampus ya no los usa. El llavero protege una copia del disco, no a otro programa que corre como tú. Nunca compartas ese archivo ni lo subas a un repo. Detalle en [`docs/local-security.md`](docs/local-security.md).
- **Política institucional**: varias universidades consideran estos bots una forma de saltarse el proceso de inscripción frente a otros estudiantes y han introducido límites de intentos de login o monitoreo tras detectarlos. Vale la pena revisar el reglamento de PUCMM antes de dejarlo corriendo en producción.
- **No sumar carga en el pico**: el intervalo de polling del watcher no debe bajar de los ~30-45s durante la ventana de alta demanda.
- **Selección de sección relacionada**: si una materia tiene varias secciones de práctico disponibles, `addClassToCart` elige la primera que encuentra — no hay todavía forma de elegir manualmente cuál.
