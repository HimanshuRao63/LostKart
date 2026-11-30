'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_FLASH_PHRASES,
    DEFAULT_TIMING,
    createInitialTypewriterState,
    advanceTypewriterState
} = require('./typewriterLogic');

test('DEFAULT_FLASH_PHRASES provides punchy, distinct, single-line campus taglines', () => {
    assert.ok(DEFAULT_FLASH_PHRASES.length >= 4);
    for (const line of DEFAULT_FLASH_PHRASES) {
        assert.ok(line.length >= 10 && line.length <= 30, `Line too long/short: ${line}`);
        assert.notEqual(line.toLowerCase(), "find what you've lost!!");
        assert.notEqual(line.toLowerCase(), "return someone's belongings");
    }
});

test('advanceTypewriterState types, pauses, deletes, and loops seamlessly across phrases', () => {
    const phrases = ['Hi', 'Go'];
    let state = createInitialTypewriterState();

    // Type 'H'
    let step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, 'H');
    assert.equal(step.state.phase, 'typing');
    assert.equal(step.isTyping, true);
    state = step.state;

    // Type 'Hi' -> transitions to pausing with holdMs
    step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, 'Hi');
    assert.equal(step.state.phase, 'pausing');
    assert.equal(step.delayMs, DEFAULT_TIMING.holdMs);
    assert.equal(step.isTyping, false);
    state = step.state;

    // Pause -> starts deleting
    step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, 'Hi');
    assert.equal(step.state.phase, 'deleting');
    state = step.state;

    // Delete 'i' -> 'H'
    step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, 'H');
    assert.equal(step.state.phase, 'deleting');
    state = step.state;

    // Delete 'H' -> '' and advance phraseIndex to 1 ('Go'), phase 'waiting'
    step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, '');
    assert.equal(step.state.phraseIndex, 1);
    assert.equal(step.state.phase, 'waiting');
    assert.equal(step.delayMs, DEFAULT_TIMING.betweenMs);
    state = step.state;

    // Waiting -> types first char 'G' of next phrase
    step = advanceTypewriterState(state, phrases);
    assert.equal(step.text, 'G');
    assert.equal(step.state.phraseIndex, 1);
    assert.equal(step.state.phase, 'typing');
    state = step.state;

    // Finish 'Go', pause, delete back to 0 -> wraps back to phraseIndex 0 ('Hi')
    state = advanceTypewriterState(state, phrases).state; // 'Go' pausing
    state = advanceTypewriterState(state, phrases).state; // deleting
    state = advanceTypewriterState(state, phrases).state; // 'G'
    step = advanceTypewriterState(state, phrases);        // '' -> wrap to 0
    assert.equal(step.text, '');
    assert.equal(step.state.phraseIndex, 0);
    assert.equal(step.state.phase, 'waiting');
});

test('advanceTypewriterState handles empty or invalid phrase arrays safely', () => {
    const step = advanceTypewriterState(createInitialTypewriterState(), []);
    assert.equal(step.text, '');
    assert.equal(step.state.phase, 'waiting');
    assert.equal(step.isTyping, false);
});
