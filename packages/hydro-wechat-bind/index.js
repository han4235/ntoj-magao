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

async function bridgePost(op, payload) {
  const cfg = bridgeSettings();
  const body = JSON.stringify(payload);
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
    throw Object.assign(new Error('bridge'), {
      code: res.status === 429 ? 'rate' : (data.errcode || data.status || 'bridge'),
    });
  }
  return data;
}

async function bridgeCall(op, payload) {
  return bridgePost(op, { domain: payload.domain, uid: payload.uid });
}

async function bridgeNotify(notice) {
  return bridgePost('notify', {
    domain: notice.domainId,
    uid: notice.uid,
    kind: notice.kind || 'review',
    thing1: notice.thing1,
    thing2: notice.thing2,
    thing3: notice.thing3,
    thing4: notice.thing4,
    thing5: notice.thing5,
    thing6: notice.thing6,
    thing7: notice.thing7,
    thing9: notice.thing9,
    time4: notice.time4,
    time5: notice.time5,
    thing8: notice.thing8,
    thing12: notice.thing12,
    time2: notice.time2,
    url: notice.url,
  });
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

function safeNext(raw) {
  const text = String(raw || '');
  if (!text.startsWith('/') || text.startsWith('//') || text.includes('\\') || text.includes('://')) return '';
  if (text.length > 512) return '';
  return text;
}

function apply(ctx) {
  const { Handler, PRIV, PERM, UserModel } = require('hydrooj');
  const crypto = require('crypto');

  ctx.on('wechat/homework-bind-qr', async (query) => {
    try {
      const data = await bridgeCall('qr', query);
      query.result = clientBody(data, { includeQR: true });
    } catch (e) {
      query.result = { status: e.code === 'rate' ? 'rate' : 'unavailable' };
    }
  });

  ctx.on('wechat/bound-lookup', async (query) => {
    query.bound = null;
    const uids = Array.isArray(query.uids) ? query.uids.filter((uid) => Number.isInteger(uid) && uid > 0).slice(0, 500) : [];
    if (!query.domain || !uids.length) {
      query.bound = [];
      return;
    }
    try {
      const data = await bridgePost('bound', { domain: query.domain, uids });
      query.bound = Array.isArray(data.uids) ? data.uids : [];
      query.canIssueQr = true;
    } catch (e) {
      query.bound = null;
    }
  });

  ctx.on('wechat/homework-reviewed', (notice) => bridgeNotify(notice).catch((e) => {
    console.error('wechat template notify failed', e && e.code ? e.code : 'bridge');
  }));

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
    async postQr() { await this.mutate('qr'); }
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
        writeJson(this, 200, clientBody(data, { includeCode: op === 'mint', includeQR: op === 'qr', csrf }));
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

  class WechatEnterHandler extends Handler {
    noCheckPermView = true;

    async get() {
      const query = (this.request && this.request.query) || {};
      let next = safeNext(query.next) || '/';
      if (/^\/homework\/[a-f0-9]{24}$/i.test(next)) next += '#homework-questions';
      const code = String(query.code || '');
      const state = String(query.state || '');
      const inWechat = /MicroMessenger/i.test(String(this.request.headers['user-agent'] || ''));
      // In WeChat, resolve the bound account even if the browser has an existing OJ session.
      if (!inWechat && !code && this.user && this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) {
        this.response.redirect = next;
        return;
      }
      if (!inWechat && !code) {
        this.response.redirect = this.url('user_login', { query: { redirect: next } });
        return;
      }
      if (!code) {
        let data;
        try {
          data = await bridgePost('oauth', {});
        } catch (e) {
          this.response.redirect = this.url('user_login', { query: { redirect: next } });
          return;
        }
        if (!data || !data.appid) {
          this.response.redirect = this.url('user_login', { query: { redirect: next } });
          return;
        }
        const nonce = crypto.randomBytes(16).toString('hex');
        this.session.wechatEnter = { nonce, next };
        const back = 'https://mahao.anosm.com/wechat/enter?next=' + encodeURIComponent(next);
        this.response.redirect = 'https://open.weixin.qq.com/connect/oauth2/authorize?appid='
          + encodeURIComponent(data.appid)
          + '&redirect_uri=' + encodeURIComponent(back)
          + '&response_type=code&scope=snsapi_base&state=' + nonce
          + '#wechat_redirect';
        return;
      }
      const pending = this.session && this.session.wechatEnter;
      if (!state || !pending || pending.nonce !== state || pending.next !== next) {
        this.response.redirect = this.url('user_login', { query: { redirect: next } });
        return;
      }
      this.session.wechatEnter = '';
      let data;
      try {
        data = await bridgePost('oauth', { code });
      } catch (e) {
        this.response.redirect = this.url('user_login', { query: { redirect: next } });
        return;
      }
      if (!data || data.status !== 'bound' || !data.uid) {
        this.response.redirect = this.url('user_login', { query: { redirect: next } });
        return;
      }
      const udoc = await UserModel.getById(data.domain || 'system', data.uid);
      if (!udoc || !udoc._id) {
        this.response.redirect = this.url('user_login', { query: { redirect: next } });
        return;
      }
      this.session.uid = udoc._id;
      this.session.sudo = null;
      this.session.sudoUid = null;
      this.session.scope = PERM.PERM_ALL.toString();
      this.session.recreate = true;
      this.response.redirect = next;
    }
  }

  ctx.Route('wechat_enter', '/wechat/enter', WechatEnterHandler);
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
