// A file a muxer writes piece by piece: mostly in order, now and then back over bytes it wrote before (an MP4's
// index once the clip is done, a WebM's sizes). The pieces are kept as they come and joined only at the end, so a
// large clip is never copied into one growing buffer. Pure: tested without a browser.

type Part = { at: number; data: Uint8Array };

export class ByteSink {
  private parts: Part[] = [];
  private end = 0;

  /** For a muxer's StreamTarget: `data` belongs at byte `position` of the file. */
  readonly write = (data: Uint8Array, position: number) => {
    if (position > this.end) {
      this.parts.push({ at: this.end, data: new Uint8Array(position - this.end) });
      this.end = position;
    }
    if (position === this.end) {
      if (data.length) this.parts.push({ at: position, data });
      this.end += data.length;
      return;
    }
    // back over bytes already written: copied into the parts that hold them, any rest added at the end
    const overlap = Math.min(data.length, this.end - position);
    let index = this.partAt(position);
    let done = 0;
    while (done < overlap) {
      const part = this.parts[index];
      const from = position + done - part.at;
      const count = Math.min(part.data.length - from, overlap - done);
      part.data.set(data.subarray(done, done + count), from);
      done += count;
      index += 1;
    }
    if (overlap < data.length) this.write(data.subarray(overlap), this.end);
  };

  /** The part holding byte `position` (which is below the end), by bisection. */
  private partAt(position: number): number {
    let lo = 0;
    let hi = this.parts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.parts[mid].at <= position) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** How many bytes the file has so far. */
  get size(): number {
    return this.end;
  }

  /** The file. */
  blob(type: string): Blob {
    return new Blob(this.parts.map((part) => part.data as Uint8Array<ArrayBuffer>), { type });
  }

  /** The file as one array (tests, and small files). */
  bytes(): Uint8Array {
    const out = new Uint8Array(this.end);
    for (const part of this.parts) out.set(part.data, part.at);
    return out;
  }
}
