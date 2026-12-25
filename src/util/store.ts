/** Minimal observable store; shape matches React's useSyncExternalStore. */
export class Store<T> {
  private listeners = new Set<() => void>();
  constructor(private state: T) {}

  getState = (): T => this.state;

  set(next: T): void {
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  update(fn: (prev: T) => T): void {
    this.set(fn(this.state));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}
