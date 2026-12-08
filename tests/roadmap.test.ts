import assert from 'node:assert/strict';
import test from 'node:test';
import roadmap from '../spec/roadmap.json';

test('future acceptance contracts retain unique IDs and valid dependency order', () => {
  const seen = new Set(['M1']);
  for (const requirement of roadmap.pending) {
    assert.ok(!seen.has(requirement.id));
    for (const dependency of requirement.dependsOn) assert.ok(seen.has(dependency), dependency);
    assert.ok(Object.keys(requirement.contract).length > 0);
    seen.add(requirement.id);
  }
  assert.equal(roadmap.pending.length, 19);
});

for (const requirement of roadmap.pending) test.todo(`${requirement.id}: not implemented; machine-readable contract in spec/roadmap.json`);
