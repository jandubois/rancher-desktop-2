# LimaVM Commands

## `rdd limavm`

This command is similar to `limactl`, but uses `rdd` to create/start/stop/delete VM instances. It is a convenience command to work with other VMs and not needed to operate the Rancher Desktop app. It is hidden (like `rdd ctl`) unless `rdd` is running in developer mode.

### `rdd limavm create NAME TEMPLATE --namespace NAMESPACE`

Create a new `LimaVM` instance `NAME` in `NAMESPACE` (or `default`) using `TEMPLATE`.

`TEMPLATE` should be the name of a ConfigMap inside the `NAMESPACE` where the resource should be created. It will be used as the `spec.templateRef.name` in the `LimaVM` resource. Referencing a ConfigMap in a different namespace is currently not supported and requires the use of `rdd ctl apply` instead.

The `create` command will treat `TEMPLATE` as a local filename if it isn't a valid ConfigMap name (a DNS-1123 subdomain), for example because it contains a `/` or an uppercase letter. So a file such as `ubuntu.yaml` in the current directory needs the path `./ubuntu.yaml`; otherwise the command takes `ubuntu.yaml` as the name of a ConfigMap. For a file, the `create` command will create a ConfigMap in `NAMESPACE` called `NAME`. It will store the file's content unchanged inside that ConfigMap and use it as the `spec.templateRef`. When rdd creates the `LimaVM`, it stores the template, with every reference embedded, in a separate `NAME-template` ConfigMap (see [LimaVM](api_lima.md#limavm)). If a ConfigMap called `NAME` already exists, then the `create` command will fail. If `LimaVM` creation succeeds, then ownership of this ConfigMap is transferred to the `LimaVM` resource, and it will be deleted when the `LimaVM` instance is deleted. But when the command fails, then any ConfigMap created from a file is deleted immediately.

But if `TEMPLATE` starts with `template:`, such as `template:default`, the `create` command doesn't read a file. The ConfigMap called `NAME` then holds the single line `base: TEMPLATE`, and rdd resolves that name against Lima's stock templates in the `lima-templates` namespace when it creates the `LimaVM`. `rdd limavm templates` lists the names. Ownership and cleanup of the ConfigMap work as for a file.

- `--start` (default `false`): Set `spec.running=true` to start the VM immediately after creation.
- `--wait` (default `true`): When used with `--start`, wait until the Running condition becomes True before returning.
- `--timeout` (default `5m`): Maximum time to wait. A value of `0` waits indefinitely. Accepts Go duration strings (e.g., `30s`, `5m`). If the deadline expires, `rdd` exits with code 4.

### `rdd limavm templates [--all]`

List the names of the Lima templates, one per line and without the `template:` prefix. `rdd limavm create NAME template:NAME` accepts each of them. Like `limactl create --list-templates`, the list leaves out the internal base templates, whose names start with `_`.

By default, the list leaves out the names that end in a version number, such as `fedora-45` and `ubuntu-24.04`. Most distributions also have a name without a version, such as `fedora`, which is an alias of one of the versioned templates. With `--all`, the list includes the versioned names and leaves out the aliases, because each alias is a copy of another template in the list.

The names come from the template library in the `lima-templates` namespace, which holds Lima's stock templates and any library ConfigMaps that users added. The command doesn't start the control plane. While the control plane is stopped, it lists only the stock templates that rdd embeds, and says so on stderr.

### `rdd limavm start NAME`

Set `spec.running` of the specified instance to `true`. There is no `--namespace` option because `LimaVM` names are globally unique (within the control plane).

- `--wait` (default `true`): Wait until the Running condition becomes True before returning.
- `--timeout` (default `5m`): Maximum time to wait. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.

### `rdd limavm stop NAME`

Set `spec.running` of the specified instance to `false`.

- `--wait` (default `true`): Wait until the Running condition becomes False before returning.
- `--timeout` (default `5m`): Maximum time to wait. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.

### `rdd limavm delete NAME`

Stop and delete the instance. The `LimaVM` resource deletion triggers cleanup of all owned resources: the `status.templateConfigMap`, and the `spec.templateRef.name` template if `rdd limavm create` created it.

- `--wait` (default `true`): Wait until the resource is fully deleted before returning.
- `--timeout` (default `5m`): Maximum time to wait. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.

### `rdd limavm params NAME1=VALUE1 NAME2=VALUE2`

Create/update/delete `spec.params` values. New entries are created as needed. Assigning an empty string will remove the name.

The `status.templateConfigMap` will be combined with the updated `spec.params` and needs to pass Lima validation. Otherwise, the update will be rejected.

If `spec.running` is true, then the instance will be restarted if `spec.params` have changed.

### `rdd limavm reset NAME`

Set `lima.rancherdesktop.io/resetRequested` annotation to the current timestamp. This tells the reconciler to delete the existing instance (stopping it, if necessary), and then recreate it using the same `status.templateConfigMap` and `spec.params` template.

### `rdd limavm restart NAME`

Set `lima.rancherdesktop.io/restartRequested` annotation and `spec.running=true` in a single patch. The annotation tells the reconciler to stop the instance if it is running; setting `spec.running=true` ensures the instance starts afterward, even if it had been stopped initially.

- `--wait` (default `true`): Wait until `status.restartCount` increments (the instance has fully restarted) before returning.
- `--timeout` (default `5m`): Maximum time to wait. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.

### `rdd limavm shell NAME CMD`

Runs `CMD` inside a shell in the `NAME` instance, or opens an interactive shell if `CMD` is omitted.

`rdd` sets the instance's `spec.running` to `true` if it is `false`, then waits until the instance is ready for ssh before it runs `CMD`. A Linux guest outside plain mode is ready once Lima's boot scripts have written `/run/lima-ssh-ready` and have not scheduled a reboot. A plain Linux instance is ready once ssh connects and no reboot is scheduled. A macOS or FreeBSD guest is ready once ssh connects.

The boot script that can end the user's login sessions writes `/run/lima-ssh-ready` as its last step, before provisioning starts, so `rdd` does not wait for provisioning unless a restart is pending. If that script fails, the file never appears, and only `--wait=false` runs `CMD` on the instance.

An instance is not ready while a restart is pending or its `Running` condition is `Unknown`, because in both cases the controller is about to stop or start it. For a restart, the controller lets a boot in progress finish first, so in that case `rdd` waits for provisioning too.

`rdd` does not start the App's VM, because the App controller resets that VM's `spec.running` to match the App. For a stopped App VM, `rdd` fails and tells you to run `rdd start` instead.

- `--wait` (default `true`): Wait until the instance is ready for ssh before running `CMD`. With `--wait=false`, `rdd` still starts a stopped instance but runs `CMD` right away. On an instance that is still booting, `CMD` fails if ssh does not work yet, and Lima's boot scripts can end its session partway.
- `--timeout` (default `5m`): With `--wait`, the maximum time for starting and waiting together. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.

### `rdd limavm logs NAME`

Show hostagent logs for the `NAME` instance.

- `--stdout` (`-o`): Print stdout instead of stderr (default is stderr)
- `--follow` (`-f`): Follow log output
