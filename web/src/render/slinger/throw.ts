/** When the slinger draws back, when the lance leaves it, and when it has another. */

/** From the moment that the simulation says it throws until the lance leaves the fork. */
export const RELEASE_SECONDS = 0.18;
/** Whoever was not ready still draws back a little, and that is over by then. */
export const HASTY_SECONDS = 0.09;
/** The tail goes on for as long as this, stays there, and is up again by the last. */
export const [FLUNG_SECONDS, STAYS_SECONDS, UP_SECONDS] = [0.34, 0.6, 1.5];
/** The next lance grows out of the fork. The slinger throws every 4 seconds at most. */
export const [SPROUTS_SECONDS, GROWN_SECONDS] = [1.1, 2.7];
/** Then it draws back for the next throw, which takes this long. */
export const DRAW_SECONDS = 0.7;
