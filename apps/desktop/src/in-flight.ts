/** Shares one running operation between callers that ask for exactly the same thing. */
export class InFlight {
  private running = new Map<string, Promise<any>>();

  share<T>(content: unknown, operation: () => Promise<T>): Promise<T> {
    const key = JSON.stringify(content);
    const existing = this.running.get(key);
    if (existing) return existing;
    const result = operation().finally(() => this.running.delete(key));
    this.running.set(key, result);
    return result;
  }
}
