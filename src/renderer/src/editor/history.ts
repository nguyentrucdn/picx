const MAX_STEPS = 200

/** Undo/redo stack. Changes with the same coalesce key until commit() form one step (a slider drag). */
export class EditHistory<T> {
  private past: T[] = []
  private future: T[] = []
  private key: string | null = null
  private readonly saved: string

  constructor(private value: T) {
    this.saved = JSON.stringify(value)
  }

  get current(): T {
    return this.value
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  get dirty(): boolean {
    return JSON.stringify(this.value) !== this.saved
  }

  set(next: T, coalesceKey?: string): void {
    if (!(coalesceKey && coalesceKey === this.key)) {
      this.past.push(this.value)
      if (this.past.length > MAX_STEPS) this.past.shift()
    }
    this.key = coalesceKey ?? null
    this.value = next
    this.future = []
  }

  /** End the current coalesced change (pointer-up). */
  commit(): void {
    this.key = null
  }

  undo(): T {
    if (this.past.length) {
      this.future.push(this.value)
      this.value = this.past.pop()!
    }
    this.key = null
    return this.value
  }

  redo(): T {
    if (this.future.length) {
      this.past.push(this.value)
      this.value = this.future.pop()!
    }
    this.key = null
    return this.value
  }
}
