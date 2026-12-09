// H.264 decoder configuration records (avcC, ISO/IEC 14496-15), which an MP4 needs to say how to decode its frames:
// reading one, checking it, and building one from a keyframe's own parameter sets. Pure.
//
// Firefox's H.264 encoder (on Windows) gives a record whose parameter sets start with their header byte twice
// (`67 67 42 …` for `67 42 …`). Decoders that trust the record misread the stream; its keyframes carry the sets
// right, so the record is rebuilt from them.

type AvcRecord = { profile: number; lengthSize: number; sps: Uint8Array[]; pps: Uint8Array[]; rest: Uint8Array };

const NAL_SPS = 7;
const NAL_PPS = 8;
const nalType = (unit: Uint8Array) => unit[0] & 0x1f;

/** The NAL units of an H.264 sample whose units each start with a `lengthSize`-byte length. */
export function nalUnits(sample: Uint8Array, lengthSize = 4): Uint8Array[] {
  const units: Uint8Array[] = [];
  for (let at = 0; at + lengthSize <= sample.length; ) {
    let length = 0;
    for (let i = 0; i < lengthSize; i++) length = length * 256 + sample[at + i];
    at += lengthSize;
    if (length === 0 || at + length > sample.length) break;
    units.push(sample.subarray(at, at + length));
    at += length;
  }
  return units;
}

/** Reads a record, or null when it isn't one. */
export function readAvcC(record: Uint8Array): AvcRecord | null {
  if (record.length < 7 || record[0] !== 1) return null;
  let at = 5;
  const sets = (count: number): Uint8Array[] | null => {
    const out: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      if (at + 2 > record.length) return null;
      const length = (record[at] << 8) | record[at + 1];
      at += 2;
      if (length === 0 || at + length > record.length) return null;
      out.push(record.subarray(at, at + length));
      at += length;
    }
    return out;
  };
  const sps = sets(record[at++] & 0x1f);
  if (!sps || at >= record.length) return null;
  const pps = sets(record[at++]);
  if (!pps) return null;
  return { profile: record[1], lengthSize: (record[4] & 3) + 1, sps, pps, rest: record.subarray(at) };
}

/** Whether a record's sets are what they claim: SPSs of its profile, and PPSs. */
function sound(record: AvcRecord): boolean {
  return (
    record.sps.length > 0 &&
    record.pps.length > 0 &&
    record.sps.every((set) => set.length > 3 && nalType(set) === NAL_SPS && set[1] === record.profile) &&
    record.pps.every((set) => set.length > 1 && nalType(set) === NAL_PPS)
  );
}

/** A record from parameter sets; `rest` is what follows the sets (High profile's extension, when given). */
export function writeAvcC(sps: Uint8Array[], pps: Uint8Array[], lengthSize = 4, rest: Uint8Array = new Uint8Array()): Uint8Array {
  const [first] = sps;
  const bytes = [1, first[1], first[2], first[3], 0xfc | (lengthSize - 1), 0xe0 | sps.length];
  for (const set of sps) bytes.push(set.length >> 8, set.length & 0xff, ...set);
  bytes.push(pps.length);
  for (const set of pps) bytes.push(set.length >> 8, set.length & 0xff, ...set);
  bytes.push(...rest);
  return new Uint8Array(bytes);
}

/**
 * The record to write: the encoder's own when it's sound; else one from the keyframe's parameter sets; else the
 * encoder's with each doubled header byte taken out; else the encoder's as it is (nothing better to go on).
 */
export function soundAvcC(description: Uint8Array, keyframe: Uint8Array): Uint8Array {
  const record = readAvcC(description);
  if (record && sound(record)) return description;
  const lengthSize = record?.lengthSize ?? 4;
  const units = nalUnits(keyframe, lengthSize);
  const sps = units.filter((unit) => nalType(unit) === NAL_SPS && unit.length > 3);
  const pps = units.filter((unit) => nalType(unit) === NAL_PPS && unit.length > 1);
  if (sps.length && pps.length) return writeAvcC(sps, pps, lengthSize, record?.rest);
  if (record) {
    const undoubled = (set: Uint8Array) => (set.length > 1 && set[0] === set[1] ? set.subarray(1) : set);
    const mended = { ...record, sps: record.sps.map(undoubled), pps: record.pps.map(undoubled) };
    if (sound(mended)) return writeAvcC(mended.sps, mended.pps, lengthSize, record.rest);
  }
  return description;
}
