const assert = require('assert');
const StateMachine = require('../src/core/state-machine');

(async () => {
  console.log('Running stateMachine.test.js');

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // 1) valid transition
  const sm1 = new StateMachine();
  let tEvents = [];
  sm1.on('transition', t => tEvents.push(t));
  await sm1.transitionTo(StateMachine.STATES.ANALYZE, { handler: async () => { await sleep(10); return { ok: true }; } });
  assert.strictEqual(sm1.getState(), StateMachine.STATES.ANALYZE, 'State should be ANALYZE');
  assert(tEvents.length >= 1, 'transition event emitted');

  // 2) invalid transition (IDLE -> EXECUTE) should throw
  const sm2 = new StateMachine();
  let invalidThrown = false;
  try {
    await sm2.transitionTo(StateMachine.STATES.EXECUTE, { handler: async () => null });
  } catch (e) { invalidThrown = true; }
  assert(invalidThrown, 'invalid transition should throw');

  // 3) retries: fail twice then succeed on third attempt
  const sm3 = new StateMachine();
  let attempts = 0;
  await sm3.transitionTo(StateMachine.STATES.ANALYZE, {
    handler: async ({ attempt }) => { attempts = attempt; if (attempt < 3) throw new Error('temp'); return 'ok'; },
    maxAttempts: 3,
    retryDelayMs: 20,
  });
  assert.strictEqual(sm3.getState(), StateMachine.STATES.ANALYZE);
  assert.strictEqual(attempts, 3);

  // 4) failure -> FAILED state and emits 'failed'
  const sm4 = new StateMachine();
  let sawFailed = false;
  sm4.on('failed', () => { sawFailed = true; });
  try {
    await sm4.transitionTo(StateMachine.STATES.ANALYZE, { handler: async () => { throw new Error('fatal'); }, maxAttempts: 2, retryDelayMs: 5 });
    assert.fail('should have thrown');
  } catch (e) {
    assert.strictEqual(sm4.getState(), StateMachine.STATES.FAILED, 'on fatal, machine should be FAILED');
    assert(sawFailed, 'failed event emitted');
  }

  // 5) history and timestamps
  const sm5 = new StateMachine();
  await sm5.transitionTo(StateMachine.STATES.ANALYZE, { handler: async () => null });
  await sm5.transitionTo(StateMachine.STATES.PLAN, { handler: async () => null });
  const hist = sm5.getHistory();
  assert(hist.length >= 2, 'history recorded transitions');
  for (const h of hist) {
    assert(h.startedAt && h.endedAt, 'history entries have timestamps');
  }

  // 6) runSequence with async handlers
  const sm6 = new StateMachine();
  const seq = [StateMachine.STATES.ANALYZE, StateMachine.STATES.PLAN, StateMachine.STATES.EXECUTE];
  const handlers = {
    ANALYZE: async () => { await sleep(5); return 'A'; },
    PLAN: async () => { await sleep(5); return 'P'; },
    EXECUTE: async () => { await sleep(5); return 'E'; },
  };
  const final = await sm6.runSequence(seq, handlers);
  assert.strictEqual(final, StateMachine.STATES.EXECUTE);

  console.log('stateMachine.test.js passed');
})().catch(e => { console.error(e); process.exit(1); });
