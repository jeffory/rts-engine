/**
 * Where the sound comes out can be chosen in Chrome, and the types do not know
 * that yet. Other browsers ignore the option and have no `setSinkId`.
 */
declare global {
  interface AudioContextOptions {
    sinkId?: string | { type: "none" };
  }
  interface AudioContext {
    readonly sinkId?: string | object;
    setSinkId(sinkId: string): Promise<void>;
  }
}

/**
 * Reaching the speakers takes up to 140 ms, and a context that begins with them
 * holds the page up for as long. This one begins without any and gets them in
 * the background. What is played before `connected` is lost.
 */
export function openContext(): { context: AudioContext; connected: Promise<void> } {
  const context = new AudioContext({ latencyHint: "interactive", sinkId: { type: "none" } });
  const chooses = "setSinkId" in context;
  return { context, connected: chooses ? context.setSinkId("") : Promise.resolve() };
}
