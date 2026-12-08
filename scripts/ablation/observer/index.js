import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default {
  id: 'instruction-ablation-observer',
  async setup(ctx) {
    const output = process.env.ABLATION_TRACE_DIR;
    if (!output) throw new Error('ABLATION_TRACE_DIR is required');
    mkdirSync(output, { recursive: true });
    const source = join(ctx.location.directory, '.opencode', 'skills');
    const controlled = existsSync(source) ? readdirSync(source).map((id) => {
      const path = join(source, id, 'SKILL.md');
      const text = readFileSync(path, 'utf8');
      const [, frontmatter, content] = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      const fields = Object.fromEntries(frontmatter.split(/\r?\n/).map((line) => {
        const split = line.indexOf(':');
        return [line.slice(0, split), JSON.parse(line.slice(split + 1).trim())];
      }));
      return { id, ...fields, content, path, autoinvoke: true };
    }) : [];
    await ctx.skill.transform((editor) => {
      for (const skill of editor.list()) editor.remove(skill.id);
      for (const skill of controlled) editor.add(skill);
      appendFileSync(join(output, 'skill-transforms.jsonl'), JSON.stringify({ location: ctx.location,
        skills: editor.list().map(({ id, path }) => ({ id, path })) }) + '\n');
    });
    const skills = await ctx.skill.list();
    writeFileSync(join(output, 'registered-skills.json'), JSON.stringify(skills, null, 2));
    let request = 0;
    await ctx.session.hook('context', async (event) => {
      const live = await ctx.skill.list();
      const expected = controlled.filter(({ id }) => id !== 'browser').map(({ id }) => id).sort();
      const actual = [...event.system.map((part) => part.text ?? '').join('\n')
        .matchAll(/<skill>\s*<id>([^<]+)<\/id>/g)].map((match) => match[1]).sort();
      const valid = JSON.stringify(actual) === JSON.stringify(expected);
      appendFileSync(join(output, 'skill-validation.jsonl'), JSON.stringify({ expected, actual, valid,
        registry: live.data.map(({ id, path }) => ({ id, path })),
        commonDeniedSkill: 'browser: standalone workers have no in-app browser tools' }) + '\n');
      if (!valid) throw new Error('Skill advertisement does not match the controlled condition');
      const snapshot = { request: ++request, sessionID: event.sessionID, model: event.model,
        system: event.system, messages: event.messages, tools: Object.keys(event.tools) };
      appendFileSync(join(output, 'contexts.jsonl'), JSON.stringify(snapshot) + '\n');
      if (process.env.ABLATION_JUDGE === '1') {
        for (const name of Object.keys(event.tools)) delete event.tools[name];
        event.system = [{ type: 'text', text: 'You are a software reviewer. Follow the rubric in the user packet. Return the requested JSON. You have no tools.' }];
      }
    });
    await ctx.session.hook('title', (event) => { event.result = 'Isolated evaluation'; });
  },
};
