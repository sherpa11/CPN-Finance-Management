const express = require('express');
const router = express.Router();
const loanController = require('../controllers/loanController');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.use(authMiddleware);

router.post('/preview', loanController.previewLoan);
router.post('/preview-legacy', loanController.previewLegacyLoan);
router.post('/legacy', loanController.createLegacyLoan);
router.post('/', loanController.createLoan);
router.get('/', loanController.listLoans);
router.get('/:id', loanController.getLoanById);
router.put('/:id', loanController.updateLoan);
router.post('/:id/amend-rate', loanController.amendInterestRate);
router.post('/:id/renew', loanController.renewLoan);
router.post('/:id/reverse', requireRole('admin'), loanController.reverseLoan);
router.delete('/:id', requireRole('admin'), loanController.deleteLoan);

module.exports = router;
