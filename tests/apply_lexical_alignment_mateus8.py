#!/usr/bin/env python3
"""Aplica as decisões contextuais aprovadas de Mateus 8 ao pipeline BEREIA."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXCEPTIONS_SOURCE = ROOT / "tooltip-exceptions-mateus8.json"
REPO = Path.cwd()

def replace_once(content: str, old: str, new: str, label: str) -> str:
    count = content.count(old)
    if count == 0 and new in content:
        return content  # já aplicado
    if count != 1:
        raise RuntimeError(f"Âncora de edição ausente ou duplicada em {label}: {count} ocorrências.")
    return content.replace(old, new, 1)

def replace_between(content: str, start: str, end: str, replacement: str, label: str) -> str:
    if content.count(start) != 1 or content.count(end) != 1:
        raise RuntimeError(f"Limites da função ausentes ou duplicados em {label}.")
    first = content.index(start)
    last = content.index(end, first)
    if last <= first:
        raise RuntimeError(f"Limites da função fora de ordem em {label}.")
    return content[:first] + replacement + content[last:]

def read(path: Path) -> str:
    if not path.is_file():
        raise RuntimeError(f"Arquivo do projeto não encontrado: {path}")
    return path.read_text(encoding="utf-8")

def main() -> None:
    renderer_path = REPO / "src/lib/bible-global-renderer.js"
    exceptions_path = REPO / "src/lib/bible-exceptions.js"
    test_path = REPO / "tools/bible-build.test.js"
    runtime_exceptions_path = REPO / "src/tooltip-exceptions.json"

    renderer = read(renderer_path)
    renderer = replace_once(
        renderer,
        "const { words, normalizePortuguese } = require('./bible-lexical-text');",
        "const { words, normalizePortuguese, looseGreek } = require('./bible-lexical-text');",
        str(renderer_path),
    )
    renderer = replace_once(
        renderer,
        "sourceVerse.tokens.map(token => token.lemma),",
        "sourceVerse.tokens.map(token => String(token.lemma || '').trim()),",
        str(renderer_path),
    )
    new_details_function = r"""        function details(candidate, counter) {
                return candidate.forms.map((form, index) => {
                        const key = candidate.dictionaryForms[index], entry = dataFor(candidate, index);
                        const explicitKey = Boolean(candidate.explicitDictionaryKeys);
                        const sameForm = entry && (
                                canonicalGreek(entry.grego || key) === canonicalGreek(form) ||
                                (explicitKey && looseGreek(entry.grego || key) === looseGreek(form))
                        );
                        if (!sameForm) {
                                counter.missingMetadata++;
                                return form + '\nDados desta flexão não disponíveis no dicionário.';
                        }
                        const analysis = candidate.analysis?.[index] || {};
                        return [form + (entry.transliteracao ? ` (${entry.transliteracao})` : ''), analysis.morfologia || entry.morfologia || 'Análise não disponível', entry.verbete || (entry.strongs ? `G${entry.strongs}` : '')].filter(Boolean).join('\n');
                }).join('\n\n');
        }
"""
    renderer = replace_between(
        renderer,
        '        function details(candidate, counter) {',
        '        function replaceText(node, nodes) {',
        new_details_function,
        str(renderer_path),
    )

    exception_loader = read(exceptions_path)
    exception_loader = replace_once(
        exception_loader,
        "const { words, canonicalGreek } = require('./bible-lexical-text');",
        "const { words, canonicalGreek, looseGreek } = require('./bible-lexical-text');",
        str(exceptions_path),
    )
    old_validation = """        if (group.dictionaryKeys && (group.dictionaryKeys.length !== group.tokens.length || group.dictionaryKeys.some((key, index) => typeof key !== 'string' || canonicalGreek(key) !== canonicalGreek(verse.greek[group.tokens[index] - 1])))) throw Error(`Análise grega incompatível na exceção: ${reference}.`);"""
    new_validation = """        if (group.dictionaryKeys && (group.dictionaryKeys.length !== group.tokens.length || group.dictionaryKeys.some((key, index) => typeof key !== 'string' || looseGreek(key) !== looseGreek(verse.greek[group.tokens[index] - 1])))) throw Error(`Análise grega incompatível na exceção: ${reference}.`);
        if (group.analysis && (!Array.isArray(group.analysis) || group.analysis.length !== group.tokens.length || group.analysis.some(item => !item || typeof item !== 'object' || Array.isArray(item) || !Object.keys(item).length || Object.entries(item).some(([field, value]) => !['abrev_morf', 'morfologia'].includes(field) || typeof value !== 'string' || !value.trim())))) throw Error(`Sobrescrita morfológica inválida na exceção: ${reference}.`);"""
    exception_loader = replace_once(exception_loader, old_validation, new_validation, str(exceptions_path))
    exception_loader = replace_once(
        exception_loader,
        "candidates.push({ forms, dictionaryForms: keys, occurrences: [group.tokens] });",
        "candidates.push({ forms, dictionaryForms: keys, occurrences: [group.tokens], analysis: group.analysis || [], explicitDictionaryKeys: Boolean(group.dictionaryKeys) });",
        str(exceptions_path),
    )

    test = read(test_path)
    test = replace_once(
        test,
        "assert.equal(summary.totals.contextConfirmedTokens, 0);",
        "assert.equal(summary.totals.contextConfirmedTokens, 8);",
        str(test_path),
    )
    old_test_tail = """    assert.ok(fs.existsSync(path.join(reports, 'bible-lexical-ambiguities.json')));
    assert.ok(html.includes('/assets/js/bible-original.js'));"""
    new_test_tail = """    assert.ok(fs.existsSync(path.join(reports, 'bible-lexical-ambiguities.json')));
    const expectedContextual = [
      { verse: 10, term: 'seguiam', detail: 'Dativo Masculino Plural' },
      { verse: 10, term: 'encontrei', detail: '1ª Pessoa Singular' },
      { verse: 21, term: 'me', detail: 'Dativo 1ª Pessoa Singular' },
      { verse: 22, term: 'siga', detail: 'Imperativo Ativa - 2ª Pessoa Singular' },
      { verse: 22, term: 'me', detail: 'Dativo 1ª Pessoa Singular' },
      { verse: 26, term: 'são', detail: '2ª Pessoa Plural' },
      { verse: 30, term: 'estava', detail: '3ª Pessoa Singular' },
      { verse: 31, term: 'permita', detail: '2ª Pessoa Singular' },
    ];
    for (const item of expectedContextual) {
      const verse = findAll(node => node.attribs?.id === `mt_8-${item.verse}`, doc.children)[0];
      const trigger = findAll(node => node.attribs?.class?.split(/\\s+/u).includes('bible-original') && textContent(node).startsWith(item.term), [verse])[0];
      assert.ok(trigger, `Alinhamento contextual ausente: Mt 8:${item.verse} — ${item.term}`);
      assert.ok(textContent(trigger).includes(item.detail), `Análise contextual ausente: Mt 8:${item.verse} — ${item.term}`);
    }
    assert.ok(html.includes('/assets/js/bible-original.js'));"""
    test = replace_once(test, old_test_tail, new_test_tail, str(test_path))

    current = json.loads(read(runtime_exceptions_path))
    incoming = json.loads(EXCEPTIONS_SOURCE.read_text(encoding="utf-8"))
    if current.get("version") != 1 or not isinstance(current.get("verses"), dict):
        raise RuntimeError("src/tooltip-exceptions.json tem estrutura incompatível.")
    for reference, verse in incoming["verses"].items():
        if reference in current["verses"] and current["verses"][reference] != verse:
            raise RuntimeError(f"Já existe uma exceção diferente para {reference}; nenhuma alteração foi gravada.")
    merged = {**current, "verses": {**current["verses"], **incoming["verses"]}}

    # Todas as validações são concluídas antes de qualquer gravação.
    renderer_path.write_text(renderer, encoding="utf-8")
    exceptions_path.write_text(exception_loader, encoding="utf-8")
    test_path.write_text(test, encoding="utf-8")
    runtime_exceptions_path.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Integração contextual de Mateus 8 aplicada.")
    print(f"Exceções incorporadas: {len(incoming['verses'])} versículos / 8 associações.")
    print("Próximo passo: npm run test:bible && npm run build")

if __name__ == "__main__":
    main()
