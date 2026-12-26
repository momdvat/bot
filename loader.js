'use strict';
/**
 * Sovereign Encrypted Release Loader (Zero-plaintext-on-disk runtime).
 * - Verifies Ed25519 signature of vault/bundle.manifest.json against core/sovereign_public.pem
 * - Locks protected IDs: 946662197168341053 (Owner) & 1554109376246317117 (Sovereign Bot)
 * - Requests & imports encrypted Discord license tokens (SOVREQ1 -> SOVKEY1)
 * - Decrypts core.bundle.enc strictly in memory and executes index.js from RAM
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const Module = require('module');

const OWNER_ID = Object.freeze(['946662', '197168', '341053'].join(''));
const SOVEREIGN_BOT_ID = Object.freeze(['155410', '937624', '6317117'].join(''));
const REQ_PREFIX = 'SOVREQ1.';
const KEY_PREFIX = 'SOVKEY1.';

const ROOT = __dirname;
const PUB_KEY_PATH = path.join(ROOT, 'core', 'sovereign_public.pem');
const MANIFEST_PATH = path.join(ROOT, 'vault', 'bundle.manifest.json');
const BUNDLE_PATH = path.join(ROOT, 'vault', 'core.bundle.enc');
const PENDING_PATH = path.join(ROOT, '.sov_pending.json');
const LICENSE_PATH = path.join(ROOT, 'license.sov');

function b64uEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64uDecode(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Buffer.from(s + pad, 'base64');
}

function canonicalPayload(payload) {
  const keys = Object.keys(payload).sort();
  const ordered = {};
  for (const k of keys) ordered[k] = payload[k];
  return JSON.stringify(ordered);
}

function getMachineFingerprint() {
  const raw = [
    os.hostname(),
    os.platform(),
    os.arch(),
    os.userInfo().username,
    process.env.SOVEREIGN_MACHINE_SALT || 'SOV_FP_V1'
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function verifyProtectedIds(obj) {
  if (!obj || obj.ownerId !== OWNER_ID || obj.sovereignBotId !== SOVEREIGN_BOT_ID) {
    throw new Error(`Vi phạm ID chủ quyền bảo hộ! Yêu cầu Owner=${OWNER_ID}, SovereignBot=${SOVEREIGN_BOT_ID}.`);
  }
}

function verifyManifestAndBundle() {
  if (!fs.existsSync(PUB_KEY_PATH)) throw new Error('Thiếu core/sovereign_public.pem');
  if (!fs.existsSync(MANIFEST_PATH)) throw new Error('Thiếu vault/bundle.manifest.json');
  if (!fs.existsSync(BUNDLE_PATH)) throw new Error('Thiếu vault/core.bundle.enc');

  const pubKey = crypto.createPublicKey(fs.readFileSync(PUB_KEY_PATH, 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  verifyProtectedIds(manifest.payload);

  const okSig = crypto.verify(
    null,
    Buffer.from(canonicalPayload(manifest.payload), 'utf8'),
    pubKey,
    Buffer.from(manifest.sig, 'base64')
  );
  if (!okSig) throw new Error('Chữ ký Ed25519 của bundle.manifest.json KHÔNG HỢP LỆ!');

  const encBuf = fs.readFileSync(BUNDLE_PATH);
  const actualSha256 = crypto.createHash('sha256').update(encBuf).digest('hex');
  const actualSha512 = crypto.createHash('sha512').update(encBuf).digest('hex');
  if (actualSha256 !== manifest.payload.bundleSha256 || actualSha512 !== manifest.payload.bundleSha512) {
    throw new Error('Mã băm của vault/core.bundle.enc bị thay đổi (tampered)!');
  }
  return { pubKey, manifest: manifest.payload, encBuf };
}

function deriveWrapKey(sharedSecret, nonce, botId, fp) {
  const info = Buffer.from(`SOV_LICENSE_WRAP_V1|${OWNER_ID}|${SOVEREIGN_BOT_ID}|${botId}|${fp}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', sharedSecret, Buffer.from(String(nonce), 'utf8'), info, 32));
}

function createRequestToken(botIdArg) {
  const botId = String(botIdArg || process.env.DISCORD_BOT_ID || os.hostname()).trim().slice(0, 80);
  const fp = getMachineFingerprint();
  const nonce = crypto.randomBytes(16).toString('hex');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const ephPub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const ephPriv = privateKey.export({ type: 'pkcs8', format: 'pem' });

  fs.writeFileSync(PENDING_PATH, JSON.stringify({ botId, fp, nonce, ephPriv, ts: Date.now() }, null, 2) + '\n', { mode: 0o600 });

  const reqToken = REQ_PREFIX + b64uEncode(JSON.stringify({
    v: 1,
    botId,
    host: os.hostname(),
    fp,
    ephPub,
    nonce,
    ts: Date.now()
  }));
  return { ok: true, botId, fp, reqToken };
}

function importGrantToken(grantTokenArg) {
  const token = String(grantTokenArg || '').trim();
  if (!token.startsWith(KEY_PREFIX)) throw new Error('Mã khóa phải bắt đầu bằng SOVKEY1.');
  if (!fs.existsSync(PENDING_PATH)) throw new Error('Không tìm thấy .sov_pending.json. Hãy chạy --request trước.');

  const { pubKey } = verifyManifestAndBundle();
  const pending = JSON.parse(fs.readFileSync(PENDING_PATH, 'utf8'));
  const parsed = JSON.parse(b64uDecode(token.slice(KEY_PREFIX.length)).toString('utf8'));
  const { payload, sig } = parsed || {};
  verifyProtectedIds(payload);

  const okSig = crypto.verify(
    null,
    Buffer.from(canonicalPayload(payload), 'utf8'),
    pubKey,
    Buffer.from(sig, 'base64')
  );
  if (!okSig) throw new Error('Chữ ký Ed25519 trên mã SOVKEY1 KHÔNG HỢP LỆ!');

  const fp = getMachineFingerprint();
  if (payload.fp !== fp || payload.fp !== pending.fp) {
    throw new Error('Fingerprint máy không khớp với mã xin quyền!');
  }
  if (payload.nonce !== pending.nonce) {
    throw new Error('Nonce không khớp (chống replay attack)!');
  }
  if (payload.expiresAt && Date.now() > Date.parse(payload.expiresAt)) {
    throw new Error(`Mã khóa đã hết hạn vào ${payload.expiresAt}`);
  }

  const clientPriv = crypto.createPrivateKey(pending.ephPriv);
  const srvPub = crypto.createPublicKey({ key: Buffer.from(payload.srvEphPub, 'base64'), format: 'der', type: 'spki' });
  const sharedSecret = crypto.diffieHellman({ privateKey: clientPriv, publicKey: srvPub });
  const wrapKey = deriveWrapKey(sharedSecret, payload.nonce, payload.botId, payload.fp);

  const aad = Buffer.from(`${OWNER_ID}|${SOVEREIGN_BOT_ID}|${payload.botId}|${payload.fp}|${payload.nonce}|${payload.expiresAt || 'PERMANENT'}`, 'utf8');
  const decipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, Buffer.from(payload.iv, 'base64'));
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const masterKey = Buffer.concat([decipher.update(Buffer.from(payload.encKey, 'base64')), decipher.final()]);

  // Re-wrap locally bound to machine fingerprint (not raw key stored naked)
  const localWrapKey = crypto.createHash('sha256').update(`SOV_LOCAL_LICENSE|${OWNER_ID}|${SOVEREIGN_BOT_ID}|${fp}`).digest();
  const lIv = crypto.randomBytes(12);
  const lCipher = crypto.createCipheriv('aes-256-gcm', localWrapKey, lIv);
  const lEnc = Buffer.concat([lCipher.update(masterKey), lCipher.final()]);
  const lTag = lCipher.getAuthTag();

  fs.writeFileSync(LICENSE_PATH, JSON.stringify({
    v: 1,
    grantId: payload.grantId,
    ownerId: OWNER_ID,
    sovereignBotId: SOVEREIGN_BOT_ID,
    botId: payload.botId,
    fp,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    sig,
    local: {
      iv: lIv.toString('base64'),
      tag: lTag.toString('base64'),
      enc: lEnc.toString('base64')
    }
  }, null, 2) + '\n', { mode: 0o600 });

  fs.unlinkSync(PENDING_PATH);
  return { ok: true, grantId: payload.grantId, botId: payload.botId, expiresAt: payload.expiresAt || 'PERMANENT' };
}

function decryptBundleInMemory() {
  const { manifest, encBuf } = verifyManifestAndBundle();
  if (!fs.existsSync(LICENSE_PATH)) {
    throw new Error('Chưa có license.sov! Hãy chạy: node loader.js --request <botId> và gửi mã SOVREQ1 lên Discord cho Phục Chủ Tối Cao.');
  }
  const lic = JSON.parse(fs.readFileSync(LICENSE_PATH, 'utf8'));
  verifyProtectedIds(lic);
  const fp = getMachineFingerprint();
  if (lic.fp !== fp) throw new Error('license.sov không khớp với máy hiện tại!');
  if (lic.expiresAt && Date.now() > Date.parse(lic.expiresAt)) throw new Error(`license.sov đã hết hạn (${lic.expiresAt})!`);

  const localWrapKey = crypto.createHash('sha256').update(`SOV_LOCAL_LICENSE|${OWNER_ID}|${SOVEREIGN_BOT_ID}|${fp}`).digest();
  const lDec = crypto.createDecipheriv('aes-256-gcm', localWrapKey, Buffer.from(lic.local.iv, 'base64'));
  lDec.setAuthTag(Buffer.from(lic.local.tag, 'base64'));
  const masterKey = Buffer.concat([lDec.update(Buffer.from(lic.local.enc, 'base64')), lDec.final()]);

  const iv = Buffer.from(manifest.iv, 'base64');
  const tag = Buffer.from(manifest.authTag, 'base64');
  const aad = Buffer.from(`${OWNER_ID}|${SOVEREIGN_BOT_ID}|${manifest.merkleRoot}|SOV_BUNDLE_V1`, 'utf8');
  const dec = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
  dec.setAAD(aad);
  dec.setAuthTag(tag);
  const gz = Buffer.concat([dec.update(encBuf), dec.final()]);
  const json = zlib.gunzipSync(gz).toString('utf8');
  const bundle = JSON.parse(json);
  return { bundle, manifest, lic };
}

function bootInMemory(entryRel = 'index.js') {
  const { bundle, lic } = decryptBundleInMemory();
  const files = bundle.files || {};
  const virtualMap = new Map();
  for (const [rel, code] of Object.entries(files)) {
    virtualMap.set(path.resolve(ROOT, rel), code);
  }

  const origResolve = Module._resolveFilename;
  const origLoad = Module._load;

  function findVirtual(resolved) {
    if (virtualMap.has(resolved)) return resolved;
    if (virtualMap.has(resolved + '.js')) return resolved + '.js';
    if (virtualMap.has(path.join(resolved, 'index.js'))) return path.join(resolved, 'index.js');
    return null;
  }

  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith('.') || path.isAbsolute(request)) {
      const base = parent && parent.filename ? path.dirname(parent.filename) : ROOT;
      const cand = path.resolve(base, request);
      const hit = findVirtual(cand);
      if (hit) return hit;
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  const cache = new Map();
  Module._load = function (request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (virtualMap.has(resolved)) {
      if (cache.has(resolved)) return cache.get(resolved).exports;
      const mod = new Module(resolved, parent);
      mod.filename = resolved;
      mod.paths = Module._nodeModulePaths(path.dirname(resolved));
      cache.set(resolved, mod);
      mod._compile(virtualMap.get(resolved), resolved);
      return mod.exports;
    }
    return origLoad.call(this, request, parent, isMain);
  };

  console.log(`[SOVEREIGN] Verified Ed25519 + AES-256-GCM bundle in RAM (grant=${lic.grantId}, owner=${OWNER_ID}, bot=${SOVEREIGN_BOT_ID})`);
  const entryPath = path.resolve(ROOT, entryRel);
  Module._load(entryPath, null, true);
}

const cmd = process.argv[2] || '';
if (cmd === '--request') {
  console.log(JSON.stringify(createRequestToken(process.argv[3]), null, 2));
} else if (cmd === '--import') {
  const token = process.argv[3];
  if (!token) {
    console.error('Usage: node loader.js --import <SOVKEY1...>');
    process.exit(1);
  }
  console.log(JSON.stringify(importGrantToken(token), null, 2));
} else if (cmd === '--verify') {
  const { bundle, manifest, lic } = decryptBundleInMemory();
  console.log(JSON.stringify({
    ok: true,
    grantId: lic.grantId,
    botId: lic.botId,
    ownerId: OWNER_ID,
    sovereignBotId: SOVEREIGN_BOT_ID,
    fileCount: Object.keys(bundle.files || {}).length,
    merkleRoot: manifest.merkleRoot,
    expiresAt: lic.expiresAt || 'PERMANENT'
  }, null, 2));
} else {
  bootInMemory(process.env.SOVEREIGN_ENTRY || 'index.js');
}
