#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile, readFile, chmod, copyFile, constants } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isIP } from 'node:net';

const root = process.env.LAB_QUALIFICATION_DIR || '/home/runner/qualification';
const host = process.env.BARTL_FORGEJO_HOST;
const targetHost = process.env.BARTL_FORGEJO_TARGET_HOST;
const keycloakHost = process.env.BARTL_KEYCLOAK_HOST;
const address = process.env.BARTL_LAB_IPV4;
const publicBackupHost = process.env.BARTL_BACKUP_HOST;
const clientCABundle = process.env.CLIENT_CA_BUNDLE;
const staging = [host, targetHost, keycloakHost, publicBackupHost].some(name =>
  name === 'acme.fke.systems' || name?.endsWith('.acme.fke.systems'));
const fixtureTLS = staging ? { acmeServer: 'https://acme-staging-v02.api.letsencrypt.org/directory' } : {};
const resticChart = join(root, 'bartl-restic-candidate.tgz');
const keycloakChart = join(root, 'bartl-keycloak-0.8.0.tgz');
const namespaces = ['forgejo-blue', 'forgejo-green', 'forgejo-empty', 'forgejo-backup', 'forgejo-keycloak'];
const backendHost = publicBackupHost;
const backupURL = `rest:https://${backendHost}/forgejo/`;
let sequence = 0;
const secret = () => randomBytes(32).toString('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function file(path, content) {
  await writeFile(path, content, { mode: 0o600, flag: 'wx' });
}
async function command(program, args, input = undefined, { allowFailure = false } = {}) {
  const id = String(++sequence).padStart(4, '0');
  const result = await new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    child.stdout.on('data', x => out.push(x));
    child.stderr.on('data', x => err.push(x));
    child.on('error', reject);
    child.on('close', code => resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err) }));
    child.stdin.end(input);
  });
  await file(join(root, 'private-logs', `${id}.stdout`), result.out);
  await file(join(root, 'private-logs', `${id}.stderr`), result.err);
  if (result.code !== 0 && !allowFailure) throw new Error(`Setup command ${id} (${program}) failed; inspect protected private-logs`);
  return result;
}
const kubectl = (...args) => command('kubectl', args);
async function apply(object) { await command('kubectl', ['apply', '-f', '-'], JSON.stringify(object)); }
async function ksecret(namespace, name, data, type = 'Opaque') {
  await command('kubectl', ['apply', '--server-side', '--field-manager=forgejo-preparation', '-f', '-'],
    JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { namespace, name }, type,
      data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value).toString('base64')])) }));
}
async function pvc(namespace, name, size) {
  await apply({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { namespace, name },
    spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: size } } } });
}
async function ready(namespace, resource, timeout = '30m') {
  await kubectl('-n', namespace, 'wait', resource, '--for=condition=Ready', `--timeout=${timeout}`);
  const { out } = await kubectl('-n', namespace, 'get', resource, '-o', 'json');
  const object = JSON.parse(out);
  if (object.status?.observedGeneration !== object.metadata.generation || !object.status.conditions?.some(c => c.type === 'Ready' && c.status === 'True' && c.observedGeneration === object.metadata.generation)) {
    throw new Error(`${resource} readiness is stale`);
  }
}
async function dns() {
  for (const name of [host, targetHost, keycloakHost, ...(publicBackupHost ? [publicBackupHost] : [])]) {
    for (const resolver of ['ns1.desec.io', 'ns2.desec.org', '1.1.1.1', '8.8.8.8']) {
      const { out } = await command('dig', [`@${resolver}`, name, 'A', '+short']);
      if (out.toString().trim() !== address) throw new Error(`DNS ${name} on ${resolver} must resolve only to ${address}; wait for propagation`);
      if (resolver.startsWith('ns')) {
        const authoritative = await command('dig', [`@${resolver}`, name, 'A', '+norecurse', '+noall', '+comments', '+answer']);
        if (!/flags:[^;\n]*\baa\b/.test(authoritative.out.toString())) throw new Error(`DNS ${name} on ${resolver} is not authoritative`);
      }
      const ipv6 = await command('dig', [`@${resolver}`, name, 'AAAA', '+short']);
      if (ipv6.out.toString().trim()) throw new Error(`Unexpected AAAA record for ${name}; review routing before issuance`);
    }
  }
}
async function releasedChart(name, version, checksum) {
  await command('helm', ['pull', `oci://ghcr.io/bartlapp/${name}`, '--version', version, '--destination', root]);
  const archive = await readFile(join(root, `${name}-${version}.tgz`));
  if (createHash('sha256').update(archive).digest('hex') !== checksum) throw new Error(`${name} released archive checksum mismatch`);
}
async function declaration(chart, release, namespace, values, mode = 'connections') {
  const rendered = await command('helm', ['template', release, chart, '-n', namespace,
    '-f', '-', '--set-string', `renderMode=${mode}`, '--show-only', `templates/${mode}.yaml`], JSON.stringify(values));
  const decoded = await command('yq', ['-o=json', '.'], rendered.out);
  return JSON.parse(decoded.out);
}
async function backend() {
  const dir = join(root, 'backup');
  await mkdir(dir, { mode: 0o700 });
  const path = name => join(dir, name);
  await file(path('ca.crt'), await readFile(clientCABundle));
  const tlsDirectory = process.env.BARTL_BACKUP_TLS_DIR;
  await command('openssl', ['verify', '-CAfile', clientCABundle, '-untrusted', join(tlsDirectory, 'fullchain.pem'),
    '-verify_hostname', backendHost, join(tlsDirectory, 'fullchain.pem')]);
  const password = secret(), restPassword = secret();
  await file(path('password'), password);
  const hashed = await command('htpasswd', ['-niB', 'forgejo'], `${restPassword}\n`);
  const htpasswd = hashed.out.toString();
  const ca = await readFile(path('ca.crt'));
  const credentials = { username: 'forgejo', restPassword, password, 'ca.crt': ca };
  await file(path('access.json'), JSON.stringify({ username: 'forgejo', restPassword, password, ca: ca.toString() }, null, 2));
  await file(path('access-secret.json'), JSON.stringify({ apiVersion: 'v1', kind: 'Secret', type: 'Opaque',
    metadata: { name: 'forgejo-backup' },
    data: Object.fromEntries(Object.entries(credentials).map(([key, value]) => [key, Buffer.from(value).toString('base64')])) }, null, 2));
  await pvc('forgejo-backup', 'repository', '15Gi');
  await ksecret('forgejo-backup', 'repository-tls', {
    'tls.crt': await readFile(join(tlsDirectory, 'fullchain.pem')), 'tls.key': await readFile(join(tlsDirectory, 'key.pem')),
  }, 'kubernetes.io/tls');
  await ksecret('forgejo-backup', 'repository-auth', { htpasswd });
  await ksecret('forgejo-backup', 'repository-key', { password });
  const values = { installation: 'forgejo-qualification', instance: 'restic', services: { restic: {
    hostname: backendHost, existingClaim: 'repository', tlsSecret: 'repository-tls', authSecret: 'repository-auth',
    ingress: { enabled: true },
    repositories: [{ name: 'forgejo', passwordSecret: 'repository-key' }] } } };
  await file(path('values.json'), JSON.stringify(values, null, 2));
  const declared = await declaration(resticChart, 'backup', 'forgejo-backup', values);
  const provider = declared.backup.providers.restic.repositories.forgejo;
  if (provider.username !== 'forgejo' || provider.access !== 'append-only' ||
      provider.authSecret !== 'repository-auth' || provider.adminSecret !== undefined ||
      declared.credentials.bindings.restic.authentication.secretName !== 'repository-auth') {
    throw new Error('BARTL_RESTIC_CHART must expose native repository-scoped append-only authentication');
  }
  const installed = await kubectl('get', 'crd', 'resticapplications.restic.bartl.sh', '--ignore-not-found', '-o', 'json');
  if (installed.out.length) throw new Error('Fresh Restic CRD required for the native candidate fixture');
  const extracted = join(dir, 'chart');
  await mkdir(extracted);
  await command('tar', ['-xzf', resticChart, '-C', extracted]);
  await kubectl('create', '-f', join(extracted, 'bartl-restic/crds/resticapplications.yaml'));
  await kubectl('wait', 'crd/resticapplications.restic.bartl.sh', '--for=condition=Established', '--timeout=60s');
  const rendered = await command('helm', ['template', 'backup', resticChart, '-n', 'forgejo-backup',
    '-f', path('values.json'), '--show-only', 'templates/application.yaml']);
  const decoded = await command('yq', ['-o=json', '.'], rendered.out);
  const application = JSON.parse(decoded.out);
  application.metadata.namespace = 'forgejo-backup';
  application.metadata.annotations = { ...application.metadata.annotations,
    'meta.helm.sh/release-name': 'backup', 'meta.helm.sh/release-namespace': 'forgejo-backup' };
  application.spec.running = true;
  await command('kubectl', ['create', '-f', '-'], JSON.stringify(application));
  await command('helm', ['install', 'backup', resticChart, '-n', 'forgejo-backup', '-f', path('values.json'),
    '--server-side=false', '--wait=legacy', '--timeout=5m']);
  await ready('forgejo-backup', 'resticapplication/backup-restic');
  return credentials;
}
async function keycloak() {
  const namespace = 'forgejo-keycloak';
  const password = secret();
  await ksecret(namespace, 'keycloak-database', { username: 'keycloak', database: 'keycloak', password: secret() });
  await ksecret(namespace, 'keycloak-database-admin', { username: 'postgres', password: secret() });
  await ksecret(namespace, 'keycloak-bootstrap', { username: 'admin', password });
  await file(join(root, 'keycloak-admin.json'), JSON.stringify({ username: 'admin', password }));
  const values = { installation: 'forgejo-qualification', instance: 'keycloak', services: { keycloak: {
    release: '0.8.0', hostname: keycloakHost, tls: fixtureTLS,
    database: { secretName: 'keycloak-database', adminSecretName: 'keycloak-database-admin', size: '5Gi' }, bootstrapAdminSecret: 'keycloak-bootstrap',
    ingress: { enabled: true, className: 'traefik', tlsSecretName: 'keycloak-tls', controllerNamespace: 'kube-system', administratorSourceRanges: [] } } } };
  await file(join(root, 'keycloak.values.json'), JSON.stringify(values, null, 2));
  await command('helm', ['upgrade', '--install', 'keycloak', keycloakChart, '-n', namespace, '-f', join(root, 'keycloak.values.json'), '--wait=legacy', '--timeout=5m']);
  await kubectl('-n', namespace, 'wait', 'certificate/keycloak-tls', '--for=condition=Ready', '--timeout=10m');
  await ready(namespace, 'keycloakapplication/keycloak', '10m');
  // Native management API, not a substitute login service. Retry startup only;
  // mutating requests below are not blindly retried after uncertain responses.
  const provider = await declaration(keycloakChart, 'keycloak', namespace, values);
  const base = provider.services.keycloak.endpoints.https.url;
  const issuer = provider.services.keycloak.oidc.issuer;
  const consumers = [];
  for (const hostname of [host, targetHost]) {
    const choice = { installation: values.installation, instance: 'forgejo',
      services: { forgejo: { hostname, oidc: { issuer, name: 'Keycloak' } } } };
    const connection = await declaration(process.env.BARTL_FORGEJO_CHART, 'forgejo', namespace, choice);
    const configuration = await declaration(process.env.BARTL_FORGEJO_CHART, 'forgejo', namespace, choice, 'configuration');
    consumers.push({ ...connection.oidc.requests.forgejo, ...configuration.configuration.forgejo.oidc });
  }
  let token;
  for (let attempt = 0; attempt < 180; attempt++) {
    try {
      const response = await fetch(`${base}/realms/master/protocol/openid-connect/token`, { method: 'POST',
        body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password }), signal: AbortSignal.timeout(10000) });
      if (response.ok) { token = (await response.json()).access_token; break; }
    } catch { /* Startup may not have a public route yet. */ }
    await pause(5000);
  }
  if (!token) throw new Error('Keycloak HTTPS/admin API unavailable; inspect protected inputs and workload status');
  const realm = issuer.split('/').at(-1);
  const clientSecret = secret();
  const userPassword = `Lab-9!${secret()}`;
  const response = await fetch(`${base}/admin/realms`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ realm, enabled: true, registrationAllowed: false, resetPasswordAllowed: false,
      clients: [{ clientId: consumers[0].clientId, protocol: 'openid-connect', enabled: true, publicClient: false, secret: clientSecret,
        standardFlowEnabled: true, directAccessGrantsEnabled: false,
        redirectUris: consumers.flatMap(consumer => consumer.redirectUris),
        webOrigins: consumers.flatMap(consumer => consumer.webOrigins) }] }), signal: AbortSignal.timeout(30000) });
  if (response.status !== 201) throw new Error(`Disposable Keycloak realm creation returned HTTP ${response.status}`);
  const userResponse = await fetch(`${base}/admin/realms/${realm}/users`, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'oidc-proof', enabled: true,
      email: 'oidc-proof@example.invalid', emailVerified: true, firstName: 'OIDC', lastName: 'Proof',
      credentials: [{ type: 'password', value: userPassword, temporary: false }] }),
    signal: AbortSignal.timeout(30000) });
  if (userResponse.status !== 201) throw new Error(`Disposable Keycloak user creation returned HTTP ${userResponse.status}`);
  const oidc = { providerName: consumers[0].name, clientId: consumers[0].clientId, clientSecret, issuer,
    discoveryURL: consumers[0].discoveryUrl, callbackURL: consumers[0].callbackUrl, username: 'oidc-proof', password: userPassword };
  await file(join(root, 'oidc.json'), JSON.stringify(oidc, null, 2));
  return { issuer: oidc.issuer, configuration: join(root, 'oidc.json') };
}
async function nativeConfiguration(namespace, valuesPath, identity) {
  const rendered = await command('helm', ['template', 'forgejo', process.env.BARTL_FORGEJO_CHART,
    '-n', namespace, '-f', valuesPath, '--set-string', 'instance=forgejo',
    '--set-string', 'renderMode=configuration', '--show-only', 'templates/configuration.yaml']);
  const decoded = await command('yq', ['-o=json', '.configuration.forgejo'], rendered.out);
  const configuration = JSON.parse(decoded.out);
  return {
    'app.ini': `${configuration.appIni}\n[security]\nSECRET_KEY = ${identity.secret}\nINTERNAL_TOKEN = ${identity.internal}\n[server]\nLFS_JWT_SECRET = ${identity.lfs}\n[service]\nREQUIRE_SIGNIN_VIEW = true\n`,
    ...(configuration.oidc ? {
      'oidc.json': configuration.oidc.registration,
      'oidc-client-secret': JSON.parse(await readFile(join(root, 'oidc.json'), 'utf8')).clientSecret,
    } : {}),
  };
}
async function main() {
  if (process.platform !== 'linux' || process.env.BARTL_FORGEJO_LAB !== 'hetzner' || process.env.BARTL_FORGEJO_DISPOSABLE_CLUSTER !== 'yes') throw new Error('Explicit disposable Linux Hetzner opt-in required');
  const hostname = value => typeof value === 'string' && value.length <= 253 && value.includes('.') &&
    value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  if (![host, targetHost, keycloakHost].every(hostname) || new Set([host, targetHost, keycloakHost]).size !== 3) {
    throw new Error('Set distinct valid BARTL_FORGEJO_HOST, BARTL_FORGEJO_TARGET_HOST and BARTL_KEYCLOAK_HOST DNS names');
  }
  if (!hostname(publicBackupHost) || [host, targetHost, keycloakHost].includes(publicBackupHost) || !clientCABundle) {
    throw new Error('BARTL_BACKUP_HOST requires a distinct hostname and supplied client CA bundle');
  }
  if (!isAbsolute(process.env.BARTL_BACKUP_TLS_DIR || '')) throw new Error('BARTL_BACKUP_TLS_DIR must contain fullchain.pem and key.pem for BARTL_BACKUP_HOST');
  if (!isAbsolute(process.env.BARTL_RESTIC_CHART || '')) throw new Error('BARTL_RESTIC_CHART must identify the retained native append-only candidate chart archive');
  if (!address || isIP(address) !== 4) throw new Error('Set BARTL_LAB_IPV4 to the disposable lab public IPv4 address');
  if (!isAbsolute(root)) throw new Error('LAB_QUALIFICATION_DIR must be an absolute remote path');
  if (!isAbsolute(process.env.BARTL_FORGEJO_CHART || '')) throw new Error('BARTL_FORGEJO_CHART must identify the retained candidate chart archive by absolute path');
  if (staging && !clientCABundle) throw new Error('CLIENT_CA_BUNDLE with public and LE staging roots is required');
  if (clientCABundle && !isAbsolute(clientCABundle)) throw new Error('CLIENT_CA_BUNDLE must be an absolute path');
  const clientCA = clientCABundle ? await readFile(clientCABundle) : undefined;
  if (clientCABundle && process.env.NODE_EXTRA_CA_CERTS !== clientCABundle) {
    throw new Error('Start setup with NODE_EXTRA_CA_CERTS=$CLIENT_CA_BUNDLE for verified Keycloak HTTPS');
  }
  process.umask(0o077);
  // Forgejo namespaces contain only operator-prepared TLS material.
  // Everything else remains fresh; never rotate credentials or reset a lab.
  await mkdir(root, { mode: 0o700 });
  await chmod(root, 0o700);
  await mkdir(join(root, 'private-logs'), { mode: 0o700 });
  for (const ns of namespaces) {
    const result = await command('kubectl', ['get', 'namespace', ns, '--ignore-not-found', '-o', 'name']);
    if (['forgejo-blue', 'forgejo-green', 'forgejo-empty'].includes(ns)) {
      if (!result.out.length) throw new Error(`Prepare namespace ${ns} and its TLS Secret through the shared Base certificate recipe first`);
      const existing = await kubectl('-n', ns, 'get', 'all,pvc', '-o', 'name');
      if (existing.out.length) throw new Error(`Namespace ${ns} contains workloads or claims; fresh lab required`);
      const hostname = ns === 'forgejo-green' ? targetHost : host;
      const connections = await declaration(process.env.BARTL_FORGEJO_CHART, 'forgejo', ns, {
        installation: 'forgejo-qualification', services: { forgejo: { hostname, ingress: { enabled: false } } },
      });
      const binding = connections.credentials.bindings.forgejo.tls.secretName;
      const material = await kubectl('-n', ns, 'get', 'secret', binding, '-o', 'json');
      const supplied = JSON.parse(material.out);
      if (supplied.type !== 'kubernetes.io/tls' || !supplied.data?.['tls.crt'] || !supplied.data?.['tls.key']) {
        throw new Error(`Namespace ${ns} needs populated Kubernetes TLS Secret ${binding}`);
      }
    } else if (result.out.length) throw new Error(`Namespace ${ns} already exists; fresh lab required`);
  }
  await dns();
  await kubectl('-n', 'cert-manager', 'rollout', 'status', 'deployment/cert-manager', '--timeout=5m');
  await copyFile(process.env.BARTL_RESTIC_CHART, resticChart, constants.COPYFILE_EXCL);
  await releasedChart('bartl-keycloak', '0.8.0', '996f547c465c6f0e74b9cb2f0fcb8d71cbf48305a5334d251c25e779a7e1d788');
  for (const namespace of ['forgejo-backup', 'forgejo-keycloak']) await apply({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } });
  const access = await backend();
  const oidc = await keycloak();
  const proxyTLS = { cert: join(root, 'proxy.crt'), key: join(root, 'proxy.key') };
  await command('openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-days', '7',
    '-subj', '/CN=Forgejo qualification fault proxy', '-keyout', proxyTLS.key, '-out', proxyTLS.cert,
    '-addext', `subjectAltName=IP:${address}`, '-addext', 'basicConstraints=critical,CA:TRUE']);
  const proxyCA = await readFile(proxyTLS.cert);
  await file(join(root, 'client-ca.pem'), Buffer.concat([
    ...(clientCA ? [clientCA, Buffer.from('\n')] : []), proxyCA,
  ]));
  access['ca.crt'] = Buffer.concat([access['ca.crt'], Buffer.from('\n'), proxyCA]);
  const recoveryIdentity = { secret: secret(), internal: secret(), lfs: randomBytes(32).toString('base64url') };
  await file(join(root, 'recovery-identity.json'), JSON.stringify(recoveryIdentity));
  const bootstrap = { username: 'proof-admin', password: `Lab-9!${secret()}`, email: 'proof-admin@example.invalid' };
  await file(join(root, 'bootstrap.json'), JSON.stringify(bootstrap));
  const slots = {};
  for (const [index, slot] of ['blue', 'green', 'empty'].entries()) {
    const namespace = `forgejo-${slot}`;
    const dir = join(root, slot);
    await mkdir(dir, { mode: 0o700 });
    const slotHost = slot === 'green' ? targetHost : host;
    await pvc(namespace, 'forgejo-state', '8Gi');
    await pvc(namespace, 'forgejo-capture', '8Gi');
    await ksecret(namespace, 'forgejo-bootstrap', bootstrap);
    await ksecret(namespace, 'forgejo-backup', access);
    const values = { installation: 'forgejo-qualification', instance: 'forgejo', services: { forgejo: {
      hostname: slotHost, version: '16.0.7',
      claims: { state: 'forgejo-state', staging: 'forgejo-capture' }, configurationSecret: 'forgejo-configuration', bootstrapSecret: 'forgejo-bootstrap',
      backup: { repository: backupURL, readerSecret: 'forgejo-backup', writerSecret: 'forgejo-backup' },
      oidc: { issuer: oidc.issuer, name: 'Keycloak' },
      ingress: { enabled: slot !== 'empty', className: 'traefik', tlsSecret: 'forgejo-tls' },
      ssh: { port: 2222, exposure: 'NodePort', nodePort: 30222 + index } } } };
    await file(join(dir, 'values.json'), JSON.stringify(values, null, 2));
    const config = await nativeConfiguration(namespace, join(dir, 'values.json'), recoveryIdentity);
    await file(join(dir, 'app.ini'), config['app.ini']);
    await ksecret(namespace, 'forgejo-configuration', {
      ...config,
      ...(clientCA ? { 'ca-bundle.pem': clientCA, SSL_CERT_FILE: '/configuration/ca-bundle.pem' } : {}),
    });
    slots[slot] = { namespace, release: 'forgejo', host: slotHost, url: `https://${slotHost}`,
      values: join(dir, 'values.json'), configuration: join(dir, 'app.ini'), sshNodePort: 30222 + index };
  }
  const result = { root, host, address, proxyHost: address, proxyTLS, url: `https://${host}`, slots, bootstrap: join(root, 'bootstrap.json'), oidc,
    backup: { namespace: 'forgejo-backup', forwardNamespace: 'kube-system', service: 'traefik', claim: 'repository', repository: 'forgejo', url: backupURL,
      port: 443, repositoryPath: '/forgejo/', tlsServerName: backendHost,
      readerSecret: join(root, 'backup/access-secret.json'), writerSecret: join(root, 'backup/access-secret.json'),
      reader: join(root, 'backup/access.json'), writer: join(root, 'backup/access.json'), ca: join(root, 'backup/ca.crt') } };
  await file(join(root, 'lab.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ event: 'lab-prepared', configuration: join(root, 'lab.json'), namespaces,
    forgejoInstalled: false, note: 'Protected values are ready; the retained digest-pinned package registers its native OIDC source before serving. The chart owns SSH NodePort exposure.' }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
