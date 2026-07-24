const { z } = require('zod');

const initUploadSchema = z.object({
  name: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string().optional(),
  contentHash: z.string().min(1),
  folderId: z.number().int().optional().nullable(),
  chunkSize: z.number().int().positive().optional()
});

const completeUploadSchema = z.object({
  fileId: z.number().int().positive(),
  uploadId: z.string().min(1),
  storageKey: z.string().min(1),
  parts: z.array(z.object({
    ETag: z.string().min(1),
    PartNumber: z.number().int().positive()
  })).nonempty()
});

module.exports = { initUploadSchema, completeUploadSchema };
