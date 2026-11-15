'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const https = require('https');
const { bridgeRequest } = require('./transport');

function certFor(dir, name) {
  const key = path.join(dir, `${name}.key`);
  const crt = path.join(dir, `${name}.crt`);
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', crt, '-days', '1',
    '-subj', `/CN=${name}`,
    '-addext', `subjectAltName=DNS:${name}`,
  ], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

function listen(material) {
  return new Promise((resolve) => {
    const server = https.createServer({ key: material.key, cert: material.cert }, (req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(204);
        res.end();
        server.emit('seen', {
          sni: req.socket.servername,
          host: req.headers.host,
          sig: req.headers['x-bridge-signature'],
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('gateway connect keeps mahao.anosm.com as the verified TLS name', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-tls-'));
  const good = certFor(dir, 'mahao.anosm.com');
  const server = await listen(good);
  const seen = new Promise((resolve) => server.once('seen', resolve));
  const port = server.address().port;
  const res = await bridgeRequest({
    connectHost: '127.0.0.1',
    servername: 'mahao.anosm.com',
    port,
    path: '/internal/bind/status',
    body: '{"domain":"system","uid":7}',
    token: 'a'.repeat(32),
    ca: good.cert,
  });
  const got = await seen;
  assert.equal(res.status, 204);
  assert.equal(got.sni, 'mahao.anosm.com');
  assert.equal(got.host.startsWith('mahao.anosm.com'), true);
  assert.equal(typeof got.sig, 'string');
  assert.equal(got.sig.length, 64);
  server.close();
});

test('a certificate for another name is rejected', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-tls-bad-'));
  const bad = certFor(dir, 'wrong.example');
  const server = await listen(bad);
  const port = server.address().port;
  await assert.rejects(() => bridgeRequest({
    connectHost: '127.0.0.1',
    servername: 'mahao.anosm.com',
    port,
    path: '/internal/bind/status',
    body: '{}',
    token: 'a'.repeat(32),
    ca: bad.cert,
  }), (err) => err.code === 'ERR_TLS_CERT_ALTNAME_INVALID');
  server.close();
});

test('client source does not disable TLS verification', () => {
  const src = fs.readFileSync(path.join(__dirname, 'transport.js'), 'utf8');
  assert.equal(src.includes('rejectUnauthorized'), false);
  assert.equal(src.includes('NODE_TLS_REJECT_UNAUTHORIZED'), false);
});
