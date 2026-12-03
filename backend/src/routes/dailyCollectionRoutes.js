const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/auth');
const {
  previewDailyCollection,
  createDailyCollectionAccount,
  createLegacyDailyCollectionAccount,
  getDailyCollectionAccounts,
  getDailyCollectionAccountById,
  updateDailyCollectionAccount,
  deleteDailyCollectionAccount,
  recordDailyCollectionPayment,
  reverseDailyCollectionPayment,
  getDailyCollectionDashboardSummary,
  getDailyCollectionReports,
} = require('../controllers/dailyCollectionController');

// All daily collection routes require authentication
router.use(authMiddleware);

router.post('/preview', previewDailyCollection);
router.post('/legacy', createLegacyDailyCollectionAccount);
router.post('/', createDailyCollectionAccount);
router.get('/', getDailyCollectionAccounts);
router.get('/summary', getDailyCollectionDashboardSummary);
router.get('/reports', getDailyCollectionReports);
router.get('/:id', getDailyCollectionAccountById);
router.put('/:id', updateDailyCollectionAccount);
router.delete('/:id', requireRole('admin'), deleteDailyCollectionAccount);
router.post('/:id/payments', recordDailyCollectionPayment);
router.post('/:id/payments/:paymentId/reverse', requireRole('admin'), reverseDailyCollectionPayment);

module.exports = router;
