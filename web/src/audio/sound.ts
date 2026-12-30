/** The sound of the game: listens to the battle and to the page, and plays it. */

import type { Alerts } from "../alerts.ts";
import type { Battle } from "../battle.ts";
import { shelf } from "../kept.ts";
import { keys } from "../keys.ts";
import type { Player } from "../player.ts";
import type { View } from "../render/view.ts";
import type { SimClient } from "../sim/client.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import { BattleCues } from "./battle-cues.ts";
import { LOOPS, type LoopName, type PageSound, type SoundName } from "./catalogue.ts";
import { openContext } from "./context.ts";
import { Ear } from "./hearing.ts";
import { LoopLevels } from "./loop-levels.ts";
import { type Heard, Mixer } from "./mixer.ts";
import { ALERT_SOUNDS, PageCues } from "./page-cues.ts";
import { Recordings } from "./recordings.ts";
import { SmokeCues } from "./smoke-cues.ts";
import { type Bus, Speaker, VOICES } from "./speaker.ts";
import { Volume } from "./volume.ts";

/** From here on an explosion is a dull boom. */
const FAR_M = 75;
/** How often the loops are set. In between they glide. */
const LOOPS_MS = 100;
/** A battle that stands still for this long is paused. */
const PAUSED_MS = 250;
/** Time for what is playing to fade before the sound card is let go. */
const FADE_MS = 120;
/** The page speaks from no place at all. */
const HERE: Heard = { gain: 1, pan: 0, cutoff: 20_000 };
const LOOP_NAMES = Object.keys(LOOPS) as LoopName[];

export class Sound {
  readonly volume = new Volume(shelf());

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  readonly #recordings = new Recordings();
  readonly #ear = new Ear();
  readonly #loops = new LoopLevels();
  readonly #cues: BattleCues;
  readonly #smoke: SmokeCues;
  readonly #answers = new PageCues((sound) => this.#answer(sound));
  readonly #mixers: Record<Bus, Mixer>;
  /** How often each sound was heard in this battle. */
  readonly #heard = new Map<SoundName, number>();

  /** There is none until the player has done something. Browsers insist on it. */
  #context: AudioContext | undefined;
  /** There is none until the context is connected, so that nothing is played into the void. */
  #speaker: Speaker | undefined;
  #info: unknown;
  /** When the battle last moved. */
  #moved = 0;
  /** When the loops are due, and whether they are being counted right now. */
  #nextLoops = 0;
  #counting = false;
  #still = true;
  #selection = -1;

  constructor(view: View, sim: SimClient, player: Player, battle: Battle, alerts: Alerts) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    const { seconds } = this.#recordings;
    this.#mixers = {
      battle: new Mixer(VOICES.battle, seconds),
      page: new Mixer(VOICES.page, seconds),
    };
    this.#cues = new BattleCues(
      (sound, x, z, delay, level) => this.#say(sound, x, z, delay, level),
      (loop, x, z, speed) => {
        if (this.#counting && this.#ear.listen(x, z)) this.#loops.add(loop, this.#ear, speed);
      },
      (x, z) => view.ground.surfaceAt(x, z),
    );
    this.#smoke = new SmokeCues(
      (sound, x, z) => this.#say(sound, x, z, 0, 1),
      (x, z, level) => {
        if (!this.#counting || !this.#ear.listen(x, z)) return;
        const { gain, pan } = this.#ear;
        this.#loops.add("smoke-hiss", { gain: gain * level, pan }, 0);
      },
    );
    this.volume.watch(() => this.#adjust());
    // Whoever has no other way out breaks through the ground.
    view.brokenOut = (x, z) => this.#say("collapse", x, z, 0, 0.6);
    player.ordered = (action) => this.#answers.ordered(action);
    player.refused = () => this.#answer("ui-refused");
    battle.happened = (what) => this.#answer(`ui-${what}`);
    alerts.raised = (kind) => this.#answer(ALERT_SOUNDS[kind]);

    // Any of these may be the first thing the browser accepts.
    for (const type of ["pointerdown", "pointerup", "keydown"]) {
      addEventListener(type, () => this.#wake(), { capture: true });
    }
    document.addEventListener("visibilitychange", () => this.#wake());
    addEventListener("keydown", (event) => {
      if (event.repeat || keys.wish(event) !== "sound") return;
      this.volume.change({ muted: !this.volume.muted });
    });
  }

  /** Call it once the battle is on screen. The game does not wait for it. */
  load(): void {
    void this.#recordings.load((name, buffer) => this.#speaker?.addLoop(name, buffer));
  }

  /** Call once per drawn frame. `elapsed` is time of the battle. */
  frame(now: number, events: readonly BattleEvent[], elapsed: number): void {
    const { info, playback } = this.#sim;
    if (info !== this.#info) this.#begin();
    this.#listenToPage();
    this.#ear.aim(this.#view.rig.pose, this.#view.spread);
    if (elapsed > 0) this.#moved = now;
    this.#still = now - this.#moved > PAUSED_MS;
    this.#counting = now >= this.#nextLoops && (elapsed > 0 || this.#still);
    if (this.#counting) this.#loops.begin();
    this.#cues.take(events);
    this.#cues.frame(playback.frame, elapsed, this.#player.structures.all);
    this.#cues.heave(this.#view.openings.heaves);
    this.#smoke.frame(this.#player.clouds.all, elapsed);
    if (this.#counting) this.#setLoops(now);
  }

  /** What is going on, for tests and the console. */
  get state() {
    const now = this.#context?.currentTime ?? 0;
    const { loading, missing } = this.#recordings;
    return {
      /** "off" until the player has touched the page and the speakers are there. */
      state: (this.#speaker && this.#context?.state) ?? "off",
      volume: this.volume.volume,
      muted: this.volume.muted,
      loading,
      missing,
      playing: [...this.#mixers.battle.playing(now), ...this.#mixers.page.playing(now)],
      heard: Object.fromEntries(this.#heard) as Partial<Record<SoundName, number>>,
      loops: Object.fromEntries(
        LOOP_NAMES.map((name) => {
          const { left, right } = this.#loops.of(name);
          return [name, left + right];
        }),
      ) as Record<LoopName, number>,
    };
  }

  /** For a new battle. */
  #begin(): void {
    this.#info = this.#sim.info;
    this.#cues.info = this.#sim.info;
    this.#cues.clear();
    this.#smoke.clear();
    this.#answers.clear();
    this.#heard.clear();
    this.#hush();
  }

  #hush(): void {
    this.#mixers.battle.clear();
    this.#mixers.page.clear();
    this.#speaker?.hush();
  }

  #listenToPage(): void {
    const { finished, selection } = this.#player;
    if (selection.version !== this.#selection) {
      this.#selection = selection.version;
      this.#answers.selected(selection.units);
    }
    // Elsewhere there is an alert once they are through with everything.
    if (finished.some(({ x, z }) => this.#view.sees(x, z))) this.#answer("ui-finished");
  }

  #say(sound: SoundName, x: number, z: number, delay: number, level: number): void {
    if (!this.#ear.listen(x, z)) return;
    const far = sound === "explosion" && this.#ear.away > FAR_M;
    this.#play("battle", far ? "explosion-far" : sound, this.#ear, delay, level);
  }

  #answer(sound: PageSound): void {
    this.#play("page", sound, HERE, 0, 1);
  }

  #play(bus: Bus, sound: SoundName, heard: Heard, delay: number, level: number): void {
    const [context, speaker] = [this.#context, this.#speaker];
    if (!context || !speaker || context.state !== "running" || this.volume.muted) return;
    const play = this.#mixers[bus].offer(sound, heard, context.currentTime, delay, level);
    const recording = play && this.#recordings.sounds.get(sound)?.[play.variant];
    if (!recording) return;
    speaker.play(bus, play, recording);
    this.#heard.set(sound, (this.#heard.get(sound) ?? 0) + 1);
  }

  #setLoops(now: number): void {
    this.#nextLoops = now + LOOPS_MS;
    if (!this.#still) this.#loops.add("wind", HERE, 0);
    this.#loops.end();
    for (const name of LOOP_NAMES) this.#speaker?.setLoop(name, this.#loops.of(name));
  }

  /** Starts, goes on or stops, whatever fits what the player wants and does. */
  #wake(): void {
    const silent = this.volume.muted || document.hidden;
    if (!this.#context) {
      // Asked any earlier, browsers refuse and complain.
      if (silent || navigator.userActivation?.isActive === false) return;
      void this.#open();
      return;
    }
    const { state } = this.#context;
    // A refusal is no harm: the next key or click asks again.
    if (silent && state === "running") this.#context.suspend().catch(() => {});
    else if (!silent && state !== "running") this.#context.resume().catch(() => {});
  }

  async #open(): Promise<void> {
    const { context, connected } = openContext();
    this.#context = context;
    try {
      await connected;
    } catch {
      // The next key or click tries again.
      this.#context = undefined;
      await context.close();
      return;
    }
    this.#speaker = new Speaker(context);
    this.#setVolume();
    for (const [name, buffer] of this.#recordings.loops) this.#speaker.addLoop(name, buffer);
  }

  #setVolume(): void {
    const { muted, volume } = this.volume;
    if (this.#speaker) this.#speaker.volume = muted ? 0 : volume / 100;
  }

  /** The player has moved the slider or muted. */
  #adjust(): void {
    this.#setVolume();
    if (!this.volume.muted) {
      this.#wake();
      return;
    }
    this.#hush();
    setTimeout(() => this.#wake(), FADE_MS);
  }
}
