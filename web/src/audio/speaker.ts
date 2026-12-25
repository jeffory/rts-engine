/** Does with Web Audio what the mixer has decided. Decides nothing itself. */

import { LOOPS, type LoopName } from "./catalogue.ts";
import type { LoopLevel } from "./loop-levels.ts";
import type { Play } from "./mixer.ts";

/** What a file holds once it is decoded. */
export interface Recording {
  buffer: AudioBuffer;
  /** Where it begins to be heard, in seconds. Decoders add silence before that. */
  from: number;
}

/** Of the battle, and of the page. */
export const VOICES = { battle: 32, page: 4 } as const;
export type Bus = keyof typeof VOICES;

/** Every loop file has this much of its end before its beginning. */
export const LEAD_SECONDS = 0.1;
/** What a voice takes to fall silent when it is needed elsewhere. */
const CUT_SECONDS = 0.004;
/** How slowly loops follow what they are told. */
const FOLLOW_SECONDS = 0.12;
/** Louder than this is bent, so that nothing ever clips. */
const [BENDS_AT, MOST] = [0.7, 0.97];
/** Loops are not told anything new for less than this. */
const NOTICED = 0.002;

interface Press {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  /**
   * Browsers turn the output up by a fixed amount to make up for what is taken
   * away. This is that amount in decibels, and how much a quiet sound should
   * be lifted instead.
   */
  makeup: number;
  lift: number;
}
/** Holds the battle together: the louder it gets, the less each shot adds. */
const GLUE: Press = {
  ...{ threshold: -22, knee: 14, ratio: 4, attack: 0.004, release: 0.2 },
  makeup: 6.74,
  lift: 9.5,
};
/** Stops what gets through that. */
const LIMITER: Press = {
  ...{ threshold: -7, knee: 3, ratio: 20, attack: 0.001, release: 0.09 },
  makeup: 3.48,
  lift: 0,
};

/** One way through the graph. The nodes are kept. Only the source is new each time. */
interface Lane {
  source: AudioBufferSourceNode | undefined;
  readonly filter: BiquadFilterNode;
  readonly gain: GainNode;
  readonly pan: StereoPannerNode;
}

interface Loop {
  left: GainNode;
  right: GainNode;
  sources: AudioBufferSourceNode[];
  /** What it was last told. */
  told: LoopLevel;
}

export class Speaker {
  readonly #context: BaseAudioContext;
  readonly #volume: GainNode;
  readonly #buses: Record<Bus, GainNode>;
  /** Two for each voice, in turn: one fades out while the other begins. */
  readonly #lanes: Record<Bus, Lane[]>;
  readonly #turns: Record<Bus, Uint8Array>;
  readonly #loops = new Map<LoopName, Loop>();

  constructor(context: BaseAudioContext) {
    this.#context = context;
    this.#volume = new GainNode(context, { gain: 0 });
    this.#buses = { battle: new GainNode(context), page: new GainNode(context) };
    const both = new GainNode(context);
    press(this.#buses.battle, GLUE).connect(both);
    this.#buses.page.connect(both);
    press(both, LIMITER)
      .connect(new WaveShaperNode(context, { curve: softCurve() }))
      .connect(this.#volume)
      .connect(context.destination);
    this.#lanes = { battle: this.#makeLanes("battle"), page: this.#makeLanes("page") };
    this.#turns = {
      battle: new Uint8Array(VOICES.battle),
      page: new Uint8Array(VOICES.page),
    };
  }

  /** From 0 to 1. */
  set volume(volume: number) {
    // The ear hears steps of power, not of amplitude.
    this.#volume.gain.setTargetAtTime(volume ** 2, this.#context.currentTime, 0.015);
  }

  play(bus: Bus, play: Play, { buffer, from }: Recording): void {
    const { voice, at } = play;
    const turn = this.#turns[bus][voice] ?? 0;
    this.#turns[bus][voice] = 1 - turn;
    const [old, lane] = [
      this.#lanes[bus][2 * voice + turn],
      this.#lanes[bus][2 * voice + 1 - turn],
    ];
    if (!lane || !old) return;
    if (old.source) {
      old.gain.gain.setTargetAtTime(0, at, CUT_SECONDS);
      old.source.stop(at + 8 * CUT_SECONDS);
      old.source = undefined;
    }
    lane.filter.frequency.setValueAtTime(play.cutoff, at);
    lane.gain.gain.cancelScheduledValues(at);
    lane.gain.gain.setValueAtTime(play.gain, at);
    lane.pan.pan.setValueAtTime(play.pan, at);
    lane.source?.disconnect();
    lane.source = new AudioBufferSourceNode(this.#context, { buffer, playbackRate: play.rate });
    lane.source.connect(lane.filter);
    lane.source.start(at, from);
  }

  /** Ends everything that is playing, except the loops. */
  hush(): void {
    const now = this.#context.currentTime;
    for (const lane of [...this.#lanes.battle, ...this.#lanes.page]) {
      lane.gain.gain.setTargetAtTime(0, now, CUT_SECONDS);
      lane.source?.stop(now + 8 * CUT_SECONDS);
      lane.source = undefined;
    }
  }

  /** Starts a loop, silently. It runs twice, half a round apart, once for each ear. */
  addLoop(name: LoopName, buffer: AudioBuffer): void {
    if (this.#loops.has(name)) return;
    const { seconds } = LOOPS[name];
    const side = (pan: number, offset: number) => {
      const source = new AudioBufferSourceNode(this.#context, {
        buffer,
        loop: true,
        loopStart: LEAD_SECONDS,
        loopEnd: LEAD_SECONDS + seconds,
      });
      const gain = new GainNode(this.#context, { gain: 0 });
      source
        .connect(gain)
        .connect(new StereoPannerNode(this.#context, { pan }))
        .connect(this.#buses.battle);
      source.start(0, LEAD_SECONDS + offset);
      return { source, gain };
    };
    const [left, right] = [side(-1, 0), side(1, seconds / 2)];
    this.#loops.set(name, {
      left: left.gain,
      right: right.gain,
      sources: [left.source, right.source],
      told: { left: 0, right: 0, rate: 1 },
    });
  }

  setLoop(name: LoopName, level: LoopLevel, at = this.#context.currentTime): void {
    const loop = this.#loops.get(name);
    if (!loop) return;
    const { told } = loop;
    const change = Math.max(
      Math.abs(told.left - level.left),
      Math.abs(told.right - level.right),
      Math.abs(told.rate - level.rate),
    );
    const silent = level.left + level.right === 0 && told.left + told.right > 0;
    if (change < NOTICED && !silent) return;
    [told.left, told.right, told.rate] = [level.left, level.right, level.rate];
    loop.left.gain.setTargetAtTime(level.left, at, FOLLOW_SECONDS);
    loop.right.gain.setTargetAtTime(level.right, at, FOLLOW_SECONDS);
    for (const { playbackRate } of loop.sources) {
      playbackRate.setTargetAtTime(level.rate, at, 2 * FOLLOW_SECONDS);
    }
  }

  #makeLanes(bus: Bus): Lane[] {
    return Array.from({ length: 2 * VOICES[bus] }, () => {
      const filter = new BiquadFilterNode(this.#context, { type: "lowpass", Q: 0.5 });
      const gain = new GainNode(this.#context, { gain: 0 });
      const pan = new StereoPannerNode(this.#context);
      filter.connect(gain).connect(pan).connect(this.#buses[bus]);
      return { source: undefined, filter, gain, pan };
    });
  }
}

function press(input: AudioNode, { makeup, lift, ...shape }: Press): AudioNode {
  const { context } = input;
  const gain = 10 ** ((lift - makeup) / 20);
  return input
    .connect(new DynamicsCompressorNode(context, shape))
    .connect(new GainNode(context, { gain }));
}

/** Straight up to a point, then ever flatter. Nothing comes out above `MOST`. */
export function softCurve(points = 4097): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const room = MOST - BENDS_AT;
  for (let i = 0; i < points; i++) {
    const x = (2 * i) / (points - 1) - 1;
    const over = Math.abs(x) - BENDS_AT;
    curve[i] = over <= 0 ? x : Math.sign(x) * (BENDS_AT + room * Math.tanh(over / room));
  }
  return curve;
}
