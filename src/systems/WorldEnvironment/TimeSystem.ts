import type {
  TimePeriodId,
  TimeScheduleConfig,
  TimeSpeedMultiplier,
} from './EnvironmentTypes';

export const DEFAULT_TIME_SCHEDULE: TimeScheduleConfig = {
  midnightMinutes: 0, // 00:00 — Madrugada
  firstLightMinutes: 270, // 04:30 — Começa a clarear
  dawnMinutes: 360, // 06:00 — Amanhecer
  morningMinutes: 480, // 08:00 — Manhã
  noonMinutes: 720, // 12:00 — Meio-dia
  afternoonMinutes: 900, // 15:00 — Tarde
  sunsetMinutes: 1050, // 17:30 — Pôr do sol
  duskMinutes: 1140, // 19:00 — Anoitecer
  nightMinutes: 1260, // 21:00 — Noite
};

export const TIME_PERIOD_LABELS: Record<TimePeriodId, string> = {
  madrugada: 'Madrugada',
  amanhecer: 'Amanhecer',
  manha: 'Manhã',
  meio_dia: 'Meio-dia',
  tarde: 'Tarde',
  por_do_sol: 'Pôr do sol',
  anoitecer: 'Anoitecer',
  noite: 'Noite',
};

export const TIME_PERIOD_PRESETS: Array<{
  id: TimePeriodId;
  label: string;
  hours: number;
  minutes: number;
}> = [
  { id: 'madrugada', label: 'Madrugada', hours: 1, minutes: 30 },
  { id: 'amanhecer', label: 'Amanhecer', hours: 6, minutes: 0 },
  { id: 'manha', label: 'Manhã', hours: 9, minutes: 0 },
  { id: 'meio_dia', label: 'Meio-dia', hours: 12, minutes: 0 },
  { id: 'tarde', label: 'Tarde', hours: 15, minutes: 30 },
  { id: 'por_do_sol', label: 'Pôr do sol', hours: 17, minutes: 45 },
  { id: 'anoitecer', label: 'Anoitecer', hours: 19, minutes: 15 },
  { id: 'noite', label: 'Noite', hours: 22, minutes: 0 },
];

export const VALID_SPEED_MULTIPLIERS: TimeSpeedMultiplier[] = [1, 2, 5, 10, 30, 60];

export class TimeSystem {
  private schedule: TimeScheduleConfig;
  private minutesOfDay = 10 * 60 + 30; // Default start: 10:30 Manhã
  private dayCount = 1;
  private paused = false;
  private speedMultiplier: TimeSpeedMultiplier = 1;
  /** At 1x speed, 0.5 game minutes per real second => 1 game hour per 2 real minutes */
  private baseMinutesPerRealSec = 0.5;

  constructor(schedule?: Partial<TimeScheduleConfig>, initialMinutes = 10 * 60 + 30) {
    this.schedule = { ...DEFAULT_TIME_SCHEDULE, ...schedule };
    this.minutesOfDay = ((initialMinutes % 1440) + 1440) % 1440;
  }

  configureSchedule(patch: Partial<TimeScheduleConfig>): void {
    this.schedule = { ...this.schedule, ...patch };
  }

  getSchedule(): TimeScheduleConfig {
    return { ...this.schedule };
  }

  setBaseRate(minutesPerRealSec: number): void {
    this.baseMinutesPerRealSec = Math.max(0.05, Math.min(30, minutesPerRealSec));
  }

  update(dt: number): void {
    if (this.paused) return;
    const deltaMinutes = dt * this.baseMinutesPerRealSec * this.speedMultiplier;
    this.minutesOfDay += deltaMinutes;
    while (this.minutesOfDay >= 1440) {
      this.minutesOfDay -= 1440;
      this.dayCount++;
    }
    while (this.minutesOfDay < 0) {
      this.minutesOfDay += 1440;
      this.dayCount = Math.max(1, this.dayCount - 1);
    }
  }

  setTime(hours: number, minutes = 0): void {
    const total = hours * 60 + minutes;
    this.minutesOfDay = ((total % 1440) + 1440) % 1440;
  }

  setMinutesOfDay(minutes: number): void {
    this.minutesOfDay = ((minutes % 1440) + 1440) % 1440;
  }

  stepMinutes(deltaMinutes: number): void {
    let next = this.minutesOfDay + deltaMinutes;
    while (next >= 1440) {
      next -= 1440;
      this.dayCount++;
    }
    while (next < 0) {
      next += 1440;
      this.dayCount = Math.max(1, this.dayCount - 1);
    }
    this.minutesOfDay = next;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setSpeedMultiplier(mult: TimeSpeedMultiplier): void {
    this.speedMultiplier = mult;
  }

  getSpeedMultiplier(): TimeSpeedMultiplier {
    return this.speedMultiplier;
  }

  getMinutesOfDay(): number {
    return this.minutesOfDay;
  }

  getDayCount(): number {
    return this.dayCount;
  }

  getPeriod(mins = this.minutesOfDay): TimePeriodId {
    const s = this.schedule;
    if (mins < s.firstLightMinutes) return 'madrugada';
    if (mins < s.morningMinutes) return 'amanhecer';
    if (mins < s.noonMinutes - 60) return 'manha';
    if (mins < s.afternoonMinutes - 60) return 'meio_dia';
    if (mins < s.sunsetMinutes) return 'tarde';
    if (mins < s.duskMinutes) return 'por_do_sol';
    if (mins < s.nightMinutes) return 'anoitecer';
    return 'noite';
  }

  getSnapshot() {
    const totalMins = Math.floor(this.minutesOfDay) % 1440;
    const hours = Math.floor(totalMins / 60);
    const minutes = totalMins % 60;
    const formatted = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    const period = this.getPeriod(this.minutesOfDay);
    return {
      minutesOfDay: this.minutesOfDay,
      hours,
      minutes,
      formatted,
      dayCount: this.dayCount,
      period,
      periodLabel: TIME_PERIOD_LABELS[period],
      paused: this.paused,
      speedMultiplier: this.speedMultiplier,
      baseMinutesPerRealSec: this.baseMinutesPerRealSec,
    };
  }
}
