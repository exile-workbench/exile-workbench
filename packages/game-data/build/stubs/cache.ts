// Stub for EE2's price-check ./Cache in the core bundle (S6 R14): a plain map with no expiry timer, so nothing keeps the daemon's event loop busy.
/** EE2's trade Cache surface: get, set, purgeIfDifferentCurrency and deriveTtl. */
export class Cache {
  private readonly entries = new Map<string, unknown>();

  get(key: unknown): unknown {
    return this.entries.get(JSON.stringify(key));
  }

  set(key: unknown, value: unknown): void {
    this.entries.set(JSON.stringify(key), value);
  }

  purgeIfDifferentCurrency(): void {
    this.entries.clear();
  }

  static deriveTtl(): number {
    return 0;
  }
}
