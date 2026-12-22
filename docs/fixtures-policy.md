# Política de fixtures y recon

Los fixtures existen para probar parsers sin consultar PUCMM. Deben ser DOM
mínimo y sintético, no una copia de una página de PeopleSoft.

No se versionan contraseñas, cookies, `ICSID`, `ICStateNum`, EMPLID o matrícula,
request IDs, nombres de estudiantes, capturas, diagnósticos ni HTML crudo. Cada
fixture se registra con propósito y revisión en `fixtures/manifest.json`; la
política limita su tamaño y `npm run audit:public` detecta regresiones comunes.

## Qué es dato personal en un fixture

Un volcado sanitizado de tokens todavía puede contar la vida académica de
quien lo capturó. Antes de versionar un HTML, reemplaza:

- Las notas, los términos cursados y los totales de índice (créditos, puntos,
  GPA) del historial, View My Grades y el advisement. Inventa notas nuevas y
  recalcula los totales que publica el portal para que el cálculo de
  `shared/gpa.ts` siga cuadrando; conserva los casos de borde que las pruebas
  fijan (S, R, EXO, F, un término solo en curso, uno que redondea distinto de
  truncar).
- Los años del historial y del horario. Los fixtures actuales van corridos +28
  (2051 a 2054): 28 años conservan el día de la semana y los bisiestos, así que
  fechas de sección, días de reunión y el ciclo en curso siguen cuadrando.
- Los nombres de docentes, en cualquier pantalla: `Docente Prueba N` para el
  nombre completo, `D. N` para el abreviado, con N en palabra (`Uno`,
  `Dieciséis` si la prueba necesita un acento) o en número. Vale igual para los
  datos escritos a mano en `scripts/`.
- Correos, matrículas, nombres y cualquier identificador de una persona.

Se conservan los IDs de PeopleSoft, las clases CSS, el orden de filas y los
textos de interfaz, porque eso es lo que leen los parsers. Los códigos y títulos
de materias son del catálogo público.

## Lo que verifica `npm run audit:public`

Las reglas están en `scripts/audit-public.mjs` y cada una tiene un caso que
pasa y uno que falla en `scripts/test-fixture-policy.mjs`. El scanner nunca
imprime el valor encontrado, solo el archivo y la regla.

| Regla | Dónde |
|---|---|
| Llaves privadas, tokens de GitHub y AWS, secretos en `.env*` | Todo el repo |
| Correos `@pucmm.edu.do` y `@ce.pucmm.edu.do` | Todo el repo |
| Valor de `PS_TOKEN`, `PS_LOGINLIST` o `MoodleSession` (cabecera o storageState, 16 caracteres o más) | Todo el repo |
| Docente que no sigue `Docente Prueba N` o `D. N`: campos `instructor` e `instr`, la columna `instructor` de un INSERT de secciones y los nodos `MTG_INSTR` y `SSR_INSTR_LONG` | `scripts/`, `fixtures/`, solo en HEAD |
| `ICSID` e `ICStateNum` sin `SCRUBBED_FOR_FIXTURE`, EMPLID y request IDs, nombre de estudiante | `fixtures/*.html` |
| `wstoken`, `userprivateaccesskey`, `privatetoken` | `fixtures/*.json` |
| Token hex de 32 caracteres | `fixtures/` |
| Matrícula: 8 dígitos que empiezan en 10 o 20. No cuenta una fecha y hora ICS (`20261201T130000`) ni una fecha AAAAMMDD válida | `fixtures/` |
| Cada cadena de `forbiddenMarkers` en `fixtures/manifest.json`, sin distinguir mayúsculas | `fixtures/` |

Una matrícula 20xxxxxx que también sea una fecha válida no se detecta: es el
precio de no marcar cada fecha de un calendario. `forbiddenMarkers` lleva solo
marcadores genéricos (cabeceras de cookie, claves de storageState); nunca pongas
ahí un dato real para bloquearlo, porque el manifiesto es público. La regla de
docentes tampoco ve un nombre suelto en un comentario, un documento o el autor de
un mensaje de foro: eso se revisa a mano.

`.gitignore` excluye bases locales (`*.db`, `*.sqlite*`), sesiones del
navegador (`storageState*.json`, `teams-state.json`), `credenciales.env`,
`.env.*` salvo `.env.example`, llaves (`*.pem`, `*.key`) y capturas de red
(`*.har`).

## Recon

Haz recon solo en tu entorno, sanitiza y reduce el resultado, añade el test que
justifica el fragmento y ejecuta los gates antes de abrir un PR. Un hallazgo real
en historia o HEAD exige revocar el secreto, evaluar su alcance y avisar por el
canal de seguridad; no publiques el valor encontrado.

Los fixtures se reemplazaron en HEAD; el historial anterior de Git conserva las
versiones originales, y reescribirlo fue descartado por el dueño del repo.
