'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve, findMatches } = require('../src/lib/bible-global-lexicon');

const rules = { version: 1, ambiguityPolicy: 'alternatives', entries: {} };
const dictionary = {
  'δοῦλος': { strongs: '1401', grego: 'δοῦλος', pt: 'servo', traducao: 'servo' },
  'δοῦλον': { strongs: '1401', grego: 'δοῦλον', pt: 'servo', traducao: 'servo' },
  'παῖς': { strongs: '3816', grego: 'παῖς', pt: 'menino', traducao: 'menino' },
};
const lemmas = { '1401': 'δοῦλος', '3816': 'παῖς' };

test('alinhamento manual expande o lema para todas as flexões do Strong correspondente', () => {
  const manual = { version: 1, alignments: [{ portuguese: 'escravo', greekLemma: 'δοῦλος', status: 'approved' }] };
  const lexicon = resolve(dictionary, rules, manual, lemmas);
  assert.deepEqual(new Set(lexicon.terms.get('escravo').forms), new Set(['δοῦλος', 'δοῦλον']));
});

test('alinhamento manual complementa, sem substituir, as relações do dicionário', () => {
  const manual = { version: 1, alignments: [{ portuguese: 'servo', greekLemma: 'δοῦλος', status: 'approved' }] };
  const lexicon = resolve(dictionary, rules, manual, lemmas);
  assert.deepEqual(new Set(lexicon.terms.get('servo').forms), new Set(['δοῦλος', 'δοῦλον']));
});

test('renderer encontra a flexão grega associada ao termo português manual', () => {
  const manual = { version: 1, alignments: [{ portuguese: 'escravo', greekLemma: 'δοῦλος', status: 'approved' }] };
  const lexicon = resolve(dictionary, rules, manual, lemmas);
  const matches = findMatches('ao escravo', ['τῷ', 'δοῦλον'], lexicon);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].term, 'escravo');
  assert.deepEqual(matches[0].candidates[0].forms, ['δοῦλον']);
});

test('rejeita lema inexistente e status não aprovado', () => {
  assert.throws(() => resolve(dictionary, rules, { version: 1, alignments: [{ portuguese: 'escravo', greekLemma: 'λόγος', status: 'approved' }] }, lemmas), /Lema não encontrado/);
  assert.throws(() => resolve(dictionary, rules, { version: 1, alignments: [{ portuguese: 'escravo', greekLemma: 'δοῦλος', status: 'pending' }] }, lemmas), /Status inválido/);
});
