export interface LowerInput {
  readonly fileName: string;
  readonly source: string;
}
export interface Position {
  readonly line: number;
  readonly column: number;
  readonly length: number;
}
export interface Segment {
  readonly source: Position;
  readonly lowered: Position;
}
export interface LowerDiagnostic {
  readonly line: number;
  readonly column?: number;
  readonly code: string;
  readonly message: string;
}
export interface LowerOutput {
  readonly code: string;
  readonly segments: readonly Segment[];
  readonly diagnostics: readonly LowerDiagnostic[];
}
export function lower(input: LowerInput): LowerOutput;
