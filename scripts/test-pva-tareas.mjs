// Tareas y estado de entrega contra fixtures, sin red.
//
// El corazón de esta prueba es la unión discriminada: con `notgraded` la clave
// `feedback` NO EXISTE, y leerla sin guardia revienta en 2 de las 3 respuestas
// del volcado. Lo demás son los centinelas de fecha, que son la diferencia
// entre "cierra hoy" y "se acepta tarde para siempre".
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-pva-tareas-'));
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');

const { db } = await import('../src/db.js');
const { saveIdentity } = await import('../src/moodle/identity.js');
const { saveCourses } = await import('../src/moodle/courses.js');
const {
  saveAssignments,
  saveSubmissionStatus,
  syncAssignments,
  syncSubmissions,
  assignmentsNeedingStatus,
  deriveSubmissionState,
  readAssignments,
} = await import('../src/moodle/assignments.js');
const { MoodleError } = await import('../src/moodle/client.js');

const fixture = async (name) => JSON.parse(await readFile(`fixtures/${name}`, 'utf8'));
const siteInfo = await fixture('pva-site-info.json');
const courses = await fixture('pva-courses.json');
const assignments = await fixture('pva-assignments.json');
const graded = await fixture('pva-submission-graded.json');
const notGraded = await fixture('pva-submission-notgraded.json');

const USER = 1;
const AHORA = 1_771_000_000_000; // ms, entre la apertura y la entrega del fixture

try {
  saveIdentity(USER, siteInfo);
  saveCourses(USER, courses);

  // ── El catálogo de tareas ──
  {
    const result = saveAssignments(USER, assignments, { now: AHORA });
    assert.equal(result.assignments, 2);
    assert.equal(result.inaccessible, 1, 'los warnings no son ruido: son módulos que no puedes ver');

    const row = db.prepare('SELECT * FROM pva_assignment WHERE assignment_id = 900001').get();
    assert.equal(row.cmid, 910001, 'el cmid es la clave de join con módulos, notas y calendario');
    assert.equal(row.duedate, 1772000000);
    // El 0 de Moodle no es 1970: entra como NULL, y el CHECK del esquema
    // impediría que se colara un 0.
    assert.equal(row.cutoffdate, null, 'cutoffdate 0 significa que se acepta tarde indefinidamente');
    assert.equal(row.gradingduedate, null, 'y gradingduedate 0 es un compromiso del profesor que no existe');
    assert.equal(row.allowsubmissionsfromdate, 1770000000);

    const segunda = db.prepare('SELECT duedate, cutoffdate, allowsubmissionsfromdate FROM pva_assignment WHERE assignment_id = 900006').get();
    assert.equal(segunda.cutoffdate, segunda.duedate, 'cutoff igual a la entrega es el extremo opuesto del 0: no acepta nada tarde');
    assert.equal(segunda.allowsubmissionsfromdate, null, 'y apertura 0 es "abierta desde siempre"');

    const configs = db.prepare('SELECT * FROM pva_assignment_config WHERE assignment_id = 900001').all();
    assert.ok(configs.length >= 1);
    assert.equal(typeof configs[0].value, 'string', 'value es SIEMPRE string, incluso los booleanos');
    const onlinetext = configs.find((config) => config.plugin === 'onlinetext');
    assert.equal(onlinetext, undefined, 'plugin ausente es "no disponible", no enabled=0');

    const warning = db.prepare('SELECT * FROM pva_assignment_inaccessible WHERE user_id = ?').get(USER);
    assert.equal(warning.cmid, 910099);
    assert.equal(warning.warningcode, '1', 'el código llega como string, no como número');
  }

  // ── Estado de entrega calificado: la clave feedback existe ──
  {
    const result = saveSubmissionStatus(USER, 900001, graded, { now: AHORA });
    assert.deepEqual(
      { saved: result.saved, status: result.status, graded: result.graded },
      { saved: true, status: 'submitted', graded: true }
    );
    const submission = db.prepare('SELECT * FROM pva_submission WHERE assignment_id = 900001').get();
    assert.equal(submission.attemptnumber, 0, 'attemptnumber es base 0: tratarlo como 1 desplaza toda la numeración');
    assert.equal(submission.grading_status, 'graded');
    assert.equal(submission.can_submit, 0, 'cansubmit fue false hasta en las editables: no sirve de condición');
    assert.equal(submission.extensionduedate, null, 'llega 0 o null y las dos son "sin prórroga"');

    const feedback = db.prepare('SELECT * FROM pva_submission_feedback WHERE assignment_id = 900001').get();
    assert.equal(feedback.grade_raw_text, '85.00000', 'el string original se conserva tal cual');
    assert.equal(feedback.grade_value, 85, 'y el número derivado sirve para calcular');
    assert.ok(feedback.grade_for_display.includes('&nbsp;'), 'gradefordisplay es HTML del servidor: solo para mostrar');
    assert.match(feedback.comment_html, /Buen trabajo/, 'el comentario vive en el lado feedback, no en la entrega');
  }

  // ── Sin calificar: la clave no está, y leerla sin guardia reventaría ──
  {
    assert.equal('feedback' in notGraded, false, 'el fixture conserva la unión discriminada tal como llega');
    const result = saveSubmissionStatus(USER, 900006, notGraded, { now: AHORA });
    assert.equal(result.graded, false);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM pva_submission_feedback WHERE assignment_id = 900006').get().n,
      0,
      'no se inventa una fila de nota vacía'
    );

    // Y si una nota se retira, la fila se va con ella.
    saveSubmissionStatus(USER, 900001, notGraded, { now: AHORA });
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM pva_submission_feedback WHERE assignment_id = 900001').get().n,
      0,
      'una nota retirada no queda colgada en la base'
    );
    saveSubmissionStatus(USER, 900001, graded, { now: AHORA });
  }

  // ── Un estado desconocido se planta en vez de guardar basura ──
  assert.throws(
    () => saveSubmissionStatus(USER, 900001, { lastattempt: { submission: { status: 'inventado', attemptnumber: 0 } } }),
    /Estado de entrega desconocido/,
    'el CHECK del esquema y el parser dicen lo mismo'
  );

  // ── La derivación: editar no es lo mismo que entregar ──
  {
    const assignment = db.prepare('SELECT * FROM pva_assignment WHERE assignment_id = 900001').get();
    const submission = db.prepare('SELECT * FROM pva_submission WHERE assignment_id = 900001').get();

    const estado = deriveSubmissionState({ assignment, submission, now: AHORA });
    assert.equal(estado.submitted, true);
    assert.equal(estado.graded, true);
    assert.equal(estado.acceptsLate, true, 'sin cutoff se acepta tarde indefinidamente');
    assert.equal(estado.closesAt, assignment.duedate, 'sin cutoff ni prórroga, la fecha efectiva es la de entrega');
    assert.equal(estado.needsConfirmation, false, 'con submissiondrafts 0 no hay paso de confirmación');
    assert.equal(estado.isLate, false, 'entregó antes de la fecha');

    // El otro extremo del mismo cero: cutoff igual a la entrega no acepta nada
    // tarde, y una vez pasado ya no se puede tocar.
    const cerrada = { ...assignment, cutoffdate: assignment.duedate };
    const despues = deriveSubmissionState({ assignment: cerrada, submission, now: (assignment.duedate + 3600) * 1000 });
    assert.equal(despues.acceptsLate, false);
    assert.equal(despues.closedForever, true);

    // Entregado después de la fecha: la comparación es contra timemodified.
    const tarde = { ...submission, timemodified: assignment.duedate + 60 };
    assert.equal(deriveSubmissionState({ assignment, submission: tarde, now: AHORA }).isLate, true);
    // Y una prórroga corre la fecha efectiva, así que deja de ser tarde.
    const conProrroga = { ...tarde, extensionduedate: assignment.duedate + 86400 };
    assert.equal(deriveSubmissionState({ assignment, submission: conProrroga, now: AHORA }).isLate, false);

    // Sin entrega y con la fecha pasada: vencida.
    const sinEntrega = deriveSubmissionState({ assignment, submission: null, now: (assignment.duedate + 60) * 1000 });
    assert.equal(sinEntrega.isOverdue, true);
    assert.equal(sinEntrega.canEdit, false, 'sin respuesta del servidor no se asume que se puede editar');
  }

  // ── A quién le toca una llamada de estado ──
  {
    // La tarea del fixture vence a las 1772000000: a 12 h de ese momento entra
    // en la ventana de 48 h, donde el TTL baja a 30 minutos.
    const cerca = (1772000000 - 12 * 3600) * 1000;
    db.prepare('UPDATE pva_submission SET fetched_at = ? WHERE assignment_id = 900001').run(Math.floor(cerca / 1000) - 40 * 60);
    assert.ok(assignmentsNeedingStatus(USER, { now: cerca }).includes(900001), 'a 12 h de vencer se refresca cada 30 min');

    db.prepare('UPDATE pva_submission SET fetched_at = ? WHERE assignment_id = 900001').run(Math.floor(cerca / 1000) - 10 * 60);
    assert.equal(
      assignmentsNeedingStatus(USER, { now: cerca }).includes(900001),
      false,
      'diez minutos después no se vuelve a preguntar por ella'
    );

    // Vencida, cerrada y calificada: no se vuelve a preguntar nunca.
    db.prepare('UPDATE pva_assignment SET cutoffdate = ? WHERE assignment_id = 900001').run(1772000000);
    db.prepare("UPDATE pva_submission SET fetched_at = 0, grading_status = 'graded' WHERE assignment_id = 900001").run();
    assert.equal(
      assignmentsNeedingStatus(USER, { now: (1772000000 + 86400) * 1000 }).includes(900001),
      false,
      'una tarea vencida, cerrada y calificada ya no cambia: no se vuelve a preguntar nunca'
    );
    db.prepare('UPDATE pva_assignment SET cutoffdate = NULL WHERE assignment_id = 900001').run();

    // Un cmid que Moodle ya declaró inaccesible no se vuelve a pedir, aunque la
    // tarea siga sin calificar y con el estado vencido: la respuesta va a ser
    // "No access rights in module context" siempre. Vale con course_id 0 (el
    // warning sin curso atribuible) y con el curso real.
    const cmid = db.prepare('SELECT cmid FROM pva_assignment WHERE assignment_id = 900006').get().cmid;
    db.prepare("UPDATE pva_submission SET fetched_at = 0, grading_status = 'notgraded' WHERE assignment_id = 900006").run();
    assert.ok(assignmentsNeedingStatus(USER, { now: AHORA }).includes(900006), 'sin warning, la tarea vencida entra');
    for (const courseId of [0, 800101]) {
      db.prepare(
        `INSERT INTO pva_assignment_inaccessible (user_id, course_id, cmid, warningcode, message, fetched_at)
         VALUES (?, ?, ?, '1', 'No access rights in module context', ?)`
      ).run(USER, courseId, cmid, Math.floor(AHORA / 1000));
      assert.equal(
        assignmentsNeedingStatus(USER, { now: AHORA }).includes(900006),
        false,
        `un cmid inaccesible (course_id ${courseId}) no se pide aunque esté notgraded`
      );
      db.prepare('DELETE FROM pva_assignment_inaccessible WHERE user_id = ? AND cmid = ?').run(USER, cmid);
    }
  }

  // ── El lote y sus fallos ──
  {
    const calls = [];
    const result = await syncAssignments(USER, {
      call: async (fn, args) => {
        calls.push([fn, args]);
        return assignments;
      },
      courseIds: [800101],
      now: AHORA,
    });
    assert.equal(result.assignments, 2);
    assert.deepEqual(calls[0][1], { courseids: [800101] }, 'un lote con todos los cursos, no una llamada por curso');

    const vacio = await syncAssignments(USER, { call: async () => assignments, courseIds: [], now: AHORA });
    assert.equal(vacio.assignments, 0, 'sin materias activas no se sale a la red');

    // Una tarea que revienta no puede tumbar el resto del lote.
    db.prepare("UPDATE pva_submission SET fetched_at = 0 WHERE assignment_id IN (900001, 900006)").run();
    const status = await syncSubmissions(USER, {
      call: async (fn, args) => {
        if (args.assignid === 900001) {
          throw new MoodleError('No access rights in module context', {
            kind: 'exception',
            errorcode: 'nopermission',
            wsfunction: fn,
          });
        }
        return notGraded;
      },
      now: AHORA,
    });
    assert.equal(status.failed, 1);
    assert.equal(status.saved, 1, 'la otra se guardó igual');
    assert.deepEqual(
      status.errors,
      [{ assignmentId: 900001, cmid: 910001, errorcode: 'nopermission', message: 'No access rights in module context' }],
      'el error de cada tarea se conserva con su id, cmid y errorcode'
    );
    const log = db
      .prepare("SELECT status, detail FROM sync_log WHERE kind = 'pvaSubmissions' ORDER BY id DESC LIMIT 1")
      .get();
    assert.equal(log.status, 'ok', 'con una guardada el lote no es un fallo');
    assert.equal(log.detail, '1 estado(s) al día, 1 con error: tarea 900001 (nopermission)', 'el sync_log dice cuál y por qué');

    // Un error de permiso marca la tarea como inaccesible para que no vuelva a
    // ocupar turno. Se borra para que el caso siguiente vea las dos tareas.
    const marcada = db
      .prepare('SELECT course_id AS courseId, warningcode FROM pva_assignment_inaccessible WHERE user_id = ? AND cmid = 910001')
      .get(USER);
    assert.deepEqual({ ...marcada }, { courseId: 800101, warningcode: 'nopermission' }, 'nopermission registra la tarea');
    db.prepare('DELETE FROM pva_assignment_inaccessible WHERE user_id = ? AND cmid = 910001').run(USER);

    // Todo el lote falla: el log queda en error y el detalle sigue diciendo por qué.
    db.prepare("UPDATE pva_submission SET fetched_at = 0 WHERE assignment_id IN (900001, 900006)").run();
    const todo = await syncSubmissions(USER, {
      call: async () => {
        throw new Error('se cayó todo');
      },
      now: AHORA,
    });
    assert.equal(todo.saved, 0);
    assert.equal(todo.failed, 2);
    assert.match(todo.detail, /^0 estado\(s\) al día, 2 con error: tarea \d+ \(se cayó todo\)/);
  }

  // ── Tareas de ciclos pasados sin acceso no le quitan el turno a las actuales ──
  //
  // El síntoma real: "0 estado(s) al día, 25 con error: tarea 527289
  // (requireloginerror), ...". Treinta tareas de un curso viejo (hidden = 1)
  // que ya vencieron llenaban el cupo de 25 por fecha en cada vuelta, y la
  // tarea del curso actual nunca refrescaba su estado.
  {
    const OTRO = 2;
    const ahora = Math.floor(AHORA / 1000);
    const curso = db.prepare(
      `INSERT INTO pva_course (course_id, user_id, shortname, fullname, hidden, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    curso.run(700001, OTRO, 'VIEJA-01', 'Materia de un ciclo pasado', 1, ahora, ahora);
    curso.run(700002, OTRO, 'ACTUAL-01', 'Materia del ciclo actual', 0, ahora, ahora);
    const tarea = (id, cmid, course, duedate) => ({ id, cmid, course, name: `Tarea ${id}`, duedate, intro: '', configs: [] });
    const viejas = Array.from({ length: 30 }, (_, i) => tarea(600001 + i, 610001 + i, 700001, ahora - 200 * 86400 + i * 3600));
    const actual = tarea(600100, 610100, 700002, ahora + 3 * 86400);
    saveAssignments(
      OTRO,
      { courses: [{ id: 700001, assignments: viejas }, { id: 700002, assignments: [actual] }] },
      { now: AHORA }
    );
    const viejaIds = new Set(viejas.map((v) => v.id));
    const registradas = () =>
      db
        .prepare("SELECT course_id AS courseId, cmid, warningcode FROM pva_assignment_inaccessible WHERE user_id = ?")
        .all(OTRO);

    // Un error de red o de token no dice nada del acceso al curso: no marca.
    for (const err of [
      new MoodleError('fetch failed', { kind: 'network', wsfunction: 'mod_assign_get_submission_status' }),
      new MoodleError('Invalid token', { kind: 'token', errorcode: 'invalidtoken' }),
    ]) {
      const fallo = await syncSubmissions(OTRO, {
        call: async () => {
          throw err;
        },
        now: AHORA,
      });
      assert.equal(fallo.saved, 0);
      assert.equal(fallo.failed, 25, `un ${err.kind} falla el lote entero`);
      assert.equal(registradas().length, 0, `un error de ${err.kind} no registra la tarea como inaccesible`);
    }

    const sinAcceso = async (fn, args) => {
      if (viejaIds.has(args.assignid)) {
        throw new MoodleError('Course or activity not accessible. (Not logged in)', {
          kind: 'wsexception',
          errorcode: 'requireloginerror',
          wsfunction: fn,
        });
      }
      return notGraded;
    };

    const vuelta = await syncSubmissions(OTRO, { call: sinAcceso, now: AHORA });
    assert.equal(vuelta.saved, 1, 'la tarea del curso actual entra en la primera vuelta');
    const estado = db.prepare('SELECT fetched_at AS fetchedAt FROM pva_submission WHERE assignment_id = 600100').get();
    assert.equal(estado?.fetchedAt, ahora, 'la tarea actual queda al día');
    assert.equal(vuelta.failed, 24, 'el resto del cupo lo prueban las viejas');
    assert.ok(
      registradas().every((row) => row.courseId === 700001 && row.warningcode === 'requireloginerror'),
      'se registran con su curso y el errorcode'
    );
    assert.equal(registradas().length, 24, 'cada vieja que falló sin acceso queda registrada');

    const segunda = await syncSubmissions(OTRO, { call: sinAcceso, now: AHORA });
    assert.equal(segunda.failed, 6, 'la segunda vuelta solo prueba las seis viejas que faltaban');
    assert.equal(registradas().length, 30, 'las 30 viejas quedan registradas');

    const pendientes = assignmentsNeedingStatus(OTRO, { now: AHORA + 7 * 3600 * 1000 });
    assert.deepEqual(pendientes, [600100], 'pasado el TTL solo vuelve la actual: las viejas no ocupan turno');
  }

  // ── El orden: cursos actuales y lo que vence pronto, primero ──
  {
    const OTRO = 3;
    const ahora = Math.floor(AHORA / 1000);
    const curso = db.prepare(
      `INSERT INTO pva_course (course_id, user_id, shortname, fullname, hidden, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    curso.run(710001, OTRO, 'VIEJA-02', 'Materia vieja', 1, ahora, ahora);
    curso.run(710002, OTRO, 'ACTUAL-02', 'Materia actual', 0, ahora, ahora);
    const tarea = (id, course, duedate) => ({ id, cmid: id + 10000, course, name: `Tarea ${id}`, duedate, intro: '', configs: [] });
    saveAssignments(
      OTRO,
      {
        courses: [
          { id: 710001, assignments: [tarea(620001, 710001, ahora - 300 * 86400), tarea(620002, 710001, ahora + 86400)] },
          {
            id: 710002,
            assignments: [
              tarea(620011, 710002, 0),
              tarea(620012, 710002, ahora - 30 * 86400),
              tarea(620013, 710002, ahora - 2 * 86400),
              tarea(620014, 710002, ahora + 10 * 86400),
              tarea(620015, 710002, ahora + 86400),
            ],
          },
        ],
      },
      { now: AHORA }
    );
    assert.deepEqual(
      assignmentsNeedingStatus(OTRO, { now: AHORA }),
      [620015, 620014, 620013, 620012, 620011, 620002, 620001],
      'actuales primero; dentro, lo que vence antes, luego lo vencido más reciente y al final sin fecha'
    );
  }

  // ── La lectura une tarea, entrega y nota ──
  {
    saveSubmissionStatus(USER, 900001, graded, { now: AHORA });
    const rows = readAssignments(USER, 800101);
    assert.equal(rows.length, 2, 'las dos tareas del curso, ordenadas por fecha');
    assert.deepEqual(
      { name: rows[0].name, status: rows[0].status, gradeText: rows[0].gradeText },
      { name: 'Tarea de prueba', status: 'submitted', gradeText: '85.00000' }
    );
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ tareas de la PVA: unión discriminada sin feedback, centinelas de fecha, editar distinto de entregar, TTL por urgencia');
