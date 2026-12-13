import { z } from 'zod';
import { ReversibilityClass, TaskPhase } from '../engine/types';

export const POINTZERO_OPS_PROP_KEY = 'pointzero_ops';

export const TaskPhaseSchema = z.enum([
  'PREFLIGHT',
  'CUTOVER',
  'VALIDATE',
  'GO_LIVE',
  'POST_LIVE',
  'ROLLBACK',
]);

export const ReversibilitySchema = z.enum([
  'REVERSIBLE',
  'COMPENSATABLE',
  'IRREVERSIBLE',
]);

export const PointZeroOpsSchema = z.object({
  planSlug: z.string().min(1).max(64),
  templateKey: z.string().max(16).optional(),
  phase: TaskPhaseSchema,
  plannedMinutes: z.number().int().min(0).max(10_080),
  reversibility: ReversibilitySchema,
  consumesRto: z.boolean(),
  rollbackKeys: z.array(z.string().min(1)).default([]),
  resourceRole: z.string().max(64).optional(),
  runbookUrl: z.string().url().optional().or(z.literal('')),
});

export type PointZeroOpsProperty = z.infer<typeof PointZeroOpsSchema>;

export function parsePointZeroOps(raw: unknown): PointZeroOpsProperty | null {
  const result = PointZeroOpsSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function defaultOpsProperty(planSlug: string): PointZeroOpsProperty {
  return {
    planSlug,
    phase: 'CUTOVER' as TaskPhase,
    plannedMinutes: 15,
    reversibility: 'REVERSIBLE' as ReversibilityClass,
    consumesRto: false,
    rollbackKeys: [],
  };
}