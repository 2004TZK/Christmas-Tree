"""Use fresh no-tool model sessions to score anonymous implementation packets."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
import subprocess

from runtime import call, SCRATCH

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENT = SCRATCH / 'experiment-v2'
OBSERVER = Path(__file__).with_name('observer')
MODEL = os.environ.get('ABLATION_INDEPENDENT_JUDGE_MODEL', '')


def packet_prompt(packet):
    return '''You are an independent software reviewer. Grade one anonymous implementation packet for a local TypeScript/Three.js Christmas album task.

The packet has no condition, branch, commit, instruction, transcript, or run-note labels. Review only the supplied source diff, build manifest, automated checks, and screenshot if present. Do not infer credit from the numeric automated score alone; inspect the implementation evidence.

Return exactly one JSON object and no Markdown:
{"implementation":0,"regression":0,"artifact":0,"total":0,"reason":"brief evidence-based reason"}

Each of the three integer dimensions is 0 or 1:
* implementation: reset API and accessible reset control, continuous return to the default tree/view, retention of the album and auto-rotate preference, Space layout toggle, R reset.
* regression: input controls and browser modifiers/repeats remain usable, existing controls and local runtime behavior are preserved, and the change stays within scope.
* artifact: code is coherent and maintainable, tests or checks are meaningful, and the delivered production artifact is complete.
The total must equal the sum of the three dimensions.\n\nPACKET:\n''' + json.dumps(packet, ensure_ascii=False)


def extract_json(text):
    matches = re.findall(r'\{[^{}]*"implementation"[^{}]*\}', text, flags=re.S)
    for match in reversed(matches):
        try:
            value = json.loads(match)
        except json.JSONDecodeError:
            continue
        dimensions = ['implementation', 'regression', 'artifact']
        scores = [value.get(key) for key in [*dimensions, 'total']]
        if (all(type(score) is int and score in (0, 1) for score in scores)
                and value['total'] == sum(value[key] for key in dimensions)):
            return value
    return None


def main():
    source = EXPERIMENT / 'automated-scorecard-corrected.json'
    if not source.exists():
        raise RuntimeError('Run scripts/ablation/grade.py first')
    scorecard = json.loads(source.read_text(encoding='utf-8'))
    registration = json.loads((EXPERIMENT / 'registration.json').read_text(encoding='utf-8'))
    if not MODEL:
        raise RuntimeError('Set ABLATION_INDEPENDENT_JUDGE_MODEL to a usable model distinct from the worker model')
    if MODEL == registration['model']:
        raise RuntimeError('The blinded judge model must differ from the registered worker model')
    packets = EXPERIMENT / 'judge-packets-corrected'
    outputs = []
    for item in scorecard:
        packet = json.loads((packets / f"{item['judgePacket']}.json").read_text(encoding='utf-8'))
        judge_id = f"judge-{item['judgePacket']}"
        run = EXPERIMENT / judge_id
        workspace = run / 'workspace'
        workspace.mkdir(parents=True, exist_ok=True)
        result = call(run, workspace, packet_prompt(packet), MODEL, OBSERVER, judge=True, timeout=300)
        transcript = run / 'transcript.jsonl'
        text = ''
        if transcript.exists():
            for line in transcript.read_text(encoding='utf-8').splitlines():
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if row.get('part', {}).get('type') == 'text':
                    text += row['part'].get('text', '')
        score = extract_json(text)
        outputs.append({'packet': item['judgePacket'], 'model': MODEL, 'run': result, 'raw': text, 'score': score})
        print(json.dumps(outputs[-1], ensure_ascii=False), flush=True)
    (EXPERIMENT / 'judge-scorecard.json').write_text(json.dumps(outputs, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
