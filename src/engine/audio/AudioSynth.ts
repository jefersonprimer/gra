import type { WeaponId } from '../core/Types';
import { audioSettings } from '../../systems/audio/AudioSettings';
import { soundManager3D } from '../../systems/audio/SoundManager3D';
import { VEHICLE_CATALOG } from '../../systems/vehicles/VehicleCatalog';

/**
 * Facade preserved for backwards compatibility across scenes & UI.
 * Routes all sound synthesis, spatialized audio, and mute state through SoundManager3D + AudioSettings.
 */
class AudioSynthService {
  unlock(): void {
    soundManager3D.unlock();
  }

  isMuted(): boolean {
    return audioSettings.isMasterMuted();
  }

  setMuted(muted: boolean): void {
    audioSettings.setChannelMuted('master', muted);
  }

  toggleMute(): boolean {
    return audioSettings.toggleChannelMuted('master');
  }

  playShot(weapon: WeaponId): void {
    const l = soundManager3D.engine.getListener();
    soundManager3D.playShot3D(weapon, l.x, l.y);
  }

  playCrash(intensity = 0.6): void {
    const l = soundManager3D.engine.getListener();
    soundManager3D.playVehicleCrash3D(l.x, l.y, intensity);
  }

  playExplosion(): void {
    const l = soundManager3D.engine.getListener();
    soundManager3D.playExplosion3D(l.x, l.y);
  }

  playDoorOpen(): void {
    const l = soundManager3D.engine.getListener();
    soundManager3D.playVehicleDoor('open', l.x, l.y);
  }

  playPickup(): void {
    soundManager3D.playUiSound('pickup');
  }

  playHorn(): void {
    const l = soundManager3D.engine.getListener();
    soundManager3D.playHorn(VEHICLE_CATALOG.vw_gol, l.x, l.y);
  }

  tickSiren(_wantedLevel: number, _nearestPoliceDist: number, _emergencyDist = Infinity): void {
    // Handled continuously per active emergency vehicle in SoundManager3D / VehicleAudioSystem
  }

  tickFootstep(): void {
    // Handled animation-synced per character stride in SoundManager3D / CharacterAudioSystem
  }

  playMissionComplete(): void {
    soundManager3D.playUiSound('mission_complete');
  }

  playMissionFail(): void {
    soundManager3D.playUiSound('mission_fail');
  }

  playRadioChirp(): void {
    soundManager3D.playPoliceRadio(false);
  }

  playBusted(): void {
    soundManager3D.playUiSound('busted');
  }
}

export const audioSynth = new AudioSynthService();
