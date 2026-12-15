import * as THREE from 'three';

const SKY = 0x62b8f5;
const EYE_SEPARATION = 0.064;

/**
 * Thin WebGLRenderer wrapper. Renders either a normal full-canvas view or a Google Cardboard
 * style side-by-side stereo pair (left eye = left half, right eye = right half).
 * There is no lens-distortion pass; the stereo views are plain perspective projections.
 */
export class CardboardRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly container: HTMLElement;
  private readonly stereo = new THREE.StereoCamera();
  private readonly size = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver | null;
  private readonly onWindowResize = () => this.resize();
  private vrEnabled = false;

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(SKY);

    // Each eye is half of the canvas, so the stereo aspect is half the full-canvas aspect.
    this.stereo.eyeSep = EYE_SEPARATION;
    this.stereo.aspect = 0.5;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    this.resize();
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('orientationchange', this.onWindowResize);
    this.resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(container);
  }

  setVrEnabled(enabled: boolean): void {
    this.vrEnabled = enabled;
  }

  isVrEnabled(): boolean {
    return this.vrEnabled;
  }

  getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false); // CSS size is driven by the container (100% x 100%)
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const r = this.renderer;
    r.getSize(this.size);
    const w = this.size.x;
    const h = this.size.y;

    // `camera.aspect` is always the full-canvas aspect; StereoCamera halves it per eye.
    const aspect = w / h;
    if (Math.abs(camera.aspect - aspect) > 1e-4) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }

    if (!this.vrEnabled) {
      r.setScissorTest(false);
      r.setViewport(0, 0, w, h);
      r.render(scene, camera);
      return;
    }

    scene.updateMatrixWorld();
    if (camera.parent === null) camera.updateMatrixWorld();
    this.stereo.update(camera);

    const half = Math.floor(w / 2);
    const prevAutoClear = r.autoClear;
    r.autoClear = false;
    r.setScissorTest(true);

    r.setScissor(0, 0, w, h);
    r.setViewport(0, 0, w, h);
    r.clear();

    r.setViewport(0, 0, half, h);
    r.setScissor(0, 0, half, h);
    r.render(scene, this.stereo.cameraL);

    r.setViewport(half, 0, w - half, h);
    r.setScissor(half, 0, w - half, h);
    r.render(scene, this.stereo.cameraR);

    r.setScissorTest(false);
    r.autoClear = prevAutoClear;
  }

  dispose(): void {
    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('orientationchange', this.onWindowResize);
    this.resizeObserver?.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
