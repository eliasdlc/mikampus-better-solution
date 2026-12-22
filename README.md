<p align="center">
  <img src="docs/images/icono.png" width="96" height="96" alt="">
</p>

<h1 align="center">mikampus</h1>

<p align="center">
  Tu semestre en un solo lugar, en tu propia computadora.<br/>
  Junta MiCampus y la PVA de la PUCMM en un panel claro, y se lo presta a tu agente de IA.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/portada-oscuro.webp">
    <img src="docs/images/portada-claro.webp" width="100%" alt="La pantalla Ahora de mikampus en la computadora y en el teléfono: la tarea que toca, cuánto falta para que venza y un botón para empezar">
  </picture>
</p>

<p align="center">
  <a href="#instalar">Instalar</a>,
  <a href="#qué-resuelve">qué resuelve</a>,
  <a href="#tu-agente-de-ia">tu agente de IA</a>,
  <a href="#privacidad-y-límites">privacidad y límites</a>,
  <a href="#documentación">documentación</a>
</p>

mikampus es gratis y de código abierto. Corre en tu equipo, con tu cuenta, y no le
manda tus datos a nadie. **No está afiliado a la PUCMM ni respaldado por ella.**

> Las capturas son de una estudiante inventada. En este repo no hay datos de nadie.

## Qué resuelve

Las plataformas de la universidad guardan todo, pero te toca a ti buscarlo. mikampus
abre con la respuesta.

| Pregunta | Dónde | Qué te da |
| --- | --- | --- |
| ¿Qué hago ya? | **Ahora** | Una sola cosa: la tarea que toca, cuánto falta y un botón para empezar |
| ¿Qué me queda hoy? | **Hoy** | Tus clases con su aula, lo que vence y las tarjetas que tú eliges |
| ¿Voy bien? | **Notas** | Lo que llevas en cada materia y cuánto necesitas en lo que falta |
| ¿Cuánto me falta? | **Carrera** | Tu avance oficial y qué materia abre a cuáles |
| ¿Cuándo me toca y qué tomo? | **Inscripción** | Materia por materia, la sección que cabe en tu horario y qué cambió desde ayer |
| ¿Qué movió la universidad? | **Cambios** | El aula, la fecha o la nota que cambió, con el antes y el después |

<table>
  <tr>
    <td width="50%"><img src="docs/images/hoy.webp" alt="Hoy: las clases del día, lo que vence y las tarjetas"></td>
    <td width="50%"><img src="docs/images/notas.webp" alt="Notas: lo que llevas en cada materia"></td>
  </tr>
  <tr>
    <td><b>Hoy.</b> El día completo en una página.</td>
    <td><b>Notas.</b> Lo ganado, lo perdido y lo que falta.</td>
  </tr>
  <tr>
    <td><img src="docs/images/carrera.webp" alt="Carrera: el avance del pénsum"></td>
    <td><img src="docs/images/inscripcion.webp" alt="Inscripción: las secciones que caben en tu horario"></td>
  </tr>
  <tr>
    <td><b>Carrera.</b> Qué te falta y qué abre cada materia.</td>
    <td><b>Inscripción.</b> Armas el plan antes de tu turno; cuando abre, ves qué cambia y confirmas.</td>
  </tr>
</table>

Está pensado para quien se pierde con diez pestañas abiertas: una acción principal por
pantalla, un resumen al día en vez de una notificación por cada cosa, y nada en rojo
salvo lo que no se puede deshacer.

## Instalar

Necesitas [Node 24 o superior](https://nodejs.org) y tu cuenta de la PUCMM. Hoy está
probado en **Linux x64**; [Windows y macOS todavía no](docs/platform-support.md).

```bash
git clone https://github.com/eliasdlc/mikampus-better-solution.git mikampus
cd mikampus
npm ci
npm run build
npm start
```

Abre `http://localhost:4173`. La app te guía: revisa tu equipo, descarga un navegador
aislado si no tienes Chrome, y al final te pide la cuenta.

Para que quede corriendo aunque cierres la terminal (Linux con systemd):

```bash
node bin/mikampus.mjs install-service
```

El resto de los comandos, las copias de seguridad y cómo quitarlo todo están en
[Usar mikampus en tu equipo](docs/uso.md).

## Tu agente de IA

mikampus trae un servidor [MCP](https://modelcontextprotocol.io), el estándar con el
que un asistente usa otras herramientas. Conéctalo a Claude Code con una línea:

```bash
claude mcp add -s user mikampus -- node "$PWD/src/mcp/stdio.js"
```

Y pregúntale lo que quieras saber:

- "¿Qué entrego esta semana y qué se me venció?"
- "¿Qué necesito en el final de Redes para llegar a B?"
- "¿En cuál presentación habla el profesor de la tercera forma normal?"
- "¿Qué secciones de Métodos caben con mi trabajo de 8 a 12?"

**De fábrica solo lee.** Tú decides qué puede ver cada agente, área por área, en
Ajustes, Agentes de IA. Escribir está apagado; si lo enciendes, el permiso vence a los
7 días y cada acción te muestra primero qué va a mandar. Ningún agente te inscribe por
su cuenta.

<p align="center">
  <img src="docs/images/agentes.webp" width="820" alt="Ajustes, Agentes de IA: qué puede leer y qué puede cambiar cada agente">
</p>

Las herramientas, una por una, y cómo conectarlo desde otra máquina están en
[Conectar tu agente de IA](docs/mcp.md).

## Privacidad y límites

- **Todo vive en tu equipo.** No hay servidor central, ni cuenta de mikampus, ni
  telemetría. El programa solo habla con la universidad.
- **Tus contraseñas van al llavero del sistema.** Si tu equipo no tiene uno, quedan en un
  archivo que solo tu usuario puede leer.
- **mikampus prepara, tú confirmas.** Nada se inscribe, se entrega ni se da de baja sin
  que lo apruebes en ese momento.
- **Solo trabaja mientras tu equipo está encendido** y con internet.

Antes de usarlo, ten claro el riesgo: entra a las plataformas de la universidad de forma
automática con tu cuenta. Eso puede ir contra sus términos de uso y traerte consecuencias
académicas. Lee el reglamento, usa solo tu propia cuenta y no compartas credenciales. La
licencia MIT no te cubre de eso.

El detalle de qué sale de tu equipo, qué se guarda y contra qué protege está en
[Seguridad, privacidad y red](docs/local-security.md).

## Documentación

| Quiero | Página |
| --- | --- |
| Usarlo todos los días | [Usar mikampus en tu equipo](docs/uso.md) |
| Conectar Claude u otro agente | [Conectar tu agente de IA](docs/mcp.md) |
| Dejarlo en un equipo siempre encendido | [Home Server](deploy/home-server/README.md) |
| Saber qué protege y qué no | [Seguridad, privacidad y red](docs/local-security.md) |
| Entender el código | [Cómo funciona por dentro](docs/arquitectura.md) |
| Cambiar los permisos del MCP | [Permisos de los agentes](docs/permisos-de-agentes.md) |
| Proponer un cambio | [Contribuir](CONTRIBUTING.md) |
| Ver qué cambió en cada versión | [Cambios](CHANGELOG.md) |
| Reportar una falla de seguridad | [Security policy](SECURITY.md) |

## Desarrollo

```bash
npm run dev                        # la web con recarga al guardar, en :5173
npm run panel:shots -- --serve     # el Panel con datos inventados, sin cuenta
npm test                           # las pruebas, sin tocar la universidad
npm run typecheck && npm run lint && npm run audit:public
```

Node y Express, Playwright para MiCampus, REST para la PVA, SQLite, y React con
TypeScript y Tailwind. [AGENTS.md](AGENTS.md) tiene las reglas del repo, para personas y
para agentes.

¿Estudias en otra universidad con PeopleSoft o Moodle?
[Esto es lo que habría que cambiar](docs/arquitectura.md#llevarlo-a-otra-universidad).

## Licencia

[MIT](LICENSE). Los paquetes de terceros están en
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

---

**In English:** mikampus is a free, local, single-user dashboard for students at PUCMM
(Dominican Republic). It reads the university's PeopleSoft and Moodle with your own
account, keeps everything on your machine, and exposes it to AI agents through a
read-only-by-default MCP server. It is not affiliated with the university.
