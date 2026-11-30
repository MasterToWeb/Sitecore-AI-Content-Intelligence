import { z } from "zod";

/**
 * Schema the AI provider must return (enforced via structured outputs on both
 * Anthropic and OpenAI). Every key is required; "absent" values are null so the
 * schema stays compatible with strict JSON-schema modes.
 */
export const AIFindingSchema = z.object({
  category: z.enum(["accessibility", "seo", "readability", "completeness", "governance"]),
  severity: z.enum(["critical", "warning", "suggestion"]),
  confidence: z.enum(["high", "medium", "low"]),
  title: z.string().describe("Short, specific issue title"),
  fieldName: z
    .string()
    .nullable()
    .describe("Exact field name from the input, or null for a page-level finding"),
  evidence: z.string().describe("The specific text or value that triggered this finding"),
  rationale: z.string().describe("Why this matters for page quality"),
  suggestedFix: z.string().describe("Actionable instruction in plain language"),
  applyValue: z
    .string()
    .nullable()
    .describe("The complete replacement field value ready to save, or null if not applicable"),
  standard: z
    .string()
    .nullable()
    .describe("WCAG 2.2 / Google Search Central / Schema.org reference, or null"),
});

export const AIFindingsResponseSchema = z.object({
  findings: z.array(AIFindingSchema),
});

export type AIFinding = z.infer<typeof AIFindingSchema>;
