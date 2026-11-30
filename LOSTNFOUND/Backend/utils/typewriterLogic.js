'use strict';

/**
 * Pure looping typewriter state machine for the login .flash heading.
 * Mirrored in LOSTNFOUND/Frontend/login/login.js.
 */

const DEFAULT_FLASH_PHRASES = [
    'Lost it? Track it down.',
    'Found it? Pass it back.',
    'Reunite campus belongings.',
    'Report fast. Claim safely.',
    'Back where it belongs.'
];

const DEFAULT_TIMING = {
    typeMs: 58,
    deleteMs: 34,
    holdMs: 1900,
    betweenMs: 320
};

function createInitialTypewriterState() {
    return {
        phraseIndex: 0,
        charIndex: 0,
        phase: 'typing'
    };
}

function advanceTypewriterState(state, phrases = DEFAULT_FLASH_PHRASES, timing = DEFAULT_TIMING) {
    const safePhrases = Array.isArray(phrases)
        ? phrases.filter((p) => typeof p === 'string' && p.length > 0)
        : [];

    if (safePhrases.length === 0) {
        return {
            state: { phraseIndex: 0, charIndex: 0, phase: 'waiting' },
            text: '',
            delayMs: timing.holdMs || DEFAULT_TIMING.holdMs,
            isTyping: false
        };
    }

    const cfg = { ...DEFAULT_TIMING, ...timing };
    const idx = ((Number(state && state.phraseIndex) || 0) % safePhrases.length + safePhrases.length) % safePhrases.length;
    const phrase = safePhrases[idx];
    const phase = (state && state.phase) || 'typing';
    const charIndex = Math.max(0, Math.min(phrase.length, Number(state && state.charIndex) || 0));

    if (phase === 'typing') {
        const nextChar = Math.min(phrase.length, charIndex + 1);
        const doneTyping = nextChar >= phrase.length;
        return {
            state: {
                phraseIndex: idx,
                charIndex: nextChar,
                phase: doneTyping ? 'pausing' : 'typing'
            },
            text: phrase.slice(0, nextChar),
            delayMs: doneTyping ? cfg.holdMs : cfg.typeMs,
            isTyping: !doneTyping
        };
    }

    if (phase === 'pausing') {
        return {
            state: {
                phraseIndex: idx,
                charIndex: phrase.length,
                phase: 'deleting'
            },
            text: phrase,
            delayMs: cfg.deleteMs,
            isTyping: true
        };
    }

    if (phase === 'deleting') {
        const nextChar = Math.max(0, charIndex - 1);
        if (nextChar === 0) {
            return {
                state: {
                    phraseIndex: (idx + 1) % safePhrases.length,
                    charIndex: 0,
                    phase: 'waiting'
                },
                text: '',
                delayMs: cfg.betweenMs,
                isTyping: false
            };
        }
        return {
            state: {
                phraseIndex: idx,
                charIndex: nextChar,
                phase: 'deleting'
            },
            text: phrase.slice(0, nextChar),
            delayMs: cfg.deleteMs,
            isTyping: true
        };
    }

    // phase === 'waiting'
    const nextChar = Math.min(phrase.length, 1);
    const doneTyping = nextChar >= phrase.length;
    return {
        state: {
            phraseIndex: idx,
            charIndex: nextChar,
            phase: doneTyping ? 'pausing' : 'typing'
        },
        text: phrase.slice(0, nextChar),
        delayMs: doneTyping ? cfg.holdMs : cfg.typeMs,
        isTyping: !doneTyping
    };
}

module.exports = {
    DEFAULT_FLASH_PHRASES,
    DEFAULT_TIMING,
    createInitialTypewriterState,
    advanceTypewriterState
};
