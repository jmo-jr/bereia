const fs = require('node:fs');
const path = require('node:path');
const { buildIndex } = require('./bible-lexical-index');
const { canonicalGreek, normalizePortuguese, words } = require('./bible-lexical-text');
const analysisSignature = (key, dictionary) => { const entry = dictionary[key]; return entry ? JSON.stringify([entry.strongs || canonicalGreek(entry.lema || entry.grego || key), entry.strongs ? '' : entry.verbete || '', entry.morfologia || '', entry.abrev_morf || '']) : canonicalGreek(key); };
const ROOT = path.resolve(__dirname, '../..');
function resolve(dictionary, rules, manual = { version: 1, alignments: [] }, lemmas = {}) {
  if (rules.version !== 1 || !['alternatives', 'omit'].includes(rules.ambiguityPolicy) || !rules.entries || Array.isArray(rules.entries)) throw Error('Fonte global de tooltips inválida.');
  const index = buildIndex(dictionary, 'build');
  const terms = new Map(Object.entries(index.terms).map(([term, references]) => [term, {
    forms: [...new Set(references.map(reference => reference.dictionaryKey))], groups: [], enabled: true, origin: 'dicionário', note: '',
  }]));
  for (const [term, entry] of Object.entries(rules.entries)) {
    if (normalizePortuguese(term) !== term || !words(term).length) throw Error(`Termo global inválido: ${term}.`);
    if (entry.forms !== undefined && (!Array.isArray(entry.forms) || entry.forms.some(form => typeof form !== 'string' || !form))) throw Error(`Formas inválidas: ${term}.`);
    if (entry.groups !== undefined && (!Array.isArray(entry.groups) || entry.groups.some(group => !Array.isArray(group) || group.length < 2 || group.some(form => typeof form !== 'string' || !form)))) throw Error(`Grupos inválidos: ${term}.`);
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') throw Error(`Estado inválido: ${term}.`);
    const previous = terms.get(term);
    const extend = entry.mode === 'extend';
    const forms = [...new Set([...(extend ? previous?.forms || [] : []), ...(entry.forms || [])])];
    const groups = [...new Map([...(extend ? previous?.groups || [] : []), ...(entry.groups || [])].map(group => [JSON.stringify(group), group])).values()];
    terms.set(term, { forms, groups, enabled: entry.enabled !== false, origin: entry.origin || 'fonte global', note: entry.note || '' });
  }
  if (manual.version !== 1 || !Array.isArray(manual.alignments)) throw Error('Arquivo de alinhamentos manuais inválido.');
  const strongsByLemma = new Map();
  for (const [strong, lemma] of Object.entries(lemmas)) {
    const canonical = canonicalGreek(String(lemma || '').trim());
    if (!canonical) continue;
    if (!strongsByLemma.has(canonical)) strongsByLemma.set(canonical, new Set());
    strongsByLemma.get(canonical).add(String(strong));
  }
  const seenManual = new Set();
  for (const alignment of manual.alignments) {
    if (!alignment || typeof alignment !== 'object' || Array.isArray(alignment)) throw Error('Entrada de alinhamento manual inválida.');
    const term = normalizePortuguese(alignment?.portuguese || '');
    const lemma = String(alignment?.greekLemma || '').trim();
    if (!term || term !== alignment.portuguese || !words(term).length) throw Error(`Termo português inválido no alinhamento manual: ${alignment?.portuguese}.`);
    if (!lemma) throw Error(`Lema grego ausente no alinhamento manual: ${term}.`);
    if (alignment.status !== 'approved') throw Error(`Status inválido no alinhamento manual de ${term}; esperado: approved.`);
    const pairKey = `${term}\u0000${canonicalGreek(lemma)}`;
    if (seenManual.has(pairKey)) throw Error(`Alinhamento manual duplicado: ${term} → ${lemma}.`);
    seenManual.add(pairKey);
    const strongs = strongsByLemma.get(canonicalGreek(lemma));
    if (!strongs?.size) throw Error(`Lema não encontrado no dicionário lexical: ${lemma}.`);
    const forms = Object.entries(dictionary)
      .filter(([, entry]) => strongs.has(String(entry?.strongs ?? '')))
      .map(([key]) => key);
    if (!forms.length) throw Error(`Nenhuma forma flexionada encontrada para o lema: ${lemma}.`);
    const previous = terms.get(term);
    const merged = [...new Set([...(previous?.forms || []), ...forms])];
    terms.set(term, {
      forms: merged,
      groups: previous?.groups || [],
      enabled: previous?.enabled !== false,
      origin: previous ? `${previous.origin || 'dicionário'} + alinhamento manual` : 'alinhamento manual',
      note: alignment.note || previous?.note || '',
    });
  }
  const analysisIndex = new Map();
  for (const key of Object.keys(dictionary)) {
    const canonical = canonicalGreek(key);
    if (!analysisIndex.has(canonical)) analysisIndex.set(canonical, []);
    analysisIndex.get(canonical).push(key);
  }
  return { terms, dictionary, rules, analysisIndex, ambiguityPolicy: rules.ambiguityPolicy, pendingIndex: index.pending };
}
function load(root = ROOT) {
  const dictionary = JSON.parse(fs.readFileSync(path.join(root, 'src/_data/nt/dict_flex_nt-lxx_greek-pt.json'), 'utf8'));
  const rules = JSON.parse(fs.readFileSync(path.join(root, 'src/tooltip-relations.json'), 'utf8'));
  const lemmaFile = path.join(root, 'src/_data/nt/dict_lex_nt-lxx_greek-pt.json');
  const lemmas = fs.existsSync(lemmaFile) ? Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(lemmaFile, 'utf8'))).map(([strong, entry]) => [strong, entry.lema])) : {};
  const manualFile = path.join(root, 'src/lexical-alignments-manual.json');
  const manual = fs.existsSync(manualFile)
    ? JSON.parse(fs.readFileSync(manualFile, 'utf8'))
    : { version: 1, alignments: [] };
  return { dictionary, rules, lemmas, manual, ...resolve(dictionary, rules, manual, lemmas) };
}
function findMatches(text, greek, lexicon, excludedTokens = new Set(), protectedRanges = []) {
  const pt = words(text), supplied = [...text.matchAll(/\[[^\]]*\]/gu)].map(match => [match.index, match.index + match[0].length]);
  const maxWords = lexicon.maxWords || (lexicon.maxWords = [...lexicon.terms.keys()].reduce((max, term) => Math.max(max, words(term).length), 1));
  const results = [];
  for (let i = 0; i < pt.length;) {
    let selected;
    for (let length = Math.min(maxWords, pt.length - i); length >= 1; length--) {
      const start = pt[i].start, end = pt[i + length - 1].end;
      if (supplied.some(([from, to]) => start < to && from < end) || protectedRanges.some(range => start < range.end && range.start < end)) continue;
      const term = normalizePortuguese(text.slice(start, end)), entry = lexicon.terms.get(term);
      if (!entry?.enabled) continue;
      const candidates = new Map();
      const patterns = [...entry.forms.map(form => [form]), ...entry.groups];
      for (const pattern of patterns) for (let position = 0; position <= greek.length - pattern.length; position++) {
        if (!pattern.every((form, index) => !excludedTokens.has(position + index + 1) && canonicalGreek(form) === canonicalGreek(greek[position + index]))) continue;
        const forms = greek.slice(position, position + pattern.length);
        let analyses = [[]];
        for (const form of pattern) {
          const keys = Object.hasOwn(lexicon.dictionary, form) ? [form] : lexicon.analysisIndex.get(canonicalGreek(form)) || [form];
          analyses = analyses.flatMap(group => keys.map(key => [...group, key]));
        }
        for (const keys of analyses) {
          const key = JSON.stringify(keys.map((key, i) => [canonicalGreek(forms[i]), analysisSignature(key, lexicon.dictionary)]));
          if (!candidates.has(key)) candidates.set(key, { forms, dictionaryForms: keys, occurrences: [] });
          candidates.get(key).occurrences.push(keys.map((_, index) => position + index + 1));
        }
      }
      if (!candidates.size) continue;
      selected = { term, start, end, text: text.slice(start, end), length, candidates: [...candidates.values()] };
      break;
    }
    if (selected) { results.push(selected); i += selected.length; }
    else i++;
  }
  return results;
}
module.exports = { ROOT, resolve, load, findMatches, canonicalGreek, normalizePortuguese };
