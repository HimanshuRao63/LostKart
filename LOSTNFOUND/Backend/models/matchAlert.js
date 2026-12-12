const mongoose = require('mongoose');

const matchAlertSchema = new mongoose.Schema({
    recipientId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    sourceItemId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Item',
        required: true
    },
    matchedItemId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Item',
        required: true
    },
    matchReasons: {
        type: [String],
        default: []
    },
    score: {
        type: Number,
        default: 0
    },
    status: {
        type: String,
        enum: ['unread', 'seen', 'dismissed'],
        default: 'unread'
    },
    emailSent: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });

matchAlertSchema.index(
    { recipientId: 1, sourceItemId: 1, matchedItemId: 1 },
    { unique: true }
);
matchAlertSchema.index({ recipientId: 1, status: 1, createdAt: -1 });
matchAlertSchema.index({ matchedItemId: 1 });

module.exports = mongoose.model('MatchAlert', matchAlertSchema);
