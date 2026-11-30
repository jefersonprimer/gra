export interface InputSnapshot {
  moveX: number;
  moveY: number;
  accelerate: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  handbrake: boolean;
  fireHeld: boolean;
  fireJustPressed: boolean;
  aimHeld: boolean;
  enterExitJustPressed: boolean;
  pauseJustPressed: boolean;
  weaponNextJustPressed: boolean;
  weaponPrevJustPressed: boolean;
  mapJustPressed: boolean;
  surrenderJustPressed: boolean;
  robInteractJustPressed: boolean;
  hornHeld: boolean;
  toggleHeadlightsJustPressed: boolean;
  toggleSirenJustPressed: boolean;
  sprintHeld: boolean;
  jumpJustPressed: boolean;
  mouseScreenX: number;
  mouseScreenY: number;
}

export class InputManager {
  private heldKeys = new Set<string>();
  private justPressedKeys = new Set<string>();
  private pointerDown = false;
  private pointerJustPressed = false;
  private rightPointerDown = false;
  private mouseX = 0;
  private mouseY = 0;
  private wheelDelta = 0;
  private attached = false;

  private onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (!this.heldKeys.has(code)) {
      this.justPressedKeys.add(code);
    }
    this.heldKeys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.heldKeys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
  };

  private onMouseDown = (e: MouseEvent): void => {
    // Ignore clicks on interactive HUD buttons
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, input, select, [data-ui-interactive="true"]')) {
      return;
    }
    if (e.button === 0) {
      if (!this.pointerDown) {
        this.pointerJustPressed = true;
      }
      this.pointerDown = true;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    } else if (e.button === 2) {
      this.rightPointerDown = true;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.pointerDown = false;
    } else if (e.button === 2) {
      this.rightPointerDown = false;
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, input, select, [data-ui-interactive="true"]')) {
      return;
    }
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    if (Math.abs(e.deltaY) > 4) {
      this.wheelDelta = e.deltaY > 0 ? 1 : -1;
    }
  };

  private onBlur = (): void => {
    this.clearAll();
  };

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onBlur);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.clearAll();
  }

  clearAll(): void {
    this.heldKeys.clear();
    this.justPressedKeys.clear();
    this.pointerDown = false;
    this.pointerJustPressed = false;
    this.rightPointerDown = false;
    this.wheelDelta = 0;
  }

  poll(): InputSnapshot {
    const up = this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp');
    const down = this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown');
    const left = this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft');
    const right = this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight');

    let moveX = (right ? 1 : 0) - (left ? 1 : 0);
    let moveY = (down ? 1 : 0) - (up ? 1 : 0);
    if (moveX !== 0 && moveY !== 0) {
      const inv = Math.SQRT1_2;
      moveX *= inv;
      moveY *= inv;
    }

    const snapshot: InputSnapshot = {
      moveX,
      moveY,
      accelerate: up,
      brake: down,
      steerLeft: left,
      steerRight: right,
      handbrake: this.heldKeys.has('Space'),
      fireHeld: this.pointerDown,
      fireJustPressed: this.pointerJustPressed,
      aimHeld: this.rightPointerDown,
      enterExitJustPressed: this.justPressedKeys.has('KeyE'),
      pauseJustPressed: this.justPressedKeys.has('Escape'),
      weaponNextJustPressed: this.justPressedKeys.has('KeyQ') || this.wheelDelta > 0,
      weaponPrevJustPressed: this.justPressedKeys.has('Tab') || this.wheelDelta < 0,
      mapJustPressed: this.justPressedKeys.has('KeyM'),
      surrenderJustPressed: this.justPressedKeys.has('KeyR'),
      robInteractJustPressed: this.justPressedKeys.has('KeyF'),
      hornHeld: this.heldKeys.has('KeyH') || this.heldKeys.has('KeyF'),
      toggleHeadlightsJustPressed: this.justPressedKeys.has('KeyL'),
      toggleSirenJustPressed: this.justPressedKeys.has('KeyG'),
      sprintHeld: this.heldKeys.has('ShiftLeft') || this.heldKeys.has('ShiftRight'),
      jumpJustPressed: this.justPressedKeys.has('Space'),
      mouseScreenX: this.mouseX,
      mouseScreenY: this.mouseY,
    };

    this.justPressedKeys.clear();
    this.pointerJustPressed = false;
    this.wheelDelta = 0;
    return snapshot;
  }
}
