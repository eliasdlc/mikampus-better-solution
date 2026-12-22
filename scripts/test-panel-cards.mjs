// The board of Hoy: the date decides the order, each card says its state and
// source, and hiding a card never hides a payment notice. Pure.
import assert from 'node:assert/strict';
import { buildBoard, cardState } from '../src/shared/panel/cards.ts';

const at = (local) => Date.parse(`${local}:00-04:00`);
const NOW = at('2027-01-19T13:50');
const source = (status, key = 'holds') => ({ key, platform: 'micampus', status, lastSuccessAt: '2027-01-19T17:00:00.000Z' });
const card = (key, dueAt, extra = {}) => ({ key, source: source('ok'), dueAt, summary: {}, ...extra });

assert.equal(cardState(null), 'no_data', 'sin fuente no hay dato, y no se inventa');
assert.equal(cardState(source('ok')), 'ok');
assert.equal(cardState(source('never_synced')), 'first_time');
assert.equal(cardState(source('stale')), 'stale');
assert.equal(cardState(source('failing')), 'failed');
assert.equal(cardState(source('not_applicable')), 'no_data');

const board = buildBoard(
  [
    card('inscripcion', at('2027-04-26T00:00')),
    card('notas', null, { urgent: true }),
    card('tramites', at('2027-01-22T23:59')),
    card('dinero', at('2027-01-22T23:59'), { payment: true }),
  ],
  new Set(),
  NOW
);
assert.deepEqual(board.soon.map((c) => c.key), ['dinero', 'tramites', 'notas'], 'por fecha, el empate estable, lo urgente sin fecha después');
assert.deepEqual(board.later.map((c) => c.key), ['inscripcion'], 'lo lejano se pliega en Más adelante');
assert.equal(board.soon[0].daysLeft, 3);
assert.equal(board.later[0].daysLeft, 97);
assert.equal(board.soon[0].dueAt, '2027-01-22T23:59:00-04:00');
assert.equal(board.soon[0].source.readAt, '2027-01-19T17:00:00.000Z', 'cada tarjeta dice cuándo se leyó');

// Day 7 is still this week; day 8 is later. An overdue date is the most urgent.
const edges = buildBoard(
  [card('tramites', at('2027-01-26T23:59')), card('inscripcion', at('2027-01-27T00:00')), card('notas', at('2027-01-18T10:00'))],
  new Set(),
  NOW
);
assert.deepEqual(edges.soon.map((c) => c.key), ['notas', 'tramites']);
assert.equal(edges.soon[0].daysLeft, -1);
assert.deepEqual(edges.later.map((c) => c.key), ['inscripcion']);

// Hidden cards leave, a payment due this week stays.
const hidden = buildBoard(
  [card('dinero', at('2027-01-22T23:59'), { payment: true }), card('tramites', at('2027-01-22T23:59'))],
  new Set(['dinero', 'tramites']),
  NOW
);
assert.deepEqual(hidden.soon.map((c) => c.key), ['dinero'], 'ocultar Dinero nunca oculta un aviso de pago');
assert.deepEqual(hidden.hidden, ['dinero', 'tramites']);
const farPayment = buildBoard([card('dinero', at('2027-03-01T00:00'), { payment: true })], new Set(['dinero']), NOW);
assert.equal(farPayment.soon.length + farPayment.later.length, 0, 'un pago lejano sí se oculta con su tarjeta');

console.log('✓ panel: el Tablero lo ordena la fecha y ocultar nunca esconde un pago');
