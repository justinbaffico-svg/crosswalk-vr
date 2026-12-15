import * as THREE from 'three';
import type { LookMode } from '../types';

const DEG = Math.PI / 180;
const PITCH_LIMIT = 80 * DEG;
const TAP_DRAG_THRESHOLD_PX = 8;
const DRAG_RAD_PER_PX = 0.0035;
const LOCK_RAD_PER_PX = 0.0022;
const KEY_TURN_SPEED = 1.7; // rad/s
const GYRO_SMOOTHING = 40; // higher = tighter follow (1/s)
const GYRO_PROBE_MS = 800;

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
/** Camera looks out the back of the device, not the top: rotate -90 degrees about X. */
const Q_BACK = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);

const _euler = new THREE.Euler();
const _qDevice = new THREE.Quaternion();
const _qScreen = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();

type PermissionedDeviceOrientationEvent = {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

export interface HeadTrackerOptions {
  onTap?: () => void;
  onPointerLockChange?: (locked: boolean) => void;
}

function wrapPi(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * 3DoF look controls with no headset required.
 *
 * Conventions (Three.js world, -Z forward, +Y up):
 *  - `yaw` is rotation about +Y, positive = turn LEFT (counter-clockwise from above).
 *  - `pitch` is rotation about +X, positive = look UP.
 *  - `getYawPitch()` is measured relative to the base orientation, so (0, 0) = the scene's
 *    starting view.
 */
export class HeadTracker {
  onTap: (() => void) | null;
  onPointerLockChange: ((locked: boolean) => void) | null;

  private readonly target: HTMLElement;
  private enabled = true;

  // base orientation (scene start view)
  private baseYaw = 0;
  private basePitch = 0;

  // manual look offsets (mouse / touch / keyboard), relative to base
  private yaw = 0;
  private pitch = 0;

  // gyro
  private gyroActive = false;
  private gyroPermissionGranted = false;
  private hasSample = false;
  private alpha = 0;
  private beta = 0;
  private gamma = 0;
  private gyroYawOffset = 0; // set by recenter(): cancels the device's own heading
  private pendingRecenter = true;
  private snapNext = true;

  // output
  private outYaw = 0;
  private outPitch = 0;

  // pointer / drag state
  private activePointer: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private travelled = 0;
  private dragging = false;

  private readonly keys = new Set<string>();
  private disposed = false;

  constructor(target: HTMLElement, options: HeadTrackerOptions = {}) {
    this.target = target;
    this.onTap = options.onTap ?? null;
    this.onPointerLockChange = options.onPointerLockChange ?? null;

    target.style.touchAction = 'none';
    target.addEventListener('pointerdown', this.onPointerDown);
    target.addEventListener('pointermove', this.onPointerMove);
    target.addEventListener('pointerup', this.onPointerUp);
    target.addEventListener('pointercancel', this.onPointerCancel);
    document.addEventListener('pointerlockchange', this.onLockChange);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  // ------------------------------------------------------------------ public API

  getMode(): LookMode {
    return this.gyroActive ? 'gyro' : 'mouse';
  }

  isGyroSupported(): boolean {
    if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') return false;
    // Desktop Chrome exposes the event class but never delivers data; only advertise the gyro
    // on devices that look like phones/tablets (or iOS, which needs the permission prompt).
    return this.hasPermissionApi() || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }

  needsGyroPermission(): boolean {
    return this.hasPermissionApi() && !this.gyroPermissionGranted;
  }

  /**
   * Turns on gyro look. Must be called from a user gesture on iOS 13+ (it shows the permission
   * prompt). Resolves false if unsupported, denied, or no real sensor data arrives.
   */
  async enableGyro(): Promise<boolean> {
    if (this.gyroActive) return true;
    if (!this.isGyroSupported()) return false;

    // Keep the permission request as the first thing that happens so it stays inside the gesture.
    const doe = window.DeviceOrientationEvent as unknown as PermissionedDeviceOrientationEvent;
    if (typeof doe.requestPermission === 'function') {
      try {
        const result = await doe.requestPermission();
        if (result !== 'granted') return false;
        this.gyroPermissionGranted = true;
      } catch {
        return false;
      }
    }

    this.hasSample = false;
    window.addEventListener('deviceorientation', this.onDeviceOrientation);

    const gotData = await new Promise<boolean>((resolve) => {
      const start = performance.now();
      const poll = () => {
        if (this.hasSample) resolve(true);
        else if (performance.now() - start > GYRO_PROBE_MS || this.disposed) resolve(false);
        else setTimeout(poll, 30);
      };
      poll();
    });

    if (!gotData) {
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
      return false;
    }

    this.gyroActive = true;
    this.pendingRecenter = true;
    this.snapNext = true;
    this.yaw = 0;
    this.pitch = 0;
    if (document.pointerLockElement === this.target) document.exitPointerLock();
    return true;
  }

  disableGyro(): void {
    if (!this.gyroActive) {
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
      return;
    }
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    this.gyroActive = false;
    this.hasSample = false;
    // Carry the current view into mouse mode so the camera does not jump.
    this.yaw = this.outYaw;
    this.pitch = this.clampPitch(this.outPitch);
  }

  /** Sets the scene's starting view (only its yaw and pitch are used) and snaps to it. */
  setBaseOrientation(quat: THREE.Quaternion): void {
    _euler.setFromQuaternion(quat, 'YXZ');
    this.baseYaw = _euler.y;
    this.basePitch = _euler.x;
    this.recenter();
    this.snapNext = true;
  }

  /**
   * Re-aligns "forward" with the scene's starting direction: whatever way the player is
   * physically facing right now becomes the scene's forward. Also clears mouse/key offsets.
   */
  recenter(): void {
    this.yaw = 0;
    this.pitch = 0;
    this.pendingRecenter = true;
    if (!this.gyroActive) this.snapNext = true;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.endDrag();
      if (document.pointerLockElement === this.target) document.exitPointerLock();
    }
  }

  isPointerLocked(): boolean {
    return document.pointerLockElement === this.target;
  }

  togglePointerLock(): void {
    if (this.isPointerLocked()) {
      document.exitPointerLock();
    } else if (this.enabled && !this.gyroActive && typeof this.target.requestPointerLock === 'function') {
      try {
        // Newer browsers return a promise that can reject (e.g. no user gesture).
        const result = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
        result?.catch?.(() => undefined);
      } catch {
        /* ignored */
      }
    }
  }

  getYawPitch(): { yaw: number; pitch: number } {
    return { yaw: this.outYaw, pitch: this.outPitch };
  }

  /** Writes the current head orientation to `camera.quaternion` (position is untouched). */
  update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.enabled) return;

    // Keyboard turning works in both modes (handy for desktop testing of the gyro path).
    if (this.keys.size) {
      const turn = (this.keyHeld('ArrowLeft', 'KeyA') ? 1 : 0) - (this.keyHeld('ArrowRight', 'KeyD') ? 1 : 0);
      const tilt = (this.keyHeld('ArrowUp', 'KeyW') ? 1 : 0) - (this.keyHeld('ArrowDown', 'KeyS') ? 1 : 0);
      this.yaw = wrapPi(this.yaw + turn * KEY_TURN_SPEED * dt);
      if (!this.gyroActive) this.pitch = this.clampPitch(this.pitch + tilt * KEY_TURN_SPEED * dt);
    }

    if (this.gyroActive && this.hasSample) {
      this.computeDeviceQuat(_qDevice);

      if (this.pendingRecenter) {
        _euler.setFromQuaternion(_qDevice, 'YXZ');
        this.gyroYawOffset = -_euler.y;
        this.pendingRecenter = false;
      }

      _qYaw.setFromAxisAngle(Y_AXIS, this.baseYaw + this.gyroYawOffset + this.yaw);
      _qTarget.multiplyQuaternions(_qYaw, _qDevice);

      if (this.snapNext) {
        camera.quaternion.copy(_qTarget);
        this.snapNext = false;
      } else {
        camera.quaternion.slerp(_qTarget, 1 - Math.exp(-GYRO_SMOOTHING * Math.max(dt, 0)));
      }

      _euler.setFromQuaternion(camera.quaternion, 'YXZ');
      this.outYaw = wrapPi(_euler.y - this.baseYaw);
      this.outPitch = _euler.x - this.basePitch;
      return;
    }

    this.pitch = this.clampPitch(this.pitch);
    _euler.set(this.basePitch + this.pitch, this.baseYaw + this.yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(_euler);
    this.snapNext = false;
    this.outYaw = this.yaw;
    this.outPitch = this.pitch;
  }

  dispose(): void {
    this.disposed = true;
    const t = this.target;
    t.removeEventListener('pointerdown', this.onPointerDown);
    t.removeEventListener('pointermove', this.onPointerMove);
    t.removeEventListener('pointerup', this.onPointerUp);
    t.removeEventListener('pointercancel', this.onPointerCancel);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    if (document.pointerLockElement === t) document.exitPointerLock();
    this.gyroActive = false;
    this.keys.clear();
    this.onTap = null;
    this.onPointerLockChange = null;
  }

  // ------------------------------------------------------------------ gyro internals

  private hasPermissionApi(): boolean {
    if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') return false;
    return typeof (window.DeviceOrientationEvent as unknown as PermissionedDeviceOrientationEvent).requestPermission === 'function';
  }

  private readonly onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null && e.beta === null && e.gamma === null) return; // desktop: empty event
    this.alpha = e.alpha ?? 0;
    this.beta = e.beta ?? 0;
    this.gamma = e.gamma ?? 0;
    this.hasSample = true;
  };

  private getScreenAngle(): number {
    const so = window.screen?.orientation;
    if (so && typeof so.angle === 'number') return so.angle;
    const legacy = (window as unknown as { orientation?: number }).orientation;
    return typeof legacy === 'number' ? legacy : 0;
  }

  /**
   * Device Euler angles -> camera quaternion in a Y-up world. This is the standard W3C
   * alpha/beta/gamma ('ZXY' intrinsic) conversion, then:
   *  1. rotate so the camera looks out of the back of the device (-90 degrees about X), and
   *  2. undo the current screen rotation so landscape/portrait both read correctly.
   * With the device upright in portrait and alpha = 0 the camera looks down -Z.
   */
  private computeDeviceQuat(out: THREE.Quaternion): void {
    _euler.set(this.beta * DEG, this.alpha * DEG, -this.gamma * DEG, 'YXZ');
    out.setFromEuler(_euler);
    out.multiply(Q_BACK);
    out.multiply(_qScreen.setFromAxisAngle(Z_AXIS, -this.getScreenAngle() * DEG));
  }

  // ------------------------------------------------------------------ pointer / keyboard

  private clampPitch(pitch: number): number {
    const lo = -PITCH_LIMIT - this.basePitch;
    const hi = PITCH_LIMIT - this.basePitch;
    return Math.min(hi, Math.max(lo, pitch));
  }

  private keyHeld(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  private endDrag(): void {
    if (this.activePointer !== null) {
      try {
        this.target.releasePointerCapture(this.activePointer);
      } catch {
        /* pointer already gone */
      }
    }
    this.activePointer = null;
    this.dragging = false;
    this.travelled = 0;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled || this.activePointer !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.activePointer = e.pointerId;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.travelled = 0;
    this.dragging = false;
    try {
      this.target.setPointerCapture(e.pointerId);
    } catch {
      /* ignored */
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;

    if (this.isPointerLocked()) {
      // FPS style: moving right turns right, moving up looks up.
      this.yaw = wrapPi(this.yaw - e.movementX * LOCK_RAD_PER_PX);
      if (!this.gyroActive) this.pitch = this.clampPitch(this.pitch - e.movementY * LOCK_RAD_PER_PX);
      return;
    }

    if (e.pointerId !== this.activePointer) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.travelled += Math.hypot(dx, dy);

    // Short wobbles under the threshold stay taps; once past it the drag looks around.
    if (!this.dragging) {
      if (this.travelled < TAP_DRAG_THRESHOLD_PX) return;
      this.dragging = true;
      return;
    }
    if (this.gyroActive) return; // the phone itself is the look control
    // "Grab the world": dragging right turns the view left.
    this.yaw = wrapPi(this.yaw + dx * DRAG_RAD_PER_PX);
    this.pitch = this.clampPitch(this.pitch + dy * DRAG_RAD_PER_PX);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.isPointerLocked()) {
      if (this.enabled && e.button === 0) this.onTap?.();
      return;
    }
    if (e.pointerId !== this.activePointer) return;
    const wasTap = this.enabled && (this.travelled < TAP_DRAG_THRESHOLD_PX || this.gyroActive);
    this.endDrag();
    if (wasTap) this.onTap?.();
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.activePointer) this.endDrag();
  };

  private readonly onLockChange = (): void => {
    const locked = this.isPointerLocked();
    if (locked) this.endDrag();
    this.onPointerLockChange?.(locked);
  };

  private isTypingTarget(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || this.isTypingTarget(e)) return;
    const isArrow = e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown';
    const isWasd = e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'KeyW' || e.code === 'KeyS';
    if (isArrow) e.preventDefault();
    if (isArrow || isWasd) this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.endDrag();
  };
}
