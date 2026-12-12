// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manual = readFileSync(join(root, 'README.md'), 'utf8');
const section = manual.split('### Check useful browser login and private Git work\n')[1].split('\n### ')[0];
const scripts = [...section.matchAll(/```bash\n([\s\S]*?)```/g)].map(match => match[1]);
const firstContact = scripts[0].split('\n').find(line => line.includes('git ls-remote'));
const followups = [...scripts.join('\n').split('\n').filter(line => /\b(push|clone|fetch)\b/.test(line))];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  assert.ifError(result.error);
  return result;
}

function fixture(t) {
  // Metacharacters and spaces must remain path data, never shell commands.
  const path = mkdtempSync(join(tmpdir(), "forgejo SSH '$(touch injected)-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const bin = join(path, 'bin');
  mkdirSync(bin);
  const realSSH = run('which', ['ssh']).stdout.trim();
  assert.ok(realSSH);
  const knownHosts = join(path, 'installation known_hosts');
  const identity = join(path, 'prepared identity');
  const agent = join(path, 'prepared agent.sock');
  const installationConfig = join(path, 'installation ssh.config');
  const nativeConfig = join(path, 'workstation ssh.config');
  writeFileSync(installationConfig, `Host forgejo.example\n    UserKnownHostsFile "${knownHosts}"\n    StrictHostKeyChecking accept-new\n    IdentityFile "${identity}"\n    IdentityAgent "${agent}"\n    IdentitiesOnly no\n`);
  writeFileSync(nativeConfig, `Include "${installationConfig}"\nHost *\n    BatchMode no\n    StrictHostKeyChecking ask\n`);
  // Git really launches SSH. Only the transport is stubbed: evaluate its actual
  // arguments with OpenSSH -G against an isolated native Include, then stop
  // before network I/O. -F is fixture isolation, not a package command option.
  writeFileSync(join(bin, 'ssh'), `#!/bin/bash\nset -eu\nprintf '%s\\0' "$@" > "$SSH_ARGS"\nprintf '%s' "$SSH_AUTH_SOCK" > "$SSH_AGENT_LOG"\n"$REAL_SSH" -G -F "$SSH_TEST_CONFIG" "$@" > "$SSH_EFFECTIVE"\nprintf 'offline-ssh-config-observed\\n' >&2\nexit 86\n`);
  chmodSync(join(bin, 'ssh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: path,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_SSH_VARIANT: 'ssh',
    REAL_SSH: realSSH, SSH_TEST_CONFIG: nativeConfig, SSH_AUTH_SOCK: agent,
    SSH_ARGS: join(path, 'args'), SSH_EFFECTIVE: join(path, 'effective'), SSH_AGENT_LOG: join(path, 'agent'),
    GIT_REMOTE: 'ssh://git@forgejo.example:2222/owner/private.git', GIT_WORK: join(path, 'work') };
  for (const key of ['GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_CONFIG', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS', 'GIT_DIR', 'GIT_WORK_TREE']) delete env[key];
  const git = (...args) => {
    const result = run('git', args, { cwd: path, env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '--initial-branch=main', env.GIT_WORK);
  const tree = git('-C', env.GIT_WORK, 'mktree');
  const commit = run('git', ['-C', env.GIT_WORK, '-c', 'user.name=Offline operator', '-c', 'user.email=offline@example.invalid', 'commit-tree', tree, '-m', 'Fixture'], { cwd: path, env });
  assert.equal(commit.status, 0, commit.stderr);
  git('-C', env.GIT_WORK, 'update-ref', 'refs/heads/main', commit.stdout.trim());
  function inspect(line) {
    if (line.includes(' fetch ')) {
      git('init', '--initial-branch=main', join(env.GIT_WORK, 'readback'));
      git('-C', join(env.GIT_WORK, 'readback'), 'remote', 'add', 'origin', env.GIT_REMOTE);
    }
    const result = run('bash', ['-eu', '-c', line], { cwd: path, env });
    assert.equal(result.status, 128, result.stderr);
    assert.match(result.stderr, /offline-ssh-config-observed/);
    const effective = Object.fromEntries(readFileSync(env.SSH_EFFECTIVE, 'utf8').trim().split('\n').map(line => {
      const split = line.indexOf(' ');
      return [line.slice(0, split), line.slice(split + 1)];
    }));
    const args = readFileSync(env.SSH_ARGS, 'utf8').split('\0').filter(Boolean);
    assert.equal(effective.hostname, 'forgejo.example');
    assert.equal(effective.user, 'git');
    assert.equal(effective.port, '2222');
    assert.equal(effective.userknownhostsfile, knownHosts);
    assert.equal(effective.identityfile, identity);
    assert.equal(effective.identityagent, agent);
    assert.equal(effective.identitiesonly, 'no');
    assert.equal(readFileSync(env.SSH_AGENT_LOG, 'utf8'), agent);
    assert.ok(!args.some(arg => /UserKnownHostsFile|IdentityFile|IdentityAgent|IdentitiesOnly/i.test(arg)), 'recipe must not inject trust paths or identity policy');
    assert.ok(!args.includes('-F'), 'recipe must inherit native configuration');
    assert.equal(existsSync(join(path, 'injected')), false);
    assert.equal(existsSync(knownHosts), false, '-G must not write trust or contact a server');
    return effective;
  }
  return { inspect };
}

test('first Git SSH contact inherits scoped accept-new policy and prepared identity', t => {
  assert.equal(firstContact, 'git ls-remote "$GIT_REMOTE"');
  const { inspect } = fixture(t);
  const effective = inspect(firstContact);
  assert.equal(effective.stricthostkeychecking, 'accept-new');
  assert.equal(effective.batchmode, 'no');
});

test('push, clone and post-restart fetch keep native trust and identity with strict batch checks', t => {
  assert.equal(followups.length, 3);
  for (const operation of ['push', 'clone', 'fetch']) assert.ok(followups.some(line => line.includes(` ${operation} `)));
  const { inspect } = fixture(t);
  for (const line of followups) {
    const effective = inspect(line);
    assert.equal(effective.stricthostkeychecking, 'true', line);
    assert.equal(effective.batchmode, 'yes', line);
  }
});

test('package trust guidance delegates to workstation policy without choosing a trust file', () => {
  assert.doesNotMatch(manual, /~\/\.ssh\/known_hosts|ordinary known_hosts|ordinary per-user known_hosts|global TOFU|installation-specific trust files/);
  assert.doesNotMatch(scripts.join('\n'), /UserKnownHostsFile|StrictHostKeyChecking=(?:ask|no)|BatchMode=no/);
  for (const passage of [manual.split('\n').find(line => line.startsWith('The registry supplies')), section, manual.split('## Handover and reference\n')[1]]) {
    assert.match(passage, /operator-workstation\.md#native-installation-ssh/);
  }
});
