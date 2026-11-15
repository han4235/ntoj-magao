'use strict';

const crypto = require('crypto');
const dns = require('dns');
const https = require('https');
const net = require('net');

function signBridge({ token, method, path, body, timestamp, nonce }) {
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  const msg = [String(method).toUpperCase(), path, String(timestamp), nonce, hash].join('\n');
  return crypto.createHmac('sha256', token).update(msg).digest('hex');
}

function gatewayAgent(connectHost, servername) {
  return new https.Agent({
    keepAlive: false,
    lookup(hostname, options, callback) {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      if (hostname === servername) {
        const family = net.isIP(connectHost) === 6 ? 6 : 4;
        if (options && options.all) {
          callback(null, [{ address: connectHost, family }]);
          return;
        }
        callback(null, connectHost, family);
        return;
      }
      dns.lookup(hostname, options, callback);
    },
  });
}

function bridgeRequest({ connectHost, servername, port, path, body, token, ca }) {
  if (servername !== 'mahao.anosm.com') {
    return Promise.reject(Object.assign(new Error('servername'), { code: 'unconfigured' }));
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomBytes(16).toString('hex');
  const signature = signBridge({
    token, method: 'POST', path, body: buf, timestamp, nonce,
  });
  const options = {
    hostname: servername,
    servername,
    port,
    path,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Content-Length': buf.length,
      'X-Bridge-Timestamp': String(timestamp),
      'X-Bridge-Nonce': nonce,
      'X-Bridge-Signature': signature,
    },
    agent: gatewayAgent(connectHost, servername),
  };
  if (ca) options.ca = ca;
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
          servername: res.socket && res.socket.servername,
        });
      });
    });
    req.on('error', reject);
    req.write(buf);
    req.end();
  });
}

module.exports = { signBridge, bridgeRequest, gatewayAgent };
