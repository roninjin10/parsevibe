export interface Field {
  readonly kind: "magic" | "u8" | "u16" | "u32" | "bytes" | "sum8" | "frame";
  readonly key?: string;
  readonly ref?: string;
  readonly bytes?: readonly number[];
  readonly range?: readonly [number, number];
}
export interface Layout {
  readonly endian: "big" | "little";
  readonly maxBytes: number;
  readonly frames: Readonly<Record<string, readonly Field[]>>;
}
