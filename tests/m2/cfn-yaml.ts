// Parses a CloudFormation/SAM YAML template into plain JSON, turning short-form intrinsics (!Ref, !Sub, !If, ...)
// into their long form ({Ref: ...}, {'Fn::Sub': ...}). Test helper only.
import { readFileSync } from 'node:fs';
import { parse, type Tags } from 'yaml';

const FN = ['Sub', 'If', 'Equals', 'Or', 'And', 'Not', 'Select', 'Join', 'Split', 'FindInMap', 'Base64', 'Cidr', 'GetAZs', 'ImportValue'];

const tags: Tags = [
  { tag: '!Ref', resolve: (v: string) => ({ Ref: v }) },
  { tag: '!Condition', resolve: (v: string) => ({ Condition: v }) },
  { tag: '!GetAtt', resolve: (v: string) => ({ 'Fn::GetAtt': v.split('.') }) },
  ...FN.flatMap((f) => [
    { tag: `!${f}`, resolve: (v: string) => ({ [`Fn::${f}`]: v }) },
    { tag: `!${f}`, collection: 'seq' as const, resolve: (v: { toJSON(): unknown }) => ({ [`Fn::${f}`]: v.toJSON() }) },
    { tag: `!${f}`, collection: 'map' as const, resolve: (v: { toJSON(): unknown }) => ({ [`Fn::${f}`]: v.toJSON() }) },
  ]),
] as Tags;

export interface Template {
  Parameters: Record<string, { Type: string; Default?: unknown; AllowedValues?: unknown[] }>;
  Conditions: Record<string, unknown>;
  Globals: { Function: Record<string, unknown> & { Environment: { Variables: Record<string, unknown> } } };
  Resources: Record<string, { Type: string; Condition?: string; Properties: Record<string, any>; Metadata?: Record<string, any>; DeletionPolicy?: string }>;
  Outputs: Record<string, unknown>;
}

export function loadTemplate(path: string): { text: string; t: Template } {
  const text = readFileSync(path, 'utf8');
  return { text, t: parse(text, { customTags: tags }) as Template };
}

export const ofType = (t: Template, type: string) => Object.entries(t.Resources).filter(([, r]) => r.Type === type);
