/**
 * Short words and signs on top of the picture, sharp at any size of the page. All
 * of them are painted once into one picture, and the graphics card copies them
 * from it.
 */

import * as THREE from "three";
import { prepareInstances, uploadInstances } from "./instances.ts";

const MOST = 512;
/** Of the picture with all words, in real pixels. */
const [WIDE, HIGH] = [512, 256];
/** In pixels of the page: the letters, signs, their dark edge, and a whole line. */
const [SIZE, SIGN, EDGE, LINE] = [14, 15, 2, 19];
/** How wide and high signs are drawn. */
const SIGN_UNITS = 24;
const FONT = "D-DIN";
const DARK = 0x14110d;

interface Cell {
  x: number;
  y: number;
  width: number;
}

/**
 * Finds a place for words of these widths in lines of equal height. One pixel
 * stays free between them. What does not fit has no place.
 */
export function pack(
  widths: readonly number[],
  line: number,
  wide: number,
  high: number,
): ({ x: number; y: number } | undefined)[] {
  let [x, y] = [0, 0];
  return widths.map((width) => {
    const next = x > 0 && x + width > wide;
    const at = next ? { x: 0, y: y + line + 1 } : { x, y };
    if (width > wide || at.y + line > high) return undefined;
    [x, y] = [at.x + width + 1, at.y];
    return at;
  });
}

export class Glyphs {
  readonly object: THREE.InstancedMesh;
  readonly #words: () => readonly string[];
  readonly #signs: Readonly<Record<string, string>>;
  readonly #canvas = document.createElement("canvas");
  readonly #picture: THREE.CanvasTexture;
  readonly #page = new THREE.Vector2(1, 1);
  readonly #places = new THREE.InstancedBufferAttribute(new Float32Array(4 * MOST), 4);
  readonly #cells = new Map<string, Cell>();
  /** What the picture was last painted from. */
  #painted: { words: readonly string[]; ratio: number } | undefined;
  #ratio = 1;

  /**
   * `words` is everything that may be asked for, and returns the same list until
   * that changes. A word that is in `signs` is drawn along these lines instead.
   */
  constructor(words: () => readonly string[], signs: Readonly<Record<string, string>> = {}) {
    [this.#words, this.#signs] = [words, signs];
    [this.#canvas.width, this.#canvas.height] = [WIDE, HIGH];
    this.#picture = new THREE.CanvasTexture(this.#canvas);
    this.#picture.flipY = this.#picture.generateMipmaps = false;
    this.#picture.minFilter = this.#picture.magFilter = THREE.NearestFilter;
    const shape = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
    this.#places.setUsage(THREE.DynamicDrawUsage);
    shape.setAttribute("place", this.#places);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        page: { value: this.#page },
        picture: { value: this.#picture },
        dark: { value: new THREE.Color(DARK) },
      },
      // The copies are placed in pixels, from the top left corner.
      vertexShader: `
        uniform vec2 page;
        attribute vec4 place;
        varying vec2 vAt;
        varying vec3 vColour;
        void main() {
          vec2 at = (instanceMatrix * vec4(position, 1.0)).xy / page;
          gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
          vAt = place.xy + position.xy * place.zw;
          vColour = instanceColor;
        }`,
      // Red is the word itself, and green the edge around it.
      fragmentShader: `
        uniform sampler2D picture;
        uniform vec3 dark;
        varying vec2 vAt;
        varying vec3 vColour;
        void main() {
          vec4 ink = texture2D(picture, vAt);
          gl_FragColor = vec4(mix(dark, vColour, ink.r), max(ink.r, ink.g));
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.object = new THREE.InstancedMesh(shape, material, MOST);
    prepareInstances(this.object);
    this.object.renderOrder = 101;
    // Until it is there, letters would be painted in another font.
    void document.fonts.load(`700 ${SIZE}px "${FONT}"`).then(() => {
      this.#painted = undefined;
    });
  }

  /** The height of a line in real pixels. */
  get line(): number {
    return Math.round(LINE * this.#ratio);
  }

  /** The page in real pixels, and how many of them are in one of its own. */
  start(width: number, height: number, ratio: number): void {
    this.object.count = 0;
    this.#page.set(width, height);
    const words = this.#words();
    if (this.#painted?.words === words && this.#painted.ratio === ratio) return;
    this.#painted = { words, ratio };
    this.#ratio = ratio;
    this.#paint(words);
  }

  /** How wide a word is, with its edge. */
  width(word: string): number {
    return this.#cells.get(word)?.width ?? 0;
  }

  /** Puts a word with its top left corner at whole pixels. */
  add(word: string, left: number, top: number, hex: number): void {
    const { object, line } = this;
    const cell = this.#cells.get(word);
    if (!cell || object.count === MOST) return;
    const { x, y, width } = cell;
    object.setMatrixAt(object.count, matrix.makeScale(width, line, 1).setPosition(left, top, 0));
    object.setColorAt(object.count, colour.setHex(hex));
    this.#places.setXYZW(object.count, x / WIDE, y / HIGH, width / WIDE, line / HIGH);
    object.count++;
  }

  finish(): void {
    if (this.object.count > 0) this.#places.needsUpdate = true;
    uploadInstances(this.object);
  }

  #paint(words: readonly string[]): void {
    const pen = this.#canvas.getContext("2d");
    if (!pen) return;
    const [edge, line] = [Math.round(EDGE * this.#ratio), this.line];
    pen.globalCompositeOperation = "source-over";
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, WIDE, HIGH);
    pen.globalCompositeOperation = "lighter";
    pen.font = `700 ${SIZE * this.#ratio}px "${FONT}", sans-serif`;
    pen.textBaseline = "middle";
    pen.lineJoin = "round";
    pen.lineWidth = 2 * edge;
    pen.strokeStyle = "#0f0";
    pen.fillStyle = "#f00";
    const widths = words.map((word) => {
      const bare = this.#signs[word] ? SIGN * this.#ratio : pen.measureText(word).width;
      return Math.ceil(bare) + 2 * edge;
    });
    this.#cells.clear();
    pack(widths, line, WIDE, HIGH).forEach((at, i) => {
      const [word = "", width = 0] = [words[i], widths[i]];
      if (!at) {
        console.error(`there is no room for the word "${word}"`);
        return;
      }
      this.#cells.set(word, { ...at, width });
      const [x, y] = [at.x + edge, at.y + Math.round(line / 2)];
      const sign = this.#signs[word];
      if (sign === undefined) {
        pen.strokeText(word, x, y);
        pen.fillText(word, x, y);
        return;
      }
      const scale = (SIGN * this.#ratio) / SIGN_UNITS;
      const lines = new Path2D(sign);
      pen.save();
      pen.translate(x, y - (SIGN * this.#ratio) / 2);
      pen.scale(scale, scale);
      pen.lineWidth = (2 * edge) / scale;
      pen.stroke(lines);
      pen.fill(lines);
      pen.restore();
    });
    this.#picture.needsUpdate = true;
  }
}

const matrix = new THREE.Matrix4();
const colour = new THREE.Color();
