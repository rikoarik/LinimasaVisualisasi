export type Quality = "auto" | "low" | "medium" | "high";

export class PreviewQuality {
  level = 1;
  private elapsed = 0;
  private frames = 0;
  private good = 0;

  select(mode: Quality) {
    this.elapsed = this.frames = this.good = 0;
    this.level = mode === "high" ? 2 : mode === "low" ? 0 : 1;
  }

  // Drop quickly, recover only after sustained headroom. Low is paced to 30 Hz.
  observe(ms: number) {
    if (ms < 1) return false;
    ms = Math.min(250, ms);
    this.frames++;
    this.elapsed += ms;
    if (this.elapsed < 2400) return false;
    const avg = this.elapsed / this.frames;
    this.elapsed = this.frames = 0;
    const before = this.level;
    if (avg > (this.level === 2 ? 21 : 27) && this.level > 0) {
      this.level--;
      this.good = 0;
    } else if (avg < (this.level === 0 ? 35 : 17.8) && this.level < 2) {
      if (++this.good >= 4) {
        this.level++;
        this.good = 0;
      }
    } else this.good = 0;
    return before !== this.level;
  }
}
