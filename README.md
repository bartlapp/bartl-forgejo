# Bartlized Forgejo

Native Forgejo with SQLite/filesystem state, HTTPS/SSH access, stopped capture and Restic publication. One application controller coordinates native work; the administrator selects target, release and promotion.

New deployment: follow the recipe below. Existing deployment: [resume access](#resume-an-existing-deployment), then choose an operation. Use workstation Bash, keep tracing off and stop at a failed command. Creation is not a replay or repair program.

- [Install](#supported-profile-and-release) and [resume](#resume-an-existing-deployment)
- [Capture](#capture-and-retry-publication) and [stop/start](#stop-and-start)
- [Replace or upgrade](#replacement-upgrade-and-promotion), [change endpoints](#change-the-selected-endpoint) and [remove/reinstall](#removal-and-retained-state-reinstall)

## Supported profile and release

This procedure supports Linux amd64, Kubernetes 1.30+, one SQLite process and the selected package's native Forgejo default. Its release record owns artifact identities, qualification results, supported native data transitions and version-specific limits. The maintained package supports native 16.0.7-to-17.0.1 replacement; this is a supported data transition, not a requirement to install an older native release first. Existing and restored data enter the same native preparation and migration path; ordinary restart serves retained state without backup access. Failed/ambiguous mutation stays stopped; retry uses another independent empty target. An unconfirmed graceful service shutdown blocks capture, not the existing native restart of committed state. Actions, mail, mirrors, federation and external webhooks are disabled. This planned-interruption profile does not implement provider-loss fencing.

Supply the [operator tools](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-workstation.md#check-the-workstation), an existing version-1 installation record with complete cluster/resource references and retained access, enforced NetworkPolicy, Traefik and state/staging/reconstruction capacity. [Base](https://github.com/bartlapp/base-k3s/blob/main/README.md) supplies a single-node profile; an equivalent cluster suffices. Compatible external OIDC/Restic services work without another Bartl package or company tooling.

Use direnv-hooked Bash with the installation's existing `WORK_DIR`, `VALUES`, `CLUSTER_ID` and `KUBE_CONTEXT`. Enter its selected cluster directory; do not select another cluster for this service. Equivalent external clusters use [supplied cluster access](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#use-supplied-cluster-access), without Hetzner machine fields.

```bash
cd "$WORK_DIR/clusters/$CLUSTER_ID"
```

At the next prompt, resolve the latest stable chart once. Retain that resolved version for the deployment; resumption does not select latest again. Package and native Forgejo versions remain separate:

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

These procedures require `forgejo.bartl.sh/v1alpha2` with CR-owned `spec.running` and a Secret-only chart interface without `definitions.service.properties.tls`. If stable acquisition fails either interface check, stop before configuring a deployment and consult the resolved version's [release record](https://github.com/bartlapp/bartl-forgejo/releases). Older selected releases use their matching prior procedure. Continuing here requires a compatible stable artifact, not a prerelease substitution. There is no adoption of old application resources; use a separate target cluster if its shared CRD cannot safely coexist with the target API.

The registry supplies immutable charts and images; local caches are disposable. Retain configuration, native identity, repository history/keys and routing metadata independently of the covered failure domain. Client SSH trust follows the [prepared workstation SSH configuration and policy](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-workstation.md#native-installation-ssh). Agree interruption, final-write boundary, source retirement, protection/retention, monitoring and capacity before relying on the installation.

## Configure a new deployment

Choose unused deployment and service keys and a fresh namespace. Reuse a package key only when its recorded chart and version match the acquired artifact; otherwise choose an unused package key. These assignments preserve unrelated installation entries. Use the replacement sequence for another deployment of the same logical instance.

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

Wait for the next prompt: the direnv deployment context file (`.envrc`) loads the recorded deployment and chart path. After the creation block above has initialized the service entry, set optional hostname, claim, SSH/TLS and backup schedule/time-zone choices; do not precreate an entry before that block. Select identity and repository inputs at [Optional external dependencies](#optional-external-dependencies), after this initial rendering. Use the selected chart's native default and a hostname derived from `dns.root`; native-version overrides belong only to a deliberate supported transition:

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

The chart applies only this deployment's static ingressEnabled, native version and hostname overrides. Runtime intent belongs solely to `ForgejoApplication.spec.running`; service values, top-level values and deployment overrides cannot set running or replicas. SQLite uses one process when running, with no independent replica control. Selecting another target never imports source runtime intent; standalone charts without a selected `deployment` value still accept `--set-string instance="$INSTANCE"`.

Create two independent operator-owned claims, writable by UID/GID and fsGroup 1000, supporting SQLite locks, atomic rename and fsync. Adjust the example capacities once before creation:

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

State contains SQLite, Git/LFS, attachments, packages, releases, queues, indexes and logs. Staging holds a complete independent capture and integrity metadata plus failed-publication headroom. WaitForFirstConsumer claims may remain Pending until scheduling. Never share a claim between active writers; the package does not delete claims or supplied Secrets.

## DNS, TLS and SSH exposure

Inspect the selected ingress address and create/update only the authorized hostname record. Correct conflicting AAAA records, then require authoritative/public answers before endpoint acceptance:

```bash
kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik -o wide
INGRESS_IPV4=$(kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik \
  -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
printf 'HTTPS: %s; SSH: %s:%s\n' "$FORGEJO_HOST" "$SSH_HOST" "$SSH_PORT"
dig "$FORGEJO_HOST" A +trace
dig @1.1.1.1 +short "$FORGEJO_HOST" A
dig @8.8.8.8 +short "$FORGEJO_HOST" A
```

For hosting.de, set `DNS_HOST="$FORGEJO_HOST"` and `DNS_IPV4="$INGRESS_IPV4"` (or use the independently supplied ingress address). Complete Base's [initial service-DNS procedure](https://github.com/bartlapp/base-k3s/blob/main/README.md#prepare-service-dns), including publication verification, using the authorized zone and separate operator credential. Return here for TLS. Other selected providers retain their native interface and the same ownership boundaries.

The chart consumes an existing namespace-local Kubernetes TLS Secret; it creates no Issuer or Certificate. Prepare it before installation, including when ingress is disabled for an independent target:

```bash
TLS_HOST=$(yq -er '.services[strenv(INSTANCE)].endpoints.https.hostname' "$CONNECTIONS")
TLS_SECRET=$(yq -er '.credentials.bindings[strenv(INSTANCE)].tls.secretName' "$CONNECTIONS")
```

For automated issuance, follow Base's [once-per-cluster DNS-01 preparation](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#prepare-dns-01-issuance), then [prepare an application certificate](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#prepare-an-application-certificate) in this workstation shell with `KUBE_CONTEXT`, `NS`, `TLS_HOST` and `TLS_SECRET` set above. Continue here after the Certificate is Ready and its Secret exists. Staging ACME needs explicitly isolated client trust.

Alternatively, create the same Secret from an independently supplied certificate/key; this path does not require cert-manager:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret tls "$TLS_SECRET" \
  --cert="$INSTALL_DIR/tls/fullchain.pem" --key="$INSTALL_DIR/tls/key.pem"
```

Keep certificate issuance and renewal with the selected provider. Traefik adopts updates to this Secret without a chart change.

HTTP ingress does not expose SSH. The default forgejo-ssh Service is LoadBalancer port 2222; the environment must supply the load balancer and firewall reachability. K3s ServiceLB needs that node port free. Point the declared SSH hostname to that address. NodePort requires an explicit ssh.nodePort and firewall/DNS routing; ClusterIP requires a separately supplied TCP route. Native configuration advertises the selected external port. Verify actual SSH connectivity and retained host identity after installation, not only a Service object.

If `SSH_HOST` differs from `FORGEJO_HOST`, repeat the same initial DNS procedure with `DNS_HOST="$SSH_HOST"` and `DNS_IPV4` set to the actual SSH route's IPv4; do not assume it equals the HTTP ingress. A shared hostname needs no second DNS record.

## Retain application inputs

With the installation's selected `pass` store, declare the complete input set before preparing credentials: `secret-key`, `internal-token`, `lfs-jwt-secret`, `bootstrap-password`, and `oidc-client-secret` only when OIDC is selected. For each key, set `INPUT_KEY` explicitly and run this selection block:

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

Follow [Retain a protected input](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retain-a-protected-input), skipping its interactive selection block. Validate all bindings before use. For genuinely new application keys/passwords, follow [Generate a genuinely new secret](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#generate-a-genuinely-new-secret) with the selected format. Existing entries are retrieved, never regenerated; existing supplied files use [Import an existing protected file](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#import-an-existing-protected-file). Provider-issued OIDC secrets use [Retain a supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retain-a-supplied-secret), not generation.

After encrypted readback succeeds, use [Retrieve protected inputs](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retrieve-protected-inputs), preserving this required set and selecting each name as `INPUT` for its source/destination and retrieval blocks:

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

Retrieval verifies matching existing working files and refuses mismatches. Bootstrap username/email are chosen nonsecret values, not generated credentials. Standalone operation without `pass` uses the same working files from independently decryptable custody; the native generation blocks below apply only to that path and genuinely new identities. Retain and verify custody before creating runtime Secrets.

## Optional external dependencies

Choose at most one identity source and one backup source: the direct blocks below or their [composed provider branches](#optional-composition-with-keycloak-and-restic). Skip unselected dependencies; do not apply a direct issuer/repository and a composed binding together.

For external OIDC, choose the provider-supplied issuer and render its client/callback requirements:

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

Register a confidential authorization-code client with the declared callbacks/origins, S256 PKCE and no implicit/password grant. The provider administrator owns that client, its secret, users and MFA. Select `INPUT_KEY=oidc-client-secret` at [Retain application inputs](#retain-application-inputs) before importing the provider's actual secret; use the shared supplied-secret checkpoint for a native response or import an already supplied file. Retrieve the verified value without a newline at `"$INSTALL_DIR/protected/oidc-client-secret"`. Standalone operators retain the same supplied bytes independently. On empty native state, omitting OIDC keeps local-only access and adds no identity-provider dependency. Omitting it later does not delete or disable preserved native sources or account links. For composed Keycloak use the dedicated section below instead. The package registers Forgejo's native authentication source during startup from the [rendered configuration](#render-configuration); provider administration credentials are never a runtime dependency.

### External backup

For backup, supply a dedicated initialized HTTPS Restic repository and independently retained scoped inputs. An external service is sufficient. For an existing Bartlized Restic deployment use [Compose with an existing Restic](#compose-with-an-existing-restic) instead of this direct URL block.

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

For Bartlized Restic, keep this consumer terminal at this checkpoint. In a separate terminal [resume the selected Restic deployment](https://github.com/bartlapp/bartl-restic/blob/main/README.md#resume-an-existing-deployment), then follow [Connect an application](https://github.com/bartlapp/bartl-restic/blob/main/README.md#connect-an-application) in the README matching its recorded package version. Select this consumer's `DEPLOYMENT` as `CONSUMER_DEPLOYMENT` and the selected repository as `REPOSITORY`. Return here after its scoped handoff; do not generate replacement credentials or run `restic init`. Compatible external credentials can be supplied directly.

Put the supplied `password` (independent repository encryption key), `username`, `restPassword` and optional `ca.crt` in `"$INSTALL_DIR/repository/"`. Use one repository-scoped append-only transport credential for both backup and recovery; for native rest-server with `--private-repos --append-only`, its username is exactly the repository name (`forgejo` above). Restore retained inputs for existing history; never regenerate existing-history keys. `backupReader`/`readerSecret` and `backupWriter`/`writerSecret` name operation bindings, not different permissions. Destructive maintenance uses separately authorized filesystem access at the backup service, not an HTTP administrator account.

Create the declared runtime Secret bindings when backup is selected. Defaults use one Secret; explicit distinct names remain supported and receive the same repository credential:

```bash
BACKUP_SECRETS=$(yq -er '.credentials.bindings[strenv(INSTANCE)] |
  [.backupReader.secretName, .backupWriter.secretName] | unique | .[]' "$CONNECTIONS")
while IFS= read -r BACKUP_SECRET; do
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$BACKUP_SECRET" \
    --from-file="$INSTALL_DIR/repository/"
done <<< "$BACKUP_SECRETS"
```

Omission means no backup; explicit backup.enabled: false disables it. Schedule is empty by default (manual-only), timeZone UTC. Set an agreed schedule under services.<instance>.backup.schedule. Lookup or integrity errors never mean absent history. Serving processes receive no repository access.

## Optional composition with Keycloak and Restic

First operate the selected providers through their own release READMEs. Do not create their deployments, credentials or storage here. Consume current declarations from the selected provider releases, not guessed endpoints or provider CRs.

### Compose with an existing Keycloak

For Keycloak instead of direct oidc.issuer, select its retained deployment and declaration file:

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

Keep this consumer shell open. In a separate direnv-hooked Bash terminal, run the printed `cd` command and wait for the next prompt to load the selected Keycloak deployment. Follow its [Prepare the recorded chart for Helm operations](https://github.com/bartlapp/bartl-keycloak/blob/main/README.md#prepare-the-recorded-chart-for-helm-operations) procedure in the matching version-bound README. This refreshes the declaration at `KC_CONNECTIONS` without reinstalling Keycloak. Return to this unchanged consumer shell only after preparation succeeds:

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

The provider binding must match `identityProvider`; refresh it when provider choices change. Supply a current authorized master-realm administrator at `$INSTALL_DIR/protected/keycloak-admin/{username,password}`, with usable `admin-cli` password grant, realm/client creation/read/secret access and no interactive required actions. Use independently retained current credentials, not obsolete bootstrap inputs. They are preparation-only, never a Forgejo runtime credential.

If the consumer's administrator files are not already supplied, retrieve the current credential from independent custody. For an unchanged initial administrator, its retained directory is `$KC_DIR/credentials/bootstrap`; after rotation or replacement, select the directory holding the authorized current administrator instead. Do not query or reset runtime Secrets to recover an obsolete bootstrap password:

```bash
export KC_ADMIN_INPUTS="${KC_ADMIN_INPUTS:-$KC_DIR/credentials/bootstrap}"
mkdir -p "$INSTALL_DIR/protected/keycloak-admin"
(
  set -o noclobber
  cat "$KC_ADMIN_INPUTS/username" > "$INSTALL_DIR/protected/keycloak-admin/username"
  cat "$KC_ADMIN_INPUTS/password" > "$INSTALL_DIR/protected/keycloak-admin/password"
)
```

If this provider's HTTPS endpoint needs a supplied private/staging root, select its complete trusted PEM bundle for native curl in this shell before the commands below:

```bash
export CURL_CA_BUNDLE=/absolute/path/to/supplied/operator-ca-bundle.pem
```

Otherwise keep curl's default trust. This does not configure Forgejo's runtime trust; supply that separately under [custom client CA trust](#custom-client-ca-trust). Never disable TLS verification. Inspect the realm and declared client:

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

For an absent authorized realm only, create it once; otherwise preserve the enabled realm/users:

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

If absent and authorized, create it. Otherwise inspect the existing callbacks/origins, enabled confidential standard flow, S256 PKCE and disabled implicit/direct grants/service accounts. Reconcile differences deliberately, never reset a restored client:

```bash
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl --config - --fail-with-body --silent --show-error --request POST "$ADMIN_URL/clients" \
    --header 'Content-Type: application/json' --data-binary "@$CLIENT_WORK/client.json"
```

#### Retrieve the existing client secret

Retrieve its existing secret with GET, not rotating POST. Before this block, store-backed operators select `INPUT_KEY=oidc-client-secret` at [Retain application inputs](#retain-application-inputs) and complete shared binding validation, but not generation or retrieval. The native value goes directly to encrypted custody without a plaintext response file:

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

With `pass`, now run [Retain a supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retain-a-supplied-secret) with this `INPUT_ID` and unexported `INPUT_VALUE`; it compares an existing entry and refuses mismatches without mutating the provider. Then retrieve `INPUT="$INPUT_ID"` through shared retrieval into the recorded working file. Without `pass`, compare or publish the supplied bytes directly:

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

Run only the applicable custody branch above. After successful retention/retrieval, remove the preparation-only response files:

```bash
rm -r "$CLIENT_WORK"
```

Configure users and MFA through native Keycloak administration. Provider registration does not automatically link native Forgejo accounts. Continue with the optional Restic composition if selected; otherwise proceed to [native identity and configuration](#prepare-native-identity-and-configuration).

### Compose with an existing Restic

Starting condition: no direct repository override and a dedicated admitted repository. Select the provider's retained deployment and derive its current declaration path from the retained placement. Supply scoped credentials at the shared handoff after this block:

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

Keep this consumer shell open. In a separate direnv-hooked Bash terminal, run the printed `cd` command and wait for the next prompt to load the selected Restic deployment. Follow its [Prepare chart-backed operations](https://github.com/bartlapp/bartl-restic/blob/main/README.md#prepare-chart-backed-operations) procedure in the matching version-bound README. This refreshes the declaration at `RESTIC_CONNECTIONS` without reinstalling Restic. Return to this unchanged consumer shell only after preparation succeeds:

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

Preserve keys and transport passwords. Refresh derived bindings after provider choices change; declarations neither create a repository nor prove protection. Follow [Supply repository credentials](#supply-repository-credentials) to deliver the scoped files and create the runtime Secrets, then continue with [native identity and configuration](#prepare-native-identity-and-configuration). Backup-only composition does not require Keycloak administration.

## Prepare native identity and configuration

For a fresh installation with `pass`, complete [Retain application inputs](#retain-application-inputs) for the three identity keys and bootstrap password, then retrieve their verified bytes. `LFS_JWT_SECRET` requires 32 random bytes encoded as unpadded base64url; a hexadecimal value makes Forgejo generate a replacement key. For recovery, retrieve the retained identity instead. Only standalone operation without `pass` generates the new identity directly into empty working files:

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

For fresh bootstrap, choose the local recovery administrator. With `pass`, the password must already have been encrypted, verified and retrieved above; skip the standalone password-generation block:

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

After custody verification, both paths create the same runtime binding:

```bash
BOOTSTRAP_SECRET=$(yq -er '.credentials.bindings[strenv(INSTANCE)].bootstrap.secretName' "$CONNECTIONS")
kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret generic "$BOOTSTRAP_SECRET" --from-file="$INSTALL_DIR/protected/bootstrap/"
```

### Recover working inputs on a replacement

After selecting the replacement deployment, retarget this instance's retained application-input destinations before retrieval. This moves disposable working copies, not secret ownership: preserve encrypted entries and additional consumers. Do not retarget inputs still needed at an independently active destination. Standalone operators instead supply the same retained files under the target `protected/` directory.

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

Run the shared [installation validator](https://github.com/bartlapp/bartl-app#validate-an-installation-record), then [Retrieve protected inputs](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retrieve-protected-inputs) with this operation's required set, selecting each name as `INPUT` for its source/destination and retrieval blocks:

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

Missing required bindings block store-backed recovery. Matching target files are verified; mismatches stop recovery rather than being overwritten. Bootstrap credentials remain retained at their original binding, not delivered to restored state. Changing bootstrap files never changes an existing native administrator password; retain an authorized current credential after a native account-password change. Identity keys are preserved unchanged across supported recovery/replacement, not routinely rotated.

### Custom client CA trust

Leave this unset for ordinary production trust. For a private CA or an explicitly isolated staging-ACME test, supply a PEM bundle containing the intended public roots and additional CA certificates. This is outbound Forgejo client trust, not an ingress certificate, an OIDC identity or a backup member. Retain the supplied bundle and selection independently under `protected/client-ca/`; replacement and reinstall recreate the same configuration Secret from those files. Do not put staging roots into normal production inputs.

Select the supplied bundle once, before [Render configuration](#render-configuration) creates the configuration Secret:

```bash
export CLIENT_CA_BUNDLE="${CLIENT_CA_BUNDLE:-/absolute/path/to/supplied/ca-bundle.pem}"
mkdir -p "$INSTALL_DIR/protected/client-ca"
cp "$CLIENT_CA_BUNDLE" "$INSTALL_DIR/protected/client-ca/ca-bundle.pem"
printf '%s' /configuration/ca-bundle.pem > "$INSTALL_DIR/protected/client-ca/SSL_CERT_FILE"
```

The optional `SSL_CERT_FILE` selects outbound Forgejo trust for web, preparation and authentication-source operations. Empty, unreadable or malformed supplied bundles are refused before state mutation. Without it, native default trust applies. Browser, workstation, Git and Restic trust remain separate; never bypass certificate or hostname verification.

After changing or removing the supplied trust, repeat [Render configuration](#render-configuration), then [Restart](#restart) a running application so its native clients reload trust. A stopped application uses the change on its next explicit start. Remove both retained client-CA files to return to default trust. Verify a fresh OIDC login through discovery, token exchange and userinfo; startup or auth-source registration alone is insufficient.

### Render configuration

Starting condition: the selected chart and current declarations are available, together with the deployment's retained native identity, any client-CA inputs and, when OIDC is selected, its retained supplied client secret. For an existing deployment, [prepare the chart-backed operation](#prepare-a-chart-backed-operation) first. Use this same recipe for installation, replacement and configuration changes. It does not generate identity, bootstrap credentials or provider secrets:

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

Rendering starts from the chart template, not an old app.ini. It supplies native paths, URLs/ports and disabled-effect settings. Optional `.configuration.<instance>.oidc.registration` is a JSON string containing `name`, `clientId` and `discoveryUrl`; it becomes `oidc.json`, alongside the raw supplied `oidc-client-secret`, in the existing configuration Secret. Without an OIDC selection neither file is included. Retain configuration/identity independently before installation. Backup captures native state, the owned OIDC source receipt and identity/version/integrity metadata; target configuration, TLS and repository credentials remain separate recovery inputs.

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

Keep independently decryptable custody of the required instance inputs, static installation record, exact artifacts, cluster access and authorized DNS/routing access outside the covered failure and administrative domain. Use the installation's authorized encrypted store or offline medium; no company tooling or `pass` is required. Record how a successor retrieves these files to the exact paths above without relying on this workstation, cluster or Keycloak. Before handover, have that successor retrieve inputs without displaying values, restore a retained point with its append-only credential and encryption key, and verify useful HTTP/SSH behavior plus new work and a subsequent usable point. Chart caches, temporary Keycloak token/client work directories, bootstrap-only inputs and generated configuration are not substitutes for retained keys/history.

For installation-wide custody, keep repository encryption keys and append-only transport access distinct from the backup service's filesystem maintenance authority. Only copy the instance inputs needed by a replacement; do not copy preparation administrator or first-initialization credentials into every target.

## Install and observe

### Create the application once

After claims and Secrets are ready, install the CRD and create the full native application before installing the release. This initializes runtime intent once and supplies Helm ownership metadata. Never apply this creation manifest to an existing resource; ordinary operation patches the live CR instead. Do not adopt an older API or management resource.

Select the new target's runtime intent here: leave `INITIAL_RUNNING=true` for immediate startup, or choose `false` to install stopped without preparation or serving workloads. This choice is explicit for each new CR, including replacement and reinstall; never inherit a source's stopped intent or an earlier shell value.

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

The controller is installed next. Helm renders static fields, never `running`. These Helm 4 procedures explicitly use client-side updates: the precreated CR keeps independent runtime intent, and later static changes do not conflict with its original field manager. Explicitly selected intent belongs to the new target, not inherited source state. If creation succeeded but installation failed, inspect that CR and release before continuing; do not replay `create`.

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

For a stopped installation require current-generation Stopped and no preparation or serving Pods/Jobs; the controller remains available. Stop here: skip HTTP/SSH, OIDC and useful-service acceptance until an explicit [Start](#start). After starting, repeat the running acceptance commands above without rerunning `helm install`, then continue with the checks below.

Require current-generation Ready and the intended native version, trusted HTTPS and actual SSH reachability. Verify the installation's agreed useful behavior through its real endpoints: authenticated clone/push and the LFS, collaboration, artifact and permission features actually used. Check retained SSH host identity. LFS returns absolute object URLs, so use the real configured hostname, not client-side URL rewriting. The broad synthetic feature matrix belongs to package qualification; a successful Helm invocation alone is not acceptance.

The bounded HTTPS check also waits for ingress to observe the prepared Secret. Every attempt verifies trust and hostname. A persistent failure stops acceptance.

### Verify package-owned OIDC startup

When OIDC is selected, startup reads the configuration and inspects retained native auth state before opening web access. It creates an absent source through Forgejo's native procedure only when no previous owned source receipt exists. Without a receipt, an existing or restored source is reused only if it is active OAuth2 with provider `openidConnect` and exactly matches the selected source name, client ID, discovery URL, supplied secret and default scopes (`openid`, `profile`, `email`). A mismatch is refused. A matching source is not modified; the package retains its source-ID/configuration receipt. Capture and restore preserve that receipt, the native source, account links and policy fields; unchanged input does not update the source.

A missing client secret, conflicting or duplicate source, missing previously owned source, or changed source name/issuer/client blocks serving. Correct the retained inputs or resolve the conflict through native administration, [render configuration](#render-configuration) when inputs changed, then [Restart](#restart). Do not clear lifecycle markers; uncertain native mutation remains unavailable until its state is established.

Keep tested local-administrator access for provider outages. A returned discovery connection, TLS or HTTP error can leave local login and Git ready while OIDC is unavailable. A stalled discovery request can block native startup, so restart availability is not bounded during arbitrary identity-provider/network hangs.

After provider recovery, retry fresh login; no application restart is required. An outage preventing new source registration or secret update leaves serving unavailable until that native operation succeeds. An incorrect client secret can pass registration and Ready but fail login; correct it through [secret rotation](#rotate-the-oidc-client-secret), not source recreation. Automatic account linking is disabled; matching unverified email is not identity. Complete the fresh-login check below after installation, restore or rotation.

### Check useful browser login and private Git work

With OIDC configured, open `FORGEJO_URL` in a fresh browser session with the selected validating trust. Select the configured provider, complete its login and required MFA, and check that the resulting Forgejo account is the intended ordinary non-administrator. Log out and repeat login; Ready alone does not test the supplied client secret. Keep local recovery-administrator credentials separately available.

In that account, add the operator's supplied SSH public key under **Settings → SSH / GPG Keys**. Create a private repository without initialization, then select its displayed owner and repository name below. Use the authorized SSH identity through your normal agent and prepared SSH configuration. Match the selected SSH hostname and port with the intended endpoint before first contact; `git ls-remote` uses the [prepared workstation's SSH trust policy](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-workstation.md#native-installation-ssh). Establish trust before the strict batch checks. Do not accept a changed key merely because DNS now points elsewhere or bypass verification. Forgejo's server-owned private SSH identity remains application state preserved by backup and recovery. These commands require Git's operator name/email already configured. The strict commands retain native SSH configuration and agent access; if you use an explicit Git SSH command for configuration or identity selection, preserve those options when applying the strict checks:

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

Read the commit and file in the authenticated browser, create an issue and confirm that a separate anonymous browser session cannot read the private repository. Keep the selected repository and established SSH trust for post-restart checks. After [Start](#start) or [Restart](#restart), repeat fresh provider login, read the same private repository and issue, and fetch through the same strict SSH path:

```bash
GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes' git -C "$GIT_WORK/readback" fetch origin
git -C "$GIT_WORK/readback" show origin/main:README.txt
```

This is the small useful-service check, not a repeat of the release's full feature/failure matrix.

### Authenticate for a Keycloak secret read

Use this read-only handoff for a later secret rotation, not the realm/client creation blocks. In the retained consumer context, select the recorded Keycloak deployment. Supply the authorized current administrator files at `$INSTALL_DIR/protected/keycloak-admin/{username,password}` as in [Provision the native Keycloak client](#provision-the-native-keycloak-client), with the same validating curl trust. The retained provider declaration must be current; refresh a missing/outdated declaration through the provider's [recorded-chart preparation](https://github.com/bartlapp/bartl-keycloak/blob/main/README.md#prepare-the-recorded-chart-for-helm-operations), not provider reinstallation.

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

Run only the GET extraction block at [Retrieve the existing client secret](#retrieve-the-existing-client-secret). It returns the actual secret in unexported `INPUT_VALUE` and unsets `TOKEN`. Return to rotation for encrypted retention, replacement of the disposable working file and cleanup; do not run the realm/client creation blocks.

### Rotate the OIDC client secret

Starting condition: the same source name, issuer and client ID remain selected, publication is complete and no capture/native work is executing. Coordinate rotation through the provider's native administration procedure and agree the login interruption if it cannot overlap secrets. Retain the new supplied raw secret without a newline; this operation changes neither the provider/client identity nor account linking. Changing source name, issuer or client ID is an identity migration, not a supported secret rotation.

In the [retained deployment context](#load-retained-context), store-backed operators select `INPUT_KEY=oidc-client-secret` with [Retain application inputs](#retain-application-inputs), stopping after the selection block. Select a new explicit encrypted entry; preserve the former entry for coordinated rollback:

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

Run shared binding validation. Supply the actual new provider value in unexported `INPUT_VALUE`: for composed Keycloak follow [Authenticate for a Keycloak secret read](#authenticate-for-a-keycloak-secret-read) and its GET-only extraction handoff; for another provider, unset `INPUT_VALUE` before assigning its native secret-read result. Then run [Retain a supplied secret](https://github.com/bartlapp/bartl-app/blob/main/docs/installation-access.md#retain-a-supplied-secret). Retain the old working file until encrypted readback succeeds. Then remove only that disposable OIDC working file and retrieve `INPUT="$INPUT_ID"` to the recorded destination; this also works after replacement because recovery retargeted the binding. Remove `CLIENT_WORK` after successful retrieval when the Keycloak handoff created it. Standalone operators supply and independently retain the actual new provider secret at the same working path.

Preserve the new input in the installation's independently usable protected custody. [Prepare the chart-backed operation](#prepare-a-chart-backed-operation), then run [Render configuration](#render-configuration) in this same shell. Apply the secret to a running deployment without starting an intentionally stopped one:

```bash
RUNNING=$(kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json |
  jq -er '.spec.running | tostring')
if [ "$RUNNING" = true ]; then
  kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo
  kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo --timeout=10m
  kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
fi
```

Startup updates only the retained source's secret, preserving policy and account links. Managed-field drift is refused. After interrupted rotation, startup accepts only the unchanged prior configuration or the exact intended outcome on the same source ID and binding; other outcomes remain unavailable. A stopped instance uses the new input on its next explicit [Start](#start). Once running, complete the [fresh-login check](#check-useful-browser-login-and-private-git-work). If update fails, correct provider/inputs and retry normal startup without clearing markers or creating another source.

## Resume an existing deployment

### Load retained context

In direnv-hooked Bash, enter the actual retained deployment directory; a replacement uses its nested `deployments/<deployment>` directory.

```bash
cd "${WORK_DIR_ROOT:-$HOME/bartl}/acme/acme-installation/clusters/cluster-1/applications/forgejo"
```

At the next prompt, the deployment context file has loaded this deployment's recorded cluster access, namespace, release and installation paths:

```bash
set -euo pipefail
umask 077
```

Context alone is sufficient for status, stop/start, capture/publication retry and native restart. These operations neither download a chart nor render declarations or recreate credentials.

### Inspect an installed deployment

For status inspection of an application expected to exist:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
```

### Prepare a chart-backed operation

Starting condition: retained context loaded. Use this preparation only before a Helm operation or configuration/connection rendering. Reacquire the recorded chart when absent and refresh declarations; restore protected inputs only when the selected operation needs them. No running application is required:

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

When configuration work needs missing application working files, use the required-set and shared retrieval blocks under [Recover working inputs on a replacement](#recover-working-inputs-on-a-replacement), without retargeting the existing deployment. Read current encrypted entries from their retained bindings; do not generate identity, reset bootstrap credentials or fetch runtime Secrets.

## Capture and retry publication

Load [retained context](#load-retained-context) only; no chart preparation is needed. Start from a deployment with backup configured. Complete pending publication with its original state/staging claims and native version before changing those inputs or uninstalling. A new capture may use running or already-prepared stopped state; it never initializes empty stopped state merely to make a backup. The controller owns drainage, stopped copy, permitted resumption and publication. For final writes before replacement or removal use [atomic capture-and-stop](#capture-final-writes-before-source-stop).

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

The receipt is the object that satisfied the success wait, not a later read of mutable backup status. Keep the request-ID check so a different capture cannot be mistaken for this request.

Require this request's success and full snapshot identity. When only publication fails, BackupFailed retains complete staging separately from application health. Correct publication inputs and issue another unique request using the same annotation and waits above, including while `spec.running` is false. Retry publishes retained capture without reopening writers; its original boundary does not advance. Request a subsequent fresh capture for later writes. Never delete staging or change state/staging/version while publication is pending. Capture failure is not a usable point and does not itself establish source damage; explicit start remains available for a proven-intact source once execution has ended. Uncertain state or incomplete mutation still refuses start.

For a failed read-only capture, inspect its bound result before deciding whether to resume the source:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json |
  jq -e '.status.operation |
    .kind == "capture" and .phase == "Failed" and .sourceIntact == true'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
```

Require no executing serving/native-worker Pods before an explicit [Start](#start). `sourceIntact` is established by the worker only after graceful shutdown, intact native state and matching version; it is not permission to resume uncertain mutation. Keep failed diagnostics and do not clear markers. Starting does not turn the failed capture into a usable point.

After correcting the capture failure, submit another unique request through the ordinary capture interface above, including while stopped. No chart preparation, claim replacement, source reconstruction or marker removal is required for an owned incomplete capture. Under source and staging locks, the worker independently verifies the stopped source and reclaims only its own uncommitted partial capture using the existing ownership manifest.

Unknown or foreign partial staging remains refused; retain its diagnostics and resolve ownership rather than deleting markers. A complete protected capture is never reclaimed by this path: publication retry reuses that capture on its original claim and does not advance its boundary. Neither retry nor a stale result overrides stopped runtime intent.

Monitor absent/stale/failed scheduled backups, staging capacity and required secondary protection. The CronJob submits this same request interface. Native locking remains enabled; never blindly unlock. Damaged latest history fails visibly rather than selecting an older point or initializing.

## Apply static configuration

Starting condition: publication complete and no native work executing. Edit intended retained static configuration, then [prepare the chart-backed operation](#prepare-a-chart-backed-operation). Apply scheduling changes without altering native version, hostname or routing intent. Helm must preserve live runtime choice, including deliberate stop:

Client-side updates patch changes and removals between release manifests; they do not repair unchanged out-of-band edits or provide concurrent-writer conflict protection. Restore supported direct edits explicitly before applying conflicting configuration.

```bash
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
```

Native version and endpoint changes retain their dedicated procedures below. Applying configuration does not repair failed state or finish pending publication.

To check that a deliberate stop survives a real static change, first complete [Stop](#stop). Select an intended controller CPU request different from its current effective value; the example changes the default `20m` request to `25m`. Confirm capacity and adjust this choice if the deployment already selects another value, then run the preparation and upgrade above:

```bash
yq -i '.services[strenv(INSTANCE)].controller.resources.requests.cpu = "25m"' "$VALUES"
```

After the upgrade, run the Stop condition/result and Pod inspection commands again without issuing another stop patch. Require `.spec.running == false`, current-generation Stopped and no serving/native-worker Pods. Restart only the controller through [Restart the controller](#restart-the-controller), require the same stopped result, then use the ordinary [Start](#start). Do not change the native version or endpoint to exercise static configuration.

## Stop and start

### Stop

Load [retained context](#load-retained-context) only; no chart preparation is needed. Ordinary stop is allowed during pending/failed publication. Export needed diagnostics and persist native intent; do not scale generated Deployments:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":false}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,deployments
```

Require confirmed drainage. Serving can continue through API/controller observation loss; a stop request or unreachable source is not retirement.

### Start

After an initially stopped installation, an intact stop, or a failed read-only capture with the [established intact-source result](#capture-and-retry-publication) and no executing workers, load [retained context](#load-retained-context) only and explicitly start the same deployment:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":true}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Ready" and .status == "True" and .observedGeneration == $g)'
```

Verify useful HTTP/SSH behavior without backup access. Failed initialization, reconstruction or migration remains failed across runtime intent; never clear markers to restart uncertain state.

### Restart

Load [retained context](#load-retained-context) only. For an ordinary restart of a deployment with running intent and no executing capture or failed initialization, reconstruction or migration, use the commands below. They also retry a corrected OIDC startup refusal; that refusal does not require clearing lifecycle markers:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo --timeout=10m
```

Verify the installation's useful HTTP/SSH behavior. Retained-state restart does not require repository access or OIDC re-registration.

### Restart the controller

Load [retained context](#load-retained-context) only. The controller is independently restartable; no chart acquisition or application restart is needed:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout restart deployment/forgejo-controller
kubectl --context "$KUBE_CONTEXT" -n "$NS" rollout status deployment/forgejo-controller --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o yaml
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs,deployments
```

An intentionally stopped application must remain stopped with no serving/native-worker Pods. Reuse the [Stop](#stop) condition/result checks without reissuing its patch; a new stop request would hide an unintended restart. A running application retains running intent and native state. Do not restart its serving component merely to restart lifecycle management.

## Replacement upgrade and promotion

Use this sequence for same-release reconstruction or a native transition supported by the selected replacement package. Supply the verified package, independent empty state/staging claims, retained native identity, usable append-only repository access, and an authorized verified recovery point. Source and target share VALUES and logical instance but have separate deployment intent and storage.

Arrange the interruption/data-loss boundary first. The environment must restrict target **HTTP and SSH** to acceptance operators without alternate-route bypass. No production effects or ordinary writes are allowed during validation. Apply the contract's [responsibility boundaries](https://github.com/bartlapp/bartl-app/blob/main/docs/application-contract.md#responsibility-boundaries) and [operator-owned service activation](https://github.com/bartlapp/bartl-app/blob/main/docs/application-contract.md#service-authority-and-promotion), including source-loss recovery and returning-source handling. The target reconstructs without discovering, contacting or retiring the source; source exclusion is not established by target Ready.

Before interrupting a reachable source, resolve latest stable once for the new target and check its supported source-data versions. For a lost source, use independently retained configuration without calling its API. Reuse a matching package entry; select an unused key only for a different artifact. This does not change the source selection. Once the target is recorded, resume that target rather than repeating acquisition:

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

Load the reachable source's retained context and [prepare the chart-backed operation](#prepare-a-chart-backed-operation) for this deliberate scheduling/routing change. Withdraw external HTTP/API and **direct SSH** through enforced routing/firewall controls, drain clients and prevent concurrent operators/scheduled captures. Keep both protocols closed through capture and publication retry. Disable ingress and capture scheduling, preserving its prior schedule:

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

Let admitted work finish. If publication is pending/failed, complete it through [Capture and retry publication](#capture-and-retry-publication) with original claims/version while intake stays closed. That publishes retained capture, not later writes. Only after pending publication completes, request fresh final capture and durable stop in **one** merge patch:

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

Require successful publication of the fresh final capture, inclusion of final writes and required secondary protection. The atomic request prevents writer restart between capture and stop. Failure postpones replacement; retry publication through the ordinary interface while keeping running false and original claims/version. Then verify drainage:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json > "$SOURCE_DIR/source-pvc.json"
```

Prevent source restart and direct volume writes. Keep its release, CR, claims and Secrets stopped and retained through target acceptance and activation. The stopped controller removes its managed HTTP ingress; the static SSH Service remains but must have no serving endpoints. Keep enforced external restrictions on both protocols. Finalization belongs after activation, so an abandoned switch can explicitly resume an intact source.

For a lost source or one already excluded from production, skip source API calls and select `SOURCE_DEPLOYMENT`, `SOURCE_DIR` and `SOURCE_HOST` from independently retained configuration/declarations. Save the original schedule in `"$SOURCE_DIR/backup-schedule-before-operation"` using the save-if-absent block above before target preparation clears it. Preserve that file across retries/shell changes. Use the authorized verified recovery point within the accepted data-loss boundary; the operator must enforce source exclusion before production activation, not as a prerequisite for isolated target reconstruction.

Select the authorized full snapshot ID from the final source capture, or read the already selected point for a lost source without contacting it:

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

For secondary recovery, select its verified destination snapshot ID and repository bindings, not the primary snapshot ID. Target preparation below retains this selection at `operations.recovery.points.<instance>.selected`, bound to the target deployment as its reconstruction input. Keep receipts until that binding and the snapshot are independently retained. This is not a retirement or acceptance record. Keep source exclusion enforced independently; no backup or source unreachability proves it.

### Prepare the replacement

Choose an unused target deployment, an existing supplied cluster and a fresh namespace. Acquisition above has resolved `TARGET_VERSION` from the selected chart's native default. Retain a separate package key if adopting another chart; never overwrite the source package selection.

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

Wait for the next prompt. Keep the source-input directory and saved backup schedule available until activation succeeds. The selected deployment supplies the target's native-version and hostname intent:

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

With the selected `pass` store, now run [Recover working inputs on a replacement](#recover-working-inputs-on-a-replacement) in this target shell before any runtime Secret creation. It retrieves the original encrypted values directly to the target, without requiring source plaintext. Later OIDC rotation reads this retargeted binding. Standalone operators verify independent custody of the copied originals.

Restore the original native identity, not fresh keys or source-mounted state. For secondary recovery, select its surviving repository URL and supply that repository's own append-only transport credential and encryption key under target `repository/`; use its destination snapshot identity, not assumed primary IDs. Preserve any composed binding form instead of introducing a conflicting direct URL. Native auth records come from capture; retain the matching provider/client independently.

Missing required repository files stop preparation before creating an empty runtime Secret. When changing endpoints, supply that endpoint's independently retained append-only credential and encryption key before continuing.

Refresh declarations and native configuration after the selected repository/endpoint choices:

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

Run [Render configuration](#render-configuration) in this same target shell to create the existing configuration Secret, including optional OIDC registration and its retained secret. Do not construct a separate replacement Secret recipe.

Prepare the target TLS Secret through the certificate commands in [DNS, TLS and SSH exposure](#dns-tls-and-ssh-exposure) in this target shell before installing. Skip its initial DNS creation for retained production hostnames; their address change follows below. Retain the installation's certificate-provider and CA choices, including isolated staging trust where selected. Use the target declarations, not a copied source Secret.

Source durable stop and target HTTP/SSH acceptance restrictions must now be enforced. For slots sharing a cluster/node, supply nonconflicting SSH LoadBalancer/NodePort assignments before installing; do not delete the retained source to free a port. Point authorized hostnames to target ingress/SSH and confirm authoritative/public answers before endpoint acceptance:

```bash
kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik -o wide
INGRESS_IPV4=$(kubectl --context "$KUBE_CONTEXT" -n kube-system get service traefik \
  -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
printf 'HTTPS: %s; SSH: %s:%s\n' "$FORGEJO_HOST" "$SSH_HOST" "$SSH_PORT"
dig "$FORGEJO_HOST" A +trace
dig @1.1.1.1 +short "$FORGEJO_HOST" A
dig @8.8.8.8 +short "$FORGEJO_HOST" A
```

For hosting.de, set `DNS_HOST="$FORGEJO_HOST"` and `DNS_IPV4="$INGRESS_IPV4"`; supply `DNS_SOURCE_IPV4` from the independently retained source routing/infrastructure assignment, not a live DNS answer. Complete Base's [Change a service address](https://github.com/bartlapp/base-k3s/blob/main/README.md#change-a-service-address), including publication/client-route verification. For a distinct `SSH_HOST`, repeat with that hostname and its actual source/target SSH addresses. Preserve record IDs/TTLs, then return here. Other selected providers retain their native interface with these ownership boundaries.

For an existing hostname, retain its previous TTL when changing DNS. Target-cluster and acceptance-client resolvers, including a browser's own cache, may still select the source even when authoritative servers and public resolvers return the target. Have their operators establish convergence, or allow the previous TTL to expire before useful-login acceptance. Certificate readiness does not establish that every client has converged. Do not change resolvers or clear caches to evade this prerequisite.

### Reconstruct and accept

Run [Create the application once](#create-the-application-once) in the selected target context, explicitly choosing `INITIAL_RUNNING=true` to reconstruct now or `false` to defer all native work. Do not inspect or adopt predecessor runtime intent. Then run [Install the release](#install-the-release), which reads the target's live intent for Ready/Stopped acceptance. If installed stopped, stop this procedure before recovery/service acceptance; explicitly [Start](#start) when reconstruction is authorized, then complete the running TLS/HTTPS checks from Install the release without reinstalling Helm. Once Ready, retain the target results:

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

Inspect native preparation logs, selected repository/snapshot and operation result. Require the authorized final point, intended native version and independent PVC UIDs/backing volumes. Native preparation restores the captured version, flushes native queue state and performs the supported forward migration. An empty initialization is not recovery of expected history; lookup/integrity failure does not permit it.

Through restricted real HTTP/SSH, verify the selected point's expected repositories/content, grants, SSH host identity and the installation's agreed useful behavior. Check ordinary sources are denied and verify fresh OIDC login if selected. Push permitted test work, verify its contents, then run [Capture and retry publication](#capture-and-retry-publication) in this target shell. Require the new point to include that work.

The replacement is now accepted under restricted HTTP/SSH access with a successful subsequent backup. In a composed installation, pause here until cross-service acceptance is complete; keep target access restricted until the operator activates production under the service-authority boundary above.

Verify that configured native effects cannot cause unapproved production work. Keep the original reconstruction's `recovery-result.json`, `target-pvc.json` and native preparation receipt until the comparisons below finish; `RECOVERY_APPLICATION`, `RECOVERY_PVCS` and `RECOVERY_RECEIPT` may name those originals. The preparation Pod need not still exist. Never manufacture a missing receipt from current status. Keep the successful subsequent `backup-result.json` from the current application.

Inspect the current application and claims separately from the original reconstruction inputs, including after a supported retained-state reinstall:

```bash
set -euo pipefail
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json > "$INSTALL_DIR/accepted-application.json"
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc -o json > "$INSTALL_DIR/accepted-pvc.json"
```

Compare the original selected snapshot with the native preparation result, then compare the current application's logical identity, claim names and PVC UIDs. An originally bound claim must retain its backing PV name. Only the original staging claim may go from Pending with no bound PV to Bound on its first PV; its PVC UID must remain unchanged. Current claims must be Bound with nonempty PV names. A supported retained-state reinstall may change the application UID, not rebind storage or adopt different claims. The current backup must belong to that current UID.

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

Keep the selected point, canonical deployment/package/cluster bindings and protected-input references independently available. The selected point remains the source point, not the target's subsequent backup. Native output files are disposable comparison inputs; do not retain application/PVC identity ledgers, acceptance flags or elapsed-time measurements in the installation record.

### Activate the replacement

After standalone acceptance or the coordinator's activation decision, restore the approved capture schedule and remove environment restrictions to activate production HTTP and SSH:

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

Verify ordinary HTTP/SSH access and the restored schedule, then remove `"$SOURCE_DIR/backup-schedule-before-operation"`. In another shell, select the same source-input directory before activation; never restore the temporarily empty schedule as the original. Keep canonical target bindings and the selected recovery input in the installation record. Keep source stopped/retained until disposition is authorized. If target writes occurred, never automatically reactivate the predecessor; establish authoritative state and reconcile explicitly. Failed/ambiguous mutation remains stopped: retain diagnostics and reconstruct on another independent empty target, not by deleting markers.

An earlier isolated rehearsal may use a deployment-local candidate hostname and restricted real HTTP/SSH, but must not publish competing history or cause production effects. It does not include later source writes. After the final source capture, reconstruct a fresh target through this sequence; do not silently promote the earlier rehearsal.

### Resume an interrupted recovery

Select the existing target deployment's [retained context](#load-retained-context), not a new placement. Read its selected snapshot input without requiring source access or old receipts:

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

Use the canonical deployment, cluster, package, claim and Secret bindings and actual native API to establish current state. Confirm selected reconstruction point, native operation outcomes, storage ownership, source exclusion and actual allowed/denied HTTP/SSH behavior. Where a completed preparation receipt remains available, use it for the comparison above; it is not authoritative configuration. If native history cannot establish the selected reconstruction or current authority, stop and resolve it rather than inventing a missing receipt or trusting DNS.

If ordinary access is already active, verify useful HTTP/SSH access and the backup schedule without replaying reconstruction or activation. If it is restricted, resume activation only after the required native and useful-behavior checks and independent source exclusion. Never recreate the target or retire the source again merely because a local acknowledgement was lost. Keep the source retired if either deployment may have accepted production work; ambiguous authority blocks mutation.

### Abandon before activation

Only if the target accepted no production work or caused production effects, [Stop](#stop) it and confirm current-generation Stopped with no serving/native-worker Pods. Keep target HTTP/SSH restrictions enforced. Target publication into the production repository is an effect: after the subsequent acceptance backup, resolve authoritative recovery history before considering source resumption. Never publish competing history from an abandoned isolated target. If production effects occurred, determine authoritative state and reconcile; do not simply restart the predecessor.

Enter the retained source deployment directory (the original `SOURCE_DIR`) and wait for the next direnv prompt. Confirm source state intact, no mutation unresolved and target unable to accept work. Then restore its saved schedule and static ingress override while it remains stopped:

```bash
cd "$SOURCE_DIR"
```

At the next prompt, with the store-backed installation, first run only the retargeting block at [Recover working inputs on a replacement](#recover-working-inputs-on-a-replacement) now in the source context. It restores source destinations while preserving encrypted entries, owners and consumers. Then [prepare the source chart-backed operation](#prepare-a-chart-backed-operation), run the recovery section's validator and required-set retrieval blocks, and require source working files to match retained custody before rotation or resumption. Do not generate or reset credentials. Standalone operators preserve the source's independently retained existing inputs. Then restore the source schedule and ingress:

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

Explicitly [Start](#start) the source. Verify useful HTTP/SSH behavior before restoring production DNS/routes to the source and reopening access. Remove the saved schedule and ingress files only after this succeeds.

After successful target activation and authorized retention/data disposition, select the stopped source context and follow [Remove the release](#remove-the-release). Confirm its HTTP route and SSH Service are gone. Retain claims and supplied Secrets until separately authorized disposition.

## Change the selected endpoint

Starting condition: retained context loaded, [chart-backed operation prepared](#prepare-a-chart-backed-operation), approved endpoint change, current publication complete and access restricted during the change. Select the new hostname and an unused TLS Secret name; retain existing native identity. Prepare authorized DNS and provider callbacks. Update any separately overridden ssh.hostname deliberately. If removing a hostname override, delete that field to restore package derivation rather than recording the derived hostname as a permanent choice.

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

Prepare the new Secret through [DNS, TLS and SSH exposure](#dns-tls-and-ssh-exposure) using these refreshed declarations. Keep the previous Secret until the endpoint change is accepted. Run [Render configuration](#render-configuration) in this same shell, preserving the selected provider/client and retained client secret. Then apply the endpoint change:

```bash
helm upgrade "$RELEASE" "$CHART" --server-side=false --kube-context "$KUBE_CONTEXT" -n "$NS" --reset-values -f "$VALUES" \
  --set-string deployment="$DEPLOYMENT" --wait=legacy --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Ready" and .status == "True" and .observedGeneration == $g)'
```

Verify real HTTPS/SSH and LFS at the newly advertised endpoint and approved OIDC callbacks, then reopen access. Never use URL rewriting as LFS acceptance.

## Removal and retained-state reinstall

### Remove the release

Starting condition: retained context loaded and authorized removal. Close and drain external HTTP and SSH. If final writes must be preserved, complete [atomic final capture and stop](#capture-final-writes-before-source-stop) first; an already-prepared stopped source uses the same request without starting. If publication is pending/failed, retry retained capture while keeping controller, CR, original claims and native version; failed publication postpones planned uninstall, not ordinary stop. Do not change these inputs to escape pending work. Removal needs no chart preparation.

**Permanent retirement only:** capture the installed placement's cleanup inputs before deleting its application, even when no local `forgejo-connections.yaml` exists. Extract only the independently selected SSH hostname from the native configuration Secret without printing the protected app.ini. Do not render shared settings that may already describe a replacement. For retained-state reinstall, skip this capture and permanent certificate/DNS cleanup; retain names, certificate and Secret.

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

Keep these inputs through finalization and cleanup. For an already absent/unavailable source, use independently retained verified HTTP/SSH/TLS bindings and inspect exact provider assignments through Base's cleanup owners instead. Stop if identity or ownership is uncertain; do not restart the source, guess from current DNS or reconstruct bindings from replacement settings. Unavailable source access does not authorize the live uninstall below.

Persist stop, wait for the current generation and inspect drainage:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" patch forgejoapplication/forgejo \
  --type=merge -p '{"spec":{"running":false}}'
kubectl --context "$KUBE_CONTEXT" -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=30m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get forgejoapplication/forgejo -o json | \
  jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
    any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pods,jobs
```

With publication complete, no executing writers/native Jobs and removal authorized, finalize while the controller is alive:

```bash
kubectl --context "$KUBE_CONTEXT" -n "$NS" delete forgejoapplication/forgejo --wait=true --timeout=20m
helm uninstall "$RELEASE" --kube-context "$KUBE_CONTEXT" -n "$NS" --wait --timeout=5m
kubectl --context "$KUBE_CONTEXT" -n "$NS" get pvc,secrets,ingress,service
```

Never uninstall first, bypass finalizers or issue a Helm upgrade between CR deletion and uninstall. Claims, supplied Secrets and shared CRD remain. Namespace/PVC destruction requires separate data-disposition authorization; infrastructure and owned DNS cleanup remain separate.

For permanent retirement, use the installed-placement inputs captured before uninstall above, or independently retained verified bindings for an already absent source. Missing inputs block namespace/cluster disposal. Skip this cleanup for retained-state reinstall.

Follow Base's [application certificate removal](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#remove-application-certificate), keeping issuer/controller/webhook/keys available through challenge cleanup. Then follow [Remove unused service DNS assignments](https://github.com/bartlapp/base-k3s/blob/main/README.md#remove-unused-service-dns-assignments) for `DNS_HOST`; if `SSH_HOST` is distinct, repeat it with `export DNS_HOST="$SSH_HOST"`. Select each retired DNS type/value from the inspected authorized provider assignment, not a replacement's current address. Retain certificates and names used by a replacement or retained-state reinstall; remove only inspected exclusively owned DNS values and verify provider plus authoritative/public absence.

Keep the service's protected-input records and encrypted entries for retained history or a replacement. Before separately authorized deletion of a service/deployment record, inspect its protected-input owners and consumers: retain referenced owners or deliberately remove only obsolete inventory references as part of that retirement, preserving encrypted entries and references still needed elsewhere. Run the shared installation validator afterward; dangling owners/consumers block completion.

### Reinstall retained state

For authorized reinstall after successful finalization use the same identity, claims, configuration and supplied Secrets with no competing predecessor or failed marker. First [load retained context](#load-retained-context), then [prepare the chart-backed operation](#prepare-a-chart-backed-operation); do not inspect the deliberately removed application. If configuration was lost, restore retained identity/client-CA inputs and the selected OIDC client secret, then repeat [configuration rendering](#render-configuration), not fresh key/bootstrap generation. Run [Create the application once](#create-the-application-once), explicitly choosing `INITIAL_RUNNING=true` to serve retained state now or `false` to remain stopped; do not recreate storage or credentials. Then run [Install the release](#install-the-release), including its live-intent Ready/Stopped acceptance. If installed stopped, defer the checks below until an explicit [Start](#start) and the running TLS/HTTPS checks from Install the release, without reinstalling Helm.

Verify retained native identity/content, agreed useful behavior and new work, then [capture that work](#capture-and-retry-publication) when backup is configured. Uninstall cannot repair a failed transition or preserve pending publication automatically.

## Handover and reference

Hand over exact artifacts, effective installation/native configuration, native identity, volume inventory, protected keys, repository history, append-only transport and separate filesystem maintenance boundaries, HTTPS/SSH routing metadata, identity dependencies, monitoring/retention responsibility and these procedures. Each successor prepares authorized SSH access and trust through the [Operator manual's workstation policy](https://github.com/bartlapp/bartl-app/blob/main/docs/operator-workstation.md#native-installation-ssh). Recovery inputs must be usable without the lost cluster or its Keycloak.

The chart's [interface schema](chart/interface.schema.json) and [defaults](chart/defaults.yaml) define static service choices. Select `--set-string deployment="$DEPLOYMENT"` to validate release, namespace and package version and apply only its static overrides; direct `instance` selection supports standalone values without deployment records. Runtime running/replicas inputs are rejected: patch `ForgejoApplication.spec.running` instead. Omitted static fields derive/default, maps merge and lists replace. Unknown selected-service fields fail; unrelated installation content is ignored. Public connections expose HTTPS/SSH, OIDC/backup requests, credential requirements/bindings and state/staging claims. Configuration provides native app.ini and optional OIDC registration JSON; protected identity and the supplied client secret remain external inputs. Refresh resolved bindings after provider changes.

[Maintainer procedures](AGENTS.md#build-and-publication-identity) own build/publication and additional qualification instructions. [Release records](https://github.com/bartlapp/bartl-forgejo/releases) own exact artifact evidence and consequential qualification limits; composed-run evidence belongs to the [integration record](https://github.com/bartlapp/bartl-app/blob/main/docs/reference-installation/README.md#qualification).

Authored code is Apache-2.0. Forgejo is GPL-3.0-or-later; upstream notices/licenses and corresponding source are retained separately in the combined image. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
