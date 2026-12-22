# Usar mikampus en tu equipo

## La primera vez

1. Abre `http://localhost:4173`.
2. Elige cómo va a correr: en tu computadora, o en un equipo tuyo que siempre está
   encendido (Home Server).
3. mikampus revisa lo que necesita. Si no tienes Chrome ni Chromium, descarga un
   navegador aislado, con barra de progreso.
4. Entra con tu cuenta. La contraseña se pide al final, cuando ya puede
   comprobarla.

La primera lectura tarda unos minutos. Mientras tanto las pantallas dicen qué
falta por leer.

## Dejarlo corriendo

`npm start` y `npx mikampus` corren en primer plano: si cierras la terminal, se
detienen. Para que arranque con tu sesión (Linux con systemd):

```bash
mikampus install-service
```

mikampus solo trabaja mientras el equipo está encendido, despierto y con
internet. Si estuvo apagado, al volver lo registra como un intervalo sin
vigilar en vez de fingir que miró.

## Comandos

Desde el código, `mikampus` es `node bin/mikampus.mjs`.

| Comando | Qué hace |
| --- | --- |
| `mikampus status` | Si está corriendo, qué fuentes están atrasadas y cuándo fue la última copia |
| `mikampus doctor` | Revisa Node, el navegador y las carpetas |
| `mikampus open` | Abre la app en tu navegador |
| `mikampus permisos` | Qué puede hacer cada agente de IA; `dar` y `quitar` lo cambian, `registro` muestra lo que hizo |
| `mikampus llavero estado` | Dónde vive cada contraseña; `mover` las pasa al llavero del sistema |
| `mikampus backup` | Una copia verificada; `--to <carpeta>` la exporta a otro disco |
| `mikampus restore <archivo>` | Vuelve a una copia, después de comprobarla |
| `mikampus diagnostics` | Lista las capturas de fallas; `--export <carpeta>` las saca |
| `mikampus update` | Busca una versión nueva; solo cuando tú lo pides |
| `mikampus erase-data` | Muestra qué borraría; `--yes` lo borra |
| `mikampus uninstall` | Quita el servicio y te pregunta por tus datos |

## Tus datos

Todo vive en una carpeta tuya, nunca en la carpeta del programa:

| Sistema | Carpeta |
| --- | --- |
| Linux | `~/.local/share/mikampus` |
| macOS | `~/Library/Application Support/mikampus` |
| Windows | `%APPDATA%\mikampus` |

`MIKAMPUS_DATA_DIR` la cambia.

- **Copias.** Una al día, a las 3:30 a. m. o al encender si estaba apagado. Cada
  copia se verifica antes de contar. Una copia en el mismo disco no te protege de
  un robo ni de un disco muerto: expórtala con `--to`.
- **Actualizaciones de la base.** Antes de cambiar el esquema se guarda una copia
  `pre-upgrade`. Si algo falla, se revierte entero y te dice qué restaurar.
- **Materiales de la PVA.** Lo que sube el profesor se guarda en `pva/`, con un
  máximo de 25 MB por archivo y 500 MB en total. No entra en las copias.

## Contraseñas

Van al llavero del sistema: Secret Service en Linux, Keychain en macOS y el
almacén de credenciales en Windows. Si no hay llavero, o con
`MIKAMPUS_KEYCHAIN=off`, quedan en `credenciales.env` dentro de tu carpeta de
datos, legible solo por ti.

Una instalación anterior no se mueve sola: `mikampus llavero mover` lo hace.
Cerrar sesión las borra de los dos lugares. El llavero protege una copia de tu
disco, no de otro programa que corre como tú.

Si el portal rechaza la contraseña, o pide un segundo factor o un CAPTCHA,
mikampus se detiene y te avisa. No insiste.

## Avisos

mikampus junta lo nuevo en un resumen al día, a las 7:00 a. m. Aparte solo te
llegan los avisos que no pueden esperar, y eliges cuáles en Ajustes, Avisos. En
la computadora son notificaciones del sistema y llegan con el navegador cerrado.

## Actualizar y volver atrás

mikampus nunca busca versiones por su cuenta. `mikampus update` detiene el
servicio, hace una copia y comprueba el SHA-256 de lo que descarga.

Si el portal cambió y una versión puede equivocarse al escribir, arranca con
`MIKAMPUS_SCRAPER_MUTATIONS=blocked`: la lectura sigue y la inscripción, la baja
y el carrito quedan detenidos.
