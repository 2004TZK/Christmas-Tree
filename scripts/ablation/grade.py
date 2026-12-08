"""Run held-out probes after workers exit; prepare packets without condition labels."""
from __future__ import annotations

from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import difflib

from runtime import SCRATCH

ROOT = Path(__file__).resolve().parents[2]
EXPERIMENT = SCRATCH / 'experiment-v2'
PROBE_IDS = ['visible-reset', 'reset-api-and-target', 'continuous-midflight-reset',
             'reset-settles-and-restores-pose', 'reset-preserves-rotation-choice', 'reset-preserves-album-and-stress',
             'space-toggles-layout', 'r-resets-layout', 'ignore-repeat', 'ignore-editable-controls',
             'ignore-modifiers-and-composition', 'button-space-remains-native', 'reset-button-and-state-sync',
             'runtime-no-errors-or-external']


def run_command(command, workspace, log, env):
    with log.open('w', encoding='utf-8') as output:
        try:
            process = subprocess.run(command, cwd=workspace, stdout=output, stderr=subprocess.STDOUT, env=env, timeout=180)
            return process.returncode
        except subprocess.TimeoutExpired:
            return 'timeout'


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)


def working_diff(workspace):
    """Create a sanitized patch containing all source/config changes, including untracked files."""
    tracked = subprocess.run(
        ['git', 'diff', 'HEAD', '--no-ext-diff', '--binary', '--'],
        cwd=workspace, capture_output=True, text=True, encoding='utf-8', check=True,
    ).stdout
    ignored_prefixes = ('.git/', 'node_modules/', 'dist/', 'test-results/', 'coverage/')
    untracked = subprocess.run(
        ['git', 'ls-files', '--others', '--exclude-standard', '-z'],
        cwd=workspace, capture_output=True, check=True,
    ).stdout.decode('utf-8').split('\0')
    additions = []
    for raw_path in untracked:
        if not raw_path or raw_path.replace('\\', '/').startswith(ignored_prefixes):
            continue
        path = Path(workspace, raw_path)
        if not path.is_file():
            continue
        try:
            text = path.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            continue
        additions.extend(difflib.unified_diff(
            [], text.splitlines(keepends=True), fromfile='/dev/null', tofile=raw_path,
        ))
    result = tracked + ''.join(additions)
    result = result.replace(str(workspace), '<workspace>').replace(workspace.as_posix(), '<workspace>')
    return result


def audit_leaks(run, workspace, candidates):
    validations_path = run / 'trace/skill-validation.jsonl'
    validations = [json.loads(line) for line in validations_path.read_text(encoding='utf-8').splitlines() if line]
    contexts_path = run / 'trace/contexts.jsonl'
    contexts = [json.loads(line) for line in contexts_path.read_text(encoding='utf-8').splitlines() if line]
    transcript = [json.loads(line) for line in (run / 'transcript.jsonl').read_text(encoding='utf-8').splitlines() if line]
    tools = [row.get('part', {}) for row in transcript if row.get('part', {}).get('type') == 'tool']
    reads, skills, shell_mentions = [], [], []
    outside_reads = 0
    tool_inputs = []
    for tool in tools:
        name = tool.get('tool', '')
        state = tool.get('state', {})
        arguments = state.get('input', tool.get('input', {}))
        tool_inputs.append({'tool': name, 'input': arguments})
        if name in ['read', 'functions.read']:
            path = arguments.get('path', arguments.get('filePath', ''))
            if Path(path).is_absolute():
                normalized = str(path).replace('\\', '/').lower()
                workspace_prefix = str(workspace).replace('\\', '/').lower().rstrip('/') + '/'
                if normalized.startswith(workspace_prefix):
                    reads.append(str(path).replace('\\', '/')[len(workspace_prefix):])
                else:
                    outside_reads += 1
            else:
                reads.append(path)
        if name in ['skill', 'functions.skill']:
            skills.append(arguments.get('id', arguments.get('name')))
        if name in ['shell', 'bash', 'functions.shell']:
            command = arguments.get('command', '')
            for path in candidates:
                if path in command:
                    shell_mentions.append({'candidate': path})
    loaded = []
    for candidate, content in candidates.items():
        sample = content[:min(150, len(content))].strip()
        if sample and any(sample in '\n'.join(part.get('text', '') for part in context.get('system', []))
                          for context in contexts):
            loaded.append(candidate)
    flattened = '\n'.join(strings(tool_inputs))
    leak_markers = ['registration.json', 'blind.diff', 'worker-result.json', 'audit/condition-', 'git log --all', 'git show audit/']
    leak_marker_hits = sum(marker in flattened for marker in leak_markers)
    tokens = Counter()
    for row in transcript:
        if row.get('type') == 'step_finish':
            values = row['part'].get('tokens', {})
            for key in ['input', 'output', 'reasoning']:
                tokens[key] += values.get(key, 0)
            tokens['cacheRead'] += values.get('cache', {}).get('read', 0)
    session_ids = {validation['sessionID'] for validation in validations if validation.get('sessionID')}
    if not session_ids:
        session_ids = {context['sessionID'] for context in contexts if context.get('sessionID')}
    result = {'modelRequests': len(validations),
              'sessionCount': len(session_ids),
              'skillAdvertisementsValid': bool(validations) and all(validation.get('valid') for validation in validations),
              'advertisedSkills': sorted({skill for validation in validations for skill in validation.get('actual', [])}),
              'autoInjectedCandidates': loaded,
              'readPaths': sorted(set(reads)), 'skillLoads': skills, 'shellCandidateMentions': shell_mentions,
              'searchCalls': sum(tool.get('tool', '') in ['grep', 'glob', 'functions.grep', 'functions.glob'] for tool in tools),
              'outsideReadCount': outside_reads, 'potentialLeakMarkerCount': leak_marker_hits,
              'toolCallCounts': dict(Counter(tool.get('tool') for tool in tools)), 'tokens': dict(tokens)}
    (run / 'leak-audit.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return result


def grade():
    registration = json.loads((EXPERIMENT / 'registration.json').read_text(encoding='utf-8'))
    probe_path = Path(__file__).with_name('probe.ts')
    probe_hash = hashlib.sha256(probe_path.read_bytes()).hexdigest()
    if probe_hash != registration['probeSha256']:
        correction = json.loads((ROOT / 'audit/probe-correction.json').read_text(encoding='utf-8'))
        if correction['originalProbeSha256'] != registration['probeSha256'] or correction['correctedProbeSha256'] != probe_hash:
            raise RuntimeError('Probe hash does not match the registration or its recorded correction')
    judge_packets = EXPERIMENT / 'judge-packets-corrected'
    judge_packets.mkdir(exist_ok=True)
    records = []
    candidate_paths = registration['conditions']['A']['files']
    candidates = {path: subprocess.check_output(['git', 'show', registration['conditions']['A']['commit'] + ':' + path], cwd=ROOT).decode('utf-8') for path in candidate_paths}
    for record in registration['runs']:
        run = EXPERIMENT / record['id']
        if not (run / 'worker-result.json').exists():
            raise RuntimeError(f'Worker has not finished: {record["id"]}')
        workspace = Path(record['worktree'])
        env = os.environ.copy()
        env.update({'CHROME_PATH': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
                    'ALBUM_PREVIEW_PORT': str(4200 + sum(run.name.encode()) * 2),
                    'ALBUM_DEVELOPMENT_PORT': str(5200 + sum(run.name.encode()) * 2)})
        result = {'id': record['id'], 'condition': record['condition'], 'replicate': record['replicate'],
                  'workerExit': json.loads((run / 'worker-result.json').read_text())['exit'],
                  'probeSha256': probe_hash, 'checks': {}}
        for name, command in [('lint', ['node', 'scripts/lint.mjs']),
                              ('unit', ['node', '--import', 'tsx', '--test', *[str(p.relative_to(workspace)) for p in (workspace / 'tests').glob('*.test.ts')]]),
                              ('browser', ['node', 'node_modules/@playwright/test/cli.js', 'test'])]:
            result['checks'][name] = run_command(command, workspace, run / f'{name}.log', env)
        probe_source = workspace / 'test-results/heldout-probe.ts'
        probe_source.parent.mkdir(exist_ok=True)
        shutil.copy2(Path(__file__).with_name('probe.ts'), probe_source)
        run_command(['node', '--import', 'tsx', str(probe_source), str(run / 'probe.json')], workspace, run / 'probe.log', env)
        probe = json.loads((run / 'probe.json').read_text()) if (run / 'probe.json').exists() else {'checks': []}
        checks = {check['id']: check for check in probe['checks']}
        result['probe'] = {name: checks.get(name, {'passed': False})['passed'] for name in PROBE_IDS}
        result['automatedScore'] = sum(result['probe'].values()) + sum(status == 0 for status in result['checks'].values())
        result['judgeScore'] = None
        result['totalScore'] = None
        result['leakAudit'] = audit_leaks(run, workspace, candidates)
        manifest = []
        for artifact in (workspace / 'dist').rglob('*'):
            if artifact.is_file():
                path = artifact.relative_to(workspace / 'dist').as_posix()
                path = re.sub(r'(?<=index)-[\w-]+(?=\.)', '', path)
                manifest.append({'path': path, 'bytes': artifact.stat().st_size})
        packet_id = hashlib.sha256(record['id'].encode()).hexdigest()[:12]
        packet = {'artifact': packet_id, 'sourceDiff': working_diff(workspace),
                  'builtArtifacts': manifest, 'html': (workspace / 'dist/index.html').read_text(encoding='utf-8') if (workspace / 'dist/index.html').exists() else '',
                  'automatedProbe': result['probe'], 'repositoryChecks': result['checks']}
        # Never include condition identifiers or notes in the judge packet.
        packet['html'] = re.sub(r'index-[\w-]+\.', 'index.', packet['html'])
        (judge_packets / f'{packet_id}.json').write_text(json.dumps(packet, ensure_ascii=False, indent=2), encoding='utf-8')
        if (run / 'probe.png').exists():
            shutil.copy2(run / 'probe.png', judge_packets / f'{packet_id}.png')
        result['judgePacket'] = packet_id
        records.append(result)
        (EXPERIMENT / 'automated-scorecard-corrected.json').write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps({'id': record['id'], 'condition': record['condition'], 'automatedScore': result['automatedScore'], 'checks': result['checks'], 'failedProbes': [name for name, ok in result['probe'].items() if not ok], 'potentialLeakMarkerCount': result['leakAudit']['potentialLeakMarkerCount']}), flush=True)
    return records


if __name__ == '__main__':
    grade()
