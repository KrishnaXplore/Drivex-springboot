const authService = require('../services/auth.service');

class AuthController {
  async register(req, res, next) {
    try {
      const { email, password } = req.body;
      const user = await authService.registerUser(email, password);
      res.status(201).json({ message: 'User registered successfully', user });
    } catch (error) {
      next(error);
    }
  }

  async login(req, res, next) {
    try {
      const { email, password } = req.body;
      const tokens = await authService.loginUser(email, password);
      res.status(200).json(tokens);
    } catch (error) {
      if (error.message === 'Invalid credentials') {
        error.status = 401;
      }
      next(error);
    }
  }

  async refresh(req, res, next) {
    try {
      const { refreshToken } = req.body;
      const result = await authService.refreshUserToken(refreshToken);
      res.status(200).json(result);
    } catch (error) {
      if (error.message === 'Invalid or expired refresh token') {
        error.status = 403;
      }
      next(error);
    }
  }

  async verify(req, res, next) {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        const err = new Error('Missing or invalid Authorization header');
        err.status = 401;
        throw err;
      }

      const token = authHeader.split(' ')[1];
      const payload = await authService.verifyUserToken(token);
      
      res.status(200).json(payload);
    } catch (error) {
      if (error.message === 'Invalid or expired access token') {
        error.status = 401;
      }
      next(error);
    }
  }
}

module.exports = new AuthController();
