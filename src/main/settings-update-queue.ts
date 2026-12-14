/** Serialize settings mutations, including asynchronous output transitions. */
export class SettingsUpdateQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  run<T>(operation: () => T | Promise<T>): Promise<T> {
    this.pending++;
    const result = this.tail.then(operation);
    const settled = () => { this.pending--; };
    this.tail = result.then(settled, settled);
    return result;
  }

  needsShutdownWait(): boolean { return this.pending > 0; }

  idle(): Promise<void> { return this.tail; }
}
