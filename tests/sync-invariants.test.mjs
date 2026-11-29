import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicPhotoPath,
  classifyExitSnapshot,
  createExitOperation,
  sameInstant,
  reconcileHistoryOperation, completedHoursMs, saoPauloMonth, entryPlantaoStart,
} from '../src/app/core/sync-invariants.ts';

const expected = {
  remoteAttendanceId: '11',
  userId: 'user-1',
  plantaoId: 'plantao-1',
  occurredAt: '2026-11-18T11:16:03.794Z',
  photoPath: 'user-1/plantao-1/operation-1.jpg',
  reason: 'Teste final de registro de ponto',
};

const snapshot = (overrides = {}) => ({
  id: 11,
  usuario_id: expected.userId,
  plantao_id: expected.plantaoId,
  data_hora_saida: '2026-11-18T11:16:03.794+00:00',
  foto_saida: expected.photoPath,
  justificativa: expected.reason,
  ...overrides,
});

test('enqueue helper creates and persists the deterministic photo path in the operation', () => {
  const path = buildDeterministicPhotoPath(expected.userId, expected.plantaoId, 'captura.JPG', 'operation-1');
  assert.equal(path, expected.photoPath);
  const blob = new Blob(['jpeg'], { type: 'image/jpeg' });
  const operation = createExitOperation({
    id: 'operation-1', userId: expected.userId, plantaoId: expected.plantaoId,
    localAttendanceId: 'local-1', remoteAttendanceId: '11',
    occurredAt: expected.occurredAt, createdAt: expected.occurredAt,
    photoBlob: blob, photoName: 'captura.JPG', photoType: 'image/jpeg',
    reason: expected.reason, wasOffline: true, photoPath: path,
  });
  assert.equal(operation.photoPath, path);
  assert.equal(operation.photoBlob, blob);
  assert.equal(operation.photoSize, 4);
  assert.equal(operation.reason, expected.reason);
  assert.equal(operation.wasOffline, true);
});

test('equivalent ISO timestamps with different UTC notation are accepted', () => {
  assert.equal(sameInstant('2026-11-18T11:16:03.794+00:00', expected.occurredAt), true);
  assert.equal(classifyExitSnapshot(snapshot(), expected), 'confirmed');
});

test('different or invalid timestamps are rejected', () => {
  assert.equal(sameInstant('2026-11-18T11:16:04.794Z', expected.occurredAt), false);
  assert.equal(sameInstant(null, expected.occurredAt), false);
  assert.equal(sameInstant('invalid', expected.occurredAt), false);
  assert.equal(classifyExitSnapshot(snapshot({ data_hora_saida: 'invalid' }), expected), 'conflict');
});

test('a matching recorded exit is confirmed without requesting another update', () => {
  const beforeRetry = snapshot();
  assert.equal(classifyExitSnapshot(beforeRetry, expected), 'confirmed');
});

test('a response-loss retry can recover committed exit; only matching confirmation is synced', () => {
  const remoteAfterLostResponse = snapshot();
  assert.equal(classifyExitSnapshot(remoteAfterLostResponse, expected), 'confirmed');
  assert.notEqual(classifyExitSnapshot(snapshot({ foto_saida: 'different/path.jpg' }), expected), 'confirmed');
  assert.notEqual(classifyExitSnapshot(snapshot({ justificativa: 'outra justificativa' }), expected), 'confirmed');
  assert.notEqual(classifyExitSnapshot(snapshot({ id: 'local-uuid' }), expected), 'confirmed');
});

test('only the correct open attendance can proceed to a first update', () => {
  assert.equal(classifyExitSnapshot(snapshot({ data_hora_saida: null, foto_saida: null }), expected), 'open');
  assert.equal(classifyExitSnapshot(snapshot({ plantao_id: 'other-plantao', data_hora_saida: null }), expected), 'conflict');
  assert.equal(classifyExitSnapshot(null, expected), 'missing');
});


test('reconciliation hides only previously synced missing records without deleting photos', () => {
  const blob = new Blob(['photo']);
  const old = { id: 'old', status: 'synced', kind: 'Entrada', remoteAttendanceId: '7', occurredAt: '2026-11-20T13:00:00Z', syncedAt: '2026-11-20T13:01:00Z', photoBlob: blob };
  const hidden = reconcileHistoryOperation(old, old, new Set());
  assert.equal(hidden.hiddenFromHistory, true);
  assert.equal(hidden.photoBlob, blob);
  assert.equal(reconcileHistoryOperation(hidden, hidden, new Set(['7:Entrada'])).hiddenFromHistory, false);
  for (const status of ['pending', 'syncing', 'failed']) {
    const pending = { ...old, status };
    assert.equal(reconcileHistoryOperation(pending, pending, new Set()), pending);
  }
  assert.equal(reconcileHistoryOperation(old, undefined, new Set()), old);
  assert.equal(reconcileHistoryOperation(old, { ...old, status: 'pending' }, new Set()), old);
  const withoutRemoteId = { ...old, remoteAttendanceId: undefined };
  assert.equal(reconcileHistoryOperation(withoutRemoteId, withoutRemoteId, new Set()).hiddenFromHistory, true);
});

test('hours use matching completed attendances and Sao Paulo month', () => {
  const event = (attendanceId, kind, time) => ({ id: attendanceId + kind, attendanceId, kind, occurredAt: new Date(time) });
  const items = [event('1', 'Entrada', '2026-12-01T02:30:00Z'), event('1', 'Sa\u00edda', '2026-12-01T04:00:00Z'),
    event('2', 'Entrada', '2026-11-29T13:00:00Z'), event('3', 'Sa\u00edda', '2026-11-29T14:00:00Z')];
  assert.equal(completedHoursMs(items, 10, 2026), 90 * 60000);
  assert.equal(completedHoursMs(items, 11, 2026), 0);
  assert.deepEqual(saoPauloMonth(new Date('2026-12-01T02:30:00Z')), { month: 10, year: 2026 });
});

test('shift start follows the first entry and remains stable on retries', () => {
  const first = { kind: 'Entrada', plantaoId: 'p', occurredAt: '2026-11-29T13:19:00Z', createPlantao: true };
  assert.equal(entryPlantaoStart(first, null), first.occurredAt);
  assert.equal(entryPlantaoStart({ ...first, occurredAt: '2026-11-29T14:00:00Z', createPlantao: false }, { plantaoId: 'p', plantaoStartAt: first.occurredAt }), first.occurredAt);
  assert.equal(entryPlantaoStart({ ...first, kind: 'Sa\u00edda' }, null), undefined);
  assert.equal(entryPlantaoStart({ ...first, plantaoStartAt: '2026-11-29T14:00:00Z' }, null), undefined);
});
