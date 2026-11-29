const app = require('../backend/src/app');
const connectDB = require('../backend/src/config/db');

module.exports = async (req, res) => {
  try {
    await connectDB();
  } catch (err) {
    console.error('[Vercel Serverless] Database connection error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Database connection temporarily unavailable. Please retry in a few moments.',
    });
  }
  return app(req, res);
};
