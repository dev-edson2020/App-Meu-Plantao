export interface ExitOperationInput {
  id: string;
  userId: string;
  plantaoId: string;
  localAttendanceId: string;
  remoteAttendanceId?: string;
  occurredAt: string;
  createdAt: string;
  photoBlob: Blob;
  photoName: string;
  photoType: string;
  reason: string;
  wasOffline: boolean;
  photoPath: string;
}

export interface RemoteExitSnapshot {
  id: string | number | null;
  usuario_id: string | null;
  plantao_id: string | null;
  data_hora_saida: string | null;
  foto_saida: string | null;
  justificativa: string | null;
}

export type ExitSnapshotState = 'missing' | 'open' | 'confirmed' | 'conflict';

export function buildDeterministicPhotoPath(
  userId: string,
  plantaoId: string,
  photoName: string,
  operationId: string,
): string {
  const extension = photoName.split('.').pop()?.toLowerCase() || 'jpg';
  return `${userId}/${plantaoId}/${operationId}.${extension}`;
}

export function createExitOperation(input: ExitOperationInput) {
  return {
    ...input,
    kind: 'Saída' as const,
    createPlantao: false,
    photoSize: input.photoBlob.size,
    status: 'pending' as const,
    retryCount: 0,
  };
}

export function sameInstant(received: string | null | undefined, expected: string | null | undefined): boolean {
  if (received == null || expected == null) return false;
  const receivedTime = Date.parse(received);
  const expectedTime = Date.parse(expected);
  return Number.isFinite(receivedTime) && Number.isFinite(expectedTime) && receivedTime === expectedTime;
}

export function classifyExitSnapshot(
  snapshot: RemoteExitSnapshot | null,
  expected: {
    remoteAttendanceId: string;
    userId: string;
    plantaoId: string;
    occurredAt: string;
    photoPath: string;
    reason: string | null;
  },
): ExitSnapshotState {
  if (!snapshot) return 'missing';
  if (snapshot.id == null || String(snapshot.id) !== expected.remoteAttendanceId ||
      snapshot.usuario_id !== expected.userId || snapshot.plantao_id !== expected.plantaoId) return 'conflict';
  if (snapshot.data_hora_saida == null) return 'open';
  return sameInstant(snapshot.data_hora_saida, expected.occurredAt) &&
    snapshot.foto_saida === expected.photoPath &&
    (snapshot.justificativa ?? null) === expected.reason
    ? 'confirmed'
    : 'conflict';
}


export interface HistoryOperation {
  id: string;
  status: string;
  kind: string;
  occurredAt: string;
  remoteAttendanceId?: string;
  syncedAt?: string;
  hiddenFromHistory?: boolean;
}

/** Only an authoritative response can hide an already-confirmed local copy. */
export function reconcileHistoryOperation<T extends HistoryOperation>(operation: T, snapshot: T | undefined, remoteKeys: ReadonlySet<string>): T {
  if (!snapshot || snapshot.status !== 'synced' || operation.status !== 'synced' ||
      snapshot.syncedAt !== operation.syncedAt || snapshot.remoteAttendanceId !== operation.remoteAttendanceId) return operation;
  const hidden = !operation.remoteAttendanceId || !remoteKeys.has(`${operation.remoteAttendanceId}:${operation.kind}`);
  return !!operation.hiddenFromHistory === hidden ? operation : { ...operation, hiddenFromHistory: hidden };
}

export function saoPauloMonth(date: Date): { month: number; year: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: 'numeric' }).formatToParts(date);
  return { month: Number(parts.find(part => part.type === 'month')?.value) - 1, year: Number(parts.find(part => part.type === 'year')?.value) };
}

export function completedHoursMs(records: ReadonlyArray<{ id: string | number; attendanceId?: string; kind: string; occurredAt: Date }>, month: number, year: number): number {
  const groups = new Map<string, { entry?: Date; exit?: Date }>();
  for (const record of records) {
    const key = record.attendanceId ?? String(record.id).replace(/-(entrada|saida)$/i, '');
    const group = groups.get(key) ?? {};
    if (record.kind === 'Entrada') group.entry = record.occurredAt;
    else if (record.kind === 'Sa\u00edda') group.exit = record.occurredAt;
    groups.set(key, group);
  }
  let total = 0;
  for (const { entry, exit } of groups.values()) {
    if (!entry || !exit || !Number.isFinite(entry.getTime()) || exit.getTime() <= entry.getTime()) continue;
    const period = saoPauloMonth(entry);
    if (period.month === month && period.year === year) total += exit.getTime() - entry.getTime();
  }
  return total;
}

/** The first entry determines the parent start; retries preserve that same instant. */
export function entryPlantaoStart(operation: { kind: string; plantaoId: string; plantaoStartAt?: string; createPlantao: boolean; occurredAt: string }, context: { plantaoId: string; plantaoStartAt: string } | null): string | undefined {
  if (operation.kind !== 'Entrada') return undefined;
  const startAt = operation.plantaoStartAt ?? (context?.plantaoId === operation.plantaoId ? context.plantaoStartAt : undefined) ?? (operation.createPlantao ? operation.occurredAt : undefined);
  return startAt && Number.isFinite(Date.parse(startAt)) && Date.parse(startAt) <= Date.parse(operation.occurredAt) ? startAt : undefined;
}
