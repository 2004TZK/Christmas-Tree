"""Produce a reviewable clause ledger from the preserved original documents."""
from __future__ import annotations

from collections import Counter
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = Path(os.environ['LOCALAPPDATA']) / 'Temp/opencode/christmas-text-audit'
RESTATES = 'Restates code or types'
MECHANICAL = 'Mechanically enforceable'
JUDGMENT = 'Irreducible judgment call'


def classification(path, line, clause):
    enforcement = ['scripts/lint.mjs', 'tests/layouts.test.ts', 'tests/resources.test.ts', 'tests/browser/album.spec.ts']
    state = 'enforced-current-behavior'
    if path.endswith('SKILL.md'):
        if re.search(r'confirm|approve|permission|授权|确认|选择样本|范围|judg|review|评估|appropriate|source of truth', clause, re.I):
            return JUDGMENT, [], 'other-product-workflow', 'exclude-from-project-context; no repo-only evidence for global deletion'
        return MECHANICAL, [], 'other-product-workflow', 'external CLI/config validation candidate; exclude from project context'
    if path == '.codeartsdoer/AGENTS.md':
        return RESTATES, ['tsconfig.json', 'package.json'], 'already-enforced', 'delete'
    if path == 'docs/素材来源.md':
        if 11 <= line <= 26:
            return RESTATES, ['src/photos/catalog.json'], 'structured-source-metadata', 'remove duplicated asset table; retain licensing notice'
        return JUDGMENT, ['tests/resources.test.ts'], 'legal-provenance', 'retain concise human notice and verbatim font license'
    if path == 'docs/M1验证记录.md':
        if line <= 22 or 65 <= line <= 82 or line >= 84:
            return JUDGMENT, [], 'historical-observation', 'replace dated prose with structured evidence; do not infer future hardware performance'
        if 24 <= line <= 36:
            return RESTATES, ['src/config.ts', 'src/photos/catalog.json'], 'already-enforced', 'delete'
        return MECHANICAL, enforcement, state, 'replace repeatable check with committed test'
    if path == 'README.md':
        if line in [7, 42]:
            return MECHANICAL, ['spec/roadmap.json', 'tests/roadmap.test.ts'], 'pending-feature-contract', 'preserve pending obligation without claiming implementation'
        if line in [11, 22, 71]:
            return JUDGMENT, [], 'human-setup-or-troubleshooting', 'retain concise human setup help; not auto-injected'
        if line >= 58 and line <= 60:
            return MECHANICAL, enforcement, state, 'replace with tests and typed ViewActions'
        return RESTATES, ['package.json', 'src/config.ts', 'src/ui/view.ts'], 'already-enforced', 'delete duplication; retain minimal human entry point'
    if path == '任务书.md':
        if 178 <= line <= 201:
            return MECHANICAL, ['spec/roadmap.json#/pending/M3-09'], 'pending-hardware-measurement', 'preserve numeric measurement protocol; not a current passing test'
        if 34 <= line <= 47 or line in [11, 13, 32, 53, 54, 55, 61, 62, 63, 70, 73, 78, 144]:
            return JUDGMENT, [], 'domain-design-or-reference', 'candidate for concise domain instructions; ablate before retention'
        if line in [17, 20, 21, 57, 64, 65, 77, 171, 175, 207, 211, 215, 216, 217, 218, 234, 235]:
            return MECHANICAL, enforcement, state, 'convert current invariant before deleting prose'
        if 203 <= line <= 237:
            return RESTATES, ['package.json', 'tsconfig.json', 'src', 'spec/roadmap.json'], 'code-or-structured-contract', 'delete duplicate architecture and command descriptions'
        return MECHANICAL, ['spec/roadmap.json', 'tests/roadmap.test.ts'], 'pending-feature-contract', 'preserve acceptance data; TODOs are not behavioral enforcement'
    if path == '开发任务拆分.md':
        if 42 <= line <= 74:
            return RESTATES, ['src', 'src/ui/view.ts'], 'code-or-typed-api', 'delete duplicated directory map and module narrative'
        if line in [12, 13, 14, 15, 17, 27, 44, 148, 160, 191, 192, 194, 196, 447]:
            return JUDGMENT, [], 'process-or-visual-judgment', 'candidate to drop; milestone and visual intent retained as structured data'
        if 78 <= line <= 196:
            return MECHANICAL, enforcement, state, 'replace completed M1 checklist with committed tests'
        if line in [10, 11, 23, 24, 25, 29, 30, 31, 32, 33, 34, 38, 39, 40]:
            return RESTATES, ['package.json', 'spec/roadmap.json'], 'code-or-structured-contract', 'delete duplicate stack, status, and dependency ordering'
        return MECHANICAL, ['spec/roadmap.json', 'tests/roadmap.test.ts'], 'pending-feature-contract', 'preserve task identity, dependencies, limits, and negative cases as data'
    return RESTATES, ['package.json', 'tsconfig.json'], 'already-structured', 'retain executable configuration'


def clauses(text):
    fenced = False
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if line.startswith('```'):
            fenced = not fenced
            continue
        if not line or line.startswith('#') or re.fullmatch(r'\|?[\s:|\-]+\|?', line):
            continue
        if fenced:
            if re.search(r'npm|Node|TS_|NodeJS|"TS"', line):
                yield number, line
            continue
        if line.startswith('|'):
            yield number, line
        else:
            for clause in re.split(r'(?<=[。；])\s*|(?<=\.)\s+(?=[A-Z])', line):
                if clause.strip('> -*0123456789.[]x'):
                    yield number, clause.strip()


def main():
    audit = ROOT / 'audit'
    audit.mkdir(exist_ok=True)
    inventory = json.loads((SCRATCH / 'inventory-original.json').read_text(encoding='utf-8'))
    ledger = []
    documents = {}
    for item in inventory['files']:
        if item['scope'] == 'repository' and item['relative'].endswith('.md'):
            path = item['relative']
            documents[path] = subprocess.check_output(['git', 'show', f'audit/original:{path}'], cwd=ROOT).decode('utf-8')
    for skill in json.loads((SCRATCH / 'skills-api.json').read_text(encoding='utf-8'))['data']:
        path = skill['path']
        documents[path] = skill['content']
        if path.startswith('skill://'):
            inventory['files'].append({'path': path, 'relative': path, 'scope': 'builtin-discoverable',
                                       'bytes': len(skill['content'].encode()), 'kind': 'skill', 'id': skill['id']})
    for path, text in documents.items():
        for number, clause in clauses(text):
            category, enforcement, state, action = classification(path, number, clause)
            ledger.append({'id': f'claim-{len(ledger) + 1:04d}', 'source': path, 'line': number, 'claim': clause,
                           'classification': category, 'enforcement': enforcement, 'state': state, 'action': action})
    (audit / 'inventory.json').write_text(json.dumps(inventory, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (audit / 'claims.json').write_text(json.dumps({'unit': 'sentence, checklist item, or table row; headers are locators, not claims',
        'scope': 'all original repository Markdown and all OpenCode-discoverable skill bodies; other-tool libraries are inventory-only',
        'method': 'explicit source/line-range classification, with external-skill triage by workflow clause; judgments remain reviewable',
        'claims': ledger}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'claims': len(ledger), 'classifications': dict(Counter(item['classification'] for item in ledger)),
                      'states': dict(Counter(item['state'] for item in ledger))}, indent=2))


if __name__ == '__main__':
    main()
