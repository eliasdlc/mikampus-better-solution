// Gate para lo que puede publicarse. Deliberadamente nunca imprime el valor
// coincidente: un scanner no debe convertir un secreto en salida de CI.
//
// Las reglas viven en funciones puras exportadas (publicFindings,
// fixtureFindings) para que scripts/test-fixture-policy.mjs pruebe cada una con
// un caso que pasa y uno que falla, sin git de por medio.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ignored = new Set(['package-lock.json']);
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/,
  /AKIA[0-9A-Z]{16}/
];
const environmentSecret = /^(?:PUCMM_(?:USERNAME|PASSWORD)|MIKAMPUS_PORTAL_PASSWORD|MIKAMPUS_PVA_(?:PASSWORD|TOKEN)|PVA_(?:PASSWORD|TOKEN)|LITESTREAM_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY))[ \t]*=[ \t]*(?!$|#|<)\S+/m;

// Tres campos de la PVA son credenciales disfrazadas de dato: el token del
// servicio, la llave de acceso privada que abre el calendario y los archivos
// sin sesión, y el privatetoken del autologin. Serializar una respuesta de
// core_webservice_get_site_info a un fixture los filtra, y es el error más
// fácil de cometer de todo el dominio.
const pvaCredentialKeys = /"(?:wstoken|userprivateaccesskey|privatetoken)"\s*:/;

// Un correo institucional identifica a una persona aunque el resto del
// fixture sea sintético. Vale en todo el repo, no solo en fixtures.
const institutionalEmail = /[A-Za-z0-9._%+-]+@(?:ce\.)?pucmm\.edu\.do\b/i;

// El VALOR de una cookie de sesión de PeopleSoft o de la PVA. El nombre solo
// es legítimo (el código lo usa); lo que no se publica es el valor, sea como
// cabecera (PS_TOKEN=...) o como objeto de un storageState ({"name":
// "MoodleSession", "value": "..."}). Un valor real mide decenas de caracteres;
// 16 o más deja pasar los marcadores de prueba cortos como PS_TOKEN=xyz.
const cookieValue = [
  /\b(?:PS_TOKEN|PS_LOGINLIST|MoodleSession)\s*=\s*["']?[A-Za-z0-9%+/._~-]{16,}/,
  /["']name["']\s*:\s*["'](?:PS_TOKEN|PS_LOGINLIST|MoodleSession)["']\s*,\s*["']value["']\s*:\s*["'][^"']{16,}/
];

// Un token hex de 32 caracteres (sesskey, wstoken, hash de sesión) no tiene
// por qué estar en un fixture: los sintéticos usan valores legibles.
const hexToken = /(?<![0-9A-Fa-f])[0-9A-Fa-f]{32}(?![0-9A-Fa-f])/;

// Matrícula: 8 dígitos que empiezan en 10 o 20, sueltos. No es matrícula si
// sigue una T (fecha y hora ICS como 20261201T130000) ni si es una fecha
// AAAAMMDD válida (DTSTART;VALUE=DATE:20261201, un build de Moodle). Una
// matrícula 20xxxxxx que además sea fecha válida se escapa: es el precio de no
// marcar cada fecha de un calendario.
const studentIdCandidate = /(?<![0-9])(?:10|20)[0-9]{6}(?![0-9T])/g;

function isCalendarDate(value) {
  if (!value.startsWith('20')) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function hasStudentId(text) {
  for (const match of text.matchAll(studentIdCandidate)) {
    if (!isCalendarDate(match[0])) return true;
  }
  return false;
}

// Un docente nombrado en datos de prueba. La regla no lleva ninguna lista de
// nombres reales (este archivo es público): exige que el valor siga la
// convención sintética, `Docente Prueba N` o `D. N`, con N en número o en
// palabra. Solo mira las formas donde el valor es sin duda un docente; un
// nombre suelto en un comentario o en un foro no lo ve.
const instructorValues = [
  // { instructor: 'D. 1' }, { "instructor": "D. 1" } y el `instr` del seed.
  /\b(?:instructor|instr)["']?\s*:\s*(["'`])(.*?)\1/g,
  // assert.equal(fila.instructor, 'D. 1')
  /\.instructor\s*,\s*(["'`])(.*?)\1/g,
  // INSERT INTO sections: ..., component, instructor, meetings (JSON), ...
  /'(?:LEC|PRA|LAB)',\s*(')([^']*)',\s*'\[/g,
  // PeopleSoft: MTG_INSTR$0 y *_SSR_INSTR_LONG$0.
  /\bid=(["'])(?:MTG_INSTR|[A-Z0-9_]*SSR_INSTR_LONG)\$[^"']*\1[^>]*>([^<]*)/g
];
const numberWords =
  'Uno|Dos|Tres|Cuatro|Cinco|Seis|Siete|Ocho|Nueve|Diez|Once|Doce|Trece|Catorce|Quince|Dieciséis|Diecisiete|Dieciocho|Diecinueve|Veinte';
const syntheticInstructor = new RegExp(`^(?:Docente Prueba|D\\.) (?:\\d+|${numberWords})$`);
// Vacíos, marcadores del portal y plantillas (`${valor}` no es un literal).
const notAnInstructor = /^(?:|&nbsp;|TBA|Staff|.*\$\{.*)$/i;

function hasRealInstructor(text) {
  for (const pattern of instructorValues) {
    for (const match of text.matchAll(pattern)) {
      const value = match[2].trim();
      if (!notAnInstructor.test(value) && !syntheticInstructor.test(value)) return true;
    }
  }
  return false;
}

export function fixtureFindings(text) {
  const findings = [];
  for (const tag of text.match(/<input\b[^>]*>/gi) ?? []) {
    const name = /\b(?:id|name)\s*=\s*(["'])(ICSID|ICStateNum)\1/i.exec(tag)?.[2];
    if (!name) continue;
    const value = /\bvalue\s*=\s*(["'])(.*?)\1/i.exec(tag)?.[2];
    if (value !== 'SCRUBBED_FOR_FIXTURE') findings.push(`${name} no está sanitizado`);
  }
  for (const field of ['EMPLID', 'ENRL_REQUEST_ID']) {
    const values = [...text.matchAll(new RegExp(`${field}(?:=|:\\")([0-9]{6,})`, 'g'))].map((match) => match[1]);
    if (values.some((value) => !/^0+$/.test(value))) findings.push(`${field} contiene un identificador no sintético`);
  }
  const names = [...text.matchAll(/id=["']DERIVED_SSTSNAV_PERSON_NAME["'][^>]*>(?:<[^>]+>)*([^<]+)/gi)].map((match) => match[1].trim());
  if (names.some((name) => name && !/^(?:ESTUDIANTE|DE|LA|PRUEBA|&nbsp;|\s)+$/.test(name))) {
    findings.push('nombre de estudiante no está sanitizado');
  }
  return findings;
}

// Los marcadores prohibidos que declara fixtures/manifest.json. Se comparan
// sin distinguir mayúsculas; el hallazgo nombra el índice, no el marcador.
export function forbiddenMarkersFrom(manifestText) {
  if (!manifestText) return [];
  try {
    const markers = JSON.parse(manifestText).forbiddenMarkers ?? [];
    return markers.filter((marker) => typeof marker === 'string' && marker.trim().length >= 3);
  } catch {
    return [];
  }
}

// Todos los hallazgos de un archivo. `markers` es la lista del manifiesto.
// `instructors` se apaga al auditar la historia: los commits viejos conservan
// los nombres originales y reescribirlos fue descartado, así que marcarlos
// dejaría la auditoría de historia en rojo para siempre.
export function publicFindings(file, text, { markers = [], instructors = true } = {}) {
  const findings = [];
  if (ignored.has(file) || text == null || text.includes('\0')) return findings;
  if (secretPatterns.some((pattern) => pattern.test(text)) || (file.startsWith('.env') && environmentSecret.test(text))) {
    findings.push('posible secreto');
  }
  if (institutionalEmail.test(text)) findings.push('correo institucional de PUCMM');
  if (cookieValue.some((pattern) => pattern.test(text))) findings.push('valor de cookie de sesión (PS_TOKEN, PS_LOGINLIST o MoodleSession)');

  if (instructors && /^(?:scripts|fixtures)\//.test(file) && hasRealInstructor(text)) {
    findings.push('docente fuera de la convención sintética (usa `Docente Prueba N` o `D. N`)');
  }

  if (!file.startsWith('fixtures/') || file === 'fixtures/manifest.json') return findings;
  if (file.endsWith('.html')) findings.push(...fixtureFindings(text));
  if (file.endsWith('.json') && pvaCredentialKeys.test(text)) findings.push('el fixture trae una credencial de la PVA');
  if (hexToken.test(text)) findings.push('token hex de 32 caracteres en un fixture');
  if (hasStudentId(text)) findings.push('posible matrícula de 8 dígitos en un fixture');
  const lower = text.toLowerCase();
  markers.forEach((marker, index) => {
    if (lower.includes(marker.toLowerCase())) findings.push(`marcador prohibido #${index + 1} de fixtures/manifest.json`);
  });
  return findings;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
}

function textAt(revision, file) {
  try {
    return git(['show', `${revision}:${file}`]);
  } catch {
    return null;
  }
}

function filesAt(revision) {
  if (revision === 'HEAD') return git(['ls-files', '-z']).split('\0').filter(Boolean);
  return git(['ls-tree', '-r', '--name-only', revision]).split('\n').filter(Boolean);
}

function changedFilesAt(revision) {
  return git(['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', revision]).split('\n').filter(Boolean);
}

function auditRevision(revision, files = filesAt(revision)) {
  const markers = forbiddenMarkersFrom(textAt(revision, 'fixtures/manifest.json'));
  const findings = [];
  for (const file of files) {
    for (const detail of publicFindings(file, textAt(revision, file), { markers, instructors: revision === 'HEAD' })) {
      findings.push(`${revision}:${file}: ${detail}`);
    }
  }
  return findings;
}

function main() {
  const mode = process.argv.includes('--history') ? 'history' : 'head';
  const revisions = mode === 'history'
    ? git(['rev-list', '--branches', '--remotes']).split('\n').filter(Boolean)
    : ['HEAD'];
  // Para historia solo se leen los archivos añadidos o modificados por cada
  // commit. Así se cubre el instante en que un valor entró al historial sin
  // volver a leer el árbol entero por cada revisión.
  const findings = mode === 'history'
    ? revisions.flatMap((revision) => auditRevision(revision, changedFilesAt(revision)))
    : revisions.flatMap((revision) => auditRevision(revision));

  if (findings.length) {
    console.error(`Auditoría ${mode}: ${findings.length} hallazgo(s), sin exponer valores:`);
    for (const finding of findings) console.error(`- ${finding}`);
    process.exit(1);
  }

  console.log(`✓ Auditoría ${mode}: ${revisions.length} revisión(es) sin secretos o PII conocida`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
