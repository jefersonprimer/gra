import type { Vec2 } from '../../engine/core/Types';
import {
  CRIME_CONFIGS,
  STAR_LEVEL_PROFILES,
  type DispatchIncident,
  type PoliceRadioMessage,
  type SearchZone,
  type StarLevelProfile,
  type WantedPhase,
  type WitnessReport,
} from './CrimeTypes';

export class PoliceDispatch {
  heat = 0;
  wantedLevel = 0;
  phase: WantedPhase = 'NONE';

  hasVisualContact = false;
  timeSinceVisualContactSec = 0;
  lastKnownPos: Vec2 | null = null;
  lastKnownVelocity: Vec2 = { x: 0, y: 0 };
  lastKnownVehicleId: string | null = null;
  lastKnownVehicleName: string | null = null;
  suspectIdentified = false;

  searchZone: SearchZone | null = null;
  activeIncident: DispatchIncident | null = null;
  radioFeed: PoliceRadioMessage[] = [];

  private nextIncidentId = 1;
  private nextRadioId = 1;
  private lastRadioTimeByKey = new Map<string, number>();

  getProfile(): StarLevelProfile {
    const level = Math.max(1, Math.min(6, this.wantedLevel || 1));
    return STAR_LEVEL_PROFILES[level];
  }

  pushRadio(
    sender: string,
    text: string,
    tone: PoliceRadioMessage['tone'],
    currentTimeSec: number,
    throttleKey?: string,
    throttleSec = 4.0
  ): void {
    if (throttleKey) {
      const prev = this.lastRadioTimeByKey.get(throttleKey) ?? -999;
      if (currentTimeSec - prev < throttleSec) return;
      this.lastRadioTimeByKey.set(throttleKey, currentTimeSec);
    }

    this.radioFeed.unshift({
      id: `rad_${this.nextRadioId++}`,
      sender,
      text,
      tone,
      timestampSec: currentTimeSec,
    });
    if (this.radioFeed.length > 5) {
      this.radioFeed.length = 5;
    }
  }

  receiveReport(report: WitnessReport, currentTimeSec: number): {
    starDelta: number;
    newWantedLevel: number;
    isNewIncident: boolean;
  } {
    const cfg = CRIME_CONFIGS[report.crimeType];
    const prevStars = this.wantedLevel;
    const isNewIncident = this.wantedLevel === 0 || !this.activeIncident;

    // Escalate heat (diminishing repeat spam for weapon_discharge within short window)
    const heatGain =
      report.crimeType === 'weapon_discharge' && this.wantedLevel >= 2
        ? Math.round(cfg.heat * 0.45)
        : cfg.heat;

    this.heat = Math.min(720, this.heat + heatGain);
    this.recomputeStars();

    // Enforce minimum stars for severe crimes
    if (this.wantedLevel < cfg.minStars) {
      this.setMinimumStars(cfg.minStars);
    }

    this.lastKnownPos = { ...report.location };
    this.suspectIdentified = this.suspectIdentified || report.suspectIdentified;
    if (report.vehicleId) {
      this.lastKnownVehicleId = report.vehicleId;
      this.lastKnownVehicleName = report.vehicleName;
    } else if (report.source === 'police' || report.source === 'camera') {
      this.lastKnownVehicleId = null;
      this.lastKnownVehicleName = null;
    }

    if (report.source === 'police' || report.source === 'camera') {
      this.hasVisualContact = true;
      this.timeSinceVisualContactSec = 0;
      this.phase = 'PURSUIT';
      this.searchZone = null;
    } else if (this.phase === 'NONE' || this.phase === 'EVADED') {
      // Witness report opens a Search Zone at the crime scene until units establish visual contact
      const prof = this.getProfile();
      this.phase = 'SEARCH';
      this.timeSinceVisualContactSec = 2.5;
      this.searchZone = {
        center: { ...report.location },
        radius: prof.searchRadius,
        startedAtSec: currentTimeSec,
        durationSec: prof.searchDurationSec,
        remainingSec: prof.searchDurationSec,
      };
    } else if (this.phase === 'SEARCH' && this.searchZone) {
      // Fresh witness sighting updates the search center
      const prof = this.getProfile();
      this.searchZone.center = { ...report.location };
      this.searchZone.radius = prof.searchRadius;
      this.searchZone.remainingSec = Math.max(this.searchZone.remainingSec, prof.searchDurationSec * 0.8);
    }

    const streetSuffix = report.streetName ? ` em ${report.streetName}` : '';
    if (isNewIncident || !this.activeIncident) {
      this.activeIncident = {
        id: `inc_${this.nextIncidentId++}`,
        crimeType: report.crimeType,
        severity: cfg.severity,
        label: cfg.label,
        radioCode: cfg.radioCode,
        location: { ...report.location },
        streetName: report.streetName,
        suspectIdentified: report.suspectIdentified,
        lastKnownVehicleId: report.vehicleId,
        lastKnownVehicleName: report.vehicleName,
        witnessCount: 1,
        assignedUnits: [],
        status: this.hasVisualContact ? 'ACTIVE_PURSUIT' : 'SEARCHING',
        createdAtSec: currentTimeSec,
        updatedAtSec: currentTimeSec,
      };

      const sourceLabel =
        report.source === 'police'
          ? 'Unidade em campo'
          : report.source === 'camera'
            ? 'Câmera de segurança'
            : 'Denúncia 190';
      const vehNote = report.vehicleName ? ` (${report.vehicleName})` : ' (a pé)';
      this.pushRadio(
        'CENTRAL 190',
        `${cfg.radioCode} ${cfg.label}${streetSuffix}${vehNote} — ${sourceLabel}.`,
        'dispatch',
        currentTimeSec
      );
    } else {
      this.activeIncident.location = { ...report.location };
      this.activeIncident.streetName = report.streetName ?? this.activeIncident.streetName;
      this.activeIncident.witnessCount++;
      this.activeIncident.severity = Math.max(this.activeIncident.severity, cfg.severity);
      if (cfg.severity >= 3) {
        this.activeIncident.label = cfg.label;
        this.activeIncident.radioCode = cfg.radioCode;
      }
      this.activeIncident.lastKnownVehicleId = this.lastKnownVehicleId;
      this.activeIncident.lastKnownVehicleName = this.lastKnownVehicleName;
      this.activeIncident.status = this.hasVisualContact ? 'ACTIVE_PURSUIT' : 'SEARCHING';
      this.activeIncident.updatedAtSec = currentTimeSec;

      if (this.wantedLevel > prevStars) {
        const prof = this.getProfile();
        this.pushRadio(
          'CENTRAL 190',
          `Alerta elevado para ${this.wantedLevel}★ (${prof.coordinationLabel})${streetSuffix}.`,
          'alert',
          currentTimeSec,
          `star_${this.wantedLevel}`,
          2.0
        );
      }
    }

    return {
      starDelta: this.wantedLevel - prevStars,
      newWantedLevel: this.wantedLevel,
      isNewIncident,
    };
  }

  /**
   * Updates visual contact state each frame.
   * When police lose visual contact for > 2.2s, freezes lastKnownPos and initiates SEARCH mode.
   */
  updateVisualContact(
    dt: number,
    anyUnitSeesPlayer: boolean,
    playerPos: Vec2,
    playerVelocity: Vec2,
    playerVehicleId: string | null,
    playerVehicleName: string | null,
    currentTimeSec: number,
    concealedBonusMult = 1.0
  ): {
    enteredSearch: boolean;
    regainedVisual: boolean;
    evadedStar: boolean;
    fullyEvaded: boolean;
  } {
    let enteredSearch = false;
    let regainedVisual = false;
    let evadedStar = false;
    let fullyEvaded = false;

    if (this.wantedLevel <= 0) {
      this.phase = 'NONE';
      this.hasVisualContact = false;
      return { enteredSearch, regainedVisual, evadedStar, fullyEvaded };
    }

    if (anyUnitSeesPlayer) {
      const wasSearching = this.phase === 'SEARCH';
      this.hasVisualContact = true;
      this.timeSinceVisualContactSec = 0;
      this.lastKnownPos = { x: playerPos.x, y: playerPos.y };
      this.lastKnownVelocity = { x: playerVelocity.x, y: playerVelocity.y };
      this.lastKnownVehicleId = playerVehicleId;
      this.lastKnownVehicleName = playerVehicleName;
      this.phase = 'PURSUIT';
      this.searchZone = null;

      if (this.activeIncident) {
        this.activeIncident.location = { x: playerPos.x, y: playerPos.y };
        this.activeIncident.status = 'ACTIVE_PURSUIT';
        this.activeIncident.lastKnownVehicleId = playerVehicleId;
        this.activeIncident.lastKnownVehicleName = playerVehicleName;
        this.activeIncident.updatedAtSec = currentTimeSec;
      }

      if (wasSearching) {
        regainedVisual = true;
        this.pushRadio(
          'VIATURA',
          playerVehicleName
            ? `Suspeito localizado em ${playerVehicleName}! Retomando perseguição.`
            : 'Suspeito localizado a pé! Retomando perseguição.',
          'pursuit',
          currentTimeSec,
          'regain',
          3.0
        );
      }
    } else {
      this.timeSinceVisualContactSec += dt;

      // After 2.2s without visual contact, police lose sight and freeze lastKnownPos!
      if (this.phase === 'PURSUIT' && this.timeSinceVisualContactSec >= 2.2) {
        this.hasVisualContact = false;
        this.phase = 'SEARCH';
        enteredSearch = true;
        const prof = this.getProfile();
        const center = this.lastKnownPos ? { ...this.lastKnownPos } : { x: playerPos.x, y: playerPos.y };
        this.searchZone = {
          center,
          radius: prof.searchRadius,
          startedAtSec: currentTimeSec,
          durationSec: prof.searchDurationSec,
          remainingSec: prof.searchDurationSec,
        };
        if (this.activeIncident) {
          this.activeIncident.status = 'SEARCHING';
          this.activeIncident.updatedAtSec = currentTimeSec;
        }
        this.pushRadio(
          'VIATURA',
          `Contato visual perdido! Iniciando varredura num raio de ${Math.round(prof.searchRadius / 3)}m.`,
          'search',
          currentTimeSec,
          'lost_los',
          4.0
        );
      } else if (this.timeSinceVisualContactSec >= 2.2) {
        this.hasVisualContact = false;
      }

      // Advance search countdown while in SEARCH phase
      if (this.phase === 'SEARCH' && this.searchZone) {
        this.searchZone.remainingSec = Math.max(
          0,
          this.searchZone.remainingSec - dt * concealedBonusMult
        );

        if (this.searchZone.remainingSec <= 0) {
          const oldStars = this.wantedLevel;
          if (this.wantedLevel > 1) {
            // Step down 1 star gradually and continue a smaller sweep or clear if low
            this.wantedLevel = oldStars - 1;
            const prevProf = STAR_LEVEL_PROFILES[this.wantedLevel];
            this.heat = prevProf.heatThreshold + 10;
            this.searchZone.radius = prevProf.searchRadius;
            this.searchZone.durationSec = prevProf.searchDurationSec * 0.75;
            this.searchZone.remainingSec = this.searchZone.durationSec;
            evadedStar = true;
            this.pushRadio(
              'CENTRAL 190',
              `Buscas reduzidas para ${this.wantedLevel}★. Sem sinal do suspeito.`,
              'search',
              currentTimeSec,
              'stepdown',
              3.0
            );
          } else {
            // Fully evaded!
            this.clearWanted(currentTimeSec, true);
            evadedStar = true;
            fullyEvaded = true;
          }
        }
      }
    }

    return { enteredSearch, regainedVisual, evadedStar, fullyEvaded };
  }

  assignUnits(unitIds: string[]): void {
    if (this.activeIncident) {
      this.activeIncident.assignedUnits = unitIds;
    }
  }

  setMinimumStars(stars: number): void {
    const clamped = Math.max(1, Math.min(6, Math.round(stars)));
    const targetHeat = STAR_LEVEL_PROFILES[clamped].heatThreshold + 15;
    if (this.heat < targetHeat) {
      this.heat = targetHeat;
      this.recomputeStars();
    }
  }

  private recomputeStars(): void {
    if (this.heat <= 0) {
      this.wantedLevel = 0;
      return;
    }
    let stars = 1;
    for (let s = 6; s >= 1; s--) {
      if (this.heat >= STAR_LEVEL_PROFILES[s].heatThreshold) {
        stars = s;
        break;
      }
    }
    this.wantedLevel = stars;
  }

  getSearchRemainingRatio(): number {
    if (this.wantedLevel === 0) return 0;
    if (!this.searchZone || this.searchZone.durationSec <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.searchZone.remainingSec / this.searchZone.durationSec));
  }

  clearWanted(currentTimeSec = 0, evaded = false): void {
    this.heat = 0;
    this.wantedLevel = 0;
    this.hasVisualContact = false;
    this.timeSinceVisualContactSec = 0;
    this.lastKnownPos = null;
    this.lastKnownVelocity = { x: 0, y: 0 };
    this.lastKnownVehicleId = null;
    this.lastKnownVehicleName = null;
    this.suspectIdentified = false;
    this.searchZone = null;
    if (this.activeIncident) {
      this.activeIncident.status = 'RESOLVED';
      this.activeIncident = null;
    }
    this.phase = evaded ? 'EVADED' : 'NONE';
    if (evaded) {
      this.pushRadio(
        'CENTRAL 190',
        'Ocorrência encerrada — suspeito não localizado.',
        'clear',
        currentTimeSec
      );
    }
  }
}
