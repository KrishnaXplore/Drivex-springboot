const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const UserModel = require('../models/user.model');

const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'dev_access_secret';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'dev_refresh_secret';
const ACCESS_TOKEN_EXPIRY = '1h';
const REFRESH_TOKEN_EXPIRY = '7d';

class AuthService {
  async registerUser(email, password) {
    const passwordHash = await bcrypt.hash(password, 10);
    return await UserModel.createUser(email, passwordHash);
  }

  async loginUser(email, password) {
    const user = await UserModel.findByEmail(email);

    if (!user) {
      throw new Error('Invalid credentials');
    }

    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    if (!isValidPassword) {
      throw new Error('Invalid credentials');
    }

    const payload = { userId: user.id, email: user.email };
    const accessToken = jwt.sign(payload, JWT_ACCESS_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });
    const refreshToken = jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TOKEN_EXPIRY });

    return { accessToken, refreshToken };
  }

  async refreshUserToken(refreshToken) {
    return new Promise((resolve, reject) => {
      jwt.verify(refreshToken, JWT_REFRESH_SECRET, (err, decoded) => {
        if (err) {
          return reject(new Error('Invalid or expired refresh token'));
        }

        const payload = { userId: decoded.userId, email: decoded.email };
        const newAccessToken = jwt.sign(payload, JWT_ACCESS_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });
        resolve({ accessToken: newAccessToken });
      });
    });
  }

  async verifyUserToken(token) {
    return new Promise((resolve, reject) => {
      jwt.verify(token, JWT_ACCESS_SECRET, (err, decoded) => {
        if (err) {
          return reject(new Error('Invalid or expired access token'));
        }
        resolve({ userId: decoded.userId, email: decoded.email });
      });
    });
  }
}

module.exports = new AuthService();
