# Conectar tu agente de IA (MCP)

mikampus expone tus datos por [Model Context Protocol](https://modelcontextprotocol.io)
(MCP), el estándar con el que un asistente usa herramientas de otro programa. Con
eso, Claude Code o cualquier cliente MCP contesta "¿qué entrego esta semana?" o
"resúmeme la lectura de Cálculo" leyendo tu base local.

El servidor es un proceso aparte. Habla por stdio (la entrada y salida estándar)
con el cliente que lo lanza: no abre un puerto y no necesita que mikampus esté
corriendo.

**De fábrica solo lee.** La conexión a SQLite se abre sin permiso de escritura,
cada consulta se valida contra una lista de tablas y columnas permitidas, y toda
respuesta pasa por una redacción final. Ni tus contraseñas, ni el token de la PVA,
ni tu matrícula salen por aquí. Lo que puede cambiar algo está apagado y se explica
en [Lo que puede escribir](#lo-que-puede-escribir).

## Instalar

El servidor lee la base que llenó **tu** mikampus. Primero instálalo en esa
máquina, entra con tu cuenta y deja que sincronice una vez. Sin base, el servidor
arranca y avisa que no la encuentra.

```bash
claude mcp add -s user mikampus -- node /ruta/al/repo/src/mcp/stdio.js
```

`-s user` lo deja disponible en todos tus proyectos. Para cualquier otro cliente:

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

Si instalaste el paquete en vez del código, el comando es `mikampus-mcp`, sin
rutas. Si tus datos no están en la carpeta por defecto, pasa `MIKAMPUS_DATA_DIR`
en el entorno del servidor.

`claude mcp list` tiene que mostrarlo conectado. El proceso escribe a stderr si
arrancó en solo lectura o con acciones.

## Cuando mikampus corre en otra máquina

Si mikampus vive en un equipo que siempre está encendido, tu cliente puede lanzar
el servidor allá por SSH y leer la base de allá, sin copiar datos ni abrir puertos:

```bash
claude mcp add -s user mikampus -- ssh -T <equipo> /ruta/al/node /ruta/al/repo/src/mcp/stdio.js
```

Tres detalles deciden si funciona a la primera:

- **La ruta absoluta de `node`.** Una sesión SSH no interactiva no carga tu shell,
  así que un gestor de versiones (mise, nvm, asdf) no está activo. Pruébala con
  `ssh <equipo> /ruta/al/node --version`.
- **`-T` y una salida limpia.** El protocolo viaja por stdout: un mensaje de
  bienvenida lo corrompe. `ssh <equipo> true | cat -A` no debe imprimir nada.
- **Una llave sin contraseña.** El cliente lanza el proceso solo; si SSH pregunta
  algo, la conexión no levanta.

Si ese equipo está apagado o fuera de alcance, el agente no contesta.

## Lo que puede leer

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

## Lo que puede escribir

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

### El carril de escritura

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

### El carril de acción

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
repo: si tu cliente no las hereda, pásaselas con `-e` al agregarlo. El carril de
lectura no las necesita para nada.

## Lo que le permites, área por área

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
mikampus permisos registro                         # qué hizo y qué se le negó
```

El detalle, con la lista de herramientas de cada área, está en
[docs/permisos-de-agentes.md](docs/permisos-de-agentes.md).
