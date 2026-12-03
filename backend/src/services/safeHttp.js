// Proteção para endereços digitados pelo usuário (servidor IPTV de outro fornecedor):
// o nosso servidor nunca pode ser usado para alcançar a rede interna.
const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  blocked.addSubnet(ip, bits, 'ipv4');
}
for (const [ip, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  blocked.addSubnet(ip, bits, 'ipv6');
}

function isPublicIp(ip) {
  const family = net.isIP(ip);
  if (!family) return false;
  if (family === 6 && /^::ffff:/i.test(ip)) return false;
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

const refused = () => Object.assign(new Error('Endereço não permitido'), { code: 'EBLOCKED' });

// resolve o nome e recusa na hora de conectar (vale também contra troca de DNS)
function lookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err);
    if (!list.length || list.some(a => !isPublicIp(a.address))) return callback(refused());
    return options?.all ? callback(null, list) : callback(null, list[0].address, list[0].family);
  });
}

// IP escrito direto no endereço não passa pelo lookup: confere à parte
function assertHost(hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || (net.isIP(host) && !isPublicIp(host))) throw refused();
}

const httpAgent = new http.Agent({ lookup });
const httpsAgent = new https.Agent({ lookup });

// opções do axios para buscar um endereço vindo de fora
function safeOptions(url) {
  const parsed = new URL(url);
  if (!/^https?:$/.test(parsed.protocol)) throw refused();
  assertHost(parsed.hostname);
  return { httpAgent, httpsAgent, proxy: false, maxRedirects: 5, beforeRedirect: (o) => assertHost(o.hostname) };
}

module.exports = { isPublicIp, assertHost, lookup, safeOptions };
