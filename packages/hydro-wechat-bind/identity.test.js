'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { identityFromHandler, ensureCsrf, assertCsrf, clientBody } = require('./identity');

test('session uid wins over client uid', () => {
  const id = identityFromHandler({
    user: { _id: 7, uname: 'student' },
    domain: { _id: 'system' },
    args: { uid: 99, domainId: 'evil' },
  });
  assert.deepEqual(id, { uid: 7, domain: 'system' });
});

test('guest and junk identities are rejected', () => {
  assert.throws(() => identityFromHandler({ user: { _id: 0 }, domain: { _id: 'system' } }), /auth/);
  assert.throws(() => identityFromHandler({ user: { _id: '7' }, domain: { _id: 'system' } }), /auth/);
  assert.throws(() => identityFromHandler({ user: { _id: 7 }, domain: { _id: '../x' } }), /auth/);
});

test('csrf is bound to the session', () => {
  const session = {};
  const token = ensureCsrf(session);
  assert.equal(ensureCsrf(session), token);
  assert.throws(() => assertCsrf(session, 'nope'), /csrf/);
  assertCsrf(session, token);
  assert.notEqual(session.wechatBindCsrf, token);
  assert.throws(() => assertCsrf(session, token), /csrf/);
});

test('client payload keeps status and a fresh code, and drops openid', () => {
  const minted = clientBody(
    { status: 'waiting', code: '123456789012', openid: 'secret-openid' },
    { includeCode: true, csrf: 'a'.repeat(64) },
  );
  assert.deepEqual(minted, { status: 'waiting', code: '123456789012', csrf: 'a'.repeat(64) });
  const status = clientBody({ status: 'pending', code: '123456789012', openid: 'secret-openid' }, {});
  assert.deepEqual(status, { status: 'pending' });
  assert.equal(clientBody({ status: 'waiting', code: '<not-a-code>' }, { includeCode: true }).code, undefined);
});
