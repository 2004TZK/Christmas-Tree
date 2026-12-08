import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default {
  id: 'instruction-ablation-observer',
  async setup(ctx) {
    const output = process.env.ABLATION_TRACE_DIR;
    if (!output) throw new Error('ABLATION_TRACE_DIR is required');
    mkdirSync(output, { recursive: true });
    await ctx.skill.transform((editor) => {
      for (const skill of editor.list()) {
        if (!String(skill.path).replaceAll('\\', '/').includes('/.opencode/skills/')) editor.remove(skill.id);
      }
    });
    const skills = await ctx.skill.list();
    writeFileSync(join(output, 'registered-skills.json'), JSON.stringify(skills, null, 2));
    let request = 0;
    await ctx.session.hook('context', (event) => {
      const snapshot = { request: ++request, sessionID: event.sessionID, model: event.model,
        system: event.system, messages: event.messages, tools: Object.keys(event.tools) };
      appendFileSync(join(output, 'contexts.jsonl'), JSON.stringify(snapshot) + '\n');
      if (process.env.ABLATION_JUDGE === '1') {
        for (const name of Object.keys(event.tools)) delete event.tools[name];
      }
    });
    await ctx.session.hook('title', (event) => { event.result = 'Isolated evaluation'; });
  },
};
