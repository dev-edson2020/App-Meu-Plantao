import { Component, computed, inject } from '@angular/core';
import { AppState } from '../../core/app-state.service';
import { LucideArrowRight, LucideCalendarDays, LucideCamera, LucideClock3, LucideUserRound } from '@lucide/angular';

@Component({ selector: 'app-home', standalone: true, imports: [LucideArrowRight, LucideCalendarDays, LucideCamera, LucideClock3, LucideUserRound], templateUrl: './home.html', styleUrl: './home.scss' })
export class HomeComponent {
  readonly vm = inject(AppState);
  private readonly monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
  private readonly dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
  private readonly weekdayFormatter = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' });
  readonly currentMonthLabel = computed(() => this.monthFormatter.format(this.vm.clockNow()));
  readonly todayDate = computed(() => this.dateFormatter.format(this.vm.clockNow()));
  readonly todayWeekday = computed(() => this.weekdayFormatter.format(this.vm.clockNow()));
  readonly entryTime = computed(() => {
    const value = this.vm.activeAtendimento()?.data_hora_entrada;
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? this.vm.formatTime(date) : '\u2014';
  });
  readonly elapsedTime = computed(() => {
    const attendance = this.vm.activeAtendimento();
    if (!attendance) return '\u2014';
    const start = Date.parse(attendance.data_hora_entrada);
    if (!Number.isFinite(start)) return '\u2014';
    const seconds = Math.floor(Math.max(0, this.vm.clockNow().getTime() - start) / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  });
}
