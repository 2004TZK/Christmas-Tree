import assert from 'node:assert/strict';
import test from 'node:test';
import roadmap from '../spec/roadmap.json';

test('milestone contracts retain unique IDs and valid dependency order', () => {
  const seen = new Set(['M1']);
  const requirements = [...roadmap.completed, ...roadmap.pending];
  for (const requirement of requirements) {
    assert.ok(!seen.has(requirement.id));
    for (const dependency of requirement.dependsOn) assert.ok(seen.has(dependency), dependency);
    assert.ok(Object.keys(requirement.contract).length > 0);
    seen.add(requirement.id);
  }
  assert.equal(requirements.length, 25);
  assert.equal(roadmap.scope.gestures.enabledByDefault, false);
});

for (const requirement of roadmap.pending) test.todo(`${requirement.id}: awaiting real-camera acceptance; contract in spec/roadmap.json`);
