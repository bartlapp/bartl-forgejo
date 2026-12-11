# Repository instructions

Read this repository's [README](README.md) before changing configuration, lifecycle behavior, procedures or qualification.

For coordinated local work, follow the sibling [bartl-app entry point](../bartl-app/AGENTS.md) and its local contract and operating guide. If that checkout is unavailable, use the public [application contract](https://github.com/bartlapp/bartl-app/blob/main/docs/application-contract.md) and [operating guide](https://github.com/bartlapp/bartl-app/blob/main/docs/how-to-bartlize.md). These documents own the requirements; this file does not restate them.

Identify the governing revision and relevant local changes. Honor a requested exact revision, resolve conflicting versions before implementation, and do not switch branches automatically. Unpublished local guidance does not establish public package availability or qualification.

Follow the shared [documentation ownership rule](../bartl-app/AGENTS.md#documentation-ownership).

## Historical evidence

The 0.1.0 record below has no corresponding published GitHub release record. Preserve this evidence until it is retained at that owner; it does not govern current operation.

Release 0.1.0 was qualified on Hetzner/K3s 1.36.5, Helm 4.3.1, Restic 0.2.1 and Keycloak 0.5.1. It exercised initialization with/without backup, restart without backup access, independent-state reconstruction, native 16.0.7-to-17.0.1 replacement, HTTP/SSH Git, LFS, issues/PRs, attachments/packages, permissions, SSH identity and real-browser Keycloak login. Failure cases covered malformed lookup, corrupt recovery, interrupted preparation, stop precedence, publication retry and downgrade refusal without changing retained inputs.

| Historical artifact   | Immutable identity                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Combined image        | `ghcr.io/bartlapp/bartl-forgejo-controller@sha256:e6b4eae6d8b832d0465fdfd12efae57f0cce1bb7de61d6b26b6d4ff67db7f929` |
| 0.1.0 chart manifest  | `c9d6e7189d29b7b2923a61c5036e38197005912fdd68c6acec6a78654e297f3c`                                                  |
| 0.1.0 chart archive   | `9cea9c65c1bcd111ea86181103cba22b6e86f36f1b9f0e8778ca3449c256f067`                                                  |
| Image source tree     | `5093bae8bf1aa30e24f4d9187284aeb2121e3eaf`                                                                          |
| Image source archive  | `9dc5553a50b122055110ebb257def54a1d8cb165ee24ae7a62dd0abb1c83b2f1`                                                  |
| Forgejo 16.0.7 binary | `ca8ecb37da9210d5730c878308bf31e25b6b526a7294b263d07f6c8718af07b7`                                                  |
| Forgejo 17.0.1 binary | `51a8cdf4a1252e79f4b3855d7a7891af6c6635105420768c460e2f0690385d6f`                                                  |

The image source remains reachable at `refs/evidence/candidate-05-source`. `tests/package-proof.mjs` final removal continuation binds fourteen earlier passed cases to that same image/source. The image was not rebuilt; the chart was repackaged only for the consistent controller image name, then published-digest installation/readiness/restored content and anonymous chart/image acquisition were verified.

Planned removal finished publication before uninstall. Retained-state reinstall produced a new backup whose new Git files, issue and package restored independently. That synthetic single-node capture observed 15.651 seconds of serving-Pod readiness interruption, with a 17.087-second polling upper bound; neither is end-user availability or a production guarantee. Independent volumes on one node do not establish provider-loss fencing.

## Build and publication identity

Build deliverable images only on an authorized Hetzner Linux amd64 builder with sufficient independently retained artifact capacity. The offline checks below may run on the workstation:

```bash
BARTL_FORGEJO_LAB=hetzner OUT=/srv/retained/forgejo-candidate ./build.sh
```

The build takes an immutable source snapshot through a temporary Git index without changing the user's index. It retains an OCI directory, digest-pinned chart, source archive/hash, source tree, base commit, image reference and checksums; a snapshot tree is not a verified source commit. Existing output directories are refused. For candidates selected for delivery, preserve artifacts and qualification independently before deleting the builder; abandoned candidates follow the operating guide's disposal boundary. Restic 0.19.1 Linux amd64 compressed binary SHA-256 is `f415415624dcc452f2a02b8c33641791a8c6d6d3b65bbb3543fcf9a25151585c`.

Before cluster qualification, follow the [candidate custody boundary](../bartl-app/docs/how-to-bartlize.md#qualify-the-delivered-path). With candidate uploads authorized and isolated registry credentials selected, upload the built image under an unused candidate tag in the existing image repository:

```bash
OUT=/srv/retained/forgejo-candidate
CANDIDATE="candidate-$(cat "$OUT/package-version")-$(cut -d: -f2 "$OUT/image.digest")"
skopeo copy --authfile "$REGISTRY_AUTH_FILE" --preserve-digests \
  "oci:$OUT/image:candidate" "docker://ghcr.io/bartlapp/bartl-forgejo-controller:$CANDIDATE"
```

Verify the remote manifest against `image.digest`. Retain the unchanged chart archive, source archive/identity and checksums in the package's draft release and verify retrieval. The cluster can then pull the chart's pinned image before stable chart publication. Candidate upload does not qualify the artifact or select a stable chart.

## Standalone candidate qualification

The README owns ordinary stable acquisition and its interface prerequisites. Exact candidate archives and pinned native/dependency versions below are qualification inputs, not selections for ordinary operation.

Exercise the README in an operator environment without company repositories or private orchestration, using supplied cluster access, compatible external dependencies and independently retained inputs. Before publication, supply the exact archive as `BARTL_FORGEJO_CHART`. In first-installation acquisition, replace only the `helm pull` command with:

```bash
tar -xzf "$BARTL_FORGEJO_CHART" -C "$CHART_STAGE"
```

For replacement qualification, replace the target's `helm pull` command with extraction of the same archive using `-C "$TARGET_STAGE"` instead. Keep version detection, package-entry selection and all subsequent README operations unchanged. This tests supplied candidate bytes, not public registry acquisition; verify the latter separately after publication without rebuilding.

## Maintainer qualification

Offline checks: `go test ./...` and `node tests/chart.mjs`. Native recipes remain in `tests/native.sh` and `tests/native-fixture.mjs`. Cluster proof runs only on an authorized/budgeted disposable Hetzner Linux amd64 host, not the workstation.

The proof host also needs native Restic 0.19.1 to read back published recovery-point manifests with the repository's append-only credential. Completed Kubernetes Jobs are disposable; their retention is not an acceptance requirement.

Supply fresh K3s with enforcing NetworkPolicy, Traefik/cert-manager/default filesystem storage, administrator kubeconfig, Node.js 22+, Helm supporting `--wait=legacy`, kubectl, yq v4, OpenSSL, Apache `htpasswd` with bcrypt support, dig, Git/LFS, OpenSSH and sha256sum. Four distinct deSEC hostnames must resolve only to the lab IPv4, with no AAAA; permit ACME HTTP for the pinned Keycloak fixture, HTTPS, SSH NodePorts and pod access to the proof fault proxy. Setup checksums Keycloak 0.8.0 and requires an explicitly supplied native append-only Restic candidate chart through `BARTL_RESTIC_CHART`. It refuses existing working directories, fixture workloads/claims and an installed Restic CRD; only the three Forgejo namespaces with prepared TLS material exist beforehand. It is not an existing-installation operator interface.

Set `BARTL_BACKUP_HOST` to the fourth authorized DNS name, supply its independently prepared certificate/key under `BARTL_BACKUP_TLS_DIR/{fullchain.pem,key.pem}`, and supply a complete validating `CLIENT_CA_BUNDLE`. Setup creates the backup TLS Secret; the Restic chart performs ordinary ingress TLS termination and restricts its HTTP backend to kube-system Traefik Pods. The proof fault proxy forwards through Traefik's HTTPS Service, not directly to the restricted backend. It injects transport faults only; it is not an authorization proxy.

The pinned Keycloak fixture retains its released managed-TLS interface. Setup waits for Keycloak's certificate and current-generation application Ready before creating its synthetic realm. The Forgejo and Restic candidates consume prepared Secrets instead. A successful token response during bootstrap is not the application readiness boundary. Failed setup must be reconciled and its owned fixture removed through the package finalization procedures before a fresh run; do not replay realm creation over uncertain state.

Create the synthetic identity through Keycloak's native user API after creating its realm, rather than embedding it in realm import. Native creation supplies the standard default-role grant needed for account security and MFA self-service; it does not grant realm administration.

The proof supports a fresh cluster without a Forgejo CRD: it installs the shipped definition, waits for Established and creates the full v1alpha2 Application with explicit running intent and Helm ownership metadata before Helm installation. Missing-API detection distinguishes confirmed CRD absence from failed observation. An older management API is refused, not migrated or adopted.

For `acme.fke.systems`, first prepare the [isolated public-plus-staging CA bundle](../bartl-app/docs/reference-installation/README.md#prepare-test-client-trust) and supply its absolute path as `CLIENT_CA_BUNDLE`. Setup selects LE staging for the pinned Keycloak fixture and supplies native Forgejo client trust. Select compatible trust for the independently prepared Forgejo and backup certificates too. Before setup, export `NODE_EXTRA_CA_CERTS="$CLIENT_CA_BUNDLE"`, `CURL_CA_BUNDLE="$CLIENT_CA_BUNDLE"` and `GIT_SSL_CAINFO="$CLIENT_CA_BUNDLE"`. Keep these exports confined to the qualification shell. The proof's combined bundle adds only its private fault-proxy CA; it does not modify system trust. Fresh real-browser OIDC acceptance with isolated staging trust remains a separate required check.

```bash
export BARTL_FORGEJO_LAB=hetzner BARTL_FORGEJO_DISPOSABLE_CLUSTER=yes
export KUBECONFIG=/home/runner/.kube/config
export BARTL_FORGEJO_HOST=forgejo.lab.example.org
export BARTL_FORGEJO_TARGET_HOST=forgejo-target.lab.example.org
export BARTL_KEYCLOAK_HOST=keycloak.lab.example.org
export BARTL_LAB_IPV4=REPLACE_WITH_LAB_PUBLIC_IPV4
export LAB_QUALIFICATION_DIR=/home/runner/qualification
export BARTL_FORGEJO_CHART=/srv/retained/forgejo-candidate/bartl-forgejo-NEW_VERSION.tgz
export BARTL_RESTIC_CHART=/srv/retained/restic-candidate/bartl-restic-NEW_VERSION.tgz
export BARTL_BACKUP_HOST=backup.lab.example.org
export BARTL_BACKUP_TLS_DIR=/absolute/path/to/protected/backup-tls
```

This deSEC fixture uses independently supplied certificate chains and keys, not Base's [hosting.de DNS-01 procedure](https://github.com/bartlapp/base-k3s/blob/main/docs/k3s.md#prepare-dns-01-issuance). Before setup, retain files under an absolute protected directory with `blue/`, `green/` and `empty/` subdirectories, each containing `fullchain.pem` and `key.pem`. Blue and empty certificates must cover `BARTL_FORGEJO_HOST`; green must cover `BARTL_FORGEJO_TARGET_HOST`. Supply a complete `CLIENT_CA_BUNDLE` that trusts these certificates and the pinned fixture services. The independent certificate supplier owns issuance and renewal; do not create competing per-namespace issuers for the shared blue/empty hostname.

In the workstation shell with target cluster access, the hostname inputs above and the same retained candidate archive, set `KUBE_CONTEXT` to the lab context and create the three declared Secrets from these files:

```bash
set -euo pipefail
FORGEJO_TLS_DIR=/absolute/path/to/protected/forgejo-tls
for SLOT in blue green empty; do
  NS="forgejo-$SLOT"
  TLS_HOST="$BARTL_FORGEJO_HOST"
  if [ "$SLOT" = green ]; then TLS_HOST="$BARTL_FORGEJO_TARGET_HOST"; fi
  TLS_CERT="$FORGEJO_TLS_DIR/$SLOT/fullchain.pem"
  TLS_KEY="$FORGEJO_TLS_DIR/$SLOT/key.pem"
  openssl verify -CAfile "$CLIENT_CA_BUNDLE" -untrusted "$TLS_CERT" \
    -verify_hostname "$TLS_HOST" "$TLS_CERT"
  TLS_SECRET=$(helm template forgejo "$BARTL_FORGEJO_CHART" -n "$NS" \
    --set-string installation=forgejo-qualification --set-string "services.forgejo.hostname=$TLS_HOST" \
    --set services.forgejo.ingress.enabled=false --set-string renderMode=connections \
    --show-only templates/connections.yaml | yq -er '.credentials.bindings.forgejo.tls.secretName')
  kubectl --context "$KUBE_CONTEXT" create namespace "$NS"
  kubectl --context "$KUBE_CONTEXT" -n "$NS" create secret tls "$TLS_SECRET" \
    --cert="$TLS_CERT" --key="$TLS_KEY"
done
```

Keep the original certificate/key files independently available; never copy live Secrets between namespaces. Do not enable ingress for certificate preparation. Then return to the Linux proof host shell with the exported lab inputs above:

```bash
bash tests/setup-lab.sh
export NODE_EXTRA_CA_CERTS="$LAB_QUALIFICATION_DIR/client-ca.pem"
node tests/package-proof.mjs --lab "$LAB_QUALIFICATION_DIR/lab.json" \
  --chart "$BARTL_FORGEJO_CHART" --artifacts /srv/retained/forgejo-candidate \
  --work /home/runner/package-proof
```

Proof consumes retained build output, not rebuilt images, and requires a fresh work directory without whitespace. Protect lab.json, credentials and raw evidence. An independently prepared multi-cluster lab may supply `backup.kubeconfig` for endpoint port-forwarding only; application operations retain normal executor access. Preserve all acceptance inputs/source-stop checks. Setup itself remains a fresh single-cluster fixture.

After a full passed proof, perform fresh browser OIDC acceptance on its retained green deployment. The proof leaves it stopped with publication complete and closes its temporary fault proxy. Resume through the same native application API used by the proof, preserving identity, claims and native version; replace only the proxy URL with the fixture's real repository. Do not mix Helm server-side application with the proof's `kubectl-patch` field ownership or force an ownership conflict:

```bash
LAB="$LAB_QUALIFICATION_DIR/lab.json"
NS=$(jq -er '.slots.green.namespace' "$LAB")
REPOSITORY=$(jq -er '.backup.url' "$LAB")
kubectl -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=5m
kubectl -n "$NS" get forgejoapplication/forgejo -o json |
  jq -e '.status.backup.success == true and .status.operation.phase == "Succeeded"'
kubectl -n "$NS" patch forgejoapplication/forgejo --type=merge \
  --field-manager=kubectl-patch -p "$(jq -nc --arg repository "$REPOSITORY" \
    '{spec:{running:true,ingress:{enabled:true},backup:{repository:$repository}}}')"
kubectl -n "$NS" wait forgejoapplication/forgejo --for=condition=Ready --timeout=10m
```

Use the green HTTPS URL and the protected native OIDC user in the fixture's `oidc.json`, with a fresh browser session and the selected validating trust. Require provider login, callback and a non-administrator Forgejo account; verify the selected MFA policy separately. Capture subsequent browser-created state through the README's capture interface before finalization.

After exact-candidate qualification and with stable publication authorized, publish the same retained bytes. Authorization may cover candidate upload and stable publication together; an explicit reserved gate or material exception still requires a decision.

```bash
skopeo copy --preserve-digests oci:/srv/retained/forgejo-candidate/image:candidate \
  docker://ghcr.io/bartlapp/bartl-forgejo-controller:QUALIFIED_PACKAGE_TAG
helm push "$BARTL_FORGEJO_CHART" oci://ghcr.io/bartlapp
```

Verify the registry digest against image.digest and retain chart checksum, source archive/tree and qualification identities in the release record. Charts select immutable digests, not publication tags. Publication is not part of build.sh. Never overwrite published versions or silently change visibility/access; retain cleanup/budget outcomes.

## Dispose of the qualification fixture

After required artifact/evidence retention and authorized synthetic-data disposition, stop the retained blue/green applications through the same API owner used by the proof. Use the fixture's selected cluster access and `LAB_QUALIFICATION_DIR`; do not create customer deployment records for these temporary standalone instances:

```bash
LAB="$LAB_QUALIFICATION_DIR/lab.json"
for slot in blue green; do
  NS=$(jq -er --arg slot "$slot" '.slots[$slot].namespace' "$LAB")
  kubectl -n "$NS" get forgejoapplication/forgejo -o json |
    jq -e '.status.backup.success == true and .status.operation.phase == "Succeeded"'
  kubectl -n "$NS" patch forgejoapplication/forgejo --type=merge \
    --field-manager=kubectl-patch -p '{"spec":{"running":false}}'
  kubectl -n "$NS" wait forgejoapplication/forgejo --for=condition=Stopped --timeout=10m
  kubectl -n "$NS" get forgejoapplication/forgejo -o json |
    jq -e '.metadata.generation as $g | .status.observedGeneration == $g and
      any(.status.conditions[]; .type == "Stopped" and .status == "True" and .observedGeneration == $g)'
  kubectl -n "$NS" get pods,jobs
done
```

Require no application/native-worker Pods, not merely a successful patch. Then use the [normal finalization order](README.md#remove-the-release), binding each fixture release explicitly:

```bash
for slot in blue green; do
  NS=$(jq -er --arg slot "$slot" '.slots[$slot].namespace' "$LAB")
  RELEASE=$(jq -er --arg slot "$slot" '.slots[$slot].release' "$LAB")
  kubectl -n "$NS" delete forgejoapplication/forgejo --wait=true --timeout=20m
  helm uninstall "$RELEASE" -n "$NS" --wait --timeout=5m
done
```

Retire dependencies only after all consumers have stopped. The fixture retains direct-instance values, not deployment selectors. Persist stop in those files before applying their unchanged charts:

```bash
yq -i '.services.keycloak.application.replicas = 0 | .services.keycloak.ingress.enabled = false' \
  "$LAB_QUALIFICATION_DIR/keycloak.values.json"
helm upgrade keycloak "$LAB_QUALIFICATION_DIR/bartl-keycloak-0.8.0.tgz" \
  -n forgejo-keycloak --reset-values -f "$LAB_QUALIFICATION_DIR/keycloak.values.json" \
  --wait=legacy --timeout=5m
kubectl -n forgejo-keycloak wait keycloakapplication/keycloak \
  --for=condition=Stopped --timeout=10m
kubectl -n forgejo-keycloak wait keycloakapplication/keycloak \
  --for=condition=Quiescent --timeout=10m
kubectl -n forgejo-keycloak get pods,jobs
```

Require current-generation `Stopped` and `Quiescent` with no executing native work, then follow [Keycloak 0.8.0 removal](https://github.com/bartlapp/bartl-keycloak/blob/v0.8.0/README.md#uninstall-the-deployment) with `NS=forgejo-keycloak` and `RELEASE=keycloak`. This fixture has no Keycloak backup schedule to suspend. Use that version's uninstall step only: the fixture's direct-instance values were already stopped above, so do not run deployment-selector preparation.

```bash
kubectl -n forgejo-backup patch resticapplication/backup-restic --type=merge \
  -p '{"spec":{"running":false}}'
kubectl -n forgejo-backup wait resticapplication/backup-restic \
  --for=condition=Stopped --timeout=10m
kubectl -n forgejo-backup get pods,jobs
```

Require current-generation Stopped with no endpoint/native-worker Pods, then follow the selected native candidate's retained README [removal procedure](https://github.com/bartlapp/bartl-restic/blob/main/README.md#supported-uninstall), binding its direct-instance fixture inputs:

```bash
CTX=$(kubectl config current-context)
NS=forgejo-backup
RELEASE=backup
INSTANCE=restic
CLAIM=repository
VALUES="$LAB_QUALIFICATION_DIR/backup/values.json"
CHART="$LAB_QUALIFICATION_DIR/bartl-restic-candidate.tgz"
```

These fixture inputs use direct-instance values, not deployment selectors. Keep controllers alive until their applications finalize. Only afterward delete the fixture-owned namespaces/PVCs under the authorized data disposition, remove its owned DNS records, and dispose of protected fixture files. Preserve the base, shared CRDs and operator/provider identities.
