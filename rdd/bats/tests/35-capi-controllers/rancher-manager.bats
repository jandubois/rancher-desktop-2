# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

load '../../helpers/load'

# Rancher Manager controller tests. The tests install community Rancher
# Manager into the App's cluster, check that it answers at its URL and that
# the status holds its first-login password, and uninstall it again. A second
# install must succeed on its first attempt even while a stale cert-manager
# Lease delays cert-manager. Then a Certificate left behind at uninstall time
# makes rdd keep cert-manager and say why.

APP_NAME="app"
RANCHER_MANAGER="ranchermanager/rancher-manager"
MANAGED_BY_LABEL="rancherdesktop.io/managed-by=rancher-manager"

local_setup_file() {
    is_macos || skip "the controller creates the Rancher Manager object only on macOS"

    # Isolate ~/.kube/config so tests never touch the developer's real
    # kubeconfig. The service inherits KUBECONFIG, so export it before the
    # service starts.
    KUBECONFIG="${BATS_FILE_TMPDIR}/kube/config"
    export KUBECONFIG
    mkdir -p "${BATS_FILE_TMPDIR}/kube"

    rdd svc delete
    # Rancher's hostname resolves to the host's LAN address, where this
    # instance's hostagent forwards port 443 to Traefik in the guest. If
    # another process already listens on port 443, that process gets the
    # connections instead, and Rancher Manager never turns Ready.
    run lsof -nP -iTCP:443 -sTCP:LISTEN
    refute_output
    # Rancher 2.15's charts require Kubernetes older than 1.37. The default
    # VM memory is a quarter of the host's, so set enough for Rancher and
    # cert-manager on any host.
    rdd set --wait=false running=true kubernetes.enabled=true \
        kubernetes.version=1.36.6 virtualMachine.memory=6Gi
    # VM boot plus k3s startup can take several minutes on a slow CI runner.
    rdd ctl wait --for=condition=KubernetesReady app/"${APP_NAME}" --timeout=900s
}

guest_kubectl() {
    rdd kubectl --kubeconfig="${RDD_K3S_CONFIG}" "$@"
}

# Prints the newest compatible community version, and fails until
# status.versions lists one. The list starts out empty, because the chart
# index downloads in the background, and it lists the newest version first.
assert_compatible_community_version() {
    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=json
    run_e -0 jq --raw-output \
        '[.status.versions[]? | select(.edition == "community" and .compatible)][0].version // empty' \
        <<<"${output}"
    assert_output
    echo "${output}"
}

install_rancher_manager() {
    load_var RANCHER_VERSION
    rdd ctl patch "${RANCHER_MANAGER}" --type=merge \
        --patch="{\"spec\":{\"installed\":true,\"edition\":\"community\",\"version\":\"${RANCHER_VERSION}\"}}"
    # Image pulls on a slow CI runner take most of this time.
    rdd ctl wait --for=condition=Ready "${RANCHER_MANAGER}" --timeout=900s
}

uninstall_rancher_manager() {
    rdd ctl patch "${RANCHER_MANAGER}" --type=merge --patch='{"spec":{"installed":false}}'
    rdd ctl wait --for=jsonpath='{.status.phase}'=NotInstalled "${RANCHER_MANAGER}" --timeout=900s
}

@test "the controller lists a compatible community release" {
    try --max 60 --delay 5 -- assert_compatible_community_version
    run_e -0 assert_compatible_community_version
    RANCHER_VERSION=${output}
    save_var RANCHER_VERSION

    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=json
    assert_jq_raw \
        .status.kubernetesVersion 1.36.6 \
        .status.phase NotInstalled \
        "${output}"
}

@test "installing community Rancher Manager makes it Ready" {
    install_rancher_manager
    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=json
    assert_jq_raw \
        .status.phase Installed \
        .status.certManager.source rdd \
        "${output}"
}

@test "Rancher answers /ping at its URL from the host" {
    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=jsonpath='{.status.url}'
    assert_output
    url=${output}
    # Rancher serves a self-signed certificate.
    run_e -0 curl --silent --show-error --fail --insecure "${url}/ping"
    assert_output "pong"
}

@test "the status holds Rancher's first-login password" {
    run_e -0 guest_kubectl get secret bootstrap-secret --namespace=cattle-system \
        --output=jsonpath='{.data.bootstrapPassword}'
    run_e -0 base64 --decode <<<"${output}"
    assert_output
    password=${output}
    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=jsonpath='{.status.bootstrapPassword}'
    assert_output "${password}"
}

@test "uninstalling removes Rancher and cert-manager" {
    uninstall_rancher_manager

    run_e -0 guest_kubectl get helmchart --namespace=kube-system \
        --selector="${MANAGED_BY_LABEL}" --output=name
    refute_output

    run_e -0 guest_kubectl get namespace cattle-system fleet-local cert-manager \
        --ignore-not-found --output=name
    refute_output

    # helm.cattle.io and k3s.cattle.io belong to k3s, so they stay.
    run_e -0 guest_kubectl get crd --output=json
    run_e -0 jq --raw-output '
        .items[]
        | select(.spec.group | test("(^|\\.)(cattle\\.io|cluster\\.x-k8s\\.io|cert-manager\\.io)$"))
        | select(.spec.group != "helm.cattle.io" and .spec.group != "k3s.cattle.io")
        | .metadata.name' <<<"${output}"
    refute_output

    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=jsonpath='{.status.certManager}'
    refute_output

    # A Lease left behind makes the next install's pods wait a full lease
    # duration before they lead. cert-manager's chart puts its Leases in
    # kube-system by default, and Rancher always puts its Lease there.
    run_e -0 guest_kubectl get lease --namespace=kube-system --ignore-not-found --output=name \
        cattle-controllers cert-manager-cainjector-leader-election cert-manager-controller
    refute_output
}

@test "a stale cert-manager Lease doesn't make Rancher's install retry" {
    # cainjector waits out this Lease before it leads, and only then writes
    # the CA bundle into cert-manager's webhook configuration. Until it does,
    # the API server can't verify the webhook's certificate and rejects the
    # Issuer that Rancher's chart creates. That fails the helm install, and
    # helm-controller replaces the install Job with one whose
    # EXPECTED_RELEASE_REVISION is 1 instead of 0.
    guest_kubectl create namespace cert-manager
    guest_kubectl apply --filename=- <<'EOF'
apiVersion: coordination.k8s.io/v1
kind: Lease
metadata:
  name: cert-manager-cainjector-leader-election
  namespace: cert-manager
spec:
  holderIdentity: bats-departed-cainjector
  leaseDurationSeconds: 60
EOF
    install_rancher_manager

    run_e -0 guest_kubectl get job helm-install-rancher --namespace=kube-system \
        --output=jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="EXPECTED_RELEASE_REVISION")].value}'
    assert_output "0"
}

@test "a remaining Certificate keeps cert-manager" {
    # The previous test installed Rancher, so this install doesn't change
    # anything.
    install_rancher_manager
    guest_kubectl create namespace bats-certs
    guest_kubectl apply --filename=- <<'EOF'
apiVersion: cert-manager.io/v1
kind: Issuer
metadata:
  name: bats-issuer
  namespace: bats-certs
spec:
  selfSigned: {}
---
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: bats-cert
  namespace: bats-certs
spec:
  secretName: bats-cert
  dnsNames:
  - bats.example.com
  issuerRef:
    name: bats-issuer
    kind: Issuer
EOF
    uninstall_rancher_manager

    run_e -0 guest_kubectl get helmchart --namespace=kube-system \
        --selector="${MANAGED_BY_LABEL}" --output=name
    assert_output "helmchart.helm.cattle.io/cert-manager"
    guest_kubectl get deployment cert-manager-webhook --namespace=cert-manager

    run_e -0 rdd ctl get "${RANCHER_MANAGER}" --output=json
    assert_jq_raw \
        .status.certManager.source rdd \
        '.status.certManager.keptFor | join(",")' \
        "Certificate bats-certs/bats-cert,Issuer bats-certs/bats-issuer" \
        "${output}"

    run_e -0 guest_kubectl get namespace cattle-system --ignore-not-found --output=name
    refute_output
}
