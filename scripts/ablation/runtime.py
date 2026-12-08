from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess

CLI = Path('D:/ClaudeCode/node_modules/@opencode/cli/bin/opencode.exe')
SCRATCH = Path(os.environ['LOCALAPPDATA']) / 'Temp/opencode/christmas-text-audit'


def environment(run: Path, observer: Path, *, judge: bool = False):
    profile = run / 'profile'
    config_directory = profile / '.config/opencode'
    config_directory.mkdir(parents=True, exist_ok=True)
    source = Path(os.environ['USERPROFILE']) / '.config/opencode/opencode.json'
    config = json.loads(source.read_text(encoding='utf-8-sig'))
    env = os.environ.copy()
    for key in list(env):
        if key.startswith('OPENCODE_'):
            del env[key]
    count = 0

    def protect(value):
        nonlocal count
        if isinstance(value, dict):
            result = {}
            for key, item in value.items():
                if isinstance(item, str) and any(term in key.lower() for term in ['key', 'token', 'secret', 'password', 'authorization']):
                    count += 1
                    name = f'ABLATION_CREDENTIAL_{count}'
                    env[name] = item
                    result[key] = '{env:' + name + '}'
                else:
                    result[key] = protect(item)
            return result
        if isinstance(value, list):
            return [protect(item) for item in value]
        return value

    config = protect(config)
    for key in ['instructions', 'skills', 'agents', 'agent', 'commands', 'command', 'plugins', 'plugin', 'references', 'mcp']:
        config.pop(key, None)
    config['plugins'] = [observer.resolve().as_posix()]
    config['snapshots'] = False
    config['shell'] = 'powershell.exe'
    config['permissions'] = [{'action': 'skill', 'resource': 'browser', 'effect': 'deny'}]
    (config_directory / 'opencode.json').write_text(json.dumps(config, indent=2), encoding='utf-8')
    env.update({
        'OPENCODE_TEST_HOME': str(profile),
        'XDG_CONFIG_HOME': str(profile / '.config'),
        'XDG_DATA_HOME': str(profile / '.local/share'),
        'XDG_CACHE_HOME': str(profile / '.cache'),
        'XDG_STATE_HOME': str(profile / '.local/state'),
        'OPENCODE_DISABLE_AUTOUPDATE': '1',
        'OPENCODE_DISABLE_CLAUDE_CODE': '1',
        'OPENCODE_DISABLE_FILEWATCHER': '1',
        'ABLATION_TRACE_DIR': str(run / 'trace'),
        'ABLATION_JUDGE': '1' if judge else '0',
        'CHROME_PATH': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'ALBUM_PREVIEW_PORT': str(4200 + sum(run.name.encode()) * 2),
        'ALBUM_DEVELOPMENT_PORT': str(5200 + sum(run.name.encode()) * 2),
    })
    return env


def call(run: Path, directory: Path, prompt: str, model: str, observer: Path, *, judge=False, timeout=900):
    run.mkdir(parents=True, exist_ok=True)
    env = environment(run, observer, judge=judge)
    (run / 'prompt.txt').write_text(prompt, encoding='utf-8')
    with (run / 'transcript.jsonl').open('w', encoding='utf-8') as stdout, (run / 'stderr.txt').open('w', encoding='utf-8') as stderr:
        process = subprocess.Popen([str(CLI), '--standalone', 'run', '--format', 'json', '--auto', '--archived',
                                    '--model', model, '--title', 'Isolated evaluation'],
                                   stdin=subprocess.PIPE, stdout=stdout, stderr=stderr, env=env, cwd=directory,
                                   encoding='utf-8')
        try:
            process.communicate(prompt, timeout=timeout)
            status = process.returncode
        except subprocess.TimeoutExpired:
            subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], capture_output=True)
            process.communicate()
            status = 'timeout'
    return {'exit': status, 'run': str(run)}


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--smoke', action='store_true')
    args = parser.parse_args()
    if args.smoke:
        observer = Path(__file__).with_name('observer')
        smoke = SCRATCH / 'smoke4'
        smoke.mkdir(parents=True, exist_ok=True)
        directory = smoke / 'workspace'
        directory.mkdir(exist_ok=True)
        env = environment(smoke, observer, judge=True)
        paths = subprocess.run([str(CLI), 'debug', 'paths', 'home'], env=env, capture_output=True, text=True)
        print('Isolated home:', paths.stdout.strip(), flush=True)
        result = call(smoke, directory, 'Reply with exactly OK. Do not use tools.', 'xingchiapi/gpt-6.1-sol', observer, judge=True, timeout=90)
        print(json.dumps(result), flush=True)
        print((smoke / 'stderr.txt').read_text(encoding='utf-8')[-1500:])
        print((smoke / 'transcript.jsonl').read_text(encoding='utf-8')[-1500:])
