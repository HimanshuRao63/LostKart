const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/token');
const matchController = require('../controllers/matchcontroller');

router.use(verifyToken);

router.get('/', matchController.getMyMatchAlerts);
router.patch('/:id/dismiss', matchController.dismissMyMatchAlert);

module.exports = router;
