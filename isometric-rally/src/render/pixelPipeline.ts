import * as THREE from 'three';
import type { BiomePrint } from '../core/types';
import { PAPER_FRAG, PLATE_FRAG, PRINT_FRAG, PRINT_VERT } from './printShader';
import { occlusionUniforms } from './materials';
import { packPrintLut, getActivePrint, roleRecipe } from './recipes';
import { DOT_PITCH, printLayout } from './printLayout';

export interface PixelSettings {
  /**
   * Target height of the low-res frame *across its short axis*; the integer scale is
   * derived from it. Keying off the short side keeps the world-metres-per-pixel — and so
   * the size of every on-screen object — identical in portrait and landscape: 633×293 in
   * landscape becomes 293×633 in portrait at the same integer scale and pixel count.
   */
  targetShort: number;
  /** Ben-Day dot pitch in CSS px; the print pass turns it into a cell in print pixels. */
  dotPitch: number;
  /** Upper bound on print pixels per cel pixel (Infinity = uncapped); the fill-rate lever. */
  maxPrintScale: number;
  /** Newsprint ink soak: fats dots, never blurs edges. */
  dotGain: number;
  /** Key plate (depth ink, hatching, spotting). Debug toggle. */
  ink: boolean;
  /** Ben-Day colour screens. Off prints the flat 64-colour separation. */
  dots: boolean;
  /** Procedural hatching/spotting on the deep shade steps. Key plate only. */
  hatch: boolean;
  /** Static 1–2 px CMY plate slip. Paper-anchored, never animated. */
  registration: boolean;
}

/**
 * Static plate slips in whole cel pixels; key plate and paper never move. Each plate
 * needs its own texel: fractional slips that round to the same texel collapse two
 * plates into one.
 */
const REG_C = new THREE.Vector2(-1, 0);
const REG_M = new THREE.Vector2(1, -1);
const REG_Y = new THREE.Vector2(0, 1);

/**
 * Renders the scene into a small cel target (recipe/step/flags, not colour),
 * resolves it into a cel-sized plate target (ink levels, key edges, rule bits),
 * then prints that through the Ben-Day/hatch/paper pass into a canvas
 * `printScale` times the cel size. The dots, hatch and dot edges resolve at that
 * finer print resolution while every scene pixel stays a whole block of print
 * pixels; CSS scales the canvas the rest of the way to the device. All the
 * neighbour taps live in the cel-sized plate pass, so the high-res pass reads
 * one plate texel and one paper texel per fragment.
 */
export class PixelPipeline {
  readonly settings: PixelSettings = {
    targetShort: 270,
    dotPitch: DOT_PITCH.fine,
    maxPrintScale: Infinity,
    dotGain: 0.12,
    ink: true,
    dots: true,
    hatch: true,
    registration: true,
  };
  width = 1;
  height = 1;
  scale = 1;
  /** Print pixels per cel pixel. */
  printScale = 1;
  /** Ben-Day cell in print pixels and the resulting pitch in device pixels. */
  cell = 4;
  pitchDevice = 0;
  private dpr = 0;
  private cssW = 0;
  private cssH = 0;
  private scroll = new THREE.Vector2();
  private target: THREE.WebGLRenderTarget;
  private plateTarget: THREE.WebGLRenderTarget;
  private plateScene = new THREE.Scene();
  private plateMat: THREE.ShaderMaterial;
  private paperTarget: THREE.WebGLRenderTarget;
  private paperScene = new THREE.Scene();
  private paperCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private paperMat: THREE.ShaderMaterial;
  private lutTexture: THREE.DataTexture;
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private postMat: THREE.ShaderMaterial;
  private print: BiomePrint = getActivePrint();

  constructor(private renderer: THREE.WebGLRenderer, private canvas: HTMLCanvasElement) {
    this.target = this.makeTarget(1, 1);
    this.plateTarget = this.makeDataTarget(1, 1);
    this.paperTarget = this.makeDataTarget(1, 1);
    this.lutTexture = this.makeLut();
    this.paperMat = new THREE.ShaderMaterial({
      vertexShader: PRINT_VERT,
      fragmentShader: PAPER_FRAG,
      uniforms: {
        uPaper: { value: new THREE.Vector3(0.87, 0.8, 0.59) },
        uPrintScale: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.paperScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.paperMat));
    this.plateMat = new THREE.ShaderMaterial({
      vertexShader: PRINT_VERT,
      fragmentShader: PLATE_FRAG,
      uniforms: {
        tCel: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        tLut: { value: this.lutTexture },
        uTexel: { value: new THREE.Vector2() },
        uScroll: { value: this.scroll },
        uNear: { value: 0 },
        uFar: { value: 1 },
        uAspect: { value: 1 },
        uRegistration: { value: 1 },
        uRegC: { value: REG_C },
        uRegM: { value: REG_M },
        uRegY: { value: REG_Y },
        uCarDepth: occlusionUniforms.uOccDepth,
        uBlobCenter: { value: new THREE.Vector2(-9999, -9999) },
        uBlobReach: { value: 0 },
        uBlobDepth: { value: 0 },
        uSkyTopRecipe: { value: 0 },
        uSkyLowRecipe: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.plateScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.plateMat));
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: PRINT_VERT,
      fragmentShader: PRINT_FRAG,
      uniforms: {
        tPlate: { value: this.plateTarget.texture },
        tPaper: { value: this.paperTarget.texture },
        uScroll: { value: this.scroll },
        uCell: { value: 4 },
        uPrintScale: { value: 1 },
        uDotRadius: { value: new THREE.Vector2() },
        uInk: { value: 1 },
        uDots: { value: 1 },
        uHatch: { value: 1 },
        uRegistration: { value: 1 },
        uRegC: { value: REG_C },
        uRegM: { value: REG_M },
        uRegY: { value: REG_Y },
        uCarCenter: occlusionUniforms.uOccCenter,
        uCarRadius: occlusionUniforms.uOccRadius,
        uOccStrength: occlusionUniforms.uOccStrength,
        uBlobCenter: { value: new THREE.Vector2(-9999, -9999) },
        uBlobStrength: { value: 0 },
        uBlobAxis: { value: new THREE.Vector2(1, 0) },
        uPaper: { value: new THREE.Vector3(0.87, 0.8, 0.59) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat));
    this.renderer.setPixelRatio(1);
  }

  private makeTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      generateMipmaps: false,
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
    });
    // The cel buffer is not colour: bytes must reach the print pass unconverted.
    t.texture.colorSpace = THREE.NoColorSpace;
    t.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    t.depthTexture.minFilter = THREE.NearestFilter;
    t.depthTexture.magFilter = THREE.NearestFilter;
    return t;
  }

  private makeDataTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      generateMipmaps: false,
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
    });
    t.texture.colorSpace = THREE.NoColorSpace;
    return t;
  }

  private makeLut(): THREE.DataTexture {
    const lut = packPrintLut(this.print);
    const texture = new THREE.DataTexture(
      lut.data,
      lut.width,
      lut.height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  /** Uploads a biome's LUT and sky slots. Call once per map load, before building it. */
  setPrint(print: BiomePrint): void {
    this.print = print;
    this.lutTexture.dispose();
    this.lutTexture = this.makeLut();
    this.plateMat.uniforms.tLut!.value = this.lutTexture;
    this.plateMat.uniforms.uSkyTopRecipe!.value = roleRecipe(print, 'skyTop');
    this.plateMat.uniforms.uSkyLowRecipe!.value = roleRecipe(print, 'skyLow');
    // PRINT composites in display space, so the paper tone stays sRGB-encoded.
    const paper = new THREE.Color(print.paper).convertLinearToSRGB();
    const paperVec = this.postMat.uniforms.uPaper!.value as THREE.Vector3;
    paperVec.set(paper.r, paper.g, paper.b);
    (this.paperMat.uniforms.uPaper!.value as THREE.Vector3).set(paper.r, paper.g, paper.b);
    this.bakePaper();
  }

  /** Bakes the static newsprint field once per resize / palette change. */
  private bakePaper(): void {
    if (this.width < 2 || this.height < 2) return;
    this.renderer.setRenderTarget(this.paperTarget);
    this.renderer.render(this.paperScene, this.paperCam);
    this.renderer.setRenderTarget(null);
  }

  /** Call with the CSS size of the viewport. */
  resize(cssW: number, cssH: number, dpr: number): void {
    // The short side sets the scale, so rotating the phone keeps the same integer scale
    // and the same world-metres-per-pixel; only which axis is "long" changes.
    const layout = printLayout(
      cssW,
      cssH,
      dpr,
      this.settings.targetShort,
      this.settings.dotPitch,
      this.settings.maxPrintScale,
    );
    this.cssW = cssW;
    this.cssH = cssH;
    this.cell = layout.cell;
    this.pitchDevice = layout.pitchDevice;
    this.postMat.uniforms.uCell!.value = layout.cell;
    // iOS fires visualViewport resize continuously while the URL bar collapses, and a
    // real resize reallocates the framebuffer and depth texture, so ignore no-ops.
    if (
      layout.width === this.width &&
      layout.height === this.height &&
      layout.scale === this.scale &&
      layout.printScale === this.printScale &&
      dpr === this.dpr
    )
      return;
    this.width = layout.width;
    this.height = layout.height;
    this.scale = layout.scale;
    this.printScale = layout.printScale;
    this.dpr = dpr;
    this.renderer.setSize(layout.printWidth, layout.printHeight, false);
    this.canvas.style.width = `${(layout.width * layout.scale) / dpr}px`;
    this.canvas.style.height = `${(layout.height * layout.scale) / dpr}px`;
    this.target.setSize(layout.width, layout.height);
    this.plateTarget.setSize(layout.width, layout.height);
    this.paperTarget.setSize(layout.printWidth, layout.printHeight);
    this.plateMat.uniforms.uTexel!.value.set(1 / layout.width, 1 / layout.height);
    this.plateMat.uniforms.uAspect!.value = layout.width / layout.height;
    this.postMat.uniforms.uPrintScale!.value = layout.printScale;
    this.paperMat.uniforms.uPrintScale!.value = layout.printScale;
    this.bakePaper();
  }

  /** Re-derives the dot cell after a pitch change; no target is reallocated. */
  setDotPitch(pitchCss: number): void {
    this.settings.dotPitch = pitchCss;
    if (this.dpr > 0) this.resize(this.cssW, this.cssH, this.dpr);
  }

  setMaxPrintScale(cap: number): void {
    this.settings.maxPrintScale = cap;
    if (this.dpr > 0) this.resize(this.cssW, this.cssH, this.dpr);
  }

  /** Camera pan in target pixels, snapped: keeps the dot screens stuck to the world. */
  setScroll(x: number, y: number): void {
    this.scroll.set(x, y);
  }

  /**
   * Contact shadow in target pixels: ground point, 0..1 fade, the ground point's
   * view depth and the screen-space heading angle of the car's own ellipse.
   */
  setBlob(x: number, y: number, strength: number, depth: number, angle: number): void {
    const plate = this.plateMat.uniforms;
    const print = this.postMat.uniforms;
    plate.uBlobCenter!.value.set(x, y);
    plate.uBlobDepth!.value = depth;
    plate.uBlobReach!.value = strength > 0.05 ? Math.max(1, occlusionUniforms.uOccRadius.value * 0.55) * 1.1 : 0;
    print.uBlobCenter!.value.set(x, y);
    print.uBlobStrength!.value = strength;
    print.uBlobAxis!.value.set(Math.cos(angle), Math.sin(angle));
  }

  render(scene: THREE.Scene, camera: THREE.OrthographicCamera): void {
    const plate = this.plateMat.uniforms;
    plate.uNear!.value = camera.near;
    plate.uFar!.value = camera.far;
    plate.uRegistration!.value = this.settings.registration ? 1 : 0;
    const u = this.postMat.uniforms;
    // Newsprint soaks ink outward: 25% prints ~34%, 50% ~62%. Radii are in cells.
    const gain = (c: number): number => c + this.settings.dotGain * 4 * c * (1 - c);
    u.uDotRadius!.value.set(Math.sqrt(gain(0.25) / Math.PI), Math.sqrt((1 - gain(0.5)) / Math.PI));
    u.uInk!.value = this.settings.ink ? 1 : 0;
    u.uDots!.value = this.settings.dots ? 1 : 0;
    u.uHatch!.value = this.settings.hatch ? 1 : 0;
    u.uRegistration!.value = this.settings.registration ? 1 : 0;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(this.plateTarget);
    this.renderer.render(this.plateScene, this.postCam);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
  }
}
