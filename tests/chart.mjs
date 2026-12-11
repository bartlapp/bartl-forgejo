#!/usr/bin/env node
// Offline package interface: no cluster, registry, credentials or preparation tooling.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const chart = process.env.FORGEJO_CHART || fileURLToPath(new URL('../chart', import.meta.url));
const metadata = spawnSync(process.env.HELM || 'helm', ['show', 'chart', chart], {encoding: 'utf8'});
assert.equal(metadata.status, 0, metadata.stderr);
const version = /^version:\s*"?([^"\s]+)"?$/m.exec(metadata.stdout)?.[1];
assert.ok(version, 'selected chart must declare its version');
function render(values, {mode = 'deployment', release = 'forgejo', namespace = 'default', deployment} = {}) {
  const args = ['template', release, chart, '-n', namespace, '-f', '-', '--set-string', `renderMode=${mode}`];
  if (deployment) args.push('--set-string', `deployment=${deployment}`);
  return spawnSync(process.env.HELM || 'helm', args, {input: JSON.stringify(values), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024});
}
function documents(result) {
  assert.equal(result.status, 0, result.stderr);
  const parsed = spawnSync(process.env.YQ || 'yq', ['-o=json', '-I=0', '.'], {input: result.stdout, encoding: 'utf8'});
  assert.equal(parsed.status, 0, parsed.stderr);
  return parsed.stdout.trim().split('\n').filter(Boolean).map(JSON.parse).filter(Boolean);
}
const base = () => ({installation: 'acme', dns: {root: 'acme.example'}, services: {forgejo: {}}});
const service = v => v.services[v.instance || 'forgejo'];
const selection = v => v.deployments?.[v.deployment];
const instance = v => selection(v)?.instance || v.instance || 'forgejo';
const docs = v => documents(render(v, {release: selection(v)?.release || 'forgejo', namespace: selection(v)?.namespace || 'default', deployment: v.deployment}));
const spec = v => docs(v).find(d => d.kind === 'ForgejoApplication').spec;
const declaration = v => documents(render(v, {mode: 'connections', release: selection(v)?.release || 'offline', namespace: selection(v)?.namespace || 'default', deployment: v.deployment}))[0];
const configuration = v => documents(render(v, {mode: 'configuration', release: selection(v)?.release || 'offline', namespace: selection(v)?.namespace || 'default', deployment: v.deployment}))[0].configuration[instance(v)];
function rejects(v, options) { assert.notEqual(render(v, options).status, 0, 'invalid interface rendered successfully'); }
let checks = 0;
function check(name, fn) { fn(); checks++; console.log('PASS ' + name); }
check('new-service entry preserves the supplied installation and selected cluster', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const entry = readme.match(/```bash\n([\s\S]*?)\n```/)?.[1];
  assert(entry, 'exercise the first-install shell entry');
  const directory = mkdtempSync(join(tmpdir(), 'forgejo-selected-cluster-'));
  try {
    const work = join(directory, 'chosen installation');
    const cluster = join(work, 'clusters', 'supplied-west');
    mkdirSync(cluster, {recursive: true});
    const values = join(work, 'installation.yaml');
    const result = spawnSync('bash', ['-euc', `${entry}\nprintf '%s\\n' "$PWD" "$WORK_DIR" "$VALUES" "$CLUSTER_ID" "$KUBE_CONTEXT"`], {
      encoding: 'utf8', env: {...process.env, WORK_DIR: work, VALUES: values, CLUSTER_ID: 'supplied-west', KUBE_CONTEXT: 'supplied-context'},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'), [cluster, work, values, 'supplied-west', 'supplied-context']);
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
check('shared file selects only this independent release', () => {
  const v = base(); v.services.keycloak = {unrelated: ['ignored']}; v.infrastructure = {foreign: true};
  v.resolved = {oidc: {bindings: {other: 'ignored'}}};
  const app = spec(v);
  assert.deepEqual(app.identity, {installation: 'acme', instance: 'forgejo'});
  assert.equal(app.version, '17.0.1'); assert.equal(app.claim, 'forgejo-state'); assert.equal(app.stagingClaim, 'forgejo-capture');
  assert.equal(app.ingress.host, 'forgejo.acme.example');
  const resource = docs(v).find(d => d.kind === 'ForgejoApplication');
  assert.equal(resource.apiVersion, 'forgejo.bartl.sh/v1alpha2');
  assert.equal(Object.hasOwn(app, 'running'), false);
  assert.equal(Object.hasOwn(app, 'replicas'), false);
  assert.equal(docs(v).some(d => d.kind === 'Secret'), false);
});
check('custom identity and map overrides retain defaults and explicit false', () => {
  const v = base(); v.instance = 'git'; v.services = {forgejo: 'ignored', git: {claims: {state: 'git-state'}, ingress: {enabled: false}, controller: {imagePullPolicy: 'Always', resources: {requests: {cpu: '40m'}}}}};
  const app = spec(v); assert.equal(app.identity.instance, 'git'); assert.equal(Object.hasOwn(app, 'running'), false); assert.equal(app.claim, 'git-state'); assert.equal(app.stagingClaim, 'forgejo-capture'); assert.equal(app.ingress.enabled, false);
  const container = docs(v).find(d => d.kind === 'Deployment').spec.template.spec.containers[0];
  assert.equal(container.resources.requests.cpu, '40m'); assert.equal(container.resources.requests.memory, '64Mi'); assert.equal(container.imagePullPolicy, 'Always');
});
check('all renders derive current endpoints and honor hostname override', () => {
  const v = base(); service(v).hostname = 'git.example'; v.dns.root = 'new.example';
  for (const host of ['git.example', 'forgejo.new.example']) {
    assert.equal(spec(v).ingress.host, host); assert.equal(declaration(v).services.forgejo.endpoints.https.url, `https://${host}`);
    assert.ok(configuration(v).appIni.includes(`ROOT_URL = https://${host}/`)); assert.ok(configuration(v).appIni.includes(`SSH_DOMAIN = ${host}`)); delete service(v).hostname;
  }
  delete v.dns; rejects(v); service(v).hostname = 'git.example'; spec(v);
});
check('nonsecret native configuration owns every supported path and disabled effect', () => {
  const config = configuration(base()); assert.equal(config.secretName, 'forgejo-configuration'); assert.equal(config.key, 'app.ini');
  for (const line of ['RUN_USER = git', 'WORK_PATH = /data', 'PATH = /data/data/forgejo.db', 'ROOT = /data/data/repositories', 'SSH_LISTEN_PORT = 2222', 'SSH_SERVER_HOST_KEYS = ssh/forgejo.ed25519', 'DISABLE_WEBHOOKS = true', 'DISABLE_GIT_HOOKS = true', 'ACCOUNT_LINKING = disabled', 'PATH = /data/data/packages']) assert.ok(config.appIni.includes(line), line);
  for (const key of ['SECRET_KEY =', 'INTERNAL_TOKEN =', 'LFS_JWT_SECRET =']) assert.equal(config.appIni.includes(key), false);
  assert.deepEqual(config.retainedIdentity, {security: ['SECRET_KEY', 'INTERNAL_TOKEN'], server: ['LFS_JWT_SECRET']});
  assert.deepEqual(config.optionalClientCA, {environmentKey: 'SSL_CERT_FILE', bundleKey: 'ca-bundle.pem', bundlePath: '/configuration/ca-bundle.pem'});
  assert.equal(config.oidc, undefined);
  const credentials = declaration(base()).credentials;
  assert.deepEqual(credentials.requirements.forgejo.configuration.keys, ['app.ini']);
  assert.equal(credentials.requirements.forgejo.oidc, undefined);
  assert.equal(credentials.bindings.forgejo.oidc, undefined);
});
check('offline unresolved declarations require no dependencies or deployment resources', () => {
  const v = base(); service(v).identityProvider = 'accounts'; service(v).backup = {endpoint: 'archive'};
  const d = declaration(v); assert.equal(d.kind, undefined); assert.equal(documents(render(v, {mode: 'connections', release: 'offline'})).length, 1);
  assert.equal(d.oidc.requests.forgejo.provider, 'accounts'); assert.deepEqual(d.oidc.requests.forgejo.redirectUris, ['https://forgejo.acme.example/user/oauth2/keycloak/callback']);
  assert.equal(d.backup.requests.forgejo.endpoint, 'archive'); assert.equal(d.storage.claims.forgejo.state.claimName, 'forgejo-state');
  assert.deepEqual(d.credentials.requirements.forgejo.backupReader.keys, ['password', 'username', 'restPassword']);
  rejects(v); rejects(v, {mode: 'configuration'});
});
check('standalone OIDC and composed matching binding supply package registration', () => {
  const v = base(); service(v).oidc = {issuer: 'https://login.example/realms/external/', name: 'external', clientId: 'git'};
  let config = configuration(v).oidc;
  assert.deepEqual(JSON.parse(config.registration), {name: 'external', clientId: 'git', discoveryUrl: 'https://login.example/realms/external/.well-known/openid-configuration'});
  assert.equal(config.callbackUrl, 'https://forgejo.acme.example/user/oauth2/external/callback');
  assert.equal(config.clientSecretRequired, true);
  assert.equal(config.nativeSetup, undefined); assert.equal(config.arguments, undefined);
  let credentials = declaration(v).credentials;
  assert.deepEqual(credentials.requirements.forgejo.configuration.keys, ['app.ini', 'oidc.json']);
  assert.deepEqual(credentials.requirements.forgejo.oidc.keys, ['oidc-client-secret']);
  assert.deepEqual(credentials.bindings.forgejo.oidc, {secretName: 'forgejo-configuration', key: 'oidc-client-secret'});
  assert.equal(docs(v).some(d => d.kind === 'Secret'), false);
  delete service(v).oidc; service(v).identityProvider = 'accounts'; v.resolved = {oidc: {bindings: {forgejo: {provider: 'accounts', issuer: 'https://login.example/realms/acme'}}}};
  config = configuration(v).oidc;
  assert.deepEqual(JSON.parse(config.registration), {name: 'keycloak', clientId: 'forgejo', discoveryUrl: 'https://login.example/realms/acme/.well-known/openid-configuration'});
  credentials = declaration(v).credentials;
  assert.deepEqual(credentials.requirements.forgejo.oidc.keys, ['oidc-client-secret']);
  assert.deepEqual(credentials.bindings.forgejo.oidc, {secretName: 'forgejo-configuration', key: 'oidc-client-secret'});
  assert.equal(docs(v).some(d => d.kind === 'Secret'), false);
  v.resolved.oidc.bindings.forgejo.provider = 'wrong'; rejects(v); rejects(v, {mode: 'configuration'});
  v.resolved.oidc.bindings.forgejo.provider = 'accounts'; v.resolved.oidc.bindings.forgejo.clientId = 'wrong'; rejects(v);
});
check('OIDC unknown protected fields and ambiguous issuer fail', () => {
  for (const oidc of [{}, {issuer: 'http://insecure.example'}, {issuer: 'https://issuer.example', clientSecret: 'plaintext'}]) { const v = base(); service(v).oidc = oidc; rejects(v); }
  const v = base(); service(v).identityProvider = 'accounts'; service(v).oidc = {issuer: 'https://issuer.example'}; rejects(v, {mode: 'connections'});
});
check('backup eligibility does not activate an unbound deployment and explicit opt-out wins', () => {
  const v = base();
  const eligible = declaration(v);
  assert.equal(eligible.backup.requests.forgejo.enabled, true);
  assert.equal(eligible.backup.requests.forgejo.repository, undefined);
  assert.deepEqual(eligible.credentials.requirements.forgejo.backupReader.keys, ['password', 'username', 'restPassword']);
  assert.equal(spec(v).backup, undefined);
  service(v).backup = {enabled: false};
  v.resolved = {backup: {bindings: {forgejo: {repository: 'rest:https://old.example/forgejo/'}}}};
  const disabled = declaration(v);
  assert.deepEqual(disabled.backup.requests.forgejo, {enabled: false});
  assert.equal(disabled.credentials.bindings.forgejo.backupReader, undefined);
  assert.equal(disabled.credentials.requirements.forgejo.backupWriter, undefined);
  assert.equal(spec(v).backup, undefined);
});
check('external and composed backups preserve operation bindings with shared append-only access', () => {
  const v = base(); service(v).backup = {repository: 'rest:https://backup.example/forgejo/', schedule: '0 3 * * *', timeZone: 'Europe/Berlin'};
  assert.deepEqual(spec(v).backup, {repository: 'rest:https://backup.example/forgejo/', readerSecret: 'forgejo-backup', writerSecret: 'forgejo-backup', schedule: '0 3 * * *', timeZone: 'Europe/Berlin'});
  const d = declaration(v);
  assert.deepEqual(d.credentials.bindings.forgejo.backupReader, d.credentials.bindings.forgejo.backupWriter);
  for (const binding of ['backupReader', 'backupWriter']) {
    assert.equal(d.credentials.requirements.forgejo[binding].access, 'append-only');
    assert.equal(d.credentials.requirements.forgejo[binding].scope, 'repository');
  }
  service(v).backup = {endpoint: 'archive'}; v.resolved = {backup: {bindings: {forgejo: {endpoint: 'archive', repository: 'rest:https://archive.example/forgejo/', readerSecret: 'reader', writerSecret: 'writer'}, other: 'ignored'}}};
  const b = spec(v).backup; assert.equal(b.readerSecret, 'reader'); assert.equal(b.writerSecret, 'writer'); assert.equal(b.endpoint, undefined); assert.equal(b.enabled, undefined);
  service(v).backup.enabled = false; assert.equal(declaration(v).credentials.requirements.forgejo.backupReader, undefined);
});
check('README credential recipes select unique Secret names without null', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const expressions = [...readme.matchAll(/BACKUP_SECRETS=\$\(yq -er '([^']+)' "\$CONNECTIONS"\)/g)].map(match => match[1]);
  assert.equal(expressions.length, 2, 'shared installation/composition and recovery recipes must be checked');
  for (const [overrides, expected] of [
    [{}, ['forgejo-backup']],
    [{readerSecret: 'recovery-access', writerSecret: 'capture-access'}, ['recovery-access', 'capture-access']],
  ]) {
    const v = base();
    service(v).backup = {repository: 'rest:https://backup.example/forgejo/', ...overrides};
    const input = JSON.stringify(declaration(v));
    for (const expression of expressions) {
      const selected = spawnSync(process.env.YQ || 'yq', ['-er', expression], {
        input, encoding: 'utf8', env: {...process.env, INSTANCE: 'forgejo'},
      });
      assert.equal(selected.status, 0, selected.stderr);
      assert.deepEqual(selected.stdout.trim().split('\n'), expected);
    }
  }
});
check('documented provider paths derive ordinary and replacement placements', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const directory = mkdtempSync(join(tmpdir(), 'forgejo-provider-inputs-'));
  try {
    for (const [prefix, provider, file] of [['KC', 'keycloak', 'connections.yaml'], ['RESTIC', 'restic', 'restic-connections.yaml']]) {
      const block = readme.match(new RegExp('```bash\\n(export ' + prefix + '_DEPLOYMENT=[^\\n]+\\n[\\s\\S]*?)\\n```'))?.[1];
      assert(block, `missing ${provider} selection`);
      const afterSelection = readme.slice(readme.indexOf(block) + block.length);
      const refreshAnchor = prefix === 'KC' ? '#prepare-the-recorded-chart-for-helm-operations' : '#prepare-chart-backed-operations';
      const refresh = afterSelection.indexOf(refreshAnchor);
      const firstRead = afterSelection.indexOf(`"$${prefix}_CONNECTIONS"`);
      assert(refresh >= 0 && refresh < firstRead, 'prepare the chosen provider before consuming its disposable declaration');
      const pathInput = block.match(new RegExp('[\\s\\S]*?\\n' + prefix + '_CONNECTIONS=[^\\n]+'))?.[0];
      assert(pathInput, 'declaration paths must follow the retained placement');
      const script = pathInput + `\nprintf '%s' "$${prefix}_CONNECTIONS"`;
      for (const [placement, instance] of [[provider, provider], [provider, 'retained-provider'], ['selected-west', 'retained-provider']]) {
        const values = join(directory, 'installation.yaml');
        writeFileSync(values, JSON.stringify({deployments: {[placement]: {instance, cluster: 'selected-cluster'}}}));
        const result = spawnSync('bash', ['-euc', script], {
          encoding: 'utf8', env: {...process.env, WORK_DIR: directory, VALUES: values, [`${prefix}_DEPLOYMENT`]: placement},
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, join(directory, 'clusters/selected-cluster/applications', instance,
          ...(instance === placement ? [] : ['deployments', placement]), file));
      }
    }
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
check('permanent cleanup captures native HTTP SSH and TLS bindings before deletion', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const capture = readme.match(/```bash\n(REMOVAL_APPLICATION=[\s\S]*?)\n```/)?.[1];
  const uninstall = readme.match(/```bash\n(kubectl[^\n]+ delete forgejoapplication\/forgejo[\s\S]*?)\n```/)?.[1];
  assert(capture && uninstall);
  assert(readme.indexOf(capture) < readme.indexOf(uninstall));
  const directory = mkdtempSync(join(tmpdir(), 'forgejo-cleanup-inputs-'));
  try {
    const values = join(directory, 'installation.yaml');
    writeFileSync(values, JSON.stringify({services: {forgejo: {hostname: 'replacement.example', ssh: {hostname: 'replacement-ssh.example'}, ingress: {tlsSecret: 'replacement-tls'}}}}));
    for (const scenario of ['installed', 'distinct-ssh', 'missing-host', 'missing-tls', 'missing-ssh', 'unavailable']) {
      const native = {spec: {ingress: {host: 'retired.example', tlsSecret: 'retired-tls'}, configurationSecret: 'installed-configuration'}};
      if (scenario === 'missing-host') delete native.spec.ingress.host;
      if (scenario === 'missing-tls') delete native.spec.ingress.tlsSecret;
      const ssh = scenario === 'distinct-ssh' ? 'retired-ssh.example' : 'retired.example';
      const ini = `[server]\n${scenario === 'missing-ssh' ? '' : `SSH_DOMAIN = ${ssh}\n`}[security]\nINTERNAL_TOKEN = must-not-print\n`;
      const secret = {data: {'app.ini': Buffer.from(ini).toString('base64')}};
      const result = spawnSync('bash', ['-euc', `
kubectl() {
  case " $* " in
    *" get forgejoapplication/forgejo -o json "*)
      [ "$SCENARIO" != unavailable ] || return 42
      printf '%s' "$NATIVE";;
    *" get secret installed-configuration -o json "*) printf '%s' "$NATIVE_SECRET";;
    *" delete "*) printf 'DESTRUCTIVE\\n' >&2;;
  esac
}
helm() { printf 'DESTRUCTIVE\\n' >&2; }
${capture}
printf 'CAPTURE:%s|%s|%s|%s\\n' "$DNS_HOST" "$TLS_HOST" "$TLS_SECRET" "$SSH_HOST"
${uninstall}
`], {encoding: 'utf8', env: {...process.env, KUBE_CONTEXT: 'retired-context', NS: 'retired-namespace',
        RELEASE: 'forgejo', INSTANCE: 'forgejo', INSTALL_DIR: directory, VALUES: values,
        NATIVE: JSON.stringify(native), NATIVE_SECRET: JSON.stringify(secret), SCENARIO: scenario,
        DNS_HOST: 'replacement.example', SSH_HOST: 'replacement-ssh.example', TLS_SECRET: 'replacement-tls'}});
      assert.doesNotMatch(result.stdout + result.stderr, /must-not-print/);
      if (['installed', 'distinct-ssh'].includes(scenario)) {
        assert.equal(result.status, 0, result.stderr);
        assert(result.stdout.includes(`CAPTURE:retired.example|retired.example|retired-tls|${ssh}`));
        assert.match(result.stderr, /DESTRUCTIVE/);
      } else {
        assert.notEqual(result.status, 0);
        assert.doesNotMatch(result.stderr, /DESTRUCTIVE/);
      }
    }
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
check('replacement preserves scoped repository credential bytes and refuses missing inputs', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const script = readme.match(/REPOSITORY_INPUTS="\$SOURCE_DIR\/repository"[\s\S]*?(?=\n```)/)?.[0];
  assert(script, 'exercise the documented retained-input copy');
  for (const layout of ['flat', 'with-ca', 'missing']) {
    const root = mkdtempSync(join(tmpdir(), 'forgejo-handoff-'));
    try {
      const source = join(root, 'source'), target = join(root, 'target');
      const input = join(source, 'repository');
      mkdirSync(input, {recursive: true}); mkdirSync(target);
      const files = {password: 'independent-key', username: layout === 'with-ca' ? 'supplied-scope' : 'forgejo', restPassword: 'transport-password'};
      for (const [name, value] of Object.entries(files)) if (layout !== 'missing' || name !== 'username') writeFileSync(join(input, name), value);
      if (layout === 'with-ca') writeFileSync(join(input, 'ca.crt'), 'retained-ca');
      const r = spawnSync('bash', ['-ec', script], {encoding: 'utf8', env: {...process.env, SOURCE_DIR: source, INSTALL_DIR: target}});
      if (layout === 'missing') { assert.notEqual(r.status, 0); continue; }
      assert.equal(r.status, 0, r.stderr);
      for (const [name, value] of Object.entries(files)) assert.equal(readFileSync(join(target, 'repository', name), 'utf8'), value);
      if (layout === 'with-ca') assert.equal(readFileSync(join(target, 'repository', 'ca.crt'), 'utf8'), 'retained-ca');
    } finally { rmSync(root, {recursive: true, force: true}); }
  }
});
check('manual-only backup omits the CRD-constrained schedule', () => {
  const v = base(); service(v).backup = {repository: 'rest:https://backup.example/forgejo/'};
  assert.equal(Object.hasOwn(spec(v).backup, 'schedule'), false);
  service(v).backup.schedule = '';
  assert.equal(Object.hasOwn(spec(v).backup, 'schedule'), false);
});
check('unresolved conflicting and credential-bearing backup locations fail', () => {
  const v = base(); service(v).backup = {endpoint: 'archive'}; rejects(v);
  v.resolved = {backup: {bindings: {forgejo: {endpoint: 'wrong', repository: 'rest:https://backup.example/forgejo/'}}}}; rejects(v);
  for (const b of [{enabled: true}, {repository: 'rest:https://user:password@backup.example/forgejo/'}, {endpoint: 'archive', repository: 'rest:https://backup.example/forgejo/'}]) { delete v.resolved; service(v).backup = b; rejects(v); }
});
check('TLS consumes a supplied Secret without owned certificate resources', () => {
  const v = base();
  for (const enabled of [true, false]) {
    service(v).ingress = {enabled, className: 'edge', tlsSecret: 'git-tls'};
    assert.equal(docs(v).some(d => ['Certificate', 'Issuer', 'ClusterIssuer'].includes(d.kind)), false);
    assert.equal(spec(v).ingress.tlsSecret, 'git-tls');
    const d = declaration(v);
    assert.deepEqual(d.credentials.bindings.forgejo.tls, {secretName: 'git-tls'});
    assert.deepEqual(d.credentials.requirements.forgejo.tls.sources, ['external', 'recovered']);
    assert.equal(d.services.forgejo.endpoints.https.hostname, 'forgejo.acme.example');
    assert.equal(d.services.forgejo.endpoints.https.ingressEnabled, enabled);
    assert.equal(Object.hasOwn(d.services.forgejo.endpoints.https, 'tlsManaged'), false);
  }
  service(v).ingress.tlsSecret = '';
  rejects(v); rejects(v, {mode: 'connections'});
});
check('obsolete TLS issuance fields are rejected in every render', () => {
  for (const tls of [{}, {managed: true}, {managed: false}, {acmeServer: 'https://acme.example/directory'}]) {
    const v = base(); service(v).tls = tls;
    for (const mode of ['deployment', 'connections', 'configuration']) rejects(v, {mode});
  }
});
check('native SSH Service exposes only serving pods and advertises explicit NodePort', () => {
  const v = base(); let ssh = docs(v).find(d => d.kind === 'Service' && d.metadata.name === 'forgejo-ssh');
  assert.equal(ssh.spec.type, 'LoadBalancer'); assert.equal(ssh.spec.ports[0].targetPort, 2222); assert.equal(ssh.spec.selector['forgejo.bartl.sh/role'], 'app');
  service(v).ssh = {exposure: 'NodePort', nodePort: 30222, hostname: 'ssh.example'};
  ssh = docs(v).find(d => d.kind === 'Service' && d.metadata.name === 'forgejo-ssh'); assert.equal(ssh.spec.ports[0].nodePort, 30222);
  assert.ok(configuration(v).appIni.includes('SSH_PORT = 30222')); assert.equal(declaration(v).services.forgejo.endpoints.ssh.port, 30222);
  delete service(v).ssh.nodePort; rejects(v); service(v).ssh = {nodePort: 30222}; rejects(v);
});
check('exact release consistency remains valid for standalone instance selection', () => {
  const v = base(); service(v).release = version; spec(v); declaration(v); configuration(v);
  service(v).release = '0.0.0-incompatible'; for (const mode of ['deployment', 'connections', 'configuration']) rejects(v, {mode});
});
check('selected deployment resolves its own instance, intent and all renders', () => {
  const v = base(); v.deployment = 'target';
  v.deployments = {target: {instance: 'git', namespace: 'green', release: 'git-target', package: 'new'}, source: {instance: 'git', namespace: 'blue', release: 'git-source', package: 'old'}};
  v.packages = {new: {version}, old: {version}};
  v.services = {forgejo: {unknown: 'ignored'}, git: {version: '16.0.7', ingress: {enabled: true}, hostname: 'source.example', backup: {enabled: false}}};
  v.operations = {deployments: {target: {ingressEnabled: false, version: '17.0.1', hostname: 'target.example'}, source: {ingressEnabled: true, version: '16.0.7', hostname: 'source.example'}}};
  const app = spec(v);
  assert.deepEqual(app.identity, {installation: 'acme', instance: 'git'});
  assert.equal(Object.hasOwn(app, 'running'), false); assert.equal(Object.hasOwn(app, 'replicas'), false); assert.equal(app.ingress.enabled, false); assert.equal(app.version, '17.0.1'); assert.equal(app.ingress.host, 'target.example');
  assert.equal(declaration(v).services.git.endpoints.https.url, 'https://target.example');
  assert.ok(configuration(v).appIni.includes('ROOT_URL = https://target.example/'));
  v.deployment = 'source'; assert.equal(spec(v).version, '16.0.7'); assert.equal(spec(v).ingress.host, 'source.example');
  assert.equal(declaration(v).services.git.endpoints.https.url, 'https://source.example');
  assert.ok(configuration(v).appIni.includes('ROOT_URL = https://source.example/'));
});
check('selected nondefault identity uses only its OIDC and backup bindings', () => {
  const v = base(); v.deployment = 'target';
  v.deployments = {target: {instance: 'git', namespace: 'green', release: 'git-target', package: 'new'}};
  v.packages = {new: {version}};
  v.services = {forgejo: {unknown: true}, git: {identityProvider: 'accounts', backup: {endpoint: 'archive'}}};
  v.resolved = {
    oidc: {bindings: {forgejo: {provider: 'wrong'}, git: {provider: 'accounts', issuer: 'https://login.example/realms/acme'}}},
    backup: {bindings: {forgejo: {endpoint: 'wrong'}, git: {endpoint: 'archive', repository: 'rest:https://backup.example/git/'}}}
  };
  assert.equal(spec(v).backup.repository, 'rest:https://backup.example/git/');
  assert.equal(configuration(v).oidc.clientId, 'git');
  assert.equal(declaration(v).oidc.requests.git.clientId, 'git');
  delete v.resolved.oidc.bindings.git; rejects(v, {deployment: 'target', release: 'git-target', namespace: 'green'});
});
check('selected deployment rejects mismatched identity, namespace, release, package and intent', () => {
  const v = base(); v.services.git = {}; v.deployments = {target: {instance: 'git', namespace: 'green', release: 'git-target', package: 'new'}};
  v.packages = {new: {version}};
  const opts = {deployment: 'target', release: 'git-target', namespace: 'green'};
  documents(render(v, opts));
  rejects(v, {...opts, namespace: 'blue'}); rejects(v, {...opts, release: 'wrong'});
  v.instance = 'forgejo'; rejects(v, opts); delete v.instance;
  v.packages.new.version = '0.0.0-incompatible'; rejects(v, opts); v.packages.new.version = version;
  delete v.services.git; rejects(v, opts); v.services.git = {};
  v.operations = {deployments: {target: {replicas: 0}}}; rejects(v, opts);
  v.operations.deployments.target = {ingressEnabled: 'false'}; rejects(v, opts);
  v.operations.deployments.target = {version: '18.0.0'}; rejects(v, opts);
  v.operations.deployments.target = {hostname: 'https://bad.example'}; rejects(v, opts);
  v.operations.deployments.target = {running: false}; rejects(v, opts);
  v.operations.deployments.target = {ingressEnabled: false};
  assert.equal(documents(render(v, opts)).find(d => d.kind === 'ForgejoApplication').spec.ingress.enabled, false);
});
check('strict selected interface rejects legacy inputs invalid types and unknown fields', () => {
  for (const [key, value] of Object.entries({identity: {}, image: 'legacy', version: '17.0.1', claim: 'state', stagingClaim: 'stage', running: false, replicas: 1, ssh: {}, controller: {}})) { const v = base(); v[key] = value; rejects(v); }
  for (const s of [false, [], 'invalid', {unknown: true}, {running: false}, {running: true}, {replicas: 0}, {replicas: 1}, {version: '18.0.0'}, {claims: {staging: 'forgejo-state'}}, {ingress: {enabled: 'false'}}, {controller: {image: 'mutable:latest'}}, {ssh: {port: 0}}, {hostname: 'https://invalid.example'}]) { const v = base(); v.services.forgejo = s; rejects(v); }
  const v = base(); v.services.other = {invalid: true}; v.backup = {endpoints: {foreign: {unknown: true}}}; declaration(v); configuration(v); spec(v);
});
console.log(`PASS ${checks} chart behavior checks`);
