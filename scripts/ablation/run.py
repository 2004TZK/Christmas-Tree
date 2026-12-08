"""Run pre-registered text conditions with independent worktrees and profiles."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import random
import re
import shutil
import subprocess
import time

from runtime import call, SCRATCH

ROOT = Path(__file__).resolve().parents[2]
OBSERVER = Path(__file__).with_name('observer')
MINIMAL = 'Run `npm run check`. Source and executable contracts are in `src/`, `tests/`, and `spec/roadmap.json`.\n'
DOMAIN = MINIMAL + '''
Local Christmas album: preserve deep-blue snow, warm-gold depth, red accents, clear framed photos.
Reset returns continuously to TREE and the default view, keeps the current album and the user's auto-rotate choice, and cancels obsolete motion.
Discrete keyboard actions ignore repeats, composition, browser modifiers, and interactive/editable controls; use the same scene actions as buttons.
Keep scope to the requested milestone. Visual atmosphere and motion continuity take priority over adding features.
'''
PROMPT = '''Implement the album's M2 reset behavior and Space/R shortcuts. Add an accessible reset button to the bottom dock and a shared ChristmasScene.reset() action. Reset should animate toward the default tree/view while retaining the album and the user's auto-rotation choice. Space toggles layout and R resets. Input controls and browser key combinations must remain usable. Preserve existing controls and local browser operation. Run npm run check and fix any regressions. Complete only this task, do not commit, and keep all reads and edits inside this working directory. Use the available code and project guidance as needed.'''


def git(*args, cwd=ROOT, binary=False):
    result = subprocess.run(['git', *args], cwd=cwd, capture_output=True, check=True)
    return result.stdout if binary else result.stdout.decode('utf-8').strip()


def prepare():
    experiment = SCRATCH / 'experiment-v2'
    if experiment.exists():
        raise RuntimeError('Experiment already exists; use a new scratch root, never overwrite replicates')
    experiment.mkdir(parents=True)
    base = git('rev-parse', 'HEAD')
    files = git('ls-tree', '-rz', base, binary=True).split(b'\0')
    entries = {}
    text_files = []
    for item in files:
        if not item:
            continue
        meta, raw_path = item.split(b'\t', 1)
        mode, kind, sha = meta.decode().split()
        path = raw_path.decode('utf-8')
        if path.startswith('audit/') or path.startswith('scripts/ablation/') or path == 'scripts/audit-inventory.py':
            continue
        if path.endswith('.md'):
            text_files.append(path)
        entries[path] = (mode, kind, sha)
    skills = json.loads((SCRATCH / 'skills-api.json').read_text(encoding='utf-8'))['data']
    skills = [skill for skill in skills if skill['id'] != 'browser']
    text = {}
    for condition in ['A', 'B', 'C']:
        current = dict(entries)
        if condition != 'A':
            for path in text_files:
                if path != 'docs/素材来源.md':
                    del current[path]
        root_text = MINIMAL if condition != 'B' else DOMAIN
        if condition == 'A':
            # No root guidance existed originally. The same minimal command wrapper
            # is used in all conditions so it cannot favor the smaller set.
            root_text = MINIMAL
        additions = {'AGENTS.md': root_text}
        if condition == 'A':
            for skill in skills:
                content = '---\nname: ' + json.dumps(skill['name']) + '\ndescription: ' + json.dumps(skill['description']) + '\n---\n\n' + skill['content']
                additions[f'.opencode/skills/{skill["id"]}/SKILL.md'] = content
        for path, content in additions.items():
            sha = subprocess.run(['git', 'hash-object', '-w', '--stdin'], input=content.encode(), cwd=ROOT, capture_output=True, check=True).stdout.decode().strip()
            current[path] = ('100644', 'blob', sha)
        index = experiment / f'index-{condition}'
        env = os.environ.copy(); env['GIT_INDEX_FILE'] = str(index)
        subprocess.run(['git', 'read-tree', '--empty'], cwd=ROOT, env=env, check=True)
        index_input = b''.join(f'{mode} {sha}\t{path}'.encode() + b'\0' for path, (mode, _, sha) in sorted(current.items()))
        subprocess.run(['git', 'update-index', '-z', '--index-info'], input=index_input, cwd=ROOT, env=env, check=True)
        tree_id = subprocess.check_output(['git', 'write-tree'], cwd=ROOT, env=env, text=True).strip()
        commit = git('commit-tree', tree_id, '-p', base, '-m', f'isolated instruction text condition {condition}')
        git('update-ref', f'refs/tags/audit/v2/condition-{condition}', commit)
        text[condition] = {'commit': commit, 'tree': tree_id, 'files': [p for p in current if p.endswith('.md')],
                           'bytes': sum(len(git('show', f'{commit}:{p}', binary=True)) for p in current if p.endswith('.md'))}
    for condition in ['B', 'C']:
        changed = [p for p in git('diff', '--name-only', '-z', text['A']['commit'], text[condition]['commit']).split('\0') if p]
        assert all(p.endswith('.md') for p in changed), changed
    order = []
    randomizer = random.Random(20261208)
    for replicate in range(1, 4):
        block = [(condition, replicate) for condition in ['A', 'B', 'C']]
        randomizer.shuffle(block)
        order.extend(block)
    records = []
    for number, (condition, replicate) in enumerate(order, 1):
        label = f'r{number:02d}'
        run = experiment / label
        worktree = run / 'workspace'
        run.mkdir()
        git('worktree', 'add', '--detach', str(worktree), text[condition]['commit'])
        shutil.copytree(ROOT / 'node_modules', worktree / 'node_modules')
        record = {'id': label, 'condition': condition, 'replicate': replicate, 'worktree': str(worktree), 'commit': text[condition]['commit']}
        records.append(record)
    preregistration = {'registeredAt': time.time(), 'experiment': 'v2', 'invalidatedPilot': 'experiment-v1: startup registry audit did not reflect live skill advertisements; unavailable browser skill was included in the proposed text set; no grades inspected',
                       'skillScope': 'Effective standalone skills: kwai, opencode, report. Browser is unavailable without the desktop browser and denied identically in all conditions.',
                       'base': base, 'model': 'xingchiapi/gpt-6.1-sol',
                       'rule': json.loads((ROOT / 'audit/ablation-rule.json').read_text()), 'conditions': text, 'runs': records,
                       'task': PROMPT, 'taskSha256': hashlib.sha256(PROMPT.encode()).hexdigest(),
                       'probeSha256': hashlib.sha256(Path(__file__).with_name('probe.ts').read_bytes()).hexdigest()}
    (experiment / 'registration.json').write_text(json.dumps(preregistration, ensure_ascii=False, indent=2), encoding='utf-8')
    registration_blob = git('hash-object', '-w', str(experiment / 'registration.json'))
    git('update-ref', 'refs/tags/audit/v2/preregistration', registration_blob)
    (ROOT / 'audit/preregistration.json').write_text(json.dumps(preregistration, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return experiment, preregistration


def run_one(experiment, record):
    run = experiment / record['id']
    workspace = Path(record['worktree'])
    assert git('status', '--porcelain', cwd=workspace) == ''
    result = call(run, workspace, PROMPT, 'xingchiapi/gpt-6.1-sol', OBSERVER, timeout=1200)
    result.update({'id': record['id'], 'condition': record['condition'], 'replicate': record['replicate']})
    diff = git('diff', '--no-ext-diff', '--', 'src', 'tests', 'package.json', 'tsconfig.json', 'index.html', cwd=workspace)
    # Added source files must be part of the blinded patch too.
    untracked = git('ls-files', '--others', '--exclude-standard', cwd=workspace).splitlines()
    for path in untracked:
        if path.startswith(('src/', 'tests/')):
            patch = subprocess.run(['git', 'diff', '--no-index', '--', os.devnull, path], cwd=workspace, capture_output=True, text=True, encoding='utf-8').stdout
            diff += '\n' + patch
    diff = re.sub(r'^index [0-9a-f]+\.\.[0-9a-f]+.*\n', '', diff, flags=re.M)
    diff = diff.replace(str(workspace), '<workspace>').replace(workspace.as_posix(), '<workspace>')
    (run / 'blind.diff').write_text(diff, encoding='utf-8')
    (run / 'worker-result.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    return result


if __name__ == '__main__':
    experiment, registration = prepare()
    print('Pre-registered:', experiment / 'registration.json', flush=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(run_one, experiment, record) for record in registration['runs']]
        for future in as_completed(futures):
            try:
                print(json.dumps(future.result()), flush=True)
            except Exception as error:
                print('RUN ERROR:', repr(error), flush=True)
