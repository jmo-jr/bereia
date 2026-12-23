#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseDocument } = require('htmlparser2');
const { textContent } = require('domutils');
const { load, canonicalGreek, normalizePortuguese } = require('../src/lib/bible-global-lexicon');
const { words } = require('../src/lib/bible-lexical-text');
const { classifyVerseOccurrences, groupAmbiguousByVerse } = require('./lib/manual-alignment-preview');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'src/lexical-alignments-manual.json');
const readManual = () => fs.existsSync(FILE)
  ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
  : { version: 1, alignments: [] };
const writeManual = data => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const temp = `${FILE}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(temp, FILE);
};
function argsOf(argv) {
  const [command, ...rest] = argv;
  const args = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const key = rest[i].slice(2);
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`Informe um valor para --${key}.`);
      args[key] = rest[++i];
    } else throw new Error(`Argumento inesperado: ${rest[i]}`);
  }
  return { command, ...args };
}
function requirePair(args) {
  const portuguese = normalizePortuguese(args.pt || '');
  const greekLemma = String(args.gr || '').trim();
  if (!portuguese || !words(portuguese).length || !greekLemma) {
    throw new Error('Informe --pt "termo em português" e --gr "lema grego".');
  }
  return { portuguese, greekLemma };
}
function lemmaData(lexicon, greekLemma) {
  const strongs = new Set(Object.entries(lexicon.lemmas)
    .filter(([, lemma]) => canonicalGreek(String(lemma || '').trim()) === canonicalGreek(greekLemma))
    .map(([strong]) => String(strong)));
  const forms = Object.entries(lexicon.dictionary)
    .filter(([, entry]) => strongs.has(String(entry?.strongs ?? '')))
    .map(([key]) => key);
  return { strongs: [...strongs], forms };
}
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => {
    const file = path.join(dir, item.name);
    return item.isDirectory() ? walk(file) : [file];
  });
}
function plainText(markup) {
  const withoutLiquid = markup
    .replace(/\{%[\s\S]*?%\}/gu, ' ')
    .replace(/\{\{[\s\S]*?\}\}/gu, ' ');
  return textContent(parseDocument(withoutLiquid)).replace(/\s+/gu, ' ').trim();
}
function bookAbbreviation(source) {
  return /^bookAbbrev:\s*["']?([a-z0-9]+)["']?\s*$/imu.exec(source)?.[1]?.toLowerCase() || null;
}
const greekBookCache = new Map();
function loadGreekBook(abbreviation) {
  if (greekBookCache.has(abbreviation)) return greekBookCache.get(abbreviation);
  const file = path.join(ROOT, 'src/interlinear/nt', `${abbreviation.toUpperCase()}.json`);
  if (!fs.existsSync(file)) {
    greekBookCache.set(abbreviation, null);
    return null;
  }
  const chapters = JSON.parse(fs.readFileSync(file, 'utf8'));
  const verses = new Map();
  for (const chapter of chapters) {
    for (const pericope of chapter.pericopes || []) {
      for (const verse of pericope.verses || []) {
        const key = `${Number(chapter.chapter)}:${Number(verse.verse)}`;
        if (!verses.has(key)) verses.set(key, (verse.tokens || []).map(token => String(token.lemma || '').trim()));
      }
    }
  }
  greekBookCache.set(abbreviation, verses);
  return verses;
}
function collectPreviewVerses(portuguese, lexicon, forms) {
  const folder = path.join(ROOT, 'src/biblia/nt');
  const output = { direct: [], ambiguous: [], none: [], missingGreekBooks: new Set() };
  const versePattern = /\{%\s*verse\b[^%]*?\s(\d+)(?:\s+[^%]*)?\s*%\}([\s\S]*?)\{%\s*endverse\s*%\}/gu;

  for (const file of walk(folder).filter(item => item.endsWith('.liquid'))) {
    const source = fs.readFileSync(file, 'utf8');
    const abbreviation = bookAbbreviation(source);
    if (!abbreviation) continue;
    const chapter = Number(path.basename(file, '.liquid'));
    const greekVerses = loadGreekBook(abbreviation);
    if (!greekVerses) {
      output.missingGreekBooks.add(abbreviation);
      continue;
    }

    for (const match of source.matchAll(versePattern)) {
      const verse = Number(match[1]);
      const reference = `${abbreviation} ${chapter}:${verse}`;
      const text = plainText(match[2]);
      const greek = greekVerses.get(`${chapter}:${verse}`);
      if (!greek) continue;
      const results = classifyVerseOccurrences({ text, greek, portuguese, forms, lexicon });
      for (const result of results) {
        const item = { reference, text: result.text, context: text, ...result };
        if (result.status === 'direct') output.direct.push(item);
        else if (result.status === 'ambiguous') output.ambiguous.push(item);
        else output.none.push(item);
      }
    }
  }
  return output;
}
function printItems(title, items, { showContext = false } = {}) {
  console.log(`\n${title}: ${items.length}`);
  for (const item of items) {
    console.log(`- ${item.reference}: “${item.text}”`);
    if (item.portugueseOccurrenceCount > 1) console.log(`  Ocorrência portuguesa: ${item.portugueseOccurrence} de ${item.portugueseOccurrenceCount}`);
    if (item.greekPositions?.length) console.log(`  Posição(ões) grega(s): ${item.greekPositions.join(', ')}`);
    if (item.candidates?.length) {
      item.candidates.forEach((candidate, index) => {
        console.log(`  Candidato ${index + 1}: ${candidate.forms.join(', ')} [${candidate.dictionaryForms.join(', ')}]`);
      });
    }
    if (item.reason) console.log(`  Motivo: ${item.reason}`);
    if (showContext) console.log(`  Contexto: ${item.context}`);
  }
}
function printAmbiguousGroups(items) {
  const groups = groupAmbiguousByVerse(items);
  console.log(`\n2. Correspondências ambíguas: ${groups.length} versículos (${items.length} ocorrências portuguesas)`);
  for (const group of groups) {
    console.log(`- ${group.reference}: “${group.text}”`);
    console.log(`  Ocorrências portuguesas: ${group.portugueseOccurrences.map(item => item.ordinal).join(', ')} (total: ${group.portugueseOccurrenceCount})`);
    if (group.greekPositions.length) console.log(`  Posições gregas candidatas: ${group.greekPositions.join(', ')}`);
    if (group.candidates.length) {
      console.log('  Análises lexicais candidatas:');
      group.candidates.forEach((candidate, index) => {
        console.log(`    ${index + 1}. ${candidate.forms.join(', ')} [${candidate.dictionaryForms.join(', ')}] — posição(ões): ${candidate.greekPositions.join(', ') || 'não identificada'}`);
      });
    }
    if (group.reasons.length) console.log(`  Motivos: ${group.reasons.join('; ')}`);
    console.log('  Observação: as ocorrências portuguesas e posições gregas são listadas separadamente; não há pareamento individual entre elas.');
  }
}

function preview(args) {
  const { portuguese, greekLemma } = requirePair(args);
  const lexicon = load(ROOT), data = lemmaData(lexicon, greekLemma);
  if (!data.strongs.length || !data.forms.length) throw new Error(`Lema não localizado no dicionário flexionado: ${greekLemma}`);

  const results = collectPreviewVerses(portuguese, lexicon, data.forms);
  console.log(`Alinhamento proposto: ${portuguese} → ${greekLemma}`);
  console.log(`Strong(s): ${data.strongs.map(value => `G${value}`).join(', ')}`);
  console.log(`Formas flexionadas no dicionário: ${data.forms.length}`);
  console.log(data.forms.join(', '));
  printItems('1. Candidatos diretos (não aprovados contextualmente)', results.direct);
  printAmbiguousGroups(results.ambiguous);
  printItems('3. Ocorrências portuguesas sem correspondência grega no mesmo versículo', results.none);
  if (results.missingGreekBooks.size) {
    console.log(`\nLivros sem fonte grega carregável: ${[...results.missingGreekBooks].join(', ')}`);
  }
  console.log('\nCritério: o candidato direto exige uma ocorrência portuguesa, uma única posição grega correspondente e uma análise lexical. A posição indicada é o índice do token no versículo, não a quantidade de tokens. Isso não confirma o sentido contextual. O preview não usa proximidade nem ordem dos tokens para parear ocorrências.');
}
function main(argv = process.argv.slice(2)) {
  const args = argsOf(argv);
  if (args.command === 'preview') return preview(args);
  if (args.command === 'add') {
    const pair = requirePair(args), lexicon = load(ROOT), data = lemmaData(lexicon, pair.greekLemma);
    if (!data.forms.length) throw new Error(`Lema não localizado no dicionário flexionado: ${pair.greekLemma}`);
    const manual = readManual();
    const duplicate = manual.alignments.some(item => normalizePortuguese(item.portuguese) === pair.portuguese && canonicalGreek(item.greekLemma) === canonicalGreek(pair.greekLemma));
    if (duplicate) throw new Error('Este alinhamento já está cadastrado.');
    manual.alignments.push({ ...pair, status: 'approved' });
    writeManual(manual);
    console.log(`Alinhamento cadastrado: ${pair.portuguese} → ${pair.greekLemma} (${data.forms.length} formas).`);
    return;
  }
  if (args.command === 'list') {
    const manual = readManual();
    if (!manual.alignments.length) return console.log('Nenhum alinhamento manual cadastrado.');
    manual.alignments.forEach((item, index) => console.log(`${index + 1}. ${item.portuguese} → ${item.greekLemma} [${item.status}]`));
    return;
  }
  if (args.command === 'remove') {
    const pair = requirePair(args), manual = readManual();
    const before = manual.alignments.length;
    manual.alignments = manual.alignments.filter(item => !(normalizePortuguese(item.portuguese) === pair.portuguese && canonicalGreek(item.greekLemma) === canonicalGreek(pair.greekLemma)));
    if (manual.alignments.length === before) throw new Error('Alinhamento não encontrado.');
    writeManual(manual);
    console.log(`Alinhamento removido: ${pair.portuguese} → ${pair.greekLemma}.`);
    return;
  }
  console.log('Uso:\n  node tools/alinhamento-manual.js preview --pt "escravo" --gr "δοῦλος"\n  node tools/alinhamento-manual.js add --pt "escravo" --gr "δοῦλος"\n  node tools/alinhamento-manual.js list\n  node tools/alinhamento-manual.js remove --pt "escravo" --gr "δοῦλος"');
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(`Erro: ${error.message}`); process.exitCode = 1; }
}
module.exports = { phraseOccurrences: require('./lib/manual-alignment-preview').phraseOccurrences, classifyVerseOccurrences, groupAmbiguousByVerse, main };
