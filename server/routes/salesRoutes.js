const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');

const {
  createSale,
  getSales,
  getSaleById,
  getSaleReceipt,
  getDailySummary,
  getReceivables,
  getCustomerReceipts,
  getCustomerReceipt,
  addSaleReceipt,
  deleteSale,
} = require('../controllers/salesController');

// Protected routes
router.route('/')
  .get(protect, getSales)
  .post(protect, createSale);

router.route('/summary/daily')
  .get(protect, getDailySummary);

router.get('/receivables', protect, getReceivables);

router.get('/customer-receipts', protect, getCustomerReceipts);
router.get('/customer-receipts/:receiptId', protect, getCustomerReceipt);
router.post('/:saleId/receipts', protect, addSaleReceipt);

router.get('/:id/receipt', protect, getSaleReceipt);

router.route('/:id')
  .get(protect, getSaleById)
  .delete(protect, deleteSale);

module.exports = router;
