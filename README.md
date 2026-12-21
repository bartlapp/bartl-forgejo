# Bartlized Forgejo

Run native Forgejo on Kubernetes with SQLite, HTTPS and Git over SSH. Backup is optional; when configured, Forgejo stops to capture consistent state and publishes it to Restic.

| I want to…                                  | Start here                                                                                                                                                                                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install a new instance                      | [Supported profile and release](#supported-profile-and-release). Choose [identity and backup](#optional-external-dependencies) before preparing native configuration.                                                               |
| Work on an existing instance                | [Resume the deployment](#resume-an-existing-deployment), then [stop, start or restart](#stop-and-start), [capture or retry a backup](#capture-and-retry-publication), or [apply static configuration](#apply-static-configuration). |
| Check login or Git access                   | [Check browser login and private Git work](#check-useful-browser-login-and-private-git-work). For a planned credential change, [rotate the OIDC client secret](#rotate-the-oidc-client-secret).                                     |
| Restore or upgrade on an independent target | [Replacement upgrade and promotion](#replacement-upgrade-and-promotion). If the target is already recorded, [resume an interrupted recovery](#resume-an-interrupted-recovery).                                                      |
| Change an endpoint or remove a release      | [Change the endpoint](#change-the-selected-endpoint) or [remove or reinstall](#removal-and-retained-state-reinstall).                                                                                                               |

Use workstation Bash with command tracing off. Stop at a failed command and establish what happened before continuing. Do not replay creation as repair.

## Supported profile and release

This profile requires Linux amd64, Kubernetes 1.30+ and a single SQLite process. Use the selected chart's native Forgejo default. Native 16.0.7 to 17.0.1 is a supported replacement transition, not a required installation hop; check the selected [release record](https://github.com/bartlapp/bartl-forgejo/releases) for exact artifacts, qualified transitions and limits. Actions, mail, mirrors, federation and external webhooks are disabled. Plan for interruption; the package does not fence a lost provider.

Supply the [workstation tools](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#check-the-workstation), a version-1 installation record with the selected cluster and its retained access, enforcing NetworkPolicy, Traefik and capacity for state, staging and reconstruction. Use [Base's single-node profile](https://github.com/bartlapp/base-k3s/blob/main/README.md) or an equivalent cluster. For an external cluster, [use supplied cluster access](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#use-supplied-cluster-access) without Hetzner machine fields. Compatible external OIDC and Restic services need no other Bartl package or company tooling.

In direnv-hooked Bash, use the installation's existing `WORK_DIR`, `VALUES`, `CLUSTER_ID` and `KUBE_CONTEXT`. Enter the selected cluster directory; do not select a different cluster for this service.

```bash
cd "$WORK_DIR/clusters/$CLUSTER_ID"
```

At the next prompt, resolve the latest stable chart once. Retain the chart version for resumption; it is separate from the native Forgejo version:

```bash
set -euo pipefail
umask 077
kubectl --context "$KUBE_CONTEXT" get nodes,storageclass
mkdir -p "$WORK_DIR/packages"
CHART_STAGE=$(mktemp -d "$WORK_DIR/packages/.forgejo.XXXXXX")
helm pull oci://ghcr.io/bartlapp/bartl-forgejo --untar --untardir "$CHART_STAGE"
export PACKAGE_VERSION
PACKAGE_VERSION=$(helm show chart "$CHART_STAGE/bartl-forgejo" | yq -er '.version')
yq -e '.spec.versions[] | select(.name == "v1alpha2" and .served == true) |
  .schema.openAPIV3Schema.properties.spec.properties.running.type == "boolean"' \
  "$CHART_STAGE/bartl-forgejo/crds/forgejoapplications.yaml" >/dev/null
jq -e '.definitions.service.properties |
  type == "object" and (has("tls") | not)' \
  "$CHART_STAGE/bartl-forgejo/interface.schema.json" >/dev/null
```

If either check fails, stop before configuring the deployment. This procedure requires `forgejo.bartl.sh/v1alpha2` with CR-owned `spec.running` and a Secret-only TLS interface. Consult the resolved [release record](https://github.com/bartlapp/bartl-forgejo/releases); use the matching prior procedure for an older selected release, not a prerelease as a substitute. Do not adopt older application resources. Use a separate cluster if the shared CRD cannot safely coexist with the target API.

The registry supplies immutable charts and images; local caches are disposable. Prepare [workstation SSH access and trust](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#native-installation-ssh). Before relying on the installation, agree interruption, the final-write boundary, source retirement, protection/retention, monitoring and capacity.

## Configure a new deployment

Choose unused deployment and service keys and a fresh namespace. Reuse a package key only if its recorded chart and version match. For another deployment of the same logical instance or to recover existing history, use [replacement](#replacement-upgrade-and-promotion) instead.

```bash
{
export DEPLOYMENT=forgejo
export INSTANCE=forgejo
export NS=forgejo-blue
export RELEASE=forgejo
export PACKAGE=forgejo
yq -e '.packages[strenv(PACKAGE)] == null or
  (.packages[strenv(PACKAGE)].version == strenv(PACKAGE_VERSION) and
   .packages[strenv(PACKAGE)].chart == "oci://ghcr.io/bartlapp/bartl-forgejo")' "$VALUES" >/dev/null
yq -e '.deployments[strenv(DEPLOYMENT)] == null' "$VALUES" >/dev/null
yq -e '.services[strenv(INSTANCE)] == null' "$VALUES" >/dev/null
yq -i '.deployments[strenv(DEPLOYMENT)] = {
  "instance": strenv(INSTANCE), "cluster": strenv(CLUSTER_ID),
  "namespace": strenv(NS), "release": strenv(RELEASE), "package": strenv(PACKAGE)
} | .services[strenv(INSTANCE)] = {"bootstrapSecret": "forgejo-bootstrap"} |
  .packages[strenv(PACKAGE)] = (.packages[strenv(PACKAGE)] // {
    "version": strenv(PACKAGE_VERSION), "chart": "oci://ghcr.io/bartlapp/bartl-forgejo"
  })' "$VALUES"
DEPLOYMENT_DIR="$WORK_DIR/clusters/$CLUSTER_ID/applications/$INSTANCE"
CLUSTER_ENV=../../.envrc
if [ "$DEPLOYMENT" != "$INSTANCE" ]; then
  DEPLOYMENT_DIR="$DEPLOYMENT_DIR/deployments/$DEPLOYMENT"
  CLUSTER_ENV=../../../../.envrc
fi
mkdir -p "$DEPLOYMENT_DIR" "$WORK_DIR/packages/$PACKAGE"
(
  set -o noclobber
  printf 'source_env %s\nload_deployment "%s"\n' "$CLUSTER_ENV" "$DEPLOYMENT" > "$DEPLOYMENT_DIR/.envrc"
)
if [ ! -d "$WORK_DIR/packages/$PACKAGE/$PACKAGE_VERSION" ]; then
  mv "$CHART_STAGE/bartl-forgejo" "$WORK_DIR/packages/$PACKAGE/$PACKAGE_VERSION"
fi
rm -r "$CHART_STAGE"
direnv allow "$DEPLOYMENT_DIR"
cd "$DEPLOYMENT_DIR"
}
```

Wait for the next prompt so direnv loads the deployment and chart path. Set any static hostname, claim, SSH/TLS or backup schedule/time-zone choices now, after the block has created the service entry. Leave the hostname derived from `dns.root` unless you need an override; select a different native version only for a deliberate supported transition.

```bash
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
mkdir -p "$INSTALL_DIR/protected/identity" "$INSTALL_DIR/protected/bootstrap"
kubectl --context "$KUBE_CONTEXT" get nodes,storageclass
kubectl --context "$KUBE_CONTEXT" create namespace "$NS"
```

The chart selects only this deployment's static `ingressEnabled`, version and hostname overrides. Only `ForgejoApplication.spec.running` controls whether the single SQLite process runs. See the [chart interface](#handover-and-reference) for direct instance selection.

Create separate operator-owned state and staging claims. Both must be writable by UID/GID and fsGroup 1000 and support SQLite locks, atomic rename and fsync. Adjust the example capacities before creation:

```bash
for role in state staging; do
  CLAIM=$(ROLE="$role" yq -er '.storage.claims[strenv(INSTANCE)][strenv(ROLE)].claimName' "$CONNECTIONS")
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create -f - <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: $CLAIM
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 20Gi
EOF
done
```

State holds SQLite, Git/LFS, attachments, packages, releases, queues, indexes and logs. Size staging for a complete independent capture, integrity metadata and failed-publication headroom. WaitForFirstConsumer claims can stay Pending until scheduling. Never share a claim between active writers; the package does not delete claims or supplied Secrets.

## DNS, TLS and SSH exposure

### Publish HTTPS DNS

Inspect the ingress address and current DNS. Publish only authorized records, correct conflicting AAAA records and require authoritative/public answers before accepting the endpoint:

```bash
kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik -o wide
INGRESS_IPV4=$(kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik \
  -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
printf 'HTTPS: %s; SSH: %s:%s\n' "$FORGEJO_HOST" "$SSH_HOST" "$SSH_PORT"
dig "$FORGEJO_HOST" A +trace
dig @1.1.1.1 +short "$FORGEJO_HOST" A
dig @8.8.8.8 +short "$FORGEJO_HOST" A
```

For hosting.de, set `DNS_HOST="$FORGEJO_HOST"` and `DNS_IPV4="$INGRESS_IPV4"` (or use the supplied ingress address). Complete Base's [initial service-DNS procedure](https://github.com/bartlapp/base-k3s/blob/main/README.md#prepare-service-dns) in the authorized zone with its separate operator credential. Return after verifying publication. For other providers, use their native interface under the same ownership boundary.

### Prepare the TLS Secret

Prepare the declared namespace-local TLS Secret even if ingress is disabled for an independent target. The chart creates no Issuer or Certificate:

```bash
TLS_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
TLS_SECRET=$(yq -er '.credentials.bindings[strenv(INSTANCE)].tls.secretName' "$CONNECTIONS")
```

For automated issuance, complete Base's [once-per-cluster DNS-01 setup](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#prepare-dns-01-issuance), then [prepare an application certificate](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#prepare-an-application-certificate) in this shell with `KUBE_CONTEXT`, `NS`, `TLS_HOST` and `TLS_SECRET` set. Continue when the Certificate is Ready and its Secret exists. Staging ACME requires isolated client trust.

Alternatively, create the same Secret from an independently supplied certificate/key; this path does not require cert-manager:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret tls "$TLS_SECRET" \
  --cert="$INSTALL_DIR/tls/fullchain.pem" --key="$INSTALL_DIR/tls/key.pem"
```

The selected provider owns renewal. Traefik picks up updates to the Secret without a chart change.

### Route Git SSH

HTTP ingress does not carry SSH. Supply load balancer and firewall reachability for the default `forgejo-ssh` LoadBalancer Service on port 2222; K3s ServiceLB needs that port free on the node. NodePort requires an explicit `ssh.nodePort` plus firewall and DNS routing. ClusterIP requires a separate TCP route. Forgejo advertises the selected external port.

If `SSH_HOST` differs from `FORGEJO_HOST`, repeat the DNS provider's initial assignment procedure (for hosting.de, [Prepare service DNS](https://github.com/bartlapp/base-k3s/blob/main/README.md#prepare-service-dns)) with `DNS_HOST="$SSH_HOST"` and `DNS_IPV4` set to the actual SSH route's IPv4, not necessarily the ingress address. A shared hostname needs no second record but must reach both services. After installation, check SSH reachability and [host identity](#check-useful-browser-login-and-private-git-work), not just the Service object.

Continue with [identity and backup selection](#optional-external-dependencies).

## Retain application inputs

With the installation's selected `pass` store, declare each required input before preparing it. Set `INPUT_KEY` to `secret-key`, `internal-token`, `lfs-jwt-secret`, `bootstrap-password` or, only when OIDC is selected, `oidc-client-secret`, and run this block once for that key:

```bash
set +x
set -euo pipefail
case "$INPUT_KEY" in
  secret-key) INPUT_PATH=identity/SECRET_KEY; SECRET_FORMAT=hex ;;
  internal-token) INPUT_PATH=identity/INTERNAL_TOKEN; SECRET_FORMAT=hex ;;
  lfs-jwt-secret) INPUT_PATH=identity/LFS_JWT_SECRET; SECRET_FORMAT=base64url ;;
  bootstrap-password) INPUT_PATH=bootstrap/password; SECRET_FORMAT=hex ;;
  oidc-client-secret) INPUT_PATH=oidc-client-secret; SECRET_FORMAT=hex ;;
  *) exit 1 ;;
esac
export INPUT_OWNER_KIND=service INPUT_OWNER_ID="$INSTANCE"
export INPUT_PURPOSE="Forgejo $INPUT_KEY"
export INPUT_FILE="$INSTALL_DIR/protected/$INPUT_PATH"
INPUT_ID=$(yq -o=json '.protectedInputs // {}' "$VALUES" |
  jq -r --arg instance "$INSTANCE" --arg purpose "$INPUT_PURPOSE" '
    [to_entries[] | select(.value.owner == {kind:"service",id:$instance} and
      .value.purpose == $purpose)] |
    if length > 1 then error("Ambiguous input binding") else .[0].key // "" end') || exit 1
if [ -z "$INPUT_ID" ]; then
  read -r -p 'Protected-input ID (lowercase, at most 63 characters): ' INPUT_ID
fi
[[ "$INPUT_ID" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] && [ "${#INPUT_ID}" -le 63 ] || exit 1
export INPUT_ID
INPUT_ENTRY=$(INPUT="$INPUT_ID" yq -r '.protectedInputs[strenv(INPUT)].credential.passEntry // ""' "$VALUES")
if [ -z "$INPUT_ENTRY" ]; then
  read -r -p 'Pass entry (without .gpg): ' INPUT_ENTRY
fi
export INPUT_ENTRY SECRET_FORMAT
```

Follow [Retain a protected input](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retain-a-protected-input), skipping its interactive selection block. Validate the bindings. For each input:

- Generate keys or passwords only for genuinely new identities, using the [shared generation procedure](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#generate-a-genuinely-new-secret) with the selected format.
- [Import an existing protected file](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#import-an-existing-protected-file) or [retain the supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retain-a-supplied-secret) from a native provider response. Never regenerate an existing entry or generate a provider's OIDC secret here.

After encrypted readback, set `INPUT="$INPUT_ID"` to verify and retrieve a single input through the [shared source/destination and retrieval blocks](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retrieve-protected-inputs). For the complete fresh-install set, resolve the IDs below and run those blocks for each `INPUT`:

```bash
INPUT_KEYS=(secret-key internal-token lfs-jwt-secret bootstrap-password)
if yq -e '.oidc.requests[strenv(INSTANCE)] != null' "$CONNECTIONS" >/dev/null; then
  INPUT_KEYS+=(oidc-client-secret)
fi
REQUIRED_INPUTS=()
for key in "${INPUT_KEYS[@]}"; do
  INPUT=$(yq -o=json '.protectedInputs // {}' "$VALUES" |
    jq -er --arg instance "$INSTANCE" --arg purpose "Forgejo $key" '
      [to_entries[] | select(.value.owner == {kind:"service",id:$instance} and
        .value.purpose == $purpose)] |
      if length == 1 then .[0].key else error("Missing or ambiguous required input") end') || exit 1
  REQUIRED_INPUTS+=("$INPUT")
done
```

Existing working files must match; retrieval refuses mismatches. Bootstrap username and email are operator choices. Without `pass`, use the same paths and independently decryptable custody; only the [new-identity procedure](#prepare-native-identity-and-configuration) generates fresh standalone inputs. Verify custody before creating runtime Secrets.

## Optional external dependencies

Choose one route in each row. Do not combine a direct setting with a composed binding for the same dependency.

| Dependency | Independent provider                           | Existing Bartl provider                                     | Omit                                                                                                                    |
| ---------- | ---------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Login      | [External OIDC](#external-oidc)                | [Compose with Keycloak](#compose-with-an-existing-keycloak) | A new instance uses local accounts. Omission does not remove an existing native authentication source or account links. |
| Backup     | [External Restic repository](#external-backup) | [Compose with Restic](#compose-with-an-existing-restic)     | No repository access or backup. `backup.enabled: false` explicitly disables backup.                                     |

Complete login selection first, then backup. When both are settled, [prepare native identity and configuration](#prepare-native-identity-and-configuration).

### External OIDC

Select the supplied issuer and render the client and callback requirements:

```bash
export OIDC_ISSUER=https://login.example.org/realms/acme
yq -i '.services[strenv(INSTANCE)].oidc.issuer = strenv(OIDC_ISSUER)' "$VALUES"
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
yq '.oidc.requests[strenv(INSTANCE)]' "$CONNECTIONS"
```

Have the provider administrator register a confidential authorization-code client with the declared callbacks/origins, S256 PKCE and no implicit/password grant. The administrator owns its users, MFA and secret.

With `pass`, select `INPUT_KEY=oidc-client-secret` at [Retain application inputs](#retain-application-inputs), then import the actual secret or retain it directly from the provider response. Retrieve that input only, using `INPUT="$INPUT_ID"`. Without `pass`, supply the file directly from independent custody. Both paths use the verified bytes without a newline at `"$INSTALL_DIR/protected/oidc-client-secret"`. Continue with the selected backup route or [native identity](#prepare-native-identity-and-configuration).

### External backup

Supply a dedicated, initialized HTTPS Restic repository and independently retained scoped credentials. Set its direct URL here, or [compose with an existing Restic](#compose-with-an-existing-restic) instead:

```bash
export REPOSITORY_URL=rest:https://backup.example.org/forgejo/
yq -i '.services[strenv(INSTANCE)].backup.repository = strenv(REPOSITORY_URL)' "$VALUES"
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
```

#### Supply repository credentials

For a composed repository, keep this Forgejo shell open. In a separate terminal, [resume the selected Restic deployment](https://github.com/bartlapp/bartl-restic/blob/main/README.md#resume-an-existing-deployment) and follow [Connect an application](https://github.com/bartlapp/bartl-restic/blob/main/README.md#connect-an-application) in the README for its recorded package version. Select Forgejo's `DEPLOYMENT` as `CONSUMER_DEPLOYMENT` and the selected repository as `REPOSITORY`. Return after the scoped handoff. Do not replace credentials or run `restic init`. External providers supply the same inputs directly.

Put `password` (the independent repository encryption key), `username`, `restPassword` and optional `ca.crt` in `"$INSTALL_DIR/repository/"`. Restore retained inputs for existing history. Backup and recovery use the same repository-scoped append-only transport credential. With native rest-server `--private-repos --append-only`, the username is the repository name (`forgejo` above). Reader and writer name operation bindings, not different permissions. Destructive maintenance requires separate authorized filesystem access at the backup service.

Create the declared Secrets. The default is one Secret; if the chart declares two names, both receive the same inputs:

```bash
BACKUP_SECRETS=$(yq -er '.credentials.bindings[strenv(INSTANCE)] |
  [.backupReader.secretName, .backupWriter.secretName] | unique | .[]' "$CONNECTIONS")
while IFS= read -r BACKUP_SECRET; do
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$BACKUP_SECRET" \
    --from-file="$INSTALL_DIR/repository/"
done <<< "$BACKUP_SECRETS"
```

An empty schedule means manual-only; the default time zone is UTC. Set the agreed schedule under `services.<instance>.backup.schedule`. Serving processes receive no repository access. Lookup or integrity errors do not establish absent history. Continue with [native identity and configuration](#prepare-native-identity-and-configuration).

## Optional composition with Keycloak and Restic

Use existing providers and their version-matched READMEs. Read their declarations; do not guess endpoints or create provider deployments, storage or credentials here.

### Compose with an existing Keycloak

Select the retained Keycloak deployment instead of setting `oidc.issuer`:

```bash
export KC_DEPLOYMENT="${KC_DEPLOYMENT:-keycloak}"
KC_INSTANCE=$(yq -er '.deployments[strenv(KC_DEPLOYMENT)].instance' "$VALUES")
KC_CLUSTER=$(yq -er '.deployments[strenv(KC_DEPLOYMENT)].cluster' "$VALUES")
KC_DIR="$WORK_DIR/clusters/$KC_CLUSTER/applications/$KC_INSTANCE"
if [ "$KC_DEPLOYMENT" != "$KC_INSTANCE" ]; then
  KC_DIR="$KC_DIR/deployments/$KC_DEPLOYMENT"
fi
export KC_INSTANCE
KC_CONNECTIONS="$KC_DIR/connections.yaml"
printf 'cd %q\n' "$KC_DIR"
```

Keep this Forgejo shell open. In a separate direnv-hooked Bash terminal, run the printed `cd`, wait for the next prompt and follow Keycloak's [recorded-chart preparation](https://github.com/bartlapp/bartl-keycloak/blob/main/README.md#prepare-the-recorded-chart-for-helm-operations) in the matching README. It refreshes `KC_CONNECTIONS` without reinstalling. Return to this shell when it succeeds:

```bash
yq -i '.services[strenv(INSTANCE)].identityProvider = strenv(KC_INSTANCE)' "$VALUES"
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
KC_URL=$(yq -er '.services[strenv(KC_INSTANCE)].endpoints.https.url' "$KC_CONNECTIONS")
OIDC_ISSUER=$(yq -er '.services[strenv(KC_INSTANCE)].oidc.issuer' "$KC_CONNECTIONS")
OIDC_CLIENT_ID=$(yq -er '.oidc.requests[strenv(INSTANCE)].clientId' "$INSTALL_DIR/forgejo-connections.yaml")
export OIDC_ISSUER OIDC_CLIENT_ID
yq -i '.resolved.oidc.bindings[strenv(INSTANCE)] = {
  "provider": strenv(KC_INSTANCE), "issuer": strenv(OIDC_ISSUER), "clientId": strenv(OIDC_CLIENT_ID)
}' "$VALUES"
```

### Provision the native Keycloak client

The resolved binding must match `identityProvider`; refresh it when the provider choice changes. Supply a current authorized master-realm administrator in `$INSTALL_DIR/protected/keycloak-admin/{username,password}`. It needs usable `admin-cli` password grant, realm/client creation and read access, client-secret access and no interactive required actions. These files are preparation inputs, not Forgejo runtime credentials.

If the files are absent, retrieve the current credential from independent custody. Use `$KC_DIR/credentials/bootstrap` only if the initial credential is unchanged; after rotation or replacement, select the current administrator's retained directory. Do not look up or reset runtime Secrets to recover an obsolete bootstrap password:

```bash
export KC_ADMIN_INPUTS="${KC_ADMIN_INPUTS:-$KC_DIR/credentials/bootstrap}"
mkdir -p "$INSTALL_DIR/protected/keycloak-admin"
(
  set -o noclobber
  cat "$KC_ADMIN_INPUTS/username" > "$INSTALL_DIR/protected/keycloak-admin/username"
  cat "$KC_ADMIN_INPUTS/password" > "$INSTALL_DIR/protected/keycloak-admin/password"
)
```

If Keycloak uses a private or staging CA, select a complete validating PEM bundle for this shell's curl:

```bash
export CURL_CA_BUNDLE=/absolute/path/to/supplied/operator-ca-bundle.pem
```

Otherwise keep curl's default trust. Configure [Forgejo's outbound trust](#custom-client-ca-trust) separately if needed. Never disable verification. Inspect the realm and declared client:

```bash
ADMIN_DIR="$INSTALL_DIR/protected/keycloak-admin"
CLIENT_WORK=$(mktemp -d "$INSTALL_DIR/protected/keycloak-client.XXXXXX")
curl --fail-with-body --silent --show-error "$KC_URL/realms/master/protocol/openid-connect/token" \
  --data-urlencode client_id=admin-cli --data-urlencode grant_type=password \
  --data-urlencode "username@$ADMIN_DIR/username" --data-urlencode "password@$ADMIN_DIR/password" > "$CLIENT_WORK/token.json"
TOKEN=$(jq -er '.access_token' "$CLIENT_WORK/token.json")
REALM=${OIDC_ISSUER##*/}
REALM_PATH=$(jq -nr --arg realm "$REALM" '$realm | @uri')
ADMIN_URL="$KC_URL/admin/realms/$REALM_PATH"
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error "$KC_URL/admin/realms" | jq '.[].realm'
yq -o=json '.oidc.requests[strenv(INSTANCE)]' "$INSTALL_DIR/forgejo-connections.yaml" |
  jq '{clientId, redirectUris, webOrigins, protocol: "openid-connect", enabled: true,
    publicClient: false, standardFlowEnabled: true, directAccessGrantsEnabled: false,
    implicitFlowEnabled: false, serviceAccountsEnabled: false,
    attributes: {"pkce.code.challenge.method": "S256"}}' > "$CLIENT_WORK/client.json"
cat "$CLIENT_WORK/client.json"
```

Create the realm only if it is absent and creation is authorized. Otherwise preserve the enabled realm and its users:

```bash
jq -n --arg realm "$REALM" '{realm: $realm, enabled: true}' > "$CLIENT_WORK/realm.json"
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error --request POST "$KC_URL/admin/realms" \
    --header 'Content-Type: application/json' --data-binary "@$CLIENT_WORK/realm.json"
```

Inspect the client by its exact ID:

```bash
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error --get "$ADMIN_URL/clients" \
    --data-urlencode "clientId=$OIDC_CLIENT_ID" > "$CLIENT_WORK/clients.json"
jq . "$CLIENT_WORK/clients.json"
```

Create the client only if absent and authorized. Otherwise inspect callbacks/origins, enabled confidential standard flow, S256 PKCE and disabled implicit/direct grants and service accounts. Reconcile differences deliberately; never reset a restored client:

```bash
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error --request POST "$ADMIN_URL/clients" \
    --header 'Content-Type: application/json' --data-binary "@$CLIENT_WORK/client.json"
```

#### Retrieve the existing client secret

Read the current secret with GET; POST rotates it. With `pass`, select `INPUT_KEY=oidc-client-secret` at [Retain application inputs](#retain-application-inputs) and validate the binding, but do not generate or retrieve it yet. The following block avoids a plaintext secret response file:

```bash
set +x
unset INPUT_VALUE
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error --get "$ADMIN_URL/clients" \
    --data-urlencode "clientId=$OIDC_CLIENT_ID" > "$CLIENT_WORK/clients.json"
CLIENT_UUID=$(jq -er --arg id "$OIDC_CLIENT_ID" '[.[] | select(.clientId == $id)] |
  if length == 1 then .[0].id else error("Expected exactly one client") end' "$CLIENT_WORK/clients.json")
INPUT_VALUE=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error "$ADMIN_URL/clients/$CLIENT_UUID/client-secret" |
  jq -erj '.value | select(type == "string" and length > 0)') || exit 1
unset TOKEN
```

With `pass`, [retain the supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retain-a-supplied-secret) using `INPUT_ID` and the unexported `INPUT_VALUE`, then [retrieve](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retrieve-protected-inputs) `INPUT="$INPUT_ID"` to the recorded path. A mismatched existing entry stops the handoff without changing Keycloak. Without `pass`, use this block to compare or write the supplied bytes:

```bash
(
  set -euo pipefail
  FILE="$INSTALL_DIR/protected/oidc-client-secret"
  test ! -L "$FILE"
  if [ -e "$FILE" ]; then
    test -f "$FILE"
    printf '%s' "$INPUT_VALUE" | cmp -s "$FILE" -
  else
    set -o noclobber
    printf '%s' "$INPUT_VALUE" > "$FILE"
  fi
)
unset INPUT_VALUE
```

After the applicable custody path succeeds, remove the preparation-only response files:

```bash
rm -r "$CLIENT_WORK"
```

Configure users and MFA in Keycloak. Registration does not link native Forgejo accounts. Continue with the selected backup route or [native identity and configuration](#prepare-native-identity-and-configuration).

### Compose with an existing Restic

Use this route for a dedicated admitted repository with no direct `backup.repository` override. Select the retained Restic deployment and repository:

```bash
export RESTIC_DEPLOYMENT="${RESTIC_DEPLOYMENT:-restic}"
export REPOSITORY_NAME="${REPOSITORY_NAME:-forgejo}"
RESTIC_INSTANCE=$(yq -er '.deployments[strenv(RESTIC_DEPLOYMENT)].instance' "$VALUES")
RESTIC_CLUSTER=$(yq -er '.deployments[strenv(RESTIC_DEPLOYMENT)].cluster' "$VALUES")
RESTIC_DIR="$WORK_DIR/clusters/$RESTIC_CLUSTER/applications/$RESTIC_INSTANCE"
if [ "$RESTIC_DEPLOYMENT" != "$RESTIC_INSTANCE" ]; then
  RESTIC_DIR="$RESTIC_DIR/deployments/$RESTIC_DEPLOYMENT"
fi
export RESTIC_INSTANCE
RESTIC_CONNECTIONS="$RESTIC_DIR/restic-connections.yaml"
printf 'cd %q\n' "$RESTIC_DIR"
```

Keep this Forgejo shell open. In a separate direnv-hooked Bash terminal, run the printed `cd`, wait for the next prompt and follow Restic's [chart-backed preparation](https://github.com/bartlapp/bartl-restic/blob/main/README.md#prepare-chart-backed-operations) in the matching README. It refreshes `RESTIC_CONNECTIONS` without reinstalling. Return to this shell when it succeeds:

```bash
BACKUP_REPOSITORY=$(yq -er '.backup.providers[strenv(RESTIC_INSTANCE)].repositories[strenv(REPOSITORY_NAME)].repository' "$RESTIC_CONNECTIONS")
export BACKUP_REPOSITORY
yq -i '.services[strenv(INSTANCE)].backup.endpoint = strenv(RESTIC_INSTANCE) |
  .resolved.backup.bindings[strenv(INSTANCE)] = {
    "endpoint": strenv(RESTIC_INSTANCE), "repository": strenv(BACKUP_REPOSITORY)
  }' "$VALUES"
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
```

Refresh the resolved binding when the provider choice changes. A declaration does not create or protect a repository. [Supply repository credentials](#supply-repository-credentials), then continue with [native identity and configuration](#prepare-native-identity-and-configuration). Backup alone needs no Keycloak administration.

## Prepare native identity and configuration

For a fresh instance, prepare three native identity keys and the bootstrap password. With `pass`, [retain and retrieve them](#retain-application-inputs) and skip both standalone generation blocks. Without `pass`, generate only genuinely new inputs into empty files. `LFS_JWT_SECRET` must be 32 random bytes encoded as unpadded base64url; hexadecimal makes Forgejo replace the key. For recovery, use [retained inputs](#recover-working-inputs-on-a-replacement), not these generation blocks.

```bash
(
  set -o noclobber
  for key in SECRET_KEY INTERNAL_TOKEN; do
    openssl rand -hex 32 | tr -d '\n' > "$INSTALL_DIR/protected/identity/$key"
  done
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' \
    > "$INSTALL_DIR/protected/identity/LFS_JWT_SECRET"
)
```

Both fresh-install routes choose a local recovery administrator and supply its username and email:

```bash
export ADMIN_USER=forgejo-admin
export ADMIN_EMAIL=admin@example.org
(
  set -o noclobber
  printf '%s' "$ADMIN_USER" > "$INSTALL_DIR/protected/bootstrap/username"
  printf '%s' "$ADMIN_EMAIL" > "$INSTALL_DIR/protected/bootstrap/email"
)
```

Only for a genuinely new standalone password without `pass`:

```bash
(
  set -o noclobber
  openssl rand -hex 32 | tr -d '\n' > "$INSTALL_DIR/protected/bootstrap/password"
)
```

After verifying custody of the bootstrap inputs, create their runtime Secret:

```bash
BOOTSTRAP_SECRET=$(yq -er '.credentials.bindings[strenv(INSTANCE)].bootstrap.secretName' "$CONNECTIONS")
kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$BOOTSTRAP_SECRET" --from-file="$INSTALL_DIR/protected/bootstrap/"
```

If needed, [set outbound client trust](#custom-client-ca-trust), then [render configuration](#render-configuration) and [install](#install-and-observe). Skip the replacement-only input procedure below.

### Recover working inputs on a replacement

In the selected target, retarget this instance's `pass` working copies before retrieval. Preserve encrypted entries, ownership and additional consumers. Do not retarget inputs still needed at an independently active destination. Without `pass`, supply retained files under the target `protected/` directory and skip the retargeting and retrieval blocks.

```bash
(
  set -euo pipefail
  case "$INSTALL_DIR" in "$WORK_DIR"/*) ;; *) exit 1 ;; esac
  for key in secret-key internal-token lfs-jwt-secret oidc-client-secret; do
    case "$key" in
      secret-key) path=identity/SECRET_KEY ;;
      internal-token) path=identity/INTERNAL_TOKEN ;;
      lfs-jwt-secret) path=identity/LFS_JWT_SECRET ;;
      oidc-client-secret) path=oidc-client-secret ;;
    esac
    INPUT_ID=$(yq -o=json '.protectedInputs // {}' "$VALUES" |
      jq -r --arg instance "$INSTANCE" --arg purpose "Forgejo $key" '
        [to_entries[] | select(.value.owner == {kind:"service",id:$instance} and
          .value.purpose == $purpose)] |
        if length > 1 then error("Ambiguous input binding") else .[0].key // "" end') || exit 1
    if [ -n "$INPUT_ID" ]; then
      export INPUT_ID INPUT_DESTINATION="${INSTALL_DIR#"$WORK_DIR"/}/protected/$path"
      yq -e '.protectedInputs[strenv(INPUT_ID)].destination.file | type == "!!str"' "$VALUES" >/dev/null
      yq -i '.protectedInputs[strenv(INPUT_ID)].destination.file = strenv(INPUT_DESTINATION)' "$VALUES"
    fi
  done
)
```

Run the shared [installation validator](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#check-changes-to-installationyaml). Resolve the required set below, then set `INPUT` to each resulting ID and run the [shared source/destination and retrieval blocks](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retrieve-protected-inputs):

```bash
INPUT_KEYS=(secret-key internal-token lfs-jwt-secret)
if yq -e '.oidc.requests[strenv(INSTANCE)] != null' "$CONNECTIONS" >/dev/null; then
  INPUT_KEYS+=(oidc-client-secret)
fi
REQUIRED_INPUTS=()
for key in "${INPUT_KEYS[@]}"; do
  INPUT=$(yq -o=json '.protectedInputs // {}' "$VALUES" |
    jq -er --arg instance "$INSTANCE" --arg purpose "Forgejo $key" '
      [to_entries[] | select(.value.owner == {kind:"service",id:$instance} and
        .value.purpose == $purpose)] |
      if length == 1 then .[0].key else error("Missing or ambiguous required input") end') || exit 1
  REQUIRED_INPUTS+=("$INPUT")
done
```

Missing bindings or mismatched files stop recovery. Preserve identity keys unchanged. Restored state does not use bootstrap credentials; keep their original binding. Changing bootstrap files does not reset a native password. Retain the current authorized administrator credential after a native password change.

### Custom client CA trust

Leave this unset for normal public trust. For a private CA or isolated staging-ACME test, supply and retain a complete PEM bundle of the intended public and additional roots. It sets outbound Forgejo client trust, not ingress TLS, OIDC identity or Restic trust. Keep staging roots out of production inputs. Replacement and reinstall use the retained pair under `protected/client-ca/`.

Select the bundle before [rendering configuration](#render-configuration):

```bash
export CLIENT_CA_BUNDLE="${CLIENT_CA_BUNDLE:-/absolute/path/to/supplied/ca-bundle.pem}"
mkdir -p "$INSTALL_DIR/protected/client-ca"
cp "$CLIENT_CA_BUNDLE" "$INSTALL_DIR/protected/client-ca/ca-bundle.pem"
printf '%s' /configuration/ca-bundle.pem > "$INSTALL_DIR/protected/client-ca/SSL_CERT_FILE"
```

`SSL_CERT_FILE` selects the bundle for Forgejo web, preparation and authentication-source operations. An empty, unreadable or malformed bundle blocks state mutation. Browser, workstation, Git and Restic trust remain separate; never bypass certificate or hostname verification.

After changing trust, [render configuration](#render-configuration) and [restart](#restart) a running deployment, or let a stopped one load it on its next explicit start. Remove both retained files to restore defaults. Verify a fresh OIDC login through discovery, token exchange and userinfo; startup alone is not enough.

### Render configuration

Use the selected chart, current declarations, retained identity and any selected client CA and OIDC secret. For an existing deployment, first [prepare the chart-backed operation](#prepare-a-chart-backed-operation). Use the same render for installation, replacement and changes; it does not generate credentials:

```bash
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=configuration --show-only templates/configuration.yaml > "$INSTALL_DIR/forgejo-configuration.yaml"
CONFIGURATION="$INSTALL_DIR/forgejo-configuration.yaml"
yq -er '.configuration[strenv(INSTANCE)].appIni' "$CONFIGURATION" > "$INSTALL_DIR/protected/app.ini"
{
  printf '\n[security]\nSECRET_KEY = %s\nINTERNAL_TOKEN = %s\n' \
    "$(cat "$INSTALL_DIR/protected/identity/SECRET_KEY")" "$(cat "$INSTALL_DIR/protected/identity/INTERNAL_TOKEN")"
  printf '\n[server]\nLFS_JWT_SECRET = %s\n' "$(cat "$INSTALL_DIR/protected/identity/LFS_JWT_SECRET")"
} >> "$INSTALL_DIR/protected/app.ini"
CONFIG_SECRET=$(yq -er '.configuration[strenv(INSTANCE)].secretName' "$CONFIGURATION")
mkdir -p "$INSTALL_DIR/protected/client-ca"
CONFIG_FILES=(--from-file="app.ini=$INSTALL_DIR/protected/app.ini" --from-file="$INSTALL_DIR/protected/client-ca/")
if yq -e '.configuration[strenv(INSTANCE)].oidc != null' "$CONFIGURATION" >/dev/null; then
  yq -er '.configuration[strenv(INSTANCE)].oidc.registration' "$CONFIGURATION" > "$INSTALL_DIR/protected/oidc.json"
  CONFIG_FILES+=(--from-file="oidc.json=$INSTALL_DIR/protected/oidc.json"
    --from-file="oidc-client-secret=$INSTALL_DIR/protected/oidc-client-secret")
fi
kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$CONFIG_SECRET" \
  "${CONFIG_FILES[@]}" --dry-run=client -o yaml |
  kubectl --context "$KUBE_CONTEXT" apply --server-side --field-manager=forgejo-preparation -f -
```

The chart renders a fresh `app.ini` with native paths, URLs/ports and disabled effects; do not reuse the source's file. With OIDC, the configuration Secret also includes `oidc.json` (source name, client ID and discovery URL) and the raw `oidc-client-secret`. Capture preserves native state, the owned OIDC source receipt and identity, version and integrity metadata. Target configuration, TLS and repository credentials are separate recovery inputs.

### Retain independently usable inputs

| Files relative to `INSTALL_DIR`                                     | Scope and lifetime                                                                                                                                                                      |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protected/identity/{SECRET_KEY,INTERNAL_TOKEN,LFS_JWT_SECRET}`     | Logical instance; preserve unchanged across replacement/recovery.                                                                                                                       |
| `protected/client-ca/{ca-bundle.pem,SSL_CERT_FILE}`                 | Optional deployment-specific native client trust; preserve supplied inputs initially, then change only under the target's approved trust policy. Both files are supplied together.      |
| `repository/{password,username,restPassword,ca.crt}`                | Selected repository's independent encryption key and one append-only transport credential for backup and recovery; CA optional. A secondary has its own credentials and point identity. |
| `protected/oidc-client-secret` and retained provider/client binding | Logical-instance login dependency; preserve with restored native auth records.                                                                                                          |
| `protected/bootstrap/{username,password,email}`                     | First initialization only; never a restored-user reset mechanism.                                                                                                                       |
| `protected/keycloak-admin/{username,password}`                      | Optional client preparation only; never Forgejo runtime or recovery credentials.                                                                                                        |
| `protected/app.ini`                                                 | Regenerated deployment configuration containing retained identity; protect its bytes, but do not reuse source URLs blindly.                                                             |
| `tls/{fullchain.pem,key.pem}`                                       | Independently supplied deployment certificate/key, when selected instead of target issuance.                                                                                            |

Retain required inputs outside the covered failure and administrative domain with an authorized encrypted store or offline medium. A successor must be able to retrieve them to these paths without the original workstation, cluster or Keycloak. Keep exact artifacts, the installation record and authorized cluster and DNS/routing access there too. Temporary Keycloak files, chart caches, generated configuration and bootstrap-only credentials do not substitute for retained keys and history.

Keep filesystem maintenance authority separate from repository encryption and append-only transport access. Copy only the instance inputs needed by a replacement, not preparation administrators or first-initialization credentials.

## Install and observe

### Create the application once

After preparing claims and Secrets, install the CRD and create the application once with Helm ownership metadata. Never replay this creation block on an existing resource or adopt an older API or management resource.

Choose `INITIAL_RUNNING=true` to start now or `false` to install without preparation or serving workloads. Choose it on every new CR, including replacement and reinstall; do not copy source intent or reuse an earlier shell value:

```bash
export INITIAL_RUNNING=true
helm show crds "$CHART" |
  kubectl --context "$KUBE_CONTEXT" apply --server-side --field-manager=forgejo-crd -f -
kubectl --context "$KUBE_CONTEXT" wait crd/forgejoapplications.forgejo.bartl.sh \
  --for=condition=Established --timeout=1m
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --show-only templates/application.yaml |
  RELEASE="$RELEASE" NS="$NS" yq '
    .metadata.labels."app.kubernetes.io/managed-by" = "Helm" |
    .metadata.annotations."meta.helm.sh/release-name" = strenv(RELEASE) |
    .metadata.annotations."meta.helm.sh/release-namespace" = strenv(NS) |
    .spec.running = env(INITIAL_RUNNING)' |
  kubectl --context "$KUBE_CONTEXT" create -f -
unset INITIAL_RUNNING
```

Helm 4 uses client-side updates here so its static changes do not conflict with the precreated CR's field manager. Helm does not render `running`; patch the live CR for runtime changes. If creation succeeded but Helm failed, inspect the CR and release before continuing rather than replaying creation.

### Install the release

```bash
helm install "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
RUNNING=$(kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o jsonpath='{.spec.running}')
case "$RUNNING" in
  true) CONDITION=Ready ;;
  false) CONDITION=Stopped ;;
  *) printf 'Missing or invalid live running intent\n' >&2; exit 1 ;;
esac
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for="condition=$CONDITION" --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e --arg condition "$CONDITION" '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == $condition and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
if [ "$RUNNING" = true ]; then
  kubectl --context "$KUBE_CONTEXT" -n "$NS" get service forgejo-ssh -o wide
  curl --retry 12 --retry-delay 2 --retry-all-errors --max-time 10 \
    --fail --silent --show-error --output /dev/null "$FORGEJO_URL"
else
  kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,deployments
fi
```

For a stopped installation require current-generation `Stopped` and no preparation or serving Pods/Jobs; the controller remains available. Skip service acceptance until an explicit [Start](#start). Then run the running-install checks above without repeating `helm install`.

For a running installation require current-generation `Ready`, the intended native version, trusted HTTPS and working Git over SSH. The bounded HTTPS check waits for ingress to see the Secret without relaxing trust or hostname checks; persistent failure stops acceptance. Use the real configured hostname, especially for LFS's absolute object URLs. Verify the LFS, collaboration, artifact and permission features the installation uses. Use the checks below for login, SSH identity and private clone/push; full release qualification is separate.

### Verify package-owned OIDC startup

With OIDC selected, Forgejo checks native authentication state before opening web access. It creates a missing source only if there is no prior owned-source receipt. Without a receipt it reuses an existing source only if it is active OAuth2 with provider `openidConnect` and exactly matches source name, client ID, discovery URL, supplied secret and scopes (`openid`, `profile`, `email`). It records the source ID and configuration without changing a matched source. Capture and restore preserve the receipt, source, account links and policies.

A missing secret, conflicting or duplicate source, missing previously owned source or changed source identity blocks serving. Correct the inputs or resolve the conflict through native administration, [render](#render-configuration) if inputs changed, then [restart](#restart). Do not clear lifecycle markers or resume uncertain native mutation.

Keep tested local-administrator access. A discovery connection, TLS or HTTP error may leave local login and Git available while OIDC is down; retry fresh login after provider recovery, without restarting. A hung discovery request can block startup, as can an outage that prevents registration or secret update. A wrong secret can pass registration and Ready but fail login; [rotate it](#rotate-the-oidc-client-secret) rather than recreating the source. Automatic account linking is disabled; matching unverified email does not establish identity.

### Check useful browser login and private Git work

Use the deployment's declared `FORGEJO_URL`, `SSH_HOST` and `SSH_PORT`. In a fresh browser session with validating trust, sign in with an ordinary local account or, if OIDC is selected, complete provider login and required MFA. Verify the intended non-administrator account. For OIDC, log out and repeat; `Ready` does not test the secret. Keep local recovery-administrator access separate.

In that account, add the supplied public key under **Settings → SSH / GPG Keys**. Create a private repository without initialization, then set its displayed owner and name below. Configure Git's operator name/email and use the authorized SSH identity through the normal agent and SSH configuration. Before `git ls-remote`, match `SSH_HOST` and `SSH_PORT` to the intended endpoint and follow the [workstation SSH trust policy](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#native-installation-ssh). Establish trust before strict batch checks. Stop on an unexpected host key; DNS movement does not authorize accepting it. Backup and recovery preserve Forgejo's server-owned host key in native state.

If you supply an explicit Git SSH command for configuration or identity selection, keep those options in the strict commands:

```bash
export GIT_OWNER=oidc-user
export GIT_REPOSITORY=private-smoke
GIT_REMOTE="ssh://git@$SSH_HOST:$SSH_PORT/$GIT_OWNER/$GIT_REPOSITORY.git"
git ls-remote "$GIT_REMOTE"
GIT_WORK=$(mktemp -d "$INSTALL_DIR/private-git.XXXXXX")
git -C "$GIT_WORK" init --initial-branch=main
printf 'Private work through the selected Forgejo endpoint.\n' > "$GIT_WORK/README.txt"
git -C "$GIT_WORK" add README.txt
git -C "$GIT_WORK" commit -m "Create private repository work"
GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' git -C "$GIT_WORK" push "$GIT_REMOTE" main
GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' git clone --branch main "$GIT_REMOTE" "$GIT_WORK/readback"
cmp "$GIT_WORK/README.txt" "$GIT_WORK/readback/README.txt"
```

Read the commit and file in the authenticated browser, create an issue and verify anonymous access is denied in a separate session. Keep the repository and established SSH trust. After [start](#start) or [restart](#restart), repeat fresh login (through the provider if selected), read the same repository and issue, and fetch through the same strict SSH path:

```bash
GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' git -C "$GIT_WORK/readback" fetch origin
git -C "$GIT_WORK/readback" show origin/main:README.txt
```

## Resume an existing deployment

### Load retained context

Enter the actual retained deployment directory in direnv-hooked Bash. For a replacement, use the nested `deployments/<deployment>` directory:

```bash
cd "${WORK_DIR_ROOT:-$HOME/bartl}/acme/acme-installation/clusters/cluster-1/applications/forgejo"
```

Wait for the next prompt so direnv loads the recorded context, namespace, release and paths:

```bash
set -euo pipefail
umask 077
```

Status, stop/start, native restart, capture and publication retry need only this context, not a local chart or working credential files.

### Inspect an installed deployment

Inspect the live application and its operation status:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
```

### Prepare a chart-backed operation

From retained context, use this before Helm or a configuration render. Reacquire only the recorded chart if missing, then refresh connection declarations. The application need not be running:

```bash
if [ ! -d "$CHART" ]; then
  mkdir -p "$WORK_DIR/packages/$PACKAGE"
  CHART_STAGE=$(mktemp -d "$WORK_DIR/packages/.forgejo.XXXXXX")
  helm pull "$CHART_REF" --version "$PACKAGE_VERSION" --untar --untardir "$CHART_STAGE"
  mv "$CHART_STAGE/bartl-forgejo" "$CHART"
  rm -r "$CHART_STAGE"
fi
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
```

If configuration work needs missing application inputs, use the [replacement section's required set and retrieval](#recover-working-inputs-on-a-replacement) without retargeting the existing deployment. Use the current retained bindings, not newly generated keys, bootstrap resets or live Secrets.

## Maintain OIDC login

For ongoing login failures, see [OIDC startup and provider outages](#verify-package-owned-oidc-startup). To change only the client secret, start at [rotation](#rotate-the-oidc-client-secret); it links the Keycloak read when needed.

### Authenticate for a Keycloak secret read

Use this read-only handoff for [rotation](#rotate-the-oidc-client-secret), not realm/client creation. In the retained Forgejo context, select the recorded Keycloak deployment. Supply the current authorized administrator files and validating curl trust from [Keycloak client preparation](#provision-the-native-keycloak-client). If its declaration is missing or stale, refresh it through Keycloak's [recorded-chart preparation](https://github.com/bartlapp/bartl-keycloak/blob/main/README.md#prepare-the-recorded-chart-for-helm-operations), not reinstallation.

```bash
set +x
set -euo pipefail
read -r -p 'Recorded Keycloak deployment: ' KC_DEPLOYMENT
export KC_DEPLOYMENT
KC_INSTANCE=$(yq -er '.deployments[strenv(KC_DEPLOYMENT)].instance' "$VALUES")
KC_CLUSTER=$(yq -er '.deployments[strenv(KC_DEPLOYMENT)].cluster' "$VALUES")
KC_DIR="$WORK_DIR/clusters/$KC_CLUSTER/applications/$KC_INSTANCE"
if [ "$KC_DEPLOYMENT" != "$KC_INSTANCE" ]; then
  KC_DIR="$KC_DIR/deployments/$KC_DEPLOYMENT"
fi
export KC_INSTANCE
yq -e '.services[strenv(INSTANCE)].identityProvider == strenv(KC_INSTANCE) and
  .resolved.oidc.bindings[strenv(INSTANCE)].provider == strenv(KC_INSTANCE)' "$VALUES" >/dev/null
KC_CONNECTIONS="$KC_DIR/connections.yaml"
KC_URL=$(yq -er '.services[strenv(KC_INSTANCE)].endpoints.https.url' "$KC_CONNECTIONS")
OIDC_ISSUER=$(yq -er '.resolved.oidc.bindings[strenv(INSTANCE)].issuer' "$VALUES")
OIDC_CLIENT_ID=$(yq -er '.resolved.oidc.bindings[strenv(INSTANCE)].clientId' "$VALUES")
ADMIN_DIR="$INSTALL_DIR/protected/keycloak-admin"
CLIENT_WORK=$(mktemp -d "$INSTALL_DIR/protected/keycloak-client.XXXXXX")
unset TOKEN
TOKEN=$(curl --fail-with-body --silent --show-error "$KC_URL/realms/master/protocol/openid-connect/token" \
  --data-urlencode client_id=admin-cli --data-urlencode grant_type=password \
  --data-urlencode "username@$ADMIN_DIR/username" --data-urlencode "password@$ADMIN_DIR/password" |
  jq -er '.access_token | select(type == "string" and length > 0)') || exit 1
REALM=${OIDC_ISSUER##*/}
REALM_PATH=$(jq -nr --arg realm "$REALM" '$realm | @uri')
ADMIN_URL="$KC_URL/admin/realms/$REALM_PATH"
```

Run only the GET extraction block at [Retrieve the existing client secret](#retrieve-the-existing-client-secret). It sets unexported `INPUT_VALUE` and unsets `TOKEN`. Return to rotation for retention and cleanup; skip all creation and initial-delivery blocks.

### Rotate the OIDC client secret

Keep the same source name, issuer and client ID; a change to any of them is an identity migration, not secret rotation. Finish publication and wait for capture and other native work to end. Coordinate the provider's rotation and any login interruption if old and new secrets cannot overlap. Retain the new raw secret without a newline.

In the [retained deployment context](#load-retained-context), if using `pass`, set `INPUT_KEY=oidc-client-secret` and run only the [selection block](#retain-application-inputs). Select a new encrypted entry and keep the former entry for coordinated rollback:

```bash
PREVIOUS_ENTRY="$INPUT_ENTRY"
read -r -p 'New OIDC secret pass entry (without .gpg): ' INPUT_ENTRY
test -n "$INPUT_ENTRY" && test "$INPUT_ENTRY" != "$PREVIOUS_ENTRY" || exit 1
case "$INPUT_ENTRY" in /*|*/|*.gpg|-*|~*) exit 1 ;; esac
case "/$INPUT_ENTRY/" in */../*|*/./*|*//*) exit 1 ;; esac
test ! -e "$PASSWORD_STORE_DIR/$INPUT_ENTRY.gpg" && test ! -L "$PASSWORD_STORE_DIR/$INPUT_ENTRY.gpg" || exit 1
export INPUT_ENTRY
yq -i '.protectedInputs[strenv(INPUT_ID)].credential.passEntry = strenv(INPUT_ENTRY)' "$VALUES"
```

With `pass`, validate the new binding. For Keycloak, [authenticate for the read](#authenticate-for-a-keycloak-secret-read) and follow its GET-only handoff. For another provider, unset `INPUT_VALUE` before setting this unexported variable from the native secret-read result. [Retain the supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#retain-a-supplied-secret), then, only after encrypted readback, remove the disposable OIDC working file and retrieve `INPUT="$INPUT_ID"` to the recorded destination. Remove `CLIENT_WORK` after successful retrieval if the Keycloak handoff created it. Without `pass`, supply the actual new secret at the same path and retain it independently.

[Prepare the chart-backed operation](#prepare-a-chart-backed-operation) and [render configuration](#render-configuration) in this shell. Reload the secret only if the deployment is running:

```bash
RUNNING=$(kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json |
  jq -er '.spec.running | tostring')
if [ "$RUNNING" = true ]; then
  kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo
  kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo --timeout=10m
  kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
fi
```

Startup updates only the retained source's secret; policy and account links stay unchanged. Following interruption, only the previous configuration or the exact intended outcome on the same source ID and binding is accepted; other drift blocks serving. A stopped deployment uses the change on its next explicit [start](#start). When running, verify [fresh login](#check-useful-browser-login-and-private-git-work). If the update fails, correct the provider or inputs and retry ordinary startup without clearing markers or recreating the source.

## Capture and retry publication

Load [retained context](#load-retained-context) for a deployment with backup configured. The controller drains writers, copies stopped state, resumes only when allowed, and publishes to Restic. Capture can use running or previously prepared stopped state, but does not initialize an empty stopped installation. For final writes before replacement or removal, use [atomic capture and stop](#capture-final-writes-before-source-stop).

```bash
REQUEST="manual-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 8)"
kubectl --context "$KUBE_CONTEXT" -n "$NS" annotate forgejoapplication/forgejo \
  "forgejo.bartl.sh/backup-request=$REQUEST" --overwrite
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo \
  --for="jsonpath={.status.backup.request}=$REQUEST" --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo \
  --for=jsonpath='{.status.backup.success}'=true --timeout=30m -o json > "$INSTALL_DIR/backup-result.json"
jq -e --arg request "$REQUEST" '.status.backup |
  .request == $request and .success == true and (.snapshot | test("^[a-f0-9]{64}$"))' "$INSTALL_DIR/backup-result.json"
```

Require success for this request and the full snapshot ID. Keep the receipt from the wait, not a later read of mutable status.

If only publication failed, `BackupFailed` leaves the complete capture in staging. Correct the publication inputs and submit another unique request with the same annotation and waits, even while stopped. This publishes the same capture without reopening writers; request a fresh capture for later writes. Do not remove staging, change claims/native version or uninstall until publication succeeds.

If capture itself failed, it produced no usable point but did not necessarily damage the source. Before resuming it, inspect the bound read-only result:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json |
  jq -e '.status.operation |
    .kind == "capture" and .phase == "Failed" and .sourceIntact == true'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
```

Require no executing serving or native-worker Pods before [starting](#start). The worker reports `sourceIntact` only after graceful shutdown, intact state and a matching version. Unconfirmed graceful shutdown blocks capture, not ordinary restart of known committed state. Uncertain or incomplete mutation still blocks startup; keep diagnostics and do not clear markers.

After correcting a failed capture, submit a fresh request, including while stopped. Under the source and staging locks, the worker verifies stopped state and reclaims only its own uncommitted partial capture. Unknown or foreign staging blocks retry; establish ownership rather than deleting markers. Complete captures use publication retry instead. No retry overrides stopped intent.

Monitor missing, stale or failed scheduled backups, staging capacity and required secondary protection. The CronJob uses the same request interface. Never blindly unlock. Damaged latest history fails visibly; it does not select an older point or initialize.

## Apply static configuration

Finish publication and wait for native work to end. Edit the retained settings, then [prepare the chart-backed operation](#prepare-a-chart-backed-operation). Use the dedicated [replacement](#replacement-upgrade-and-promotion) or [endpoint change](#change-the-selected-endpoint) route for version or routing changes. Helm must preserve live runtime intent, including deliberate stop.

Client-side updates apply manifest differences. They do not repair unchanged fields edited out of band or protect against concurrent writers. Restore supported direct edits before applying conflicting configuration:

```bash
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
```

### Verify that static changes preserve stop

For this check, first [stop](#stop) the application. Choose a controller CPU request different from its effective value. The example changes `20m` to `25m`; confirm capacity and adjust if needed. Then run the chart preparation and upgrade above:

```bash
yq -i '.services[strenv(INSTANCE)].controller.resources.requests.cpu = "25m"' "$VALUES"
```

Repeat the [Stop](#stop) checks without reissuing the patch. Require `.spec.running == false`, current-generation `Stopped` and no serving/native-worker Pods. [Restart the controller](#restart-the-controller) and require the same result before ordinary [start](#start). Do not change the native version or endpoint for this check.

## Stop and start

### Stop

Load [retained context](#load-retained-context) and export needed diagnostics. An ordinary stop is allowed during pending or failed publication. Patch runtime intent; do not scale generated Deployments:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":false}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,deployments
```

Require current-generation `Stopped` and no executing serving or native-worker Pods. Serving can continue if the API or controller cannot observe the workload. A stop request or an unreachable source is not proof of retirement.

### Start

Load [retained context](#load-retained-context). Start an initially stopped installation, an intact stopped deployment, or one with a [proven intact source after failed capture](#capture-and-retry-publication) and no executing workers:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":true}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Ready" and .status == "True" and .observedGeneration == $g)'
```

Verify useful HTTP/SSH behavior. Existing committed state needs no backup access; an unprepared target may still need its configured repository. Failed initialization, reconstruction or migration stays failed across changes to running intent. Never clear markers to start uncertain state.

### Restart

Load [retained context](#load-retained-context). Restart only a deployment with running intent, no executing capture and no failed initialization, reconstruction or migration. The same commands retry a corrected OIDC refusal without clearing markers:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo --timeout=10m
```

Verify useful HTTP/SSH behavior, not just rollout status. A retained-state restart needs neither the repository nor OIDC re-registration.

### Restart the controller

Load [retained context](#load-retained-context). Restart only the controller; no chart preparation or serving restart is needed:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo-controller
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo-controller --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,deployments
```

For an intentionally stopped instance, repeat the [Stop](#stop) checks without its patch so an unintended restart stays visible. For a running instance, verify running intent and native state are unchanged.

## Replacement upgrade and promotion

Use this route for same-release reconstruction or a supported native upgrade on a separate deployment. Source and target share `VALUES` and logical identity, not claims or runtime intent. Supply the verified artifact, independent empty state/staging claims, retained identity, append-only repository access and a verified authorized point.

Agree the interruption and data-loss boundary. Restrict target **HTTP and SSH** to acceptance operators with no alternate route. Do not admit ordinary writes or trigger production effects during validation. The target does not discover, contact or retire its predecessor. The operator owns [source exclusion and production activation](https://github.com/bartlapp/bartl-app/blob/main/docs/application-contract.md#service-authority-and-promotion), including a returning source; target Ready does not prove exclusion. See the [package and operator responsibilities](https://github.com/bartlapp/bartl-app/blob/main/docs/application-contract.md#responsibility-boundaries).

Select the target artifact before interrupting a reachable source. Resolve latest stable once for an upgrade. For same-release reconstruction, add `--version` with the recorded chart version to `helm pull` below and confirm the native version is the intended one. Check source-data compatibility in the selected release record and stop if either interface check fails. For a lost source work from retained configuration, not its API. Reuse a matching package entry; a new artifact needs a separate key. If the target is already recorded, [resume it](#resume-an-interrupted-recovery) rather than repeating acquisition:

```bash
export TARGET_PACKAGE=forgejo-replacement
mkdir -p "$WORK_DIR/packages"
TARGET_STAGE=$(mktemp -d "$WORK_DIR/packages/.forgejo.XXXXXX")
helm pull oci://ghcr.io/bartlapp/bartl-forgejo --untar --untardir "$TARGET_STAGE"
TARGET_VERSION=$(helm show chart "$TARGET_STAGE/bartl-forgejo" | yq -er '.appVersion')
export TARGET_VERSION
export TARGET_PACKAGE_VERSION
TARGET_PACKAGE_VERSION=$(helm show chart "$TARGET_STAGE/bartl-forgejo" | yq -er '.version')
yq -e '.spec.versions[] | select(.name == "v1alpha2" and .served == true) |
  .schema.openAPIV3Schema.properties.spec.properties.running.type == "boolean"' \
  "$TARGET_STAGE/bartl-forgejo/crds/forgejoapplications.yaml" >/dev/null
jq -e '.definitions.service.properties |
  type == "object" and (has("tls") | not)' \
  "$TARGET_STAGE/bartl-forgejo/interface.schema.json" >/dev/null
MATCHING_PACKAGE=$(yq -o=json '.packages // {}' "$VALUES" |
  jq -r --arg version "$TARGET_PACKAGE_VERSION" '[to_entries[] |
    select(.value.chart == "oci://ghcr.io/bartlapp/bartl-forgejo" and .value.version == $version) | .key][0] // empty')
if [ -n "$MATCHING_PACKAGE" ]; then TARGET_PACKAGE="$MATCHING_PACKAGE"; fi
```

### Capture final writes before source stop

For a reachable source, load its [retained context](#load-retained-context) and [prepare the chart-backed operation](#prepare-a-chart-backed-operation). Withdraw external HTTP/API and **direct SSH** using enforced routing or firewall controls. Drain clients, exclude concurrent operators/scheduled captures, and keep both routes closed through capture and any retry. Save the original settings before disabling ingress and the schedule. For a lost or already excluded source, skip to [use a retained point](#use-a-retained-point-without-source-access).

```bash
export SOURCE_DEPLOYMENT="$DEPLOYMENT"
export SOURCE_DIR="$INSTALL_DIR"
export SOURCE_HOST="$FORGEJO_HOST"
if [ ! -e "$SOURCE_DIR/backup-schedule-before-operation" ]; then
  (set -o noclobber; yq -r '.services[strenv(INSTANCE)].backup.schedule // ""' "$VALUES" \
    > "$SOURCE_DIR/backup-schedule-before-operation")
fi
if [ ! -e "$SOURCE_DIR/ingress-before-operation.json" ]; then
  (set -o noclobber
    yq -o=json '.operations.deployments[strenv(DEPLOYMENT)] // {}' "$VALUES" |
      jq '{ingressEnabled} | with_entries(select(.value != null))' \
        > "$SOURCE_DIR/ingress-before-operation.json")
fi
BACKUP_SCHEDULE=$(cat "$SOURCE_DIR/backup-schedule-before-operation")
export BACKUP_SCHEDULE
yq -i '.operations.deployments[strenv(DEPLOYMENT)].ingressEnabled = false |
  .services[strenv(INSTANCE)].backup.schedule = ""' "$VALUES"
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
```

Let admitted work finish. If publication is pending or failed, [finish it](#capture-and-retry-publication) with the original claims/version and intake closed; it does not include later writes. Then request a fresh capture and durable stop in **one** patch:

```bash
REQUEST="final-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 8)"
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo --type=merge \
  -p "$(jq -nc --arg request "$REQUEST" \
    '{metadata:{annotations:{"forgejo.bartl.sh/backup-request":$request}},spec:{running:false}}')"
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo \
  --for="jsonpath={.status.backup.request}=$REQUEST" --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo \
  --for=jsonpath='{.status.backup.success}'=true --timeout=30m -o json > "$INSTALL_DIR/backup-result.json"
jq -e --arg request "$REQUEST" '.status.backup |
  .request == $request and .success == true and (.snapshot | test("^[a-f0-9]{64}$"))' "$INSTALL_DIR/backup-result.json"
```

Require successful publication, inclusion of final writes and any required secondary protection. The atomic request prevents writers restarting between capture and stop. If publication fails, postpone replacement and [retry](#capture-and-retry-publication) with `running: false` and the original claims/version. Then verify drainage:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json > "$SOURCE_DIR/source-pvc.json"
```

Prevent source restart and direct volume writes. Require the managed HTTP ingress gone and no endpoints behind the remaining SSH Service. Keep both external restrictions in force. For replacement, retain the stopped release, CR, claims and Secrets through activation, and [select the recovery point](#select-the-recovery-point). For removal without replacement, [continue removal](#collect-cleanup-inputs-and-finalize).

#### Use a retained point without source access

For a lost or already excluded source, skip its API. Set `SOURCE_DEPLOYMENT`, `SOURCE_DIR` and `SOURCE_HOST` from independently retained configuration and declarations. Save the original schedule to `"$SOURCE_DIR/backup-schedule-before-operation"` with the save-if-absent block above, before target preparation clears it. Keep the file across retries and shell changes. Use an authorized verified point within the accepted data-loss boundary. Isolated reconstruction does not require the source to respond or prove stop; production activation still requires independent exclusion.

#### Select the recovery point

Read the full snapshot ID from the bound final capture receipt or the retained selection for a lost source. Use `backup-result.json` only if it is the authorized receipt, not a stale local copy:

```bash
set -euo pipefail
SOURCE_INSTANCE=$(SOURCE_DEPLOYMENT="$SOURCE_DEPLOYMENT" yq -er '.deployments[strenv(SOURCE_DEPLOYMENT)].instance' "$VALUES")
if [ -f "$SOURCE_DIR/backup-result.json" ]; then
  jq -e --arg instance "$SOURCE_INSTANCE" --arg installation "$(yq -er '.installation' "$VALUES")" '
    .kind == "ForgejoApplication" and .spec.identity == {instance:$instance,installation:$installation} and
    .status.backup.success == true' "$SOURCE_DIR/backup-result.json" >/dev/null
  EXPECTED_SNAPSHOT=$(jq -er '.status.backup.snapshot | select(test("^[a-f0-9]{64}$"))' "$SOURCE_DIR/backup-result.json")
else
  EXPECTED_SNAPSHOT=$(SOURCE_INSTANCE="$SOURCE_INSTANCE" yq -er '.operations.recovery.points[strenv(SOURCE_INSTANCE)].selected.snapshot' "$VALUES")
fi
```

For a secondary, use its verified destination snapshot ID and its own repository bindings, not the primary ID. Target preparation retains this selection at `operations.recovery.points.<instance>.selected` as an input bound to the target. Keep the receipts until the binding and point are independently available. Neither the point nor source unreachability proves retirement or acceptance.

### Prepare the replacement

Choose an unused target deployment, a supplied cluster and a fresh namespace. Use `TARGET_VERSION` and the package key resolved above; do not overwrite the source package selection.

```bash
{
export DEPLOYMENT="${TARGET_DEPLOYMENT:-forgejo-replacement}"
export TARGET_CLUSTER=cluster-2
export TARGET_NAMESPACE=forgejo-green
export SOURCE_DEPLOYMENT SOURCE_DIR SOURCE_HOST
INSTANCE=$(yq -er '.deployments[strenv(SOURCE_DEPLOYMENT)].instance' "$VALUES")
export INSTANCE
yq -e '.packages[strenv(TARGET_PACKAGE)] == null or
  (.packages[strenv(TARGET_PACKAGE)].version == strenv(TARGET_PACKAGE_VERSION) and
   .packages[strenv(TARGET_PACKAGE)].chart == "oci://ghcr.io/bartlapp/bartl-forgejo")' "$VALUES" >/dev/null
: "${EXPECTED_SNAPSHOT:?Select the verified snapshot in the configured repository}"
EXPECTED_SNAPSHOT="$EXPECTED_SNAPSHOT" yq -i '.operations.recovery.points[strenv(INSTANCE)].selected = {
  "deployment": strenv(DEPLOYMENT), "snapshot": strenv(EXPECTED_SNAPSHOT)
} | .deployments[strenv(DEPLOYMENT)] = {
  "instance": strenv(INSTANCE), "cluster": strenv(TARGET_CLUSTER),
  "namespace": strenv(TARGET_NAMESPACE), "release": "forgejo", "package": strenv(TARGET_PACKAGE)
} | .packages[strenv(TARGET_PACKAGE)] = (.packages[strenv(TARGET_PACKAGE)] // {
  "version": strenv(TARGET_PACKAGE_VERSION), "chart": "oci://ghcr.io/bartlapp/bartl-forgejo"
}) | .operations.deployments[strenv(DEPLOYMENT)] = {
  "ingressEnabled": true, "version": strenv(TARGET_VERSION), "hostname": strenv(SOURCE_HOST)
} | .services[strenv(INSTANCE)].backup.schedule = ""' "$VALUES"
TARGET_DIR="$WORK_DIR/clusters/$TARGET_CLUSTER/applications/$INSTANCE/deployments/$DEPLOYMENT"
mkdir -p "$TARGET_DIR" "$WORK_DIR/packages/$TARGET_PACKAGE"
(
  set -o noclobber
  printf 'source_env ../../../../.envrc\nload_deployment "%s"\n' "$DEPLOYMENT" > "$TARGET_DIR/.envrc"
)
if [ ! -d "$WORK_DIR/packages/$TARGET_PACKAGE/$TARGET_PACKAGE_VERSION" ]; then
  mv "$TARGET_STAGE/bartl-forgejo" "$WORK_DIR/packages/$TARGET_PACKAGE/$TARGET_PACKAGE_VERSION"
fi
rm -r "$TARGET_STAGE"
direnv allow "$TARGET_DIR"
cd "$TARGET_DIR"
}
```

Wait for the next prompt. Keep `SOURCE_DIR` and its saved schedule available until activation. Adjust the example claim capacities before creation. For source loss, the source-input directory must hold independently retained files, not depend on mounting the source cluster:

```bash
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
kubectl --context "$KUBE_CONTEXT" get nodes,storageclass
kubectl --context "$KUBE_CONTEXT" create namespace "$NS"
for role in state staging; do
  CLAIM=$(ROLE="$role" yq -er '.storage.claims[strenv(INSTANCE)][strenv(ROLE)].claimName' "$CONNECTIONS")
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create -f - <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: $CLAIM
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 20Gi
EOF
done
mkdir -p "$INSTALL_DIR/protected"
if ! yq -e '.credentials.passStore != null' "$VALUES" >/dev/null; then
  cp -R "$SOURCE_DIR/protected/identity" "$INSTALL_DIR/protected/identity"
fi
if [ -d "$SOURCE_DIR/protected/client-ca" ]; then
  cp -R "$SOURCE_DIR/protected/client-ca" "$INSTALL_DIR/protected/client-ca"
fi
if ! yq -e '.credentials.passStore != null' "$VALUES" >/dev/null &&
   [ -f "$SOURCE_DIR/protected/oidc-client-secret" ]; then
  cp "$SOURCE_DIR/protected/oidc-client-secret" "$INSTALL_DIR/protected/oidc-client-secret"
fi
REPOSITORY_INPUTS="$SOURCE_DIR/repository"
mkdir "$INSTALL_DIR/repository"
for key in password username restPassword; do
  cp "$REPOSITORY_INPUTS/$key" "$INSTALL_DIR/repository/$key"
done
if [ -f "$REPOSITORY_INPUTS/ca.crt" ]; then
  cp "$REPOSITORY_INPUTS/ca.crt" "$INSTALL_DIR/repository/ca.crt"
fi
```

With `pass`, [recover the retained working inputs](#recover-working-inputs-on-a-replacement) in this target shell before creating Secrets. Later OIDC rotation reads the retargeted binding. Without `pass`, verify independent custody of the copied originals. The target uses the captured native authentication records and the same provider/client; do not generate identity or mount source state.

For secondary recovery or a repository change, select the surviving repository URL and put its own append-only credential and encryption key under target `repository/`. Preserve the composed binding where used; do not add a competing direct override. Missing required files stop preparation. Refresh declarations and create the repository Secrets only after the selection and inputs are correct:

```bash
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
BACKUP_SECRETS=$(yq -er '.credentials.bindings[strenv(INSTANCE)] |
  [.backupReader.secretName, .backupWriter.secretName] | unique | .[]' "$CONNECTIONS")
while IFS= read -r BACKUP_SECRET; do
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$BACKUP_SECRET" \
    --from-file="$INSTALL_DIR/repository/"
done <<< "$BACKUP_SECRETS"
```

[Render configuration](#render-configuration) in this shell using the retained identity and selected OIDC input. [Prepare the target TLS Secret](#prepare-the-tls-secret), keeping the selected certificate provider and trust, including isolated staging trust where applicable. Use the target declarations, not the source Secret. Do not run initial DNS creation for retained hostnames; change their addresses below.

Before installing, enforce restricted target HTTP/SSH and, for the reachable-source route, keep its durable stop and external restrictions. A lost source does not block isolated reconstruction. On a shared cluster/node, allocate nonconflicting SSH LoadBalancer or NodePort assignments without deleting the retained source. Point the authorized hostnames to the intended ingress and SSH destinations and confirm authoritative/public answers:

```bash
kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik -o wide
INGRESS_IPV4=$(kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik \
  -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
printf 'HTTPS: %s; SSH: %s:%s\n' "$FORGEJO_HOST" "$SSH_HOST" "$SSH_PORT"
dig "$FORGEJO_HOST" A +trace
dig @1.1.1.1 +short "$FORGEJO_HOST" A
dig @8.8.8.8 +short "$FORGEJO_HOST" A
```

For hosting.de with an independently retained source assignment, set `DNS_HOST="$FORGEJO_HOST"`, `DNS_IPV4="$INGRESS_IPV4"` and `DNS_SOURCE_IPV4` to the retained source address. Follow [Change a service address](https://github.com/bartlapp/base-k3s/blob/main/README.md#change-a-service-address), preserving record IDs and TTLs. Repeat for a distinct `SSH_HOST` with its actual source and target SSH addresses. Return after verifying publication and client routing.

Authoritative/public answers and a Ready Certificate do not prove that the target cluster or acceptance clients, including the browser, have converged. Establish convergence with their operators or allow the previous TTL to expire before useful-login acceptance. Do not evade this check by changing resolvers or clearing caches.

### Reconstruct and accept

In the target context [create the application once](#create-the-application-once), choosing `INITIAL_RUNNING=true` to reconstruct now or `false` to defer native work. Then [install the release](#install-the-release). For a stopped target, defer acceptance until an authorized [start](#start) and the running-install checks without reinstalling. When Ready, retain the native results:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json > "$INSTALL_DIR/recovery-result.json"
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,service
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json > "$INSTALL_DIR/target-pvc.json"
# Retain the native preparation receipt before later operations replace status.operation.
set -euo pipefail
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods -o json |
  jq -e --arg job "$(jq -er '.status.operation.jobUID' "$INSTALL_DIR/recovery-result.json")" '
    [.items[] | select(any(.metadata.ownerReferences[]?; .uid == $job)) |
      .status.containerStatuses[]? | select(.name == "forgejo" and .state.terminated.exitCode == 0) |
      .state.terminated.message | fromjson | select(.command == "prepare" and .success == true)] |
    if length == 1 then .[0] else error("Expected one bound native preparation receipt") end' \
  > "$INSTALL_DIR/recovery-receipt.json"
```

Inspect native preparation logs, repository, snapshot and result. Require the authorized point, intended version and independent PVC UIDs/backing volumes. Existing and restored data use the same native preparation and migration path; reconstruction restores the captured version, flushes native queues and performs the supported forward migration. An empty initialization is not recovery; lookup or integrity failure must stop it.

Before test writes verify that native effects cannot cause unapproved production work. Through restricted real HTTP/SSH, verify ordinary access is denied and check the recovered repositories/content, grants, SSH host identity and agreed useful behavior. If OIDC is selected, repeat the [fresh browser login check](#check-useful-browser-login-and-private-git-work). Push permitted test work, verify its contents, then [capture and publish](#capture-and-retry-publication) in this target shell. Require the subsequent point to include the new work.

Keep the original `recovery-result.json`, `target-pvc.json` and `recovery-receipt.json` for the comparison below; `RECOVERY_APPLICATION`, `RECOVERY_PVCS` and `RECOVERY_RECEIPT` can name retained originals. The preparation Pod need not still exist. Never manufacture a missing receipt from current status. Keep the successful subsequent `backup-result.json` from the current application.

Read the current application and claims separately, including after a supported retained-state reinstall:

```bash
set -euo pipefail
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json > "$INSTALL_DIR/accepted-application.json"
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json > "$INSTALL_DIR/accepted-pvc.json"
```

Compare the selected snapshot and native preparation receipt, then compare logical identity and storage. Claim names and PVC UIDs must match. Originally bound claims must keep their PV; only initially Pending staging may bind its first PV, without changing PVC UID. Both current claims must be Bound. A retained-state reinstall may change the application UID, not storage. The subsequent backup must belong to that current UID:

```bash
# Compare native reconstruction, storage and subsequent backup.
set -euo pipefail
RECOVERY_APPLICATION=${RECOVERY_APPLICATION:-"$INSTALL_DIR/recovery-result.json"}
RECOVERY_PVCS=${RECOVERY_PVCS:-"$INSTALL_DIR/target-pvc.json"}
RECOVERY_RECEIPT=${RECOVERY_RECEIPT:-"$INSTALL_DIR/recovery-receipt.json"}
EXPECTED_SNAPSHOT=$(INSTANCE="$INSTANCE" yq -er '.operations.recovery.points[strenv(INSTANCE)].selected.snapshot' "$VALUES")
test "$(INSTANCE="$INSTANCE" yq -er '.operations.recovery.points[strenv(INSTANCE)].selected.deployment' "$VALUES")" = "$DEPLOYMENT"
test "$(DEPLOYMENT="$DEPLOYMENT" yq -er '.deployments[strenv(DEPLOYMENT)].instance' "$VALUES")" = "$INSTANCE"
INSTALLATION=$(yq -er '.installation' "$VALUES")
jq -e --arg instance "$INSTANCE" --arg installation "$INSTALLATION" '
  .kind == "ForgejoApplication" and .spec.identity == {instance:$instance,installation:$installation}' \
  "$RECOVERY_APPLICATION" >/dev/null
jq -e --arg instance "$INSTANCE" --arg installation "$INSTALLATION" --arg snapshot "$EXPECTED_SNAPSHOT" \
  --arg operation "$(jq -er '.status.operation.id' "$RECOVERY_APPLICATION")" '
  .instance == $instance and .installation == $installation and .command == "prepare" and
  .operation == $operation and .success == true and .snapshot == $snapshot' \
  "$RECOVERY_RECEIPT" >/dev/null
jq -en --slurpfile original "$RECOVERY_APPLICATION" \
  --slurpfile current "$INSTALL_DIR/accepted-application.json" \
  --slurpfile before "$RECOVERY_PVCS" --slurpfile after "$INSTALL_DIR/accepted-pvc.json" '
  $original[0] as $old | $current[0] as $new |
  def claims: [.spec.claim,.spec.stagingClaim] | sort;
  def bindings($names): [.items[] | select(.metadata.name as $name | $names | index($name)) |
    {claim:.metadata.name,uid:.metadata.uid,volume:.spec.volumeName,phase:.status.phase}] | sort_by(.claim);
  ($old | claims) as $names |
  ($before[0] | bindings($names)) as $oldVolumes |
  ($after[0] | bindings($names)) as $newVolumes |
  $new.apiVersion == $old.apiVersion and $new.kind == $old.kind and
  $new.metadata.name == $old.metadata.name and $new.metadata.namespace == $old.metadata.namespace and
  $new.spec.identity == $old.spec.identity and ($new | claims) == $names and
  ($oldVolumes | length) == ($names | length) and ($newVolumes | length) == ($names | length) and
  all($oldVolumes[]; . as $prior |
    [$newVolumes[] | select(.claim == $prior.claim)] as $matches |
    ($matches | length) == 1 and
    ($matches[0] | .uid == $prior.uid and (.uid | type == "string" and length > 0) and
      .phase == "Bound" and (.volume | type == "string" and length > 0) and
      (if ($prior.volume | type == "string" and length > 0) then .volume == $prior.volume
       else $prior.claim == $old.spec.stagingClaim and $prior.phase == "Pending" and
         ($prior.volume == null or $prior.volume == "")
       end)))' >/dev/null
jq -e --arg instance "$INSTANCE" --arg installation "$INSTALLATION" '
  .spec.identity == {instance:$instance,installation:$installation} and .status.backup.success == true' \
  "$INSTALL_DIR/backup-result.json" >/dev/null
test "$(jq -er '.metadata.uid' "$INSTALL_DIR/backup-result.json")" = \
  "$(jq -er '.metadata.uid' "$INSTALL_DIR/accepted-application.json")"
```

Keep the selected point, canonical deployment/package/cluster bindings and protected-input references independently available. The selected point stays the reconstruction input, not the target's subsequent point. Native receipts are comparison inputs, not an installation ledger of PVC identities, elapsed time or acceptance.

Keep HTTP and SSH restricted after acceptance. In a composed installation, pause until cross-service acceptance is complete and the coordinator authorizes activation.

### Activate the replacement

After acceptance and any required coordination, independently confirm source exclusion and authority to activate production. In a new shell, [load the retained target context](#load-retained-context), [prepare the recorded chart](#prepare-a-chart-backed-operation) and select the same `SOURCE_DIR` for the saved schedule. Do not restore the temporarily empty value. Restore the approved schedule and require current-generation Ready before lifting only the authorized HTTP and SSH restrictions:

```bash
BACKUP_SCHEDULE=$(cat "$SOURCE_DIR/backup-schedule-before-operation")
export BACKUP_SCHEDULE
yq -i '.services[strenv(INSTANCE)].backup.schedule = strenv(BACKUP_SCHEDULE)' "$VALUES"
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Ready" and .status == "True" and .observedGeneration == $g)'
```

Lift only the approved restrictions. Verify ordinary HTTP/SSH access and the restored schedule, then remove `"$SOURCE_DIR/backup-schedule-before-operation"`. Keep the predecessor stopped and retained until disposition is authorized. If the target accepted writes, establish authoritative state before any predecessor resumption. Failed or ambiguous mutation stays stopped: retain diagnostics and reconstruct on another independent empty target, not by deleting markers.

An earlier isolated rehearsal may use a candidate hostname and restricted real HTTP/SSH, but may not cause production effects or publish competing history. It omits later source writes. After final capture, reconstruct a fresh target rather than silently promoting the rehearsal.

### Resume an interrupted recovery

Load the already recorded target's [retained context](#load-retained-context). Read its selected point and inspect live state without requiring the source or old receipts:

```bash
set -euo pipefail
EXPECTED_SNAPSHOT=$(INSTANCE="$INSTANCE" yq -er '.operations.recovery.points[strenv(INSTANCE)].selected.snapshot' "$VALUES")
test "$(INSTANCE="$INSTANCE" yq -er '.operations.recovery.points[strenv(INSTANCE)].selected.deployment' "$VALUES")" = "$DEPLOYMENT"
helm status "$RELEASE" --kube-context "$KUBE_CONTEXT" -n "$NS" -o json
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,services,ingresses -o wide
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json |
  jq '.items[] | {name:.metadata.name,uid:.metadata.uid,volume:.spec.volumeName,phase:.status.phase}'
```

Use the recorded deployment, cluster, package, claims and Secrets to locate the native resources. Establish the reconstruction point, native operation outcome, storage ownership, source exclusion and actual allowed/denied HTTP/SSH. Compare an available bound preparation receipt to the retained selection; it is not configuration. Stop if native history cannot establish what was reconstructed or who has authority. Neither DNS nor an invented receipt settles it.

If ordinary access is already active, verify useful HTTP/SSH and the schedule. Do not replay reconstruction or activation after a lost acknowledgement. If access is still restricted, finish native and useful-behavior checks and confirm source exclusion before activation. Keep the source retired if either deployment may have accepted production work; ambiguous authority blocks mutation.

### Abandon before activation

Use this route only before production work or effects on the target. [Stop](#stop) it, confirm current-generation `Stopped` and no serving/native-worker Pods, and keep both target routes restricted. Publication to the production repository counts as an effect: after an acceptance backup there, reconcile authoritative history before considering source resumption. Never publish competing history or simply restart a predecessor after target effects.

Enter the original `SOURCE_DIR`. Confirm intact source state, no unresolved mutation and no target intake. At the next prompt restore inputs, then schedule and ingress while the source stays stopped:

```bash
cd "$SOURCE_DIR"
```

With `pass`, run only the [retargeting block](#recover-working-inputs-on-a-replacement) first, now in the source context; it preserves encrypted entries, owners and consumers. [Prepare the source chart](#prepare-a-chart-backed-operation), then use the recovery validator and required-set retrieval blocks. Require matching files before rotation or resumption. Without `pass`, keep the independently retained source inputs. Do not generate or reset credentials. Restore the saved schedule and ingress:

```bash
BACKUP_SCHEDULE=$(cat "$INSTALL_DIR/backup-schedule-before-operation")
SOURCE_INGRESS=$(cat "$INSTALL_DIR/ingress-before-operation.json")
export BACKUP_SCHEDULE SOURCE_INGRESS
yq -i '.services[strenv(INSTANCE)].backup.schedule = strenv(BACKUP_SCHEDULE) |
  .operations.deployments[strenv(DEPLOYMENT)] =
    ((.operations.deployments[strenv(DEPLOYMENT)] | del(.ingressEnabled)) * env(SOURCE_INGRESS))' "$VALUES"
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json |
  jq -e '.spec.running == false'
```

[Start](#start) the source and verify useful HTTP/SSH before restoring production DNS/routes and reopening access. Remove the saved schedule and ingress files only after success.

### Retire the source after activation

After successful target activation and authorization for retention/data disposition, select the stopped source and [remove its release](#remove-the-release). Verify its HTTP route and SSH Service are gone. Retain claims and supplied Secrets until separately authorized.

## Change the selected endpoint

Load [retained context](#load-retained-context) for the running deployment and [prepare the chart](#prepare-a-chart-backed-operation). Require an approved endpoint change and completed publication; restrict access during the change. Choose the new hostname and an unused TLS Secret, preserving native identity. Prepare authorized DNS and provider callbacks. Update a separately selected `ssh.hostname` if intended. To return to hostname derivation, delete the override rather than recording its derived value.

```bash
export NEW_HOST=forgejo.acme.fke.systems
export NEW_TLS_SECRET=forgejo-next-tls
yq -i '.operations.deployments[strenv(DEPLOYMENT)].hostname = strenv(NEW_HOST) |
  .services[strenv(INSTANCE)].ingress.tlsSecret = strenv(NEW_TLS_SECRET)' "$VALUES"
helm template "$RELEASE" "$CHART" -n "$NS" -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" \
  --set-string renderMode=connections --show-only templates/connections.yaml > "$INSTALL_DIR/forgejo-connections.yaml"
CONNECTIONS="$INSTALL_DIR/forgejo-connections.yaml"
FORGEJO_URL=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.url' "$CONNECTIONS")
FORGEJO_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
SSH_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.hostname' "$CONNECTIONS")
SSH_PORT=$(yq -er '.services[strenv(INSTANCE)].endpoints.ssh.port' "$CONNECTIONS")
```

Using the refreshed declarations, [publish DNS for the new hostname](#publish-https-dns), [prepare its TLS Secret](#prepare-the-tls-secret) and verify the intended [SSH route](#route-git-ssh). Retain the previous Secret until acceptance. [Render configuration](#render-configuration) in this shell with the same provider/client and client secret, then apply:

```bash
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Ready" and .status == "True" and .observedGeneration == $g)'
```

Verify real HTTPS/SSH, LFS without client-side URL rewriting and the approved OIDC callbacks at the advertised endpoint. Reopen access only after those checks pass.

## Removal and retained-state reinstall

### Remove the release

Load [retained context](#load-retained-context) and confirm authorized removal. Close and drain external HTTP and SSH. If final writes must survive, [capture and stop atomically](#capture-final-writes-before-source-stop); an already prepared stopped source does not need starting. Finish pending or failed publication with the controller, CR, original claims and native version intact. Failed publication postpones uninstall, not stop. Removal itself needs no chart preparation.

#### Collect cleanup inputs and finalize

**Permanent retirement only:** capture the installed placement's cleanup inputs before deleting the application, even if its local declaration is missing. Read only the SSH hostname from the native configuration Secret; do not print `app.ini` or render settings that may already describe a replacement. For retained-state reinstall, skip this capture and permanent DNS/TLS cleanup.

```bash
REMOVAL_APPLICATION=$(kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json)
FORGEJO_HOST=$(printf '%s' "$REMOVAL_APPLICATION" | jq -er '.spec.ingress.host | strings | select(length > 0)')
TLS_SECRET=$(printf '%s' "$REMOVAL_APPLICATION" | jq -er '.spec.ingress.tlsSecret | strings | select(length > 0)')
REMOVAL_CONFIGURATION=$(printf '%s' "$REMOVAL_APPLICATION" | jq -er '.spec.configurationSecret | strings | select(length > 0)')
SSH_HOST=$(kubectl --context "$KUBE_CONTEXT" -n "$NS" get secret "$REMOVAL_CONFIGURATION" -o json |
  jq -er '.data["app.ini"] | @base64d | capture("(?m)^SSH_DOMAIN[ \\t]*=[ \\t]*(?<host>[^\\r\\n]+)").host | select(length > 0)')
export TLS_HOST="$FORGEJO_HOST"
export DNS_HOST="$FORGEJO_HOST"
export KUBE_CONTEXT NS TLS_SECRET
```

Keep these inputs through cleanup. If the source is absent or unavailable, use independently retained, verified HTTP/SSH/TLS bindings for [provider cleanup](#clean-up-exclusive-dns-and-certificates) and skip live uninstall. Stop on uncertain identity or ownership. Do not restart the source or infer its bindings from current DNS or replacement settings.

Persist stop and verify the current generation has drained:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":false}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
```

With completed publication, no executing writers/native Jobs and removal authorized, delete the CR while its controller can still finalize it, then uninstall:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" delete forgejoapplication/forgejo --wait=true --timeout=20m
helm uninstall "$RELEASE" --kube-context "$KUBE_CONTEXT" -n "$NS" --wait --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc,secrets,ingress,service
```

Never uninstall first, bypass finalizers or upgrade Helm between CR deletion and uninstall. Claims, supplied Secrets and shared CRD remain. Confirm the HTTP route and SSH Service are gone. Destruction of the namespace or PVCs requires separate data-disposition authorization.

### Clean up exclusive DNS and certificates

For permanent retirement only, use the installed-placement inputs captured above or independently retained verified bindings. Missing inputs block namespace/cluster disposal. Keep names and certificates used by a replacement or retained-state reinstall.

Follow Base's [application certificate removal](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#remove-application-certificate), keeping issuer/controller/webhook/keys available through challenge cleanup. Then [remove unused DNS assignments](https://github.com/bartlapp/base-k3s/blob/main/README.md#remove-unused-service-dns-assignments) for `DNS_HOST`; for a distinct `SSH_HOST`, repeat with `export DNS_HOST="$SSH_HOST"`. Inspect the authorized assignment itself, not the replacement's address. Remove only exclusively owned unused DNS type/value pairs and verify provider and authoritative/public absence.

Keep protected-input records and encrypted entries needed by retained history or a replacement. Before separately authorized deletion of a service or deployment record, check protected-input owners and consumers. Preserve referenced owners or remove only obsolete references. Run the shared [installation validator](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#check-changes-to-installationyaml); dangling references block completion.

### Reinstall retained state

Reinstall only after successful finalization, with no competing predecessor or failed marker. [Load retained context](#load-retained-context) and [prepare the chart](#prepare-a-chart-backed-operation); do not inspect the deliberately removed application. Reuse the same claims, identity, configuration and supplied Secrets. If configuration was lost, restore retained identity, client CA and OIDC inputs as selected, then [render it](#render-configuration). Do not regenerate keys or bootstrap credentials.

[Create the application once](#create-the-application-once), selecting `INITIAL_RUNNING=true` to serve now or `false` to remain stopped. [Install the release](#install-the-release) and verify its live intent. If stopped, defer service checks until explicit [start](#start), then run the running-install checks without reinstalling.

Verify retained identity, content and useful behavior with new work. If backup is configured, [capture that work](#capture-and-retry-publication). Reinstall cannot repair a failed transition or rescue pending publication.

## Handover and reference

Hand over the [independently usable inputs](#retain-independently-usable-inputs), effective configuration and volume inventory, repository history and maintenance boundaries, routing metadata, identity dependencies and monitoring/retention responsibilities. The successor prepares authorized [workstation SSH access and trust](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-manual.md#native-installation-ssh). Before handover, have them retrieve inputs without displaying secrets and, where backup is configured, restore a point with its append-only access and encryption key, verify useful HTTP/SSH, create new work and verify a subsequent usable point.

The chart's [interface schema](chart/interface.schema.json) and [defaults](chart/defaults.yaml) define static choices. `--set-string deployment="$DEPLOYMENT"` validates release, namespace and package version and applies that deployment's static settings; `--set-string instance="$INSTANCE"` works with standalone values without a deployment record. The chart rejects running/replica settings. Omitted static fields derive or default, maps merge and lists replace. Unknown selected-service fields fail; unrelated entries are ignored.

Connections expose HTTPS/SSH, OIDC/backup requests, credential bindings and claim names. Configuration supplies `app.ini` and optional `.configuration.<instance>.oidc.registration` (`name`, `clientId`, `discoveryUrl`); protected identity and the supplied client secret stay external. Refresh resolved bindings after provider changes.

[Maintainer procedures](AGENTS.md#build-and-publication-identity) own build/publication and additional qualification instructions. [Release records](https://github.com/bartlapp/bartl-forgejo/releases) own exact artifact evidence and consequential qualification limits; composed-run evidence belongs to the [integration record](https://github.com/bartlapp/bartl-app/blob/main/records/reference-installation/README.md#qualification).

Authored code is Apache-2.0. Forgejo is GPL-3.0-or-later; upstream notices/licenses and corresponding source are retained separately in the combined image. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
