import Phaser from 'phaser';

export type PedestrianBehaviorState =
  | 'Walking'
  | 'WindowShopping'
  | 'Chatting'
  | 'WaitingLight'
  | 'Crossing'
  | 'Avoiding'
  | 'Fleeing'
  | 'Reacting';

export type PedestrianPersonality = 'commuter' | 'shopper' | 'stroller' | 'social';

export class PedestrianEntity {
  readonly id: string;
  readonly sprite: Phaser.GameObjects.Image;
  readonly variant: string;
  readonly radius = 9;
  readonly personality: PedestrianPersonality;
  readonly baseWalkSpeed: number;

  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  health = 35;
  alive = true;

  state: PedestrianBehaviorState = 'Walking';
  routeNodeIds: string[] = [];
  routeIndex = 0;

  pauseTimer = 0;
  lookAngle = 0;
  chatCooldown = 0;
  chatPartnerId: string | null = null;
  fleeTimer = 0;
  fleeFromX = 0;
  fleeFromY = 0;
  reactTimer = 0;
  aiTickOffset = Math.random() * 0.12;
  placedId?: string;
  fixedGuard = false;
  spawnOrigin?: { x: number; y: number };
  spawnAngle = 0;
  private animTimer = Math.random() * 4;

  constructor(
    scene: Phaser.Scene,
    id: string,
    variant: string,
    x: number,
    y: number,
    personality?: PedestrianPersonality
  ) {
    this.id = id;
    this.variant = variant;
    this.x = x;
    this.y = y;

    const personalities: PedestrianPersonality[] = ['commuter', 'shopper', 'stroller', 'social'];
    this.personality =
      personality ?? personalities[Math.floor(Math.random() * personalities.length)];

    this.baseWalkSpeed =
      this.personality === 'commuter'
        ? 58 + Math.random() * 14
        : this.personality === 'stroller'
          ? 38 + Math.random() * 10
          : 46 + Math.random() * 14;

    this.sprite = scene.add.image(x, y, `char_${variant}_0`).setDepth(14);
  }

  scareFrom(sourceX: number, sourceY: number, duration = 4.5): void {
    this.fleeTimer = Math.max(this.fleeTimer, duration);
    this.fleeFromX = sourceX;
    this.fleeFromY = sourceY;
    this.pauseTimer = 0;
    this.chatPartnerId = null;
    this.state = 'Fleeing';
  }

  reactToEvent(sourceX: number, sourceY: number, duration = 2.0): void {
    if (this.fleeTimer > 0) return;
    this.reactTimer = Math.max(this.reactTimer, duration);
    this.lookAngle = Math.atan2(sourceY - this.y, sourceX - this.x);
    this.state = 'Reacting';
  }

  applyMotion(
    dt: number,
    vx: number,
    vy: number,
    worldWidth: number,
    worldHeight: number,
    facingAngle?: number
  ): void {
    if (!this.alive) return;
    this.vx = vx;
    this.vy = vy;
    this.x = Phaser.Math.Clamp(this.x + vx * dt, 16, worldWidth - 16);
    this.y = Phaser.Math.Clamp(this.y + vy * dt, 16, worldHeight - 16);

    const speed = Math.hypot(vx, vy);
    if (speed > 4) {
      this.angle = Math.atan2(vy, vx);
      this.animTimer += dt * (speed > 100 ? 13 : speed > 62 ? 9 : 6.5);
    } else {
      if (facingAngle !== undefined) {
        this.angle = facingAngle;
      }
      this.animTimer = 0;
    }

    const frame = speed > 4 ? Math.floor(this.animTimer) % 4 : 0;
    this.sprite.setPosition(this.x, this.y);
    this.sprite.setRotation(this.angle);
    this.sprite.setTexture(`char_${this.variant}_${frame}`);
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    this.sprite.setTint(0xff4444);
    this.sprite.scene.time.delayedCall(70, () => {
      if (this.alive && this.sprite.active) this.sprite.clearTint();
    });
    if (this.health <= 0) {
      this.alive = false;
      this.sprite.setTint(0x7f1d1d);
      this.sprite.setAlpha(0.55);
      this.sprite.setDepth(6);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.sprite.destroy();
  }
}
