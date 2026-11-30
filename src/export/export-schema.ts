/** Shape of the exported JSON envelope, validated before every download. */

import { z } from 'zod';

export const TOOL_NAME = 'Website Data Scout';
export const TOOL_VERSION = '0.2.0';

export const exportEnvelopeSchema = z.object({
  metadata: z.object({
    tool: z.literal(TOOL_NAME),
    version: z.string(),
    sourceWebsite: z.string(),
    extractionDate: z.string(),
    recordCount: z.number().int().min(0),
    sourceType: z.enum(['API', 'DOM']),
    responseFormat: z.string(),
  }),
  configuration: z.record(z.unknown()),
  schema: z.object({
    fields: z.array(z.object({ name: z.string(), sourcePath: z.string(), type: z.string(), unit: z.string().optional() })),
  }),
  records: z.array(z.record(z.unknown())),
  warnings: z.array(z.string()),
});

export type ExportEnvelope = z.infer<typeof exportEnvelopeSchema>;
