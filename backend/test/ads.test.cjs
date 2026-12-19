const test = require('node:test');
const assert = require('node:assert');
const ads = require('../src/services/ads');

const MIN = 60000;
const now = Date.parse('2026-12-17T15:00:00Z');
const ago = (min, kind = 'impression', extra = {}) => ({ kind, format: 'interstitial', created_at: new Date(now - min * MIN).toISOString(), ...extra });
const old = ago(3 * 24 * 60, 'seen');
const config = ads.sanitize({ enabled: true, maxPerHour: 2, maxPerDay: 5, minGapMinutes: 20, rewardMinutes: 30 });
const ask = (events, extra = {}) => ads.decide({ config, userId: 'u1', format: 'interstitial', events, now, ...extra });

test('assinante nunca recebe anúncio, em nenhum formato', () => {
  for (const format of ['interstitial', 'rewarded', 'banner']) {
    assert.deepStrictEqual(ask([], { premium: true, format }), { show: false, reason: 'premium' });
  }
});
test('desligado por padrão, e sem anúncio em perfil infantil ou conta excluída', () => {
  assert.strictEqual(ads.decide({ config: ads.sanitize({}), format: 'interstitial', now }).reason, 'disabled');
  assert.strictEqual(ask([old], { kids: true }).reason, 'kids');
  assert.strictEqual(ask([old], { excluded: true }).reason, 'excluded');
});
test('respeita carência, intervalo e limites por hora e por dia', () => {
  assert.strictEqual(ask([]).reason, 'grace');
  assert.strictEqual(ask([ago(6, 'seen')]).show, true);
  assert.strictEqual(ask([old, ago(10), ago(10, 'continued')]).reason, 'gap');
  assert.strictEqual(ask([old, ago(45), ago(25)]).reason, 'hour_limit');
  assert.strictEqual(ask([old, ago(100), ago(200), ago(300), ago(400), ago(500)]).reason, 'day_limit');
});
test('quem abandona depois do anúncio vê menos', () => {
  assert.strictEqual(ask([old, ago(30), ago(30, 'continued')]).show, true);
  assert.strictEqual(ask([old, ago(30), ago(2000)]).reason, 'gap');
});
test('recompensa dá o período sem anúncio prometido', () => {
  assert.strictEqual(ask([old, ago(20, 'reward', { minutes: 30 })]).reason, 'rewarded');
  assert.strictEqual(ask([old, ago(31, 'reward', { minutes: 30 })]).show, true);
});
test('o painel não consegue exagerar nos limites', () => {
  const c = ads.sanitize({ enabled: true, maxPerHour: 99, maxPerDay: 99, minGapMinutes: 0, rewardMinutes: 7 });
  assert.deepStrictEqual([c.maxPerHour, c.maxPerDay, c.minGapMinutes, c.rewardMinutes], [4, 12, 5, 60]);
});
test('simulação e relatório usam só o que aconteceu', () => {
  const requests = [ago(120, 'request', { user_id: 'a' }), ago(60, 'request', { user_id: 'a' }), ago(55, 'request', { user_id: 'a' })];
  assert.strictEqual(ads.simulate(requests, config).fullScreenAds, 1);
  const r = ads.report([], { now });
  assert.strictEqual(r.today, 0);
  assert.strictEqual(r.ecpm, null);
  assert.strictEqual(r.goal.impressionsNeeded, null);
});
test('padrão é leve: 1 por hora, 3 por dia, 45 min de intervalo', () => {
  const c = ads.sanitize({ enabled: true });
  assert.deepStrictEqual([c.maxPerHour, c.maxPerDay, c.minGapMinutes, c.rewardMinutes], [1, 3, 45, 60]);
});
