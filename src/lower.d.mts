import type { Field, Layout } from "./layout.js";

export interface AnalyzeInput {
  readonly fileName?: string;
  readonly source: string;
}
export interface LowerInput extends AnalyzeInput {
  readonly fileName: string;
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

export interface InspectedField extends Field {
  readonly offset: number | string;
}
export interface ProtocolInfo extends Layout {
  readonly name: string;
  readonly frames: Readonly<Record<string, readonly InspectedField[]>>;
}
export interface GrammarInfo {
  readonly name: string;
  readonly entry: string;
  readonly maxDepth: number | null;
  readonly graph: Readonly<Record<string, readonly string[]>>;
}
export interface AnalyzeOutput extends LowerOutput {
  readonly protocols: readonly ProtocolInfo[];
  readonly grammars: readonly GrammarInfo[];
  readonly targets: readonly string[];
}
/** Check diagnostics before using inspection data, which can be partial on error. */
export function analyze(input: AnalyzeInput): AnalyzeOutput;
