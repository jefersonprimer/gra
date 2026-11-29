export class EngineLoop {
  private hitstopRemaining = 0;

  /** Clamps delta time in seconds to prevent simulation spikes on tab switch. */
  clampDelta(rawDeltaMs: number): number {
    return Math.min(Math.max(rawDeltaMs / 1000, 0), 0.05);
  }

  triggerHitstop(durationSec: number): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationSec);
  }

  stepHitstop(dt: number): boolean {
    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - dt);
      return true;
    }
    return false;
  }

  reset(): void {
    this.hitstopRemaining = 0;
  }
}
