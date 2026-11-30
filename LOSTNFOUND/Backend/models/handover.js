const mongoose = require('mongoose');

const handoverMessageSchema = new mongoose.Schema(
    {
        senderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },
        senderRole: {
            type: String,
            enum: ['reporter', 'claimant', 'system'],
            required: true
        },
        senderName: {
            type: String,
            default: 'System'
        },
        body: {
            type: String,
            required: true,
            maxlength: 1000
        },
        createdAt: {
            type: Date,
            default: Date.now
        }
    },
    { _id: true }
);

const handoverSchema = new mongoose.Schema(
    {
        claimId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Claim',
            required: true,
            unique: true
        },
        itemId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Item',
            required: true
        },
        reporterId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        claimantId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        status: {
            type: String,
            enum: ['active', 'completed'],
            default: 'active'
        },
        pinHash: {
            type: String,
            default: ''
        },
        pinDisplay: {
            type: String,
            default: ''
        },
        pinAttempts: {
            type: Number,
            default: 0
        },
        pinGeneratedAt: {
            type: Date,
            default: Date.now
        },
        reporterSharedContact: {
            type: Boolean,
            default: false
        },
        reporterSharedAt: {
            type: Date,
            default: null
        },
        claimantSharedContact: {
            type: Boolean,
            default: false
        },
        claimantSharedAt: {
            type: Date,
            default: null
        },
        reporterLastReadAt: {
            type: Date,
            default: null
        },
        claimantLastReadAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        },
        completedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },
        messages: {
            type: [handoverMessageSchema],
            default: []
        }
    },
    { timestamps: true }
);

handoverSchema.index({ reporterId: 1, updatedAt: -1 });
handoverSchema.index({ claimantId: 1, updatedAt: -1 });

module.exports = mongoose.model('Handover', handoverSchema);
