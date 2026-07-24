const authMiddleware = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  if (apiKey !== process.env.INTERNAL_API_KEY) {
    return res.status(403).json({ error: 'Forbidden: Invalid Internal API Key' });
  }

  const userId = req.headers['x-user-id'];
  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: Missing X-User-Id header' });
  }
  
  req.user = { id: parseInt(userId, 10) };
  next();
};

module.exports = authMiddleware;
