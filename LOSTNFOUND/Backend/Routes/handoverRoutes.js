const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/token');
const handoverController = require('../controllers/handovercontroller');

router.use(verifyToken);

router.use((req, res, next) => {
    if (req.path !== '/stream') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    }
    next();
});

router.get('/', handoverController.listMyHandovers);
router.get('/stream', handoverController.streamHandovers);
router.get('/:id', handoverController.getHandoverDetail);
router.post('/:id/messages', handoverController.sendMessage);
router.patch('/:id/read', handoverController.markRead);
router.patch('/:id/contact', handoverController.toggleContactShare);
router.post('/:id/regenerate-pin', handoverController.regeneratePin);
router.post('/:id/verify-pin', handoverController.verifyPin);

module.exports = router;
