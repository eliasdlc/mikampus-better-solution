# Contrato local: seguridad, privacidad y red

## Estado y límites

mikampus es una herramienta local y single-user: tus datos, tu cuenta y tu
hardware. No se incluye ni se soporta un despliegue hosted o multiusuario.

Es local por una razón legal, no de gusto. Un servicio que inicia sesión como
otros estudiantes y guarda sus contraseñas y datos los expone a la Ley 53-07
(Crímenes de Alta Tecnología: acceder a una cuenta ajena por automatización) y a
la Ley 172-13 (Protección de Datos: custodiar datos de terceros). Corriendo cada
quien con su cuenta en su equipo, nadie custodia credenciales ni datos ajenos;
queda el riesgo de términos de uso, que asume cada usuario.

El proyecto no está afiliado, autorizado ni respaldado por PUCMM. Úsalo solo
con tu propia cuenta y bajo tu responsabilidad. La automatización puede violar
los términos de PUCMM o causar consecuencias académicas; la licencia MIT no
garantiza legalidad, seguridad ni impide que terceros rehosteen un fork. Esto
no es asesoría legal.

P2 (evaluar el nombre "mikampus") bloquea el primer paquete, instalador o
release público. No se publica ninguno mientras siga abierto.

## Contrato de egress, versión 2

En runtime local normal, PUCMM es el único destino externo requerido. No hay
telemetría, analytics ni update checks automáticos. El navegador Playwright
puede comunicarse con PUCMM únicamente para login, sincronización y acciones
solicitadas o consentidas por el operador.

| Destino | Predeterminado | Datos permitidos |
| --- | --- | --- |
| PUCMM | Activado cuando el operador inicia una operación | Credenciales y tráfico académico estrictamente necesarios |
| CDN de Playwright | Solo durante instalación/actualización explícita del browser | Versión, plataforma e IP de descarga; nunca credenciales PUCMM |
| GitHub Releases, npm | Solo con `mikampus update` o el botón de Ajustes; nunca en automático | Versión, plataforma e IP de descarga; nunca datos académicos |
| Webhook, push, ntfy u otros adaptadores | Desactivado; se agregan apagados | Solo payload mínimo declarado y con opt-in explícito |

Cualquier destino adicional requiere actualizar este contrato, una prueba de
egress y una decisión explícita del usuario.

### Cómo lo hace cumplir el runtime

- **Update-check.** La política vive en la base (`update.policy`) y solo admite
  `manual` u `off`; no existe el modo automático. Con `off` no se emite un solo
  request. Toda descarga exige el SHA-256 publicado y se descarta si no coincide.
- **Adaptadores de notificación.** Se registran apagados y muestran destino,
  dependencia externa y payload literal antes de encenderse. El payload es
  título, texto corto, urgencia y un enlace a `127.0.0.1`; nunca credenciales,
  notas ni identificadores del portal. Un adaptador apagado no genera tráfico
  (`scripts/test-notifications.mjs` lo verifica).
- **Backups.** Se escriben solo en la carpeta de datos o en la ruta que el
  usuario elija a mano. No hay respaldo a la nube, ni silencioso ni opcional.

## Datos en disco: dónde vive cada cosa

Todo lo persistente cuelga de app-data (`MIKAMPUS_DATA_DIR`, o el volumen del
Home Server): base SQLite, vault, copias, runtime, browser y diagnósticos.
Nada se escribe en el CWD del proceso ni junto al ejecutable.

- **Esquema versionado.** `PRAGMA user_version` es la verdad; cada migración es
  numerada y transaccional. Antes de la primera migración pendiente sobre una
  base con datos se guarda una copia `pre-upgrade-vN-*.sqlite`. Si una migración
  falla, se revierte entera y el error indica qué archivo restaurar. Cada
  migración declara desde qué versión de esquema puede seguir leyéndola una
  versión anterior de la app; una base más nueva que no lo declare detiene el
  arranque en vez de escribirse a ciegas.
- **Copias.** Se decide contra la última copia exitosa, no solo por reloj: un
  equipo apagado a la hora programada hace la copia atrasada al volver. Se crean
  con `VACUUM INTO`, se verifican (integridad, esquema y contenido) y recién ahí
  cuentan como exitosas. **Una copia en el mismo disco no es disaster recovery:**
  no cubre robo, incendio ni un disco muerto. Exportar a otro medio es manual.
- **Diagnósticos.** Viven en `app-data/diagnostics` con permisos `0600`, se
  redactan al escribirse (tokens de estado de PeopleSoft, EMPLID, matrícula,
  cookies y contraseñas) y tienen retención propia. Las capturas no se pueden
  redactar: su contención es la carpeta, y solo salen de ahí con una exportación
  explícita que además avisa cuáles son capturas del portal. `MIKAMPUS_DIAGNOSTICS=off`
  las desactiva del todo.
- **Salida.** El preview de borrado enumera cada ruta y cada secreto antes de
  eliminar nada. Desde la UI se borran datos, todos los secretos (del archivo y
  del llavero), copias y diagnósticos; `mikampus erase-data --yes`, que detiene
  el agente primero, elimina además el archivo de base, el archivo de
  credenciales, el runtime y el browser descargado. `--keep-backups` conserva
  únicamente las copias; el secreto nunca se conserva.

## Threat model

| Amenaza | Límite y mitigación requerida |
| --- | --- |
| Proceso local malicioso | Puede leer datos accesibles al usuario, y pedirle los secretos al llavero igual que mikampus. El llavero protege los secretos en reposo (disco, copias del home) y los permisos reducen exposición; ninguno protege un host comprometido. |
| Página web contra localhost | Cookie HttpOnly/SameSite=Strict, CSRF y validación estricta de Origin/Host; las mutaciones sin Origin válido se rechazan. El token emitido por launcher se incorpora con el runtime durable. |
| Otro equipo de la LAN | El core de esta fase se limita a loopback. Home Server se accede por túnel SSH; una futura exposición LAN requerirá HTTPS, pairing, sesiones y CSRF mediante reverse proxy explícito. Nunca port forwarding directo. |

| Robo de backups | Backups se cifran/protegen como datos académicos; una copia en el mismo disco no cubre robo o daño físico. |
| Dependencia comprometida | Lockfile, revisión de licencias/notices, CI con scan y fijación por integridad antes de releases. |
| Home Server expuesto por error | Bind loopback por defecto, health local, documentación de túnel SSH y ninguna guía para exponerlo a Internet. |

## Credenciales y trabajo desatendido

### Dónde viven

Hay cinco secretos: la contraseña del portal, la contraseña de la PVA, el token
de la PVA, la llave de acceso de la PVA y la huella de la contraseña que la PVA
ya rechazó (un sha256 sin sal de usuario y contraseña, que se puede atacar por
diccionario, así que se trata como secreto). Todos pasan por
`src/credentialStore.js`, que es el único que sabe dónde está cada uno.

- **En el llavero del sistema**, donde lo hay: `secret-tool` (Secret Service,
  el de GNOME Keyring o KWallet) en Linux, `security` (Keychain) en macOS y el
  PasswordVault de Windows por PowerShell. mikampus usa la herramienta que el
  sistema ya trae, sin dependencias nuevas (`src/keychain.js`). Un login nuevo
  escribe ahí cada secreto, lo vuelve a leer, lo compara y solo entonces lo
  vacía del archivo.
- **En `credenciales.env`**, dentro de la carpeta de datos, con permisos 0600.
  Ahí está siempre el usuario, que no es secreto, y la línea
  `MIKAMPUS_LLAVERO`, el índice de qué secretos están en el llavero. Donde no
  hay llavero, los secretos también viven ahí, en claro, como antes.

El secreto nunca viaja en argv, en una variable de entorno ni en un log: entra
a la herramienta por stdin y vuelve por stdout. Cada llamada tiene un timeout de
5 s. Un llavero bloqueado, ausente o que no responde es un estado con nombre
(`locked`, `unavailable`, `timeout`, `unsupported`, `off`), nunca un cuelgue.

**Una instalación que ya existía no se mueve sola.** Sus secretos siguen en el
archivo, y se leen de ahí, hasta que la persona corre `mikampus llavero mover`:
escribe cada uno en el llavero, lo lee de vuelta, compara, y solo si todos salen
bien los vacía del archivo en una sola escritura. Ante cualquier falla los
secretos del archivo quedan como estaban y lo que alcanzó a escribirse en el
llavero se borra; si el llavero tampoco deja borrar eso, se anota en
`MIKAMPUS_LLAVERO_POR_BORRAR` (la única línea que cambia) y se reintenta.
`mikampus llavero estado` dice dónde vive cada uno y comprueba que los del
llavero de verdad estén, sin enseñar ninguno. `mikampus status` y la pantalla de
Ajustes (`credentialStore` en el estado) dicen qué almacén está en uso.

**Sin llavero, el archivo.** En un servidor sin sesión de escritorio (un Linux
headless con systemd, como el Home Server) no hay servicio de llavero, y todo
sigue en el archivo 0600. `MIKAMPUS_KEYCHAIN=off` fuerza el archivo en
cualquier equipo; con eso mikampus no lanza ninguna herramienta de llavero.

**Si el llavero falla al guardar, el secreto va al archivo.** Perder una
credencial es peor que guardarla en claro: un login con el llavero bloqueado
funciona igual, deja la contraseña en el archivo y Ajustes lo dice.

### Lectura, caché y ediciones a mano

Por llave: si el archivo tiene un valor, manda el archivo. Si está vacío y el
índice dice que está en el llavero, se lee del llavero. Si no, no hay. Escribir
una contraseña a mano en el archivo sigue aplicando en la próxima operación,
sin reiniciar.

Lo que cambia con el llavero: leerlo lanza un proceso. El middleware de la web
ya no lee la contraseña en cada request (le basta saber que está guardada), pero
un re-login o una sincronización sí la leen. Por eso un valor leído del llavero se guarda
en la memoria del proceso hasta que el archivo cambie (toda escritura o borrado
de cualquier proceso de mikampus, sea el agente, la CLI o el MCP, reescribe el
archivo y cambia su inode) o pasen 60 s, que es el techo para un cambio hecho
por fuera, en la app de llaveros del sistema. Tras una falla del llavero no se
vuelve a intentar durante 30 s, para que un llavero bloqueado no cueste 5 s por
request. Medido en este repo: lanzar un proceso nativo cuesta unos 2,5 ms, y una
lectura contra el `secret-tool` falso de los tests (escrito en Node) unos 35 a
55 ms; el costo contra un llavero real no está medido. Lo que está en el archivo
no lanza ningún proceso.

Un llavero bloqueado NO es "no hay credencial". Saber si hay credencial (el
middleware de la web, el watcher, la vinculación de la
PVA) se decide por el archivo y su índice, sin leer el llavero: nadie queda
fuera de la sesión, nada se cancela ni se pausa por credencial. Leer el secreto
de verdad (un re-login, sacar un token) con el llavero bloqueado lanza
`KeychainUnreadableError`, que le pide al estudiante desbloquear el llavero y
nunca borra la credencial ni cuenta como contraseña rechazada. La sincronización
desatendida (`deploy/aula-a-kino`) falla esa corrida con ese mensaje y la
siguiente vuelve a intentar. Si la marca de "la PVA rechazó esta contraseña" no
se puede leer, no se intenta vincular la PVA con la contraseña del portal: no se
gasta un intento a ciegas.

### Borrar

Cerrar sesión, un rechazo de contraseña y "borrar todo" vacían sus secretos en
el archivo y piden al llavero borrar cada una de sus llaves, estén o no en el
índice. El orden importa: primero se saca del índice en el archivo, en una
escritura atómica, y después se borra del llavero. Si el llavero no deja borrar
(bloqueado), la llave queda anotada en `MIKAMPUS_LLAVERO_POR_BORRAR` y se
reintenta en el próximo borrado o con `mikampus llavero mover`, pero ya no se
lee nunca: una contraseña rechazada no puede volver cuando el llavero se
desbloquea y gastar un intento contra una cuenta que se bloquea. Lo mismo pasa
con una copia que se escribió en el llavero pero no se pudo verificar. Donde no
hay servicio de llavero en la sesión no hay nada que anotar. "Borrar todo" (la
web y `mikampus erase-data --yes`) borra lo demás igual, pero responde con un
error que nombra los secretos que quedaron en vez de decir que terminó, y
conserva el archivo, porque es el único registro de qué quedó allá. Las entradas del llavero
llevan un hash de la ruta del archivo, así que un data dir de prueba nunca pisa
las del de verdad.

### Varios procesos a la vez

El agente, la CLI, el timer de `aula-a-kino` y el MCP pueden escribir el
archivo al mismo tiempo (un token nuevo de la PVA mientras otro proceso guarda
la llave de acceso, o un login en ese momento). Cada cambio del archivo toma un
lock entre procesos (`credenciales.env.lock`, creado con O_EXCL, que funciona
igual en Linux, macOS y Windows), vuelve a leer el archivo y aplica solo su
propio cambio, así que ninguna escritura borra del índice lo que agregó otra.
El lock se tiene solo mientras se lee y se escribe el archivo, nunca durante una
llamada al llavero. Un lock de un proceso muerto se detecta por su pid, y uno de
un proceso colgado vence a los 10 s: ninguno bloquea un login más que eso. Las
lecturas no toman el lock.

Lo que el lock garantiza es que ningún secreto queda en el llavero sin que el
índice lo nombre o lo anote para borrar. Lo que no garantiza es el orden: si un
proceso cierra sesión justo mientras otro guarda un token, puede ganar
cualquiera de los dos, y en el peor caso el token recién escrito se pierde y se
saca uno nuevo en la próxima sincronización. Un proceso que muere entre guardar
en el llavero y anotarlo en el índice sí puede dejar una entrada huérfana; se
borra con "borrar todo" o a mano (abajo).

### Mover o copiar la carpeta de datos

Las entradas del llavero llevan un hash de la ruta real de la carpeta de datos
(un enlace simbólico a la misma carpeta da la misma ruta). A propósito, no
siguen a una carpeta movida o copiada: si lo hicieran, cerrar sesión en una
copia borraría la contraseña del original. Mover la carpeta de datos es volver a
iniciar sesión en mikampus, y las entradas viejas quedan en el llavero. Para
quitarlas a mano, busca "mikampus" en la app de llaveros del sistema y borra las
que ya no uses: Contraseñas y claves (Seahorse) o KWallet en Linux, Acceso a
Llaveros en macOS, el Administrador de credenciales (Credenciales web) en
Windows. Desde una terminal en Linux, `secret-tool clear service mikampus`
borra todas las de mikampus de una vez, incluidas las de la carpeta actual.

### Qué dice el estado cuando el llavero falla

`mikampus status`, `mikampus llavero estado` y Ajustes dicen el estado del
llavero y una razón de una lista cerrada (`REASONS` en `src/keychain.js`:
bloqueado, sin servicio, sin respuesta y así). Lo que la herramienta escribe en
su salida de error solo se usa para clasificar la falla y se descarta, porque
una herramienta podría repetir ahí lo que recibió, o sea el secreto.

### Lo que el llavero no protege

El llavero protege los secretos en reposo: una copia del disco, un backup del
home o un archivo compartido por error ya no llevan la contraseña. No protege
contra otro programa que corre como el mismo usuario con la sesión abierta: ese
programa puede pedirle el secreto al llavero igual que mikampus (en Linux el
Secret Service no distingue qué programa pregunta), o leer la memoria del
agente. Tampoco cubre la sesión de Teams, que es un archivo de cookies del
navegador (`storageState`, 0600) dentro de la carpeta de datos y no pasa por el
llavero.

Sin probar en un equipo real todavía: el backend de macOS y el de Windows. Los
tests corren contra un `secret-tool` y un `security` falsos; el de Windows no
tiene test.

### Sesión y trabajo desatendido

Entrar es siempre el formulario, que emite la cookie de mikampus; esa cookie
vale solo mientras haya credencial guardada. El watcher usa esa misma
credencial y se detiene si desaparece. Nada se inscribe solo: no hay
inscripción programada ni automática. Un rechazo de password borra
esa contraseña y cierra la sesión; MFA, CAPTCHA o portal caído detienen la
automatización sin tocarla. No se realizan reintentos de login en bucle.

Los materiales que la app baja de la PVA (PDF, presentaciones, páginas) viven en
`pva/` dentro de la carpeta de datos, con permisos 0600 y fuera de la base, así
que no engordan las copias de seguridad. Se descargan por `tokenpluginfile.php`,
que autentica con una llave en la ruta en vez de poner el token en la query, y
un enlace externo de un módulo nunca recibe credencial alguna: va a otro host.
Cambiar de cuenta o borrar los datos elimina la carpeta entera junto con su
índice de texto.

La PVA (el Moodle de PUCMM) es la segunda fuente y vive en el mismo almacén:
el usuario es el mismo del portal, la contraseña es distinta, y junto a ella se
guardan el token de Web Service que mikampus obtiene con esa contraseña y la
llave privada de acceso que el sitio devuelve con él, que abre el calendario y
los archivos sin sesión y por eso se trata igual que el token. El token
no está en `mikampus.db` y por lo tanto tampoco en las copias de seguridad, que
copian la base y nada más; viaja siempre en el cuerpo del POST, nunca en una URL
ni en un log, y cerrar sesión o cambiar de cuenta lo descarta. Esa disciplina es
más estricta que la de una cookie por una razón concreta: un token de Moodle no
caduca solo, vale hasta que alguien lo revoque. Las dos fuentes son
independientes: un rechazo de contraseña en una vacía solo la suya y deja viva
la otra.

Donde no hay llavero, el costo es explícito: la contraseña está en claro en
disco. Lo que la protege es el permiso del archivo y que nunca entra en copias
de seguridad, diagnósticos ni fixtures.

El cifrado protege copias y archivos extraviados; no protege un host local ya
comprometido, donde un proceso malicioso podría usar un secreto mientras el
agente tiene acceso.

## Fixtures y auditoría pública

Los fixtures existen para probar parsers sin tocar el portal. Deben ser DOM
mínimo y sintético; se permite un fragmento sanitizado solo cuando conservar su
estructura es necesario para cubrir un selector. Nunca se versionan credenciales,
cookies, `ICSID`, `ICStateNum`, matrícula/EMPLID real, request IDs, nombres de
estudiante, capturas, diagnósticos ni HTML crudo. El inventario
[`fixtures/manifest.json`](../fixtures/manifest.json) registra el propósito de
cada excepción heredada; `test-fixture-policy.mjs` rechaza entradas sin revisión,
obsoletas o mayores de 300 KiB. No se admiten páginas completas nuevas.

`npm run audit:public` inspecciona los archivos versionados de `HEAD` y falla
ante patrones de secretos o PII conocida en fixtures. `npm run audit:history`
aplica el mismo detector a cada commit alcanzable desde ramas locales y remotas,
sin imprimir valores coincidentes. Es un detector de regresiones, no una prueba
matemática de ausencia de secretos: cualquier hallazgo real exige revocación y
evaluación separada de reescritura de historia.
