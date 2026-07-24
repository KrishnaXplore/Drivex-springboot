const authMiddleware = (req, res, next) => {
  const userId = req.headers['x-user-id'];
  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: Missing X-User-Id header' });
  }
  
  req.user = { id: parseInt(userId, 10) };
  next();
};

module.exports = authMiddleware;
