'use strict';

const crypto = require('crypto');

function fail(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

function identityFromHandler(handler) {
  const uid = handler && handler.user ? handler.user._id : undefined;
  const domain = handler && handler.domain ? handler.domain._id : undefined;
  if (!Number.isInteger(uid) || uid <= 0 || uid >= 1e15) throw fail('auth');
  if (typeof domain !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(domain)) throw fail('auth');
  return { uid, domain };
}

function ensureCsrf(session) {
  if (!session || typeof session !== 'object') throw fail('auth');
  if (typeof session.wechatBindCsrf !== 'string' || session.wechatBindCsrf.length < 32) {
    session.wechatBindCsrf = crypto.randomBytes(32).toString('hex');
  }
  return session.wechatBindCsrf;
}

function assertCsrf(session, got) {
  const want = session && session.wechatBindCsrf;
  if (typeof got !== 'string' || typeof want !== 'string' || got.length !== want.length) throw fail('csrf');
  if (!crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) throw fail('csrf');
  session.wechatBindCsrf = crypto.randomBytes(32).toString('hex');
}

function clientBody(data, opts) {
  const status = data && typeof data.status === 'string' ? data.status : 'unbound';
  const out = { status };
  const includeCode = opts && opts.includeCode;
  if (includeCode && data && typeof data.code === 'string' && /^[0-9]{12}$/.test(data.code)) out.code = data.code;
  if (opts && opts.includeQR && data && typeof data.qr === 'string' && data.qr.startsWith('https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=')) {
    out.qr = data.qr;
  }
  if (opts && typeof opts.csrf === 'string' && opts.csrf) out.csrf = opts.csrf;
  if (opts && typeof opts.error === 'string' && opts.error) out.error = opts.error;
  return out;
}

module.exports = {
  identityFromHandler, ensureCsrf, assertCsrf, clientBody,
};
