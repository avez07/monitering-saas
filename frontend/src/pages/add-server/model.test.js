import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeUp, dockerCompose, dockerRecreate, dockerRun } from './model.js';

const base = { key: 'yk_live_abcdefgh1234', docker: true };

test('linux: host mounts, docker socket, backslash continuations', () => {
  const out = dockerRun({ ...base, platform: 'linux' });
  assert.match(out, /--pid host --network host/);
  assert.match(out, /-v \/:\/host:ro -e HOST_ROOT=\/host/);
  assert.match(out, /-v \/var\/run\/docker\.sock:\/var\/run\/docker\.sock:ro/);
  assert.match(out, / \\\n/);
  assert.ok(!out.includes('`'));
  assert.ok(!out.startsWith('MSYS_NO_PATHCONV'));
});

test('docker socket comes with the group the non-root agent needs', () => {
  assert.match(dockerRun({ ...base, platform: 'linux' }), /--group-add \$\(stat -c '%g' \/var\/run\/docker\.sock\)/);
  assert.match(dockerRun({ ...base, platform: 'windows' }), /--group-add 0/);
  assert.match(dockerRun({ ...base, platform: 'mac' }), /--group-add 0/);
  assert.match(dockerCompose(base), /group_add:/);
  assert.ok(!dockerRun({ ...base, docker: false, platform: 'windows' }).includes('group-add'));
});

test('linux: no docker socket when containers are off', () => {
  assert.ok(!dockerRun({ ...base, docker: false }).includes('docker.sock'));
});

test('windows PowerShell: backtick continuations, no MSYS prefix', () => {
  const out = dockerRun({ ...base, platform: 'windows', shell: 'powershell' });
  assert.match(out, / `\n/);
  assert.ok(!out.includes(' \\\n'));
  assert.ok(!out.includes('MSYS_NO_PATHCONV'));
  assert.match(out, /-v \/:\/host:ro/);
});

test('windows Git Bash: MSYS_NO_PATHCONV=1 prefix and backslashes', () => {
  const out = dockerRun({ ...base, platform: 'windows', shell: 'gitbash' });
  assert.ok(out.startsWith('MSYS_NO_PATHCONV=1 docker run'));
  assert.match(out, / \\\n/);
  assert.ok(!out.includes('`'));
});

test('macOS: same as Linux shell syntax', () => {
  const strip = (s) =>
    s
      .split('\n')
      .filter((l) => !l.includes('--group-add'))
      .join('\n');
  assert.equal(strip(dockerRun({ ...base, platform: 'mac' })), strip(dockerRun({ ...base, platform: 'linux' })));
});

test('local API url is passed through', () => {
  assert.match(dockerRun({ ...base, apiUrl: 'http://localhost:3000' }), /YUKTIOPS_API_URL=http:\/\/localhost:3000/);
});

test('compose has the same mounts', () => {
  const out = dockerCompose(base);
  assert.match(out, /pid: host/);
  assert.match(out, /network_mode: host/);
  assert.match(out, /HOST_ROOT: \/host/);
  assert.match(out, /- \/:\/host:ro/);
  assert.match(out, /docker\.sock/);
  assert.ok(!dockerCompose({ ...base, docker: false }).includes('docker.sock'));
});

test('guide: package steps end with a status check and agent.yaml is commented', async () => {
  const { packageSteps, stepsToText } = await import('./guide.js');
  const { agentYaml } = await import('./model.js');
  const file = { name: 'yuktiops-agent_1.0_amd64.deb', url: 'https://x/y.deb', sha256: 'abc' };
  for (const kind of ['deb', 'rpm', 'tar.gz']) {
    const steps = packageSteps({ kind, file, key: 'yk_live_abcdefgh1234' });
    assert.equal(steps.at(-1).commands, 'yuktiops-agent status');
    assert.ok(steps.every((s) => s.what && (s.commands || s.expect)));
    assert.match(stepsToText('t', steps), /1\. Download the package/);
  }
  assert.match(packageSteps({ kind: 'deb', file }).map((s) => s.commands).join('\n'), /dpkg -i/);
  assert.match(agentYaml({ apiUrl: 'https://a' }), /^# YuktiOps/);
});

test('the setup id is passed to the container only when there is one', () => {
  const setupId = `st_${'a'.repeat(24)}`;
  assert.match(dockerRun({ ...base, setupId }), new RegExp(`-e YUKTIOPS_SETUP_ID=${setupId}`));
  assert.match(dockerCompose({ ...base, setupId }), new RegExp(`YUKTIOPS_SETUP_ID: ${setupId}`));
  assert.ok(!dockerRun(base).includes('YUKTIOPS_SETUP_ID'));
});

test('recreate: removes the old container, keeps the volume, asks for no API key', () => {
  for (const [platform, shell] of [
    ['linux'],
    ['mac'],
    ['windows', 'powershell'],
    ['windows', 'gitbash'],
  ]) {
    const out = dockerRecreate({ platform, shell, apiUrl: 'http://localhost:4000' });
    assert.ok(out.startsWith('docker rm -f yuktiops-agent\n'));
    assert.ok(!/API_KEY|SETUP_ID|docker volume/.test(out));
    assert.match(out, /-v yuktiops-agent:\/var\/lib\/yuktiops/);
    assert.match(out, /HOST_ROOT=\/host/);
    assert.match(out, /YUKTIOPS_API_URL=http:\/\/localhost:4000/);
    assert.match(out, /docker\.sock:ro/);
    assert.match(out, platform === 'linux' ? /--group-add \$\(stat/ : /--group-add 0/);
    assert.equal(out.includes('MSYS_NO_PATHCONV=1 docker run'), shell === 'gitbash');
  }
});

test('image override and compose without a key', () => {
  assert.match(dockerRun({ ...base, image: 'yuktiops-agent:local' }), /yuktiops-agent:local$/);
  assert.ok(!dockerCompose({ docker: true, registered: true }).includes('API_KEY'));
  assert.match(composeUp('linux'), /^DOCKER_GID=\$\(stat .*docker compose up -d$/);
  assert.equal(composeUp('mac'), 'docker compose up -d');
});
