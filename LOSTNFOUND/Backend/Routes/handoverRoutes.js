const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/token');
const handoverController = require('../controllers/handovercontroller');

router.use(verifyToken);

router.get('/', handoverController.listMyHandovers);
router.get('/:id', handoverController.getHandoverDetail);
router.post('/:id/messages', handoverController.sendMessage);
router.patch('/:id/read', handoverController.markRead);
router.patch('/:id/contact', handoverController.toggleContactShare);
router.post('/:id/regenerate-pin', handoverController.regeneratePin);
router.post('/:id/verify-pin', handoverController.verifyPin);

module.exports = router;
