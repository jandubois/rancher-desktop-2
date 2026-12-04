# Rancher Manager

The `rancher-manager` controller in RDD installs Rancher Manager into the App's k3s cluster, reports its state, and uninstalls it again, together with the clusters that it provisioned. The App's "Rancher Manager" page shows the status of the `RancherManager` object and patches its spec, and RDD does the work. The page could have created the k3s `HelmChart` objects itself through Steve's proxy. But then only the GUI could install Rancher Manager, and the steps that wait on each other, such as the cleanup after an uninstall, would run only while the page is open.

The controller registers on every OS, so the CRD exists everywhere and the GUI can watch it, but it creates the `RancherManager` object only on macOS. Rancher Manager provisions its clusters on node VMs through the [Lima Cluster API provider](capi-provider.md), which runs only on macOS. The GUI shows the "Rancher Manager" nav item only while the object exists.

## The `RancherManager` object

`RancherManager` is a cluster-scoped kind in the API group `app.rancherdesktop.io`, version `v1alpha1`. The controller creates its only object, `rancher-manager`, with `spec.installed: false`. The spec has three fields.

- `installed` says whether Rancher Manager should be installed.
- `edition` is `community` or `prime`.
- `version` is the version of the `rancher` Helm chart.

`status.phase` is `NotInstalled`, `Installing`, `Installed` or `Uninstalling`. While an install or an uninstall runs, `status.step` names the step that isn't done yet. `status.message` holds the last error, for the page to show. The sections below describe the other status fields. The status has three conditions.

| Condition | Meaning |
| --- | --- |
| `Ready` | Rancher's Deployment is available, and Rancher answers at its URL. While the condition is `False`, its reason names the step that isn't done. |
| `HostAddressChanged` | The host's address differs from the one in Rancher's hostname. |
| `InstalledElsewhere` | The phase is `NotInstalled`, and someone else installed Rancher in the App's k3s cluster. |

A change to the App's spec or readiness, or to the `RancherManager` spec, starts a pass. Another pass follows 5 seconds later while an install or an uninstall runs or Rancher isn't ready, and 30 seconds later otherwise. Every pass refreshes the version list. A pass works on the App's k3s cluster only while the App's `Running` and `KubernetesReady` conditions are both true, and it connects to that cluster through `k3s.yaml`, as the `capi` controller does.

## Versions

Each pass downloads an edition's chart index once the last download is an hour old. Community's index is `https://releases.rancher.com/server-charts/latest/index.yaml`, and Prime's is `https://charts.rancher.com/server-charts/prime/index.yaml`. A release is compatible when its chart's `kubeVersion` admits the App's Kubernetes version, and `status.kubernetesVersion` holds that version. For each edition, `status.versions` lists the newest release and up to five of the newest compatible ones, and each entry has a `compatible` field. The newest release is in the list even when it isn't compatible, so the page can tell the user what another Kubernetes version would offer.

The list skips every version with a pre-release part, such as a release candidate, an alpha or a Prime hotfix build, so the page offers released versions only. When no release is compatible, the page asks the user to choose another Kubernetes version in Preferences. It doesn't switch the App's Kubernetes version itself, because that affects every workload in the cluster.

A chart without a `kubeVersion` isn't compatible. Community's charts up to 2.5.17 don't have one, and they predate every Kubernetes version that RD2 supports.

When a download fails, the list keeps the releases of the last good download, and `status.message` reports the failure only while the list is empty.

## Installing

Setting `spec.installed` to true starts an install. RDD first checks the spec against the edition's whole chart index, not just the listed versions. It refuses an unknown edition, an empty version, and a version whose chart `kubeVersion` is missing or doesn't admit the App's Kubernetes version. A version that isn't in the index passes, and so does every version while RDD doesn't have the edition's index. It also refuses while [someone else's Rancher](#rancher-installed-some-other-way) is in the cluster, and when it can't find the host's address. A refusal leaves the phase at `NotInstalled` and puts the reason in `status.message`. Every pass checks again, and the install starts once the cause is gone. The page shows the reason with a Cancel Install button, which sets `spec.installed` back to false and so clears the message.

### Rancher's URL

When the install starts, RDD looks up the host's IPv4 address on its default route and stores it in `status.hostAddress`. Rancher's hostname is `rancher.<address>.sslip.io`, and `status.url` is `https://` followed by that hostname. The node VMs of a downstream cluster download Rancher's system agent from Rancher's `server-url`, so the URL has to name an address that they can reach (see [creating a cluster](capi-provider.md#creating-a-cluster)). The App's VM forwards port 443 on all of the host's addresses to Traefik in the guest, and Traefik routes Rancher's hostname to Rancher.

Traefik keeps ports 80 and 443. Moving it to other ports would leave 80 and 443 free for another process on the host, but it would also move every ingress that the user already has.

When another process on the host already listens on port 443 over IPv4, the App's hostagent still binds `*:443` over IPv6 without an error. The other process then gets the connections to the host's LAN address, so Rancher never answers at its URL, and the install stays at the `WaitForRancher` step. `lsof -nP -iTCP:443 -sTCP:LISTEN` lists the processes that listen on port 443.

### Install steps

RDD installs cert-manager and Rancher as k3s `HelmChart` objects in `kube-system`, and k3s's helm-controller runs each install. Each `HelmChart` has the label `rancherdesktop.io/managed-by: rancher-manager`, and RDD never changes or deletes a `HelmChart` without that label. When helm-controller sets a `HelmChart`'s `Failed` condition, its message goes to `status.message`.

Every pass runs the install steps in order and stops at the first step that isn't done.

1. `CertManager` installs cert-manager v1.21.3 from `https://charts.jetstack.io`, with its CRDs, into the `cert-manager` namespace, unless [someone else installed it](#cert-manager), and waits until the `cert-manager-webhook` Deployment is available. Either way, it then waits until the webhook admits an `Issuer`.
2. `Rancher` installs the `rancher` chart from the edition's repository, `https://releases.rancher.com/server-charts/latest` or `https://charts.rancher.com/server-charts/prime`, into `cattle-system`, with Rancher's hostname and one replica. It waits until the `cattle-system/rancher` Deployment is available.
3. `WaitForRancher` waits until `/ping` at Rancher's URL answers `pong`. It then sets Rancher's `server-url` setting to the URL when that setting is empty, and copies the first-login password into the status.

Once every step is done, the phase is `Installed` and `Ready` is `True`. The passes go on running the steps, so a `HelmChart` deleted by hand comes back, and `Ready` turns `False` when a step fails again. `status.step` names the step that a pass ended at, so a step that finishes in the same pass as the step before it never shows up there. When Rancher answers as soon as its Deployment is available, for example, `status.step` never reads `WaitForRancher`. While Rancher Manager is installed, `status.step` stays empty, and only the reason of `Ready` names a failing step.

### cert-manager

RDD installs cert-manager unless someone else already did. A `cert-manager` `HelmChart` in `kube-system` with RDD's label means that the cert-manager is RDD's own. A `cert-manager` `HelmChart` without the label, or cert-manager's `certificates.cert-manager.io` CRD without any `cert-manager` `HelmChart`, means that someone else installed cert-manager. RDD then leaves it alone at install and at uninstall, and `status.certManager.source` is `preexisting` instead of `rdd`. RDD goes by the `HelmChart`, because cert-manager's CRDs have the same labels whoever installed the chart. Every pass that runs the install steps decides again, so a reset of the App's k3s cluster gets cert-manager back.

The chart value `global.leaderElection.namespace` puts cert-manager's leader-election Leases in the `cert-manager` namespace, so they go when the uninstall deletes that namespace. By default they go to `kube-system`, where they would outlive the uninstall. A new pod times a Lease from when it first sees it, not from the Lease's last renewal, so the next install's cert-manager would wait a full lease duration before it could lead. The uninstall could delete the Leases from `kube-system` by name instead, but the chart value doesn't depend on their names.

The `CertManager` step ends only once a server-side dry run of an `Issuer` create in `kube-system` gets through cert-manager's webhook, whoever installed cert-manager. cainjector writes the CA bundle into the webhook's configuration only once it leads, and the webhook's Deployment can be available before that. Until the bundle is there, the API server can't verify the webhook's certificate and rejects every `Issuer`, including the one that Rancher's chart creates. That fails Rancher's `helm install`, and helm-controller replaces the install Job with one that uninstalls the release and installs it again. A stale Lease makes cainjector late by a full lease duration, but even a first install can reach Rancher's step a few seconds before the bundle arrives, so deleting stale Leases alone wouldn't prevent the failure.

The dry run uses `kube-system`, because that namespace always exists. `cattle-system` doesn't exist yet when the check runs, and the API server refuses a create in a missing namespace before any webhook sees it. The webhook still checks an `Issuer` in `kube-system`, because its namespace selector skips only namespaces labelled `cert-manager.io/disable-validation=true`.

### The first login

While Rancher's `first-login` setting is `"true"`, `WaitForRancher` copies `bootstrapPassword` from the `cattle-system/bootstrap-secret` `Secret` into `status.bootstrapPassword`. After the first login, it clears that field. While the field is set, the page's Open in Browser button opens `<url>/dashboard/?setup=<password>`. Rancher's dashboard logs in with that password and asks the user for a new one, so the user never types the first one. The password in the status doesn't expose anything new, because only a client with RDD's API token can read the `RancherManager` object, and that token already allows anything that RDD can do.

## Rancher installed some other way

While the phase is `NotInstalled` and the App is ready, every pass reads the `kube-system/rancher` `HelmChart` and the `cattle-system/rancher` Deployment. A `rancher` `HelmChart` without RDD's label, or Rancher's Deployment without any `rancher` `HelmChart`, means that someone else installed Rancher, for example with `helm install`. RDD then sets `InstalledElsewhere` to `True`, and the page says that Rancher is already there in place of the Install form. The check costs two requests a pass. It lets the page say so before the user presses Install, over a banner that would appear only after the press.

RDD also refuses to start an install over such a Rancher, because any client can set `spec.installed`, and RDD's `HelmChart` would upgrade the other release in place with RDD's hostname.

## Host address changes

While the phase is `Installing` or `Installed`, every pass looks up the host's address again and writes it to `status.currentHostAddress`. `HostAddressChanged` is `True` when that address differs from `status.hostAddress`, `False` when it matches, and `Unknown` when the lookup fails. RDD only reports the change. Rancher's hostname, its `server-url` and the agents of the downstream clusters keep the old address. Moving them to the new one is untested, so RDD doesn't try. Rancher's URL names the old address, so `Ready` turns `False` once that address no longer reaches the host.

## Uninstalling

Setting `spec.installed` to false during an install or after one starts an uninstall. The uninstall runs to the end even when `spec.installed` turns true again, and then the install starts. Every pass runs the uninstall steps from the first, and each step checks what is left, so a pass repeats steps that an earlier pass finished.

1. `DeleteClusters` deletes every `Cluster` (`provisioning.cattle.io`) in `fleet-default`. Rancher then deletes each cluster's machines, and the `capi` controller deletes their node VMs. The step waits until the `Cluster` objects and every node VM of the App's k3s cluster are gone.
2. `RemoveRancher` deletes RDD's `rancher` `HelmChart` and waits until it is gone. helm-controller's finalizer runs `helm uninstall` first, and Rancher's post-delete hook removes the charts that Rancher installed for itself.
3. `CleanUp` deletes what Rancher leaves behind (see [the cleanup](#the-cleanup)).
4. `RemoveCertManager` removes RDD's cert-manager, unless something still uses it (see [removing cert-manager](#removing-cert-manager)).

At the end, the phase is `NotInstalled`, and RDD clears the URL, both addresses, the password, the cluster list, and the `Ready` and `HostAddressChanged` conditions.

While the phase is `Installed` or `Uninstalling`, `status.managedClusters` lists the `Cluster` objects in `fleet-default`. Each entry names the cluster's node VMs, which RDD matches through the `cluster.x-k8s.io/cluster-name` label of their `LimaMachine` objects. The page's uninstall confirmation names the clusters and node VMs that the uninstall deletes.

### The cleanup

`CleanUp` is a Go version of the deletion list in [rancher-cleanup](https://github.com/rancher/rancher-cleanup)'s `cleanup.sh` at v1.1.1, apart from [what it leaves behind](#what-the-uninstall-leaves-behind). RDD can't run rancher-cleanup's own Job, because its image exists only for amd64 and the App's VM runs without Rosetta. The script's repository doesn't state a license, so RD2 doesn't include the script either.

Each pass of `CleanUp` deletes these objects, in this order, and the step is done once all of them are gone.

1. Validating and mutating webhook configurations whose name contains `cattle.io`, or whose webhook calls a service in one of Rancher's namespaces. They go first, so that a webhook whose service is gone doesn't reject the deletions that follow.
2. The `APIService` objects of the `cattle.io` and `cluster.x-k8s.io` groups and their subgroups, apart from k3s's own `helm.cattle.io` and `k3s.cattle.io`.
3. The CRDs of the same groups, after RDD clears the finalizers of their objects. This deletes the Lima provider's CRDs in the guest too, and the `capi` controller installs them again once CAPI is back.
4. Rancher's namespaces: `local`, `cis-operator-system`, `rancher-operator-system`, and every namespace whose name starts with `cattle-`, `fleet-` or `cluster-fleet-`.
5. Each `ClusterRoleBinding` whose subjects are all ServiceAccounts in Rancher's namespaces. k3s's helm-controller binds `cluster-admin` to the ServiceAccount of each `HelmChart`'s install Job and doesn't set an owner on the binding. So deleting the namespace of a `HelmChart`, such as the one that installs RDD's UI extension, leaves its binding behind.
6. Rancher's Lease `kube-system/cattle-controllers`.

Each pass also clears finalizers. Rancher's controllers are gone by then, so their finalizers would keep objects forever. RDD lists the objects of every kind that discovery reports. It clears the finalizers of each namespaced object in one of Rancher's namespaces, and of each cluster-scoped object whose owner is in one of the groups above. Clearing only the kinds of Rancher's own groups wouldn't be enough. Rancher's controllers also put finalizers on `Role` and `RoleBinding` objects in `fleet-local`, and those kept that namespace terminating. RDD clears a cluster-scoped object's finalizers whether or not its deletion has started, because the garbage collector deletes it only after its owner is gone, and that can happen after the uninstall has finished. RDD doesn't select these objects by finalizer name. Many of Rancher's finalizers start with `wrangler.cattle.io/`, but so do those of k3s's own controllers, such as `wrangler.cattle.io/on-helm-chart-remove` on its `HelmChart` objects and `wrangler.cattle.io/node` on its node, and those must stay.

The sweep skips a kind that it can't list, such as one whose conversion webhook is down, and logs it at verbosity 1. A failed patch still fails the pass. Failing the pass on a list error too would let one broken CRD of the user's stop every uninstall at `CleanUp`, and `cleanup.sh` goes on past such kinds as well.

Rancher elects its leader through the Lease `kube-system/cattle-controllers`, which is outside Rancher's namespaces, so the cleanup deletes it by name. Left behind, it would make the next install's Rancher wait a full lease duration before it leads, as cert-manager's Leases would. A Rancher pod that still runs recreates the Lease when it renews it, so the cleanup checks the Lease after the namespaces. A namespace is gone only after its pods are. So when a pass finds the namespaces gone and then the Lease gone, every Rancher pod has stopped, and the Lease stays gone. `cleanup.sh` deletes a `ConfigMap` of that name instead. Only Rancher 2.6 to 2.8 used that `ConfigMap`, and every one of those releases needs Kubernetes older than 1.29. RD2 supports Kubernetes 1.32 and later, so RDD deletes only the Lease.

### What the uninstall leaves behind

The uninstall leaves these behind, though `cleanup.sh` deletes them, because the user's own objects can have the same names or groups.

- The namespaces whose names start with `p-`, `c-`, `u-` or `user-`.
- ClusterRoles and ClusterRoleBindings, apart from those that the garbage collector deletes with their owners and the bindings that item 5 of the cleanup deletes. `cleanup.sh` selects them by name patterns such as `cattle-`, `fleet` and `rancher`.
- The CRDs and objects of the logging (`logging.banzaicloud.io`), monitoring (`monitoring.coreos.com`), Gatekeeper (`gatekeeper.sh`) and Istio (`istio.io`) groups, and the `istio-system` namespace.

After three installs and uninstalls of Rancher 2.15.3 on one cluster (measured 2026-11-29, before the cleanup deleted any ClusterRoleBinding), six `p-` namespaces were left, two per install, along with 19 ClusterRoles and 25 ClusterRoleBindings that have a `cattle.io` label, annotation or owner.

### Removing cert-manager

`RemoveCertManager` touches only RDD's own cert-manager. When a `Certificate`, `Issuer` or `ClusterIssuer` is left anywhere in the cluster, RDD keeps cert-manager and lists those objects in `status.certManager.keptFor`. Rancher's own were in `cattle-system`, so `CleanUp` has already deleted them. Those objects show whether anything still uses cert-manager, so the page doesn't need a second uninstall button for it. When the cluster doesn't have any of them, RDD deletes its `cert-manager` `HelmChart`. Helm's uninstall leaves cert-manager's CRDs and the `cert-manager` namespace behind, so RDD deletes those next.

## A stuck uninstall

`DeleteClusters` depends on Rancher to delete each cluster's machines. When Rancher can't, for example because it no longer works, the uninstall stays at `DeleteClusters`, and the page lists the clusters and node VMs that it waits on. RD2 doesn't offer a forced uninstall. A Force Uninstall button would need another spec field, and a Rancher that still half works could create new `Machine` objects while the forced uninstall deletes them.

The commands below finish the step by hand. They are untested. First delete the `LimaMachine` objects. The `capi` controller then deletes each node VM and its input `ConfigMap` without Rancher's help, and removes the `LimaMachine`'s finalizer.

```shell
rdd run kubectl delete limamachines.infrastructure.cluster.x-k8s.io --namespace fleet-default --all
```

Then clear the finalizers of each `Cluster`, which Rancher would otherwise remove.

```shell
rdd run kubectl patch clusters.provisioning.cattle.io <name> --namespace fleet-default --type merge --patch '{"metadata":{"finalizers":null}}'
```

## Not supported

The page doesn't offer upgrades. A client that changes `spec.version` while Rancher Manager is installed gets one anyway, because RDD updates the `rancher` `HelmChart` and helm-controller upgrades the release. RDD doesn't check the new version against the App's Kubernetes version first.

## Tests

The package's envtest tests run the install and uninstall steps against an API server that has stand-ins for the CRDs of k3s, cert-manager, Rancher and CAPI, without k3s or Rancher themselves.

`bats/tests/35-capi-controllers/rancher-manager.bats` installs community Rancher Manager into the App's k3s cluster. It uses Kubernetes 1.36.6, because Rancher 2.15's charts require Kubernetes older than 1.37, and gives the VM 6 GiB of memory. It checks that Rancher answers `/ping` at its URL from the host and that the status holds the first-login password. After the uninstall, it checks that RDD's `HelmChart` objects, `cattle-system`, `fleet-local` and `cert-manager`, the CRDs of Rancher, CAPI and cert-manager, and the Leases of Rancher and cert-manager in `kube-system` are gone. A second install, after the test plants a stale cert-manager Lease, must succeed with helm-controller's first install Job. Before the second uninstall, the test creates an `Issuer` and a `Certificate`, and the uninstall must keep cert-manager and list both in `keptFor`. The file fails at setup when anything on the host listens on port 443. CI runs it on macOS with the rest of the `bats-capi` suite.

The tests don't provision a downstream cluster, so they don't cover `DeleteClusters` with real node VMs.
