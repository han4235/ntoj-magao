'use strict';

const { identityFromHandler, ensureCsrf, assertCsrf, clientBody } = require('./identity');
const { bridgeRequest } = require('./transport');

function readBindEnvFile() {
  const fs = require('fs');
  const candidates = [
    process.env.WECHAT_BIND_ENV_FILE,
    '/root/.hydro/wechat-bind.env',
    '/opt/oj/backend/wechat-bind.env',
  ].filter(Boolean);
  const out = {};
  for (const p of candidates) {
    try {
      const text = fs.readFileSync(p, 'utf8');
      for (const line of text.split(/\n/)) {
        const s = line.trim();
        if (!s || s.startsWith('#') || !s.includes('=')) continue;
        const i = s.indexOf('=');
        out[s.slice(0, i).trim()] = s.slice(i + 1).trim();
      }
      break;
    } catch (e) { /* try next */ }
  }
  return out;
}

function bridgeSettings() {
  const file = readBindEnvFile();
  const token = process.env.WECHAT_BIND_BRIDGE_TOKEN || file.WECHAT_BIND_BRIDGE_TOKEN || '';
  const connectHost = process.env.WECHAT_BIND_CONNECT_HOST || file.WECHAT_BIND_CONNECT_HOST || '172.17.0.1';
  const servername = process.env.WECHAT_BIND_TLS_SERVERNAME || file.WECHAT_BIND_TLS_SERVERNAME || 'mahao.anosm.com';
  if (token.length < 32 || servername !== 'mahao.anosm.com') {
    throw Object.assign(new Error('unconfigured'), { code: 'unconfigured' });
  }
  if (!/^172\.17\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(connectHost)) {
    throw Object.assign(new Error('unconfigured'), { code: 'unconfigured' });
  }
  return { token, connectHost, servername };
}

async function bridgeCall(op, payload) {
  const cfg = bridgeSettings();
  const body = JSON.stringify({ domain: payload.domain, uid: payload.uid });
  let res;
  try {
    res = await bridgeRequest({
      connectHost: cfg.connectHost,
      servername: cfg.servername,
      port: 443,
      path: `/internal/bind/${op}`,
      body,
      token: cfg.token,
    });
  } catch (e) {
    throw Object.assign(new Error('unreachable'), { code: e.code === 'unconfigured' ? 'unconfigured' : 'unreachable' });
  }
  let data = {};
  try { data = JSON.parse(res.body); } catch (e) { data = {}; }
  if (res.status !== 200 && res.status !== 409) {
    throw Object.assign(new Error('bridge'), { code: res.status === 429 ? 'rate' : (data.status || 'bridge') });
  }
  return data;
}

function writeJson(handler, statusCode, body) {
  handler.response.template = null;
  handler.response.status = statusCode || 200;
  if (handler.response.addHeader) {
    handler.response.addHeader('Cache-Control', 'no-store');
    handler.response.addHeader('X-Content-Type-Options', 'nosniff');
  }
  handler.response.body = body;
}

function apply(ctx) {
  const { Handler, PRIV } = require('hydrooj');

  async function replyStatus(handler) {
    let id;
    try {
      id = identityFromHandler(handler);
    } catch (e) {
      writeJson(handler, 401, { error: 'auth' });
      return;
    }
    try {
      const data = await bridgeCall('status', id);
      writeJson(handler, 200, clientBody(data, {}));
    } catch (e) {
      writeJson(handler, e.code === 'rate' ? 429 : 503, { error: e.code || 'bridge' });
    }
  }

  class WechatBindHandler extends Handler {
    async get() {
      await replyStatus(this);
    }

    async postMint() { await this.mutate('mint'); }
    async postConfirm() { await this.mutate('confirm'); }
    async postCancel() { await this.mutate('cancel'); }
    async postUnbind() { await this.mutate('unbind'); }

    async mutate(op) {
      let id;
      try {
        id = identityFromHandler(this);
        assertCsrf(this.session, this.args && this.args.csrf);
      } catch (e) {
        writeJson(this, e.code === 'csrf' ? 403 : 401, { error: e.code || 'auth' });
        return;
      }
      const csrf = ensureCsrf(this.session);
      try {
        const data = await bridgeCall(op, id);
        writeJson(this, 200, clientBody(data, { includeCode: op === 'mint', csrf }));
      } catch (e) {
        writeJson(this, e.code === 'rate' ? 429 : 503, { error: e.code || 'bridge', csrf });
      }
    }
  }

  class WechatBindStatusHandler extends Handler {
    async get() {
      await replyStatus(this);
    }
  }

  ctx.Route('wechat_bind', '/wechat/bind', WechatBindHandler, PRIV.PRIV_USER_PROFILE);
  ctx.Route('wechat_bind_status', '/wechat/bind/status', WechatBindStatusHandler, PRIV.PRIV_USER_PROFILE);

  ctx.on('handler/after/UserDetail#get', (that) => {
    const body = that.response && that.response.body;
    if (!body || body.isSelfProfile !== true) return;
    try {
      body.wechatBindCsrf = ensureCsrf(that.session);
      body.wechatBindURL = that.url('wechat_bind');
      body.wechatBindStatusURL = that.url('wechat_bind_status');
    } catch (e) { /* profile still renders */ }
  });
}

module.exports = { apply };
