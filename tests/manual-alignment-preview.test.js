'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('../src/lib/bible-global-lexicon');
const { classifyVerseOccurrences, groupAmbiguousByVerse } = require('../tools/lib/manual-alignment-preview');

const rules = { version: 1, ambiguityPolicy: 'alternatives', entries: {} };
const dictionary = {
  'δοῦλος': { strongs: '1401', grego: 'δοῦλος', pt: 'servo', traducao: 'servo', morfologia: 'N-NSM' },
  'δοῦλον': { strongs: '1401', grego: 'δοῦλον', pt: 'servo', traducao: 'servo', morfologia: 'N-ASM' },
  'παῖς': { strongs: '3816', grego: 'παῖς', pt: 'menino', traducao: 'menino', morfologia: 'N-NSM' },
};
const lemmas = { '1401': 'δοῦλος', '3816': 'παῖς' };
const lexicon = resolve(dictionary, rules, { version: 1, alignments: [] }, lemmas);
const forms = ['δοῦλος', 'δοῦλον'];

function classify(text, greek) {
  return classifyVerseOccurrences({ text, greek, portuguese: 'escravo', forms, lexicon });
}

test('classifica candidato direto quando há um termo PT, um token grego e uma análise', () => {
  const [result] = classify('Ele é escravo.', ['ὁ', 'δοῦλος']);
  assert.equal(result.status, 'direct');
  assert.deepEqual(result.greekPositions, [2]);
});

test('registra a posição do token grego, não a quantidade de tokens no versículo', () => {
  const [result] = classify('Ele é escravo.', ['καὶ', 'ὁ', 'δοῦλος', 'λέγει']);
  assert.equal(result.status, 'direct');
  assert.deepEqual(result.greekPositions, [3]);
});

test('classifica como ambíguo quando há mais de um token grego candidato', () => {
  const [result] = classify('Ele é escravo.', ['δοῦλος', 'καὶ', 'δοῦλον']);
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.greekPositions, [1, 3]);
});

test('classifica como ambíguo quando o termo português se repete no versículo', () => {
  const results = classify('O escravo viu o escravo.', ['ὁ', 'δοῦλος']);
  assert.equal(results.length, 2);
  assert.ok(results.every(result => result.status === 'ambiguous'));
});

test('classifica sem correspondência quando não há forma grega do lema no versículo', () => {
  const [result] = classify('Ele é escravo.', ['ὁ', 'παῖς']);
  assert.equal(result.status, 'none');
  assert.deepEqual(result.greekPositions, []);
});


test('agrupa ocorrências portuguesas repetidas em um único registro por versículo', () => {
  const groups = groupAmbiguousByVerse([
    { reference: 'fm 1:16', context: 'escravo e mais que escravo', text: 'escravo', start: 0, end: 7, portugueseOccurrence: 1, portugueseOccurrenceCount: 2, greekPositions: [3], candidates: [{ forms: ['δοῦλον'], dictionaryForms: ['δοῦλον'], greekPositions: [3] }], reason: 'repetição portuguesa' },
    { reference: 'fm 1:16', context: 'escravo e mais que escravo', text: 'escravo', start: 20, end: 27, portugueseOccurrence: 2, portugueseOccurrenceCount: 2, greekPositions: [6], candidates: [{ forms: ['δοῦλον'], dictionaryForms: ['δοῦλον'], greekPositions: [6] }], reason: 'repetição portuguesa' },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].portugueseOccurrences.length, 2);
  assert.deepEqual(groups[0].greekPositions, [3, 6]);
  assert.deepEqual(groups[0].candidates[0].greekPositions, [3, 6]);
});

test('agrupa dois tokens gregos mesmo quando há uma única ocorrência portuguesa', () => {
  const [group] = groupAmbiguousByVerse([
    { reference: 'jo 15:15', context: '...', text: 'escravo', start: 0, end: 7, portugueseOccurrence: 1, portugueseOccurrenceCount: 1, greekPositions: [4, 7], candidates: [
      { forms: ['δοῦλος'], dictionaryForms: ['δοῦλος'], greekPositions: [4] },
      { forms: ['δούλους'], dictionaryForms: ['δούλους'], greekPositions: [7] },
    ] },
  ]);
  assert.equal(group.portugueseOccurrences.length, 1);
  assert.deepEqual(group.greekPositions, [4, 7]);
  assert.equal(group.candidates.length, 2);
});

test('consolida a mesma análise lexical sem apagar as posições dos tokens', () => {
  const [group] = groupAmbiguousByVerse([
    { reference: 'lc 1:1', context: '...', text: 'escravo', portugueseOccurrence: 1, portugueseOccurrenceCount: 1, greekPositions: [2], candidates: [{ forms: ['δοῦλος'], dictionaryForms: ['δοῦλος'], greekPositions: [2] }] },
    { reference: 'lc 1:1', context: '...', text: 'escravo', portugueseOccurrence: 1, portugueseOccurrenceCount: 1, greekPositions: [5], candidates: [{ forms: ['δοῦλος'], dictionaryForms: ['δοῦλος'], greekPositions: [5] }] },
  ]);
  assert.equal(group.candidates.length, 1);
  assert.deepEqual(group.candidates[0].greekPositions, [2, 5]);
});

test('mantém ocorrências portuguesas e gregas em listas separadas, sem pareamento', () => {
  const [group] = groupAmbiguousByVerse([
    { reference: 'lc 1:1', context: '...', text: 'escravo', start: 0, end: 7, portugueseOccurrence: 1, portugueseOccurrenceCount: 2, greekPositions: [4, 8], candidates: [] },
    { reference: 'lc 1:1', context: '...', text: 'escravo', start: 10, end: 17, portugueseOccurrence: 2, portugueseOccurrenceCount: 2, greekPositions: [4, 8], candidates: [] },
  ]);
  assert.deepEqual(group.portugueseOccurrences.map(item => item.ordinal), [1, 2]);
  assert.deepEqual(group.greekPositions, [4, 8]);
  assert.equal(Object.hasOwn(group.portugueseOccurrences[0], 'greekPosition'), false);
});
