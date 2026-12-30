/** Which units the player has selected, and the numbered groups. */

const NONE: readonly number[] = [];

export class Selection {
  readonly #units = new Set<number>();
  readonly #groups = new Map<number, number[]>();
  /** The same by unit. */
  readonly #memberships = new Map<number, number[]>();
  #picked: number | undefined;
  #closed = false;
  /** Goes up on every change. */
  version = 0;
  /** Told which group was saved. */
  saved: (group: number) => void = () => {};

  /** While it is closed nobody can be selected, because the player only watches. */
  set closed(closed: boolean) {
    this.#closed = closed;
    if (closed && this.#units.size > 0) this.clear();
  }

  /** The only kind that the buttons act on, if one has been picked out. */
  get picked(): number | undefined {
    return this.#picked;
  }

  /** Picks out one kind of the selected units, or none. */
  pick(kind: number | undefined): void {
    if (kind === this.#picked) return;
    this.#picked = kind;
    this.version++;
  }

  /** The numbered groups. Some may be empty. */
  get groups(): ReadonlyMap<number, readonly number[]> {
    return this.#groups;
  }

  /** The numbers of all groups that a unit is in, the smallest first. */
  groupsOf(unit: number): readonly number[] {
    return this.#memberships.get(unit) ?? NONE;
  }

  get units(): number[] {
    return [...this.#units].sort((a, b) => a - b);
  }

  get size(): number {
    return this.#units.size;
  }

  has(unit: number): boolean {
    return this.#units.has(unit);
  }

  replace(units: Iterable<number>): void {
    this.#units.clear();
    this.#picked = undefined;
    this.add(units);
  }

  add(units: Iterable<number>): void {
    if (!this.#closed) for (const unit of units) this.#units.add(unit);
    this.version++;
  }

  /** Adds units, or removes them if all of them were selected already. */
  toggle(units: readonly number[]): void {
    if (!units.every((unit) => this.#units.has(unit))) {
      this.add(units);
      return;
    }
    for (const unit of units) this.#units.delete(unit);
    this.version++;
  }

  /** Makes the selection a numbered group. */
  save(group: number): void {
    this.#groups.set(group, this.units);
    this.#sort();
    this.saved(group);
  }

  #sort(): void {
    this.#memberships.clear();
    for (const group of [...this.#groups.keys()].sort((a, b) => a - b)) {
      for (const unit of this.#groups.get(group) ?? []) {
        const known = this.#memberships.get(unit);
        if (known) known.push(group);
        else this.#memberships.set(unit, [group]);
      }
    }
  }

  /** Selects a group. Returns false if it is empty, and changes nothing. */
  recall(group: number): boolean {
    const units = this.#groups.get(group) ?? [];
    if (units.length === 0 || this.#closed) return false;
    this.replace(units);
    return true;
  }

  /** Takes units out of the selection. */
  remove(units: Iterable<number>): void {
    for (const unit of units) this.#units.delete(unit);
    this.version++;
  }

  /** Drops units that no longer exist. */
  keep(alive: ReadonlySet<number>): void {
    if ([...this.#memberships.keys()].some((unit) => !alive.has(unit))) {
      for (const [group, units] of this.#groups) {
        this.#groups.set(
          group,
          units.filter((unit) => alive.has(unit)),
        );
      }
      this.#sort();
    }
    const dead = [...this.#units].filter((unit) => !alive.has(unit));
    if (dead.length === 0) return;
    for (const unit of dead) this.#units.delete(unit);
    this.version++;
  }

  clear(): void {
    this.replace([]);
  }

  /** Forgets the groups too, for a new battle. */
  reset(): void {
    this.#groups.clear();
    this.#memberships.clear();
    this.clear();
  }
}
