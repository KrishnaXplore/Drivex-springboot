const { z } = require('zod');

const authSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z.string().min(6, "Password must be at least 6 characters long"),
  name: z.string().optional()
});

module.exports = { authSchema };
