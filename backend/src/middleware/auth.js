const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Short-TTL in-memory cache to prevent redundant MongoDB roundtrips on rapid concurrent auth checks
const userCache = new Map();
const USER_CACHE_TTL_MS = 30 * 1000; // 30 seconds

function invalidateUserCache(userId) {
  if (userId) {
    userCache.delete(String(userId));
  } else {
    userCache.clear();
  }
}

const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. No token provided.',
      });
    }

    const token = authHeader.split(' ')[1];
    const secret = process.env.JWT_SECRET || 'cpn_raja_super_secure_financial_jwt_secret_key_2026';
    const decoded = jwt.verify(token, secret);

    const now = Date.now();
    const cachedEntry = userCache.get(String(decoded.userId));
    let user;

    if (cachedEntry && (now - cachedEntry.timestamp < USER_CACHE_TTL_MS)) {
      user = cachedEntry.user;
    } else {
      user = await User.findById(decoded.userId).select('-passwordHash').lean();
      if (user && user.isActive) {
        userCache.set(String(decoded.userId), { user, timestamp: now });
      } else {
        userCache.delete(String(decoded.userId));
      }
    }

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or inactive user account.',
      });
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Token verification failed: ' + error.message,
    });
  }
};

const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: Insufficient permissions.',
      });
    }
    next();
  };
};

module.exports = {
  authMiddleware,
  requireRole,
  invalidateUserCache,
};
