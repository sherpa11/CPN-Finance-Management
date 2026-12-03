const express = require('express');
const router = express.Router();
const collectionController = require('../controllers/collectionController');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.use(authMiddleware);

router.post('/preview', collectionController.previewCollection);
router.post('/', collectionController.recordCollection);
router.get('/', collectionController.listCollections);
router.get('/:id/receipt', collectionController.getReceipt);
router.post('/:id/reverse', requireRole('admin'), collectionController.reverseCollection);
router.delete('/:id', requireRole('admin'), collectionController.deleteCollection);

module.exports = router;
