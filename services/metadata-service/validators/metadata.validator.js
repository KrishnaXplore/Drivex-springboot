const { z } = require('zod');

const fileSchema = z.object({
  name: z.string().min(1, "Filename is required").max(255),
  sizeBytes: z.number().positive(),
  mimeType: z.string().min(1),
  contentHash: z.string().length(64, "Hash must be 64 characters"),
  storageKey: z.string().min(1),
  folderId: z.number().int().optional().nullable()
});

module.exports = { fileSchema };
