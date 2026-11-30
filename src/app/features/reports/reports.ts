import { afterNextRender, Component, computed, inject, Injector, OnDestroy, signal } from '@angular/core';
import { saoPauloMonth } from '../../core/sync-invariants';
import { AppState } from '../../core/app-state.service';
import type { TimeRecord } from '../../core/app-state.service';
import { PlantaoService } from '../../core/plantao.service';
import { AuthService } from '../../core/auth.service';
import type { OfflineOperation, SyncStatus } from '../../core/offline-sync.service';
import { LucideCalendarDays, LucideChevronLeft, LucideChevronRight, LucideFileText, LucideClock3, LucidePrinter, LucideInfo } from '@lucide/angular';

interface ReportInterval {
  id: string;
  entry: TimeRecord | null;
  exit: TimeRecord | null;
  date: Date;
  durationMs: number | null;
}

interface ReportSyncState {
  status: SyncStatus;
  wasOffline: boolean;
}

@Component({ selector: 'app-reports', standalone: true, imports: [ LucideCalendarDays, LucideChevronLeft, LucideChevronRight, LucideFileText, LucideClock3, LucidePrinter, LucideInfo ], templateUrl: './reports.html', styleUrl: './reports.scss' })
export class ReportsComponent implements OnDestroy {
  readonly vm = inject(AppState);
  private readonly plantaoService = inject(PlantaoService);
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);
  private readonly printObjectUrls = new Set<string>();
  private printCleanupTimer?: number;
  private printInProgress = false;
  readonly generatedAt = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date());
  readonly reportIntervals = computed<ReportInterval[]>(() => {
    const groups = new Map<string, { entry: TimeRecord | null; exit: TimeRecord | null }>();
    for (const record of this.vm.records()) {
      const attendanceId = record.attendanceId ?? String(record.id).replace(/-(entrada|saida)$/i, '');
      const group = groups.get(attendanceId) ?? { entry: null, exit: null };
      if (record.kind === 'Entrada') group.entry = record;
      else group.exit = record;
      groups.set(attendanceId, group);
    }

    const month = this.vm.selectedMonth();
    const year = this.vm.selectedYear();
    return [...groups.entries()]
      .map(([id, { entry, exit }]) => {
        const date = entry?.occurredAt ?? exit!.occurredAt;
        const durationMs = entry && exit && exit.occurredAt.getTime() > entry.occurredAt.getTime()
          ? exit.occurredAt.getTime() - entry.occurredAt.getTime()
          : null;
        return { id, entry, exit, date, durationMs };
      })
      .filter(interval => [interval.entry, interval.exit].some(record =>
        record && saoPauloMonth(record.occurredAt).month === month && saoPauloMonth(record.occurredAt).year === year))
      .sort((left, right) => left.date.getTime() - right.date.getTime());
  });

  readonly intervalTotalDiffers = computed(() => {
    const month = this.vm.selectedMonth();
    const year = this.vm.selectedYear();
    const individualTotal = this.reportIntervals().reduce((total, interval) => {
      if (!interval.entry || interval.durationMs === null) return total;
      const date = interval.entry.occurredAt;
      const period = saoPauloMonth(date);
      return period.month === month && period.year === year ? total + interval.durationMs : total;
    }, 0);
    const match = this.vm.reportHours().match(/^(\d+)h\s+(\d+)min$/);
    if (!match) return false;
    const summaryTotal = Number(match[1]) * 3_600_000 + Number(match[2]) * 60_000;
    const individualRoundedToMinute = Math.floor(individualTotal / 60_000) * 60_000;
    return individualRoundedToMinute !== summaryTotal;
  });
  readonly photoErrors = signal<ReadonlySet<string>>(new Set());
  readonly printPhotoUrls = signal<ReadonlyMap<string, string | null>>(new Map());
  readonly preparingPrint = signal(false);
  readonly printMessage = signal('');
  readonly printSyncStates = signal<ReadonlyMap<string, ReportSyncState>>(new Map());
  readonly actionOptions = signal<'print' | 'share' | null>(null);

  openOptions(action: 'print' | 'share'): void {
    this.preparedPdf.set(null);
    this.pdfMessage.set('');
    this.actionOptions.set(action);
  }

  closeOptions(): void {
    if (!this.preparingPdf()) this.actionOptions.set(null);
  }

  selectReport(withPhotos: boolean): void {
    if (this.actionOptions() === 'print') {
      this.closeOptions();
      void this.printReport(withPhotos);
    } else {
      void this.preparePdf(withPhotos);
    }
  }
  readonly preparingPdf = signal(false);
  readonly preparedPdf = signal<File | null>(null);
  readonly pdfMessage = signal('');

  changeReportMonth(offset: number): void {
    this.preparedPdf.set(null);
    this.pdfMessage.set('');
    this.actionOptions.set(null);
    this.vm.changeMonth(offset);
  }

  async preparePdf(withPhotos: boolean): Promise<void> {
    if (this.preparingPdf() || !this.vm.visibleRecords().length) return;
    this.preparingPdf.set(true);
    this.preparedPdf.set(null);
    this.pdfMessage.set('');
    const month = this.vm.selectedMonth();
    const year = this.vm.selectedYear();
    try {
      const { jsPDF } = await import('jspdf');
      const operations = await this.readCurrentOperations(this.uniqueEventRecords());
      this.refreshPrintSyncStates(this.uniqueEventRecords(), operations);
      const pdf = new jsPDF();
      const width = pdf.internal.pageSize.getWidth();
      const height = pdf.internal.pageSize.getHeight();
      const bottom = height - 20;
      const margin = 14;
      const usable = width - 2 * margin;
      let y = 0;
      const header = (): void => {
        pdf.setFillColor(16, 48, 71);
        pdf.rect(0, 0, width, 34, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(20);
        pdf.text('MEU PLANTÃO', margin, 12);
        pdf.setTextColor(103, 232, 249);
        pdf.setFontSize(13);
        pdf.text('RADIOLOGIA', margin, 19);
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(10);
        pdf.text('Demonstrativo mensal de plantões', margin, 27);
        pdf.setFillColor(6, 182, 212);
        pdf.rect(0, 34, width, 2, 'F');
        y = 44;
      };
      const ensure = (space: number): void => {
        if (y + space > bottom) { pdf.addPage(); header(); }
      };
      const line = (value: string, bold = false): void => {
        pdf.setFont('helvetica', bold ? 'bold' : 'normal');
        pdf.setFontSize(10);
        const lines: string[] = pdf.splitTextToSize(value, usable - 4);
        for (const text of lines) {
          ensure(5);
          pdf.setFont('helvetica', bold ? 'bold' : 'normal');
          pdf.setFontSize(10);
          pdf.setTextColor(30, 41, 59);
          pdf.text(text, margin + 2, y + 4);
          y += 5;
        }
      };
      const section = (label: string): void => {
        ensure(12);
        pdf.setFillColor(16, 48, 71);
        pdf.roundedRect(margin, y, usable, 8, 1, 1, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text(label, margin + 3, y + 5.5);
        y += 11;
      };
      header();
      line(`Período: ${this.vm.monthLabel()}`, true);
      y += 3;
      section('IDENTIFICAÇÃO PROFISSIONAL');
      if (this.vm.profileName()) line(`Profissional: ${this.vm.profileName()}`, true);
      if (this.vm.crtrValue()) line(`CRTR: ${this.vm.crtrDisplay()}`);
      if (this.vm.workplaceValue()) line(`Local de trabalho: ${this.vm.workplaceValue()}`);
      y += 4;
      section('RESUMO DO PERÍODO');
      const cards = [
        ['Registros', String(this.vm.recordCount())],
        ['Plantões', String(this.vm.reportPlantaoCount())],
        ['Total de horas', this.vm.reportHours()],
      ];
      ensure(25);
      const cardWidth = (usable - 6) / 3;
      cards.forEach(([label, value], index) => {
        const x = margin + index * (cardWidth + 3);
        pdf.setFillColor(index === 2 ? '#CFFAFE' : '#F1F5F9');
        pdf.roundedRect(x, y, cardWidth, 21, 2, 2, 'F');
        pdf.setTextColor(16, 48, 71);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(10);
        pdf.text(label, x + cardWidth / 2, y + 7, { align: 'center' });
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(15);
        pdf.text(value, x + cardWidth / 2, y + 16, { align: 'center' });
      });
      y += 27;
      const tableHeader = (): void => {
        section('DETALHAMENTO DOS REGISTROS');
        pdf.setFillColor(226, 232, 240);
        pdf.rect(margin, y, usable, 8, 'F');
        pdf.setTextColor(16, 48, 71);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9);
        ['Data', 'Entrada', 'Saída', 'Duração'].forEach((label, index) =>
          pdf.text(label, margin + 3 + index * usable / 4, y + 5.5));
        y += 8;
      };
      ensure(30);
      tableHeader();
      const records = this.uniqueEventRecords();
      const allSynced = records.every(record => this.syncStatusLabel(record).endsWith('Sincronizado'));
      let missing = 0;
      let rowIndex = 0;
      for (const interval of this.reportIntervals()) {
        if (y + 15 > bottom) { pdf.addPage(); header(); tableHeader(); }
        const eventText = (record: TimeRecord | null, fallback: string): string =>
          record ? this.vm.formatTime(record.occurredAt) : fallback;
        const nextDay = interval.entry && interval.exit &&
          this.vm.formatDate(interval.entry.occurredAt) !== this.vm.formatDate(interval.exit.occurredAt);
        pdf.setFillColor(rowIndex++ % 2 === 0 ? '#F1F5F9' : '#FFFFFF');
        pdf.rect(margin, y, usable, 8, 'F');
        pdf.setTextColor(16, 48, 71);
        pdf.setFontSize(9);
        const cells = [this.vm.formatDate(interval.date), eventText(interval.entry, '—'),
          eventText(interval.exit, 'Em aberto') + (nextDay ? '*' : ''), this.formatDuration(interval.durationMs)];
        cells.forEach((value, index) => {
          pdf.setFont('helvetica', index === 3 ? 'bold' : 'normal');
          pdf.text(value, margin + 3 + index * usable / 4, y + 5.5);
        });
        y += 8;
        if (nextDay && interval.exit) line(`* Saída em ${this.vm.formatDate(interval.exit.occurredAt)}`);
        for (const [label, record] of [['Entrada', interval.entry], ['Saída', interval.exit]] as const) {
          if (!record) continue;
          if (!allSynced || this.syncStatusLabel(record) !== 'Sincronizado') line(`${label}: ${this.syncStatusLabel(record)}`);
          if (record.reason) line(`Justificativa ${label.toLowerCase()}: ${record.reason}`);
          if (withPhotos) {
            const operation = operations.get(String(record.id));
            try {
              let blob = operation?.photoBlob instanceof Blob && operation.photoBlob.size ? operation.photoBlob : null;
              if (!blob) {
                let url = record.photoUrl ?? null;
                if (record.photoPath && this.vm.offlineSync.online() && navigator.onLine) {
                  try { url = await this.plantaoService.getPhotoUrl(record.photoPath) ?? url; } catch { /* use existing URL */ }
                }
                if (url) {
                  const response = await fetch(url);
                  if (!response.ok) throw new Error('Fotografia indisponível');
                  blob = await response.blob();
                }
              }
              if (!blob) throw new Error('Fotografia indisponível');
              const bitmap = await createImageBitmap(blob);
              try {
                const canvas = document.createElement('canvas');
                const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                const context = canvas.getContext('2d');
                if (!context) throw new Error('Imagem indisponível');
                context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                const imageHeight = Math.min(55, 80 * canvas.height / canvas.width);
                const imageWidth = imageHeight * canvas.width / canvas.height;
                ensure(imageHeight + 10);
                line(`Fotografia: ${label} — ${this.vm.formatDate(record.occurredAt)} às ${this.vm.formatTime(record.occurredAt)}`);
                pdf.addImage(canvas.toDataURL('image/jpeg', 0.82), 'JPEG', 14, y, imageWidth, imageHeight);
                y += imageHeight + 5;
              } finally { bitmap.close(); }
            } catch {
              missing++;
              line(record.photoName || record.photoPath ? 'Fotografia vinculada indisponível.' : 'Nenhuma fotografia vinculada a este evento.');
            }
          }
        }
        if (withPhotos) y += 3;
      }
      y += 4;
      section('TOTAL DO PERÍODO');
      line(this.vm.reportHours(), true);
      if (allSynced) line('Todos os registros sincronizados.');
      if (this.intervalTotalDiffers()) line('A soma das durações individuais diverge do total geral calculado pelo aplicativo. O total geral mantém o cálculo original do sistema.');
      ensure(30);
      y += 15;
      pdf.setDrawColor(148, 163, 184);
      pdf.line(width / 2 - 42, y, width / 2 + 42, y);
      pdf.setTextColor(30, 41, 59);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10);
      pdf.text('Assinatura do profissional', width / 2, y + 5, { align: 'center' });
      const pages = pdf.getNumberOfPages();
      for (let page = 1; page <= pages; page++) {
        pdf.setPage(page);
        pdf.setFillColor(16, 48, 71);
        pdf.rect(0, height - 12, width, 12, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.text(`Gerado em: ${this.generatedAt}`, margin, height - 5);
        pdf.text(`Página ${page} de ${pages}`, width - margin, height - 5, { align: 'right' });
      }
      if (month !== this.vm.selectedMonth() || year !== this.vm.selectedYear()) return;
      const file = new File([pdf.output('blob')], `meu-plantao-${year}-${String(month + 1).padStart(2, '0')}.pdf`, { type: 'application/pdf' });
      this.preparedPdf.set(file);
      this.pdfMessage.set(missing ? `PDF pronto. ${missing} fotografia(s) indisponível(is) foram identificadas no relatório.` : 'PDF pronto para compartilhar ou baixar.');
    } catch (error) {
      console.error('Falha ao gerar PDF:', error);
      this.pdfMessage.set('Não foi possível gerar o PDF. Tente novamente.');
    } finally { this.preparingPdf.set(false); }
  }

  async sharePdf(): Promise<void> {
    const file = this.preparedPdf();
    if (!file) return;
    const data = { files: [file], title: 'Relatório Meu Plantão' };
    if (!navigator.share || !navigator.canShare?.(data)) { this.downloadPdf(); return; }
    try {
      await navigator.share(data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        this.pdfMessage.set('Compartilhamento cancelado. O PDF continua disponível.');
      } else {
        this.pdfMessage.set('Não foi possível compartilhar. Você pode baixar o PDF.');
      }
    }
  }

  downloadPdf(): void {
    const file = this.preparedPdf();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async printReport(withPhotos: boolean): Promise<void> {
    if (this.preparingPrint() || this.printInProgress) return;
    this.preparingPrint.set(true);
    this.printMessage.set('');
    this.photoErrors.set(new Set());
    const createdUrls = new Set<string>();
    let printStarted = false;

    try {
      const reportRecords = this.uniqueEventRecords();
      const operationMap = await this.readCurrentOperations(reportRecords);
      this.refreshPrintSyncStates(reportRecords, operationMap);
      if (withPhotos) {
        const photoRecords = this.uniquePhotoRecords();
        const isOnline = this.vm.offlineSync.online() && typeof navigator !== 'undefined' && navigator.onLine;
        const urls = await Promise.all(photoRecords.map(async record => {
          if (!record.photoPath) return [String(record.id), record.photoUrl ?? null] as const;
          const recordId = String(record.id);
          const operation = operationMap.get(recordId);
          if (operation?.photoBlob instanceof Blob && operation.photoBlob.size > 0) {
            const localUrl = URL.createObjectURL(operation.photoBlob);
            createdUrls.add(localUrl);
            this.printObjectUrls.add(localUrl);
            return [recordId, localUrl] as const;
          }

          if (!isOnline) return [recordId, null] as const;
          try {
            const remoteUrl = await this.plantaoService.getPhotoUrl(record.photoPath);
            return [recordId, remoteUrl ?? record.photoUrl ?? null] as const;
          } catch {
            return [recordId, record.photoUrl ?? null] as const;
          }
        }));
        this.printPhotoUrls.set(new Map(urls));
      } else {
        this.printPhotoUrls.set(new Map());
      }

      this.vm.includePhotosInPrint.set(withPhotos);
      await this.nextRender();

      if (withPhotos) {
        const images = Array.from(document.querySelectorAll<HTMLImageElement>(
          '.print-document.with-photos img[data-print-photo]',
        ));
        const loaded = await Promise.all(images.map(image => this.waitForImage(image)));
        images.forEach((image, index) => {
          if (!loaded[index] && image.dataset['recordId']) this.photoFailed(image.dataset['recordId']);
        });

        const unavailableCount = this.uniquePhotoRecords().filter(record =>
          !this.printPhotoUrl(record) || this.hasPhotoFailed(record),
        ).length;
        if (unavailableCount > 0) {
          this.printMessage.set(
            `${unavailableCount} fotografia(s) nao puderam ser carregadas. Elas serao identificadas como indisponiveis no relatorio.`,
          );
        }
        await this.nextRender();
      }

      this.preparingPrint.set(false);
      await this.nextRender();
      this.printInProgress = true;
      window.addEventListener('afterprint', this.handleAfterPrint, { once: true });
      this.printCleanupTimer = window.setTimeout(this.handleAfterPrint, 30 * 60_000);
      printStarted = true;
      window.print();
    } catch (error) {
      console.error('Falha ao preparar o relatorio para impressao:', error);
      this.printMessage.set('Nao foi possivel preparar o relatorio para impressao. Tente novamente.');
      if (printStarted) {
        this.handleAfterPrint();
        printStarted = false;
      }
    } finally {
      this.preparingPrint.set(false);
      if (!printStarted) {
        for (const url of createdUrls) {
          URL.revokeObjectURL(url);
          this.printObjectUrls.delete(url);
        }
        this.printPhotoUrls.set(new Map());
        this.vm.includePhotosInPrint.set(false);
      }
    }
  }

  private uniquePhotoRecords(): TimeRecord[] {
    const records = this.reportIntervals().flatMap(interval => this.photosFor(interval));
    const unique = new Map<string, TimeRecord>();
    for (const record of records) {
      const key = `${record.attendanceId ?? record.id}:${record.kind}:${record.photoPath ?? ''}`;
      if (!unique.has(key)) unique.set(key, record);
    }
    return [...unique.values()];
  }

  private uniqueEventRecords(): TimeRecord[] {
    const unique = new Map<string, TimeRecord>();
    for (const interval of this.reportIntervals()) {
      for (const record of [interval.entry, interval.exit]) {
        if (record) unique.set(String(record.id), record);
      }
    }
    return [...unique.values()];
  }

  private async readCurrentOperations(records: TimeRecord[]): Promise<Map<string, OfflineOperation | null>> {
    const operations = new Map<string, OfflineOperation | null>();
    const cached = this.vm.offlineSync.operations();
    for (const record of records) {
      const key = String(record.id);
      const userId = this.auth.currentUserId() ?? cached.find(operation => operation.id === record.localOperationId)?.userId ?? null;
      if (!userId || !record.photoPath || !record.plantaoId) {
        operations.set(key, null);
        continue;
      }
      try {
        operations.set(key, await this.vm.offlineSync.findOperationForRecord(userId, {
          operationId: record.localOperationId,
          plantaoId: record.plantaoId,
          kind: record.kind,
          attendanceId: record.attendanceId,
          photoPath: record.photoPath,
        }));
      } catch (error) {
        console.warn('[reports] Could not read local sync status; preserving the record fallback state.', error);
        operations.set(key, null);
      }
    }
    return operations;
  }

  private refreshPrintSyncStates(
    records: TimeRecord[],
    operations: Map<string, OfflineOperation | null>,
  ): void {
    const states = new Map<string, ReportSyncState>();
    for (const record of records) {
      const key = String(record.id);
      const operation = operations.get(key);
      if (operation) {
        states.set(key, { status: operation.status, wasOffline: operation.wasOffline });
      } else if (/^\d+-(entrada|saida)$/i.test(key)) {
        states.set(key, { status: 'synced', wasOffline: false });
      } else {
        states.set(key, { status: record.syncStatus ?? 'pending', wasOffline: record.wasOffline ?? true });
      }
    }
    this.printSyncStates.set(states);
  }

  syncStatusLabel(record: TimeRecord): string {
    const state = this.printSyncStates().get(String(record.id)) ?? {
      status: record.syncStatus ?? 'pending',
      wasOffline: record.wasOffline ?? true,
    };
    if (state.status === 'synced') return state.wasOffline ? 'Registrado offline · Sincronizado' : 'Sincronizado';
    if (state.status === 'syncing') return 'Sincronizando';
    if (state.status === 'failed') return 'Falha na sincronização';
    return 'Pendente de sincronização';
  }

  private readonly handleAfterPrint = (): void => {
    window.removeEventListener('afterprint', this.handleAfterPrint);
    if (this.printCleanupTimer !== undefined) window.clearTimeout(this.printCleanupTimer);
    this.printCleanupTimer = undefined;
    for (const url of this.printObjectUrls) URL.revokeObjectURL(url);
    this.printObjectUrls.clear();
    this.printPhotoUrls.set(new Map());
    this.photoErrors.set(new Set());
    this.vm.includePhotosInPrint.set(false);
    this.printInProgress = false;
  };

  ngOnDestroy(): void {
    window.removeEventListener('afterprint', this.handleAfterPrint);
    if (this.printCleanupTimer !== undefined) window.clearTimeout(this.printCleanupTimer);
    for (const url of this.printObjectUrls) URL.revokeObjectURL(url);
    this.printObjectUrls.clear();
  }

  printPhotoUrl(record: TimeRecord): string | null {
    const urls = this.printPhotoUrls();
    const id = String(record.id);
    return urls.has(id) ? urls.get(id) ?? null : record.photoUrl ?? null;
  }

  private nextRender(): Promise<void> {
    return new Promise(resolve => afterNextRender(() => resolve(), { injector: this.injector }));
  }

  private async waitForImage(image: HTMLImageElement): Promise<boolean> {
    if (!image.complete) {
      const finished = await new Promise<boolean>(resolve => {
        const timeout = window.setTimeout(() => finish(false), 20_000);
        const finish = (loaded: boolean): void => {
          window.clearTimeout(timeout);
          image.removeEventListener('load', onLoad);
          image.removeEventListener('error', onError);
          resolve(loaded);
        };
        const onLoad = (): void => finish(true);
        const onError = (): void => finish(false);
        image.addEventListener('load', onLoad, { once: true });
        image.addEventListener('error', onError, { once: true });
        if (image.complete) finish(image.naturalWidth > 0);
      });
      if (!finished) return false;
    }
    if (image.naturalWidth === 0) return false;
    try {
      await image.decode();
      return image.naturalWidth > 0;
    } catch {
      return false;
    }
  }

  photoFailed(recordId: string | number): void {
    const next = new Set(this.photoErrors());
    next.add(String(recordId));
    this.photoErrors.set(next);
  }

  hasPhotoFailed(record: TimeRecord): boolean {
    return this.photoErrors().has(String(record.id));
  }

  formatDuration(durationMs: number | null): string {
    if (durationMs === null || durationMs < 0) return '—';
    const hours = Math.floor(durationMs / 3_600_000);
    const minutes = Math.floor((durationMs % 3_600_000) / 60_000);
    return `${hours === 0 ? '00' : hours}h${String(minutes).padStart(2, '0')}min`;
  }

  photosFor(interval: ReportInterval): TimeRecord[] {
    return [interval.entry, interval.exit].filter((record): record is TimeRecord => Boolean(record));
  }
}
