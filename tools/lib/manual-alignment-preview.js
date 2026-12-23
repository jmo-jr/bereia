'use strict';

const { words, normalizePortuguese } = require('../../src/lib/bible-lexical-text');
const { findMatches } = require('../../src/lib/bible-global-lexicon');

function phraseOccurrences(text, portuguese) {
  const target = words(portuguese).map(item => item.value);
  const tokens = words(text);
  const occurrences = [];
  for (let i = 0; i <= tokens.length - target.length; i++) {
    const slice = tokens.slice(i, i + target.length);
    if (slice.every((token, index) => token.value === target[index])) {
      occurrences.push({
        start: slice[0].start,
        end: slice.at(-1).end,
        text: text.slice(slice[0].start, slice.at(-1).end),
      });
    }
  }
  return occurrences;
}

/**
 * Classifica ocorrências de um termo português dentro de um único versículo.
 * A classificação "direct" significa apenas correspondência lexical inequívoca
 * no versículo (uma ocorrência PT, um token grego e uma análise); não é aprovação
 * semântica/contextual.
 */
function classifyVerseOccurrences({ text, greek, portuguese, forms, lexicon }) {
  const term = normalizePortuguese(portuguese);
  const portugueseOccurrences = phraseOccurrences(text, term);
  if (!portugueseOccurrences.length) return [];

  // Isola a relação que está sendo testada. Outras traduções já cadastradas
  // para o termo não devem contaminar o preview desta proposta específica.
  const previewLexicon = {
    ...lexicon,
    terms: new Map(lexicon.terms),
  };
  previewLexicon.terms.set(term, {
    forms: [...new Set(forms)],
    groups: [],
    enabled: true,
    origin: 'preview manual',
    note: '',
  });

  const matches = findMatches(text, greek, previewLexicon)
    .filter(match => match.term === term);
  const greekPositions = [...new Set(matches.flatMap(match =>
    match.candidates.flatMap(candidate => candidate.occurrences.flat())
  ))].sort((a, b) => a - b);

  return portugueseOccurrences.map((occurrence, index) => {
    const match = matches.find(item => item.start === occurrence.start && item.end === occurrence.end);
    if (!match) {
      return {
        ...occurrence,
        portugueseOccurrence: index + 1,
        portugueseOccurrenceCount: portugueseOccurrences.length,
        status: 'none',
        reason: 'O termo português ocorre neste versículo, mas nenhuma forma do lema proposto foi localizada pelo mecanismo lexical.',
        greekPositions: [],
        candidates: [],
      };
    }

    const candidateCount = match.candidates.length;
    const matchGreekPositions = [...new Set(match.candidates.flatMap(candidate =>
      candidate.occurrences.flat()
    ))].sort((a, b) => a - b);
    const verseHasRepeatedPortuguese = portugueseOccurrences.length > 1;
    const isDirect = candidateCount === 1 && matchGreekPositions.length === 1 && !verseHasRepeatedPortuguese;

    return {
      ...occurrence,
      portugueseOccurrence: index + 1,
      portugueseOccurrenceCount: portugueseOccurrences.length,
      status: isDirect ? 'direct' : 'ambiguous',
      reason: isDirect
        ? 'Uma ocorrência portuguesa, um token grego correspondente e uma análise lexical. Ainda requer revisão contextual.'
        : [
            candidateCount > 1 ? `${candidateCount} análises lexicais possíveis` : null,
            matchGreekPositions.length > 1 ? `${matchGreekPositions.length} tokens gregos correspondentes no versículo` : null,
            verseHasRepeatedPortuguese ? `${portugueseOccurrences.length} ocorrências portuguesas do termo no mesmo versículo` : null,
          ].filter(Boolean).join('; ') || 'A correspondência não é individualizável com segurança.',
      greekPositions: matchGreekPositions,
      candidates: match.candidates.map(candidate => ({
        forms: candidate.forms,
        dictionaryForms: candidate.dictionaryForms,
        greekPositions: [...new Set(candidate.occurrences.flat())].sort((a, b) => a - b),
      })),
    };
  });
}


/**
 * Agrupa a apresentação das ambiguidades por versículo, sem criar vínculos
 * entre uma ocorrência portuguesa específica e uma posição grega específica.
 * As análises são consolidadas por identidade lexical; posições são reunidas
 * separadamente para não confundir quantidade de análises com quantidade de tokens.
 */
function groupAmbiguousByVerse(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.reference;
    if (!groups.has(key)) {
      groups.set(key, {
        reference: item.reference,
        text: item.context,
        portugueseText: item.text,
        portugueseOccurrenceCount: item.portugueseOccurrenceCount || 1,
        portugueseOccurrences: [],
        greekPositions: new Set(),
        candidates: new Map(),
        reasons: new Set(),
      });
    }
    const group = groups.get(key);
    group.portugueseOccurrenceCount = Math.max(group.portugueseOccurrenceCount, item.portugueseOccurrenceCount || 1);
    const occurrenceKey = `${item.start ?? ''}:${item.end ?? ''}:${item.portugueseOccurrence ?? ''}`;
    if (!group.portugueseOccurrences.some(value => value.key === occurrenceKey)) {
      group.portugueseOccurrences.push({
        key: occurrenceKey,
        ordinal: item.portugueseOccurrence ?? group.portugueseOccurrences.length + 1,
        text: item.text,
        start: item.start,
        end: item.end,
      });
    }
    for (const position of item.greekPositions || []) group.greekPositions.add(position);
    for (const candidate of item.candidates || []) {
      const forms = [...new Set(candidate.forms || [])].sort();
      const dictionaryForms = [...new Set(candidate.dictionaryForms || [])].sort();
      const signature = JSON.stringify([forms, dictionaryForms]);
      if (!group.candidates.has(signature)) {
        group.candidates.set(signature, { forms, dictionaryForms, greekPositions: new Set() });
      }
      const target = group.candidates.get(signature);
      for (const position of candidate.greekPositions || []) target.greekPositions.add(position);
    }
    if (item.reason) group.reasons.add(item.reason);
  }
  return [...groups.values()].map(group => ({
    reference: group.reference,
    context: group.text,
    text: group.portugueseText,
    portugueseOccurrenceCount: group.portugueseOccurrenceCount,
    portugueseOccurrences: group.portugueseOccurrences.sort((a, b) => a.ordinal - b.ordinal),
    greekPositions: [...group.greekPositions].sort((a, b) => a - b),
    candidates: [...group.candidates.values()].map(candidate => ({
      forms: candidate.forms,
      dictionaryForms: candidate.dictionaryForms,
      greekPositions: [...candidate.greekPositions].sort((a, b) => a - b),
    })),
    reasons: [...group.reasons],
  }));
}

module.exports = { phraseOccurrences, classifyVerseOccurrences, groupAmbiguousByVerse };
