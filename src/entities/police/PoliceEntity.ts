import Phaser from 'phaser';

export type EnforcerRole = 'police' | 'gang';

export class PoliceEntity {
  readonly id: string;
  readonly role: EnforcerRole;
  readonly sprite: Phaser.GameObjects.Image;
  readonly radius = 10;

  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  health: number;
  alive = true;
  fireCooldown = 0.5;
  private animTimer = 0;

  constructor(
    scene: Phaser.Scene,
    id: string,
    role: EnforcerRole,
    x: number,
    y: number,
    health = 60
  ) {
    this.id = id;
    this.role = role;
    this.x = x;
    this.y = y;
    this.health = health;
    const prefix = role === 'police' ? 'police' : 'gang';
    this.sprite = scene.add.image(x, y, `char_${prefix}_0`).setDepth(16);
  }

  updateAI(
    dt: number,
    targetX: number,
    targetY: number,
    worldWidth: number,
    worldHeight: number,
    onFire: (fromX: number, fromY: number, angle: number) => void
  ): void {
    if (!this.alive) return;

    const dx = targetX - this.x;
    const dy = targetY - this.y;
    const dist = Math.hypot(dx, dy) || 1;
    this.angle = Math.atan2(dy, dx);

    const stopDist = this.role === 'police' ? 140 : 125;
    const speed = this.role === 'police' ? 142 : 128;
    let moving = false;

    if (dist > stopDist) {
      this.vx = (dx / dist) * speed;
      this.vy = (dy / dist) * speed;
      this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 20, worldWidth - 20);
      this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 20, worldHeight - 20);
      moving = true;
    } else {
      this.vx = 0;
      this.vy = 0;
    }

    this.fireCooldown -= dt;
    if (dist < 330 && this.fireCooldown <= 0) {
      this.fireCooldown = this.role === 'police' ? 0.65 + Math.random() * 0.35 : 0.75 + Math.random() * 0.4;
      const spread = (Math.random() - 0.5) * 0.14;
      onFire(this.x + Math.cos(this.angle) * 12, this.y + Math.sin(this.angle) * 12, this.angle + spread);
    }

    if (moving) {
      this.animTimer += dt * 10;
    } else {
      this.animTimer = 0;
    }
    const frame = Math.floor(this.animTimer) % 4;
    const prefix = this.role === 'police' ? 'police' : 'gang';
    this.sprite.setPosition(this.x, this.y);
    this.sprite.setRotation(this.angle);
    this.sprite.setTexture(`char_${prefix}_${frame}`);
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
      this.sprite.setTint(0x52525b);
      this.sprite.setAlpha(0.5);
      this.sprite.setDepth(6);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.sprite.destroy();
  }
}
