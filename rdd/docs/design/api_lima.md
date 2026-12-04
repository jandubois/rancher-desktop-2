# Lima API

The `lima.rancherdesktop.io` API group includes resources managed by Lima, including `LimaVM`, `LimaDisk`, and `LimaNetwork`.

## LimaVM

A `LimaVM` resource represents a VM managed by this `rdd` instance.

`LimaVM` resources can be created in different namespaces, but the VM names must be unique across the whole `rdd` instance.

Grouping VMs in namespace is useful for creating snapshots of related VMs, and for managing the lifecycle to stop or delete all VMs inside a namespace.

### Example `LimaVM` object

```yaml
apiVersion: lima.rancherdesktop.io/v1alpha1
kind: LimaVM
metadata:
  name: alpine
  namespace: default
  annotations:
    lima.rancherdesktop.io/resetRequested: "2025-10-12T08:00:00Z"
    lima.rancherdesktop.io/restartRequested: "2025-10-12T10:30:00Z"
spec:
  running: true
  templateRef:
    name: alpine
    namespace: lima-templates
  params:
    DOCKER_ROOTFUL: "true"
status:
  templateConfigMap: alpine-template
  observedTemplateResourceVersion: "12345"
  restartNeeded: false
  restartCount: 3
  portForwards:
  - protocol: tcp
    hostIP: 127.0.0.1
    hostPort: 8080
    guestIP: 0.0.0.0
    guestPort: 8080
  cpus: 4
  memory: 4Gi
  disk: 100Gi
  conditions:
  - type: Created
    status: "True"
    reason: Created
    message: Lima instance created successfully
  - type: Running
    status: "True"
    reason: Started
    message: Lima instance started successfully
```

- **metadata.annotations**: Request actions from the reconciler. All annotations use the `lima.rancherdesktop.io/` prefix.

    | Annotation | Description |
    |------------|-------------|
    | `restartRequested` | Triggers a restart. The reconciler translates the annotation to `status.restartNeeded` and removes it. Set to any value (e.g., a timestamp). |
    | `resetRequested` | Triggers a reset: delete the instance and recreate it with the same template and params. Set to any value. |

- **spec.running**: Set to `true` when the instance should be running, set to `false` when it should be stopped.

- **spec.templateRef**: Specifies the `lima.yaml` template for the machine. The template must pass Lima validation or the `LimaVM` creation will fail. 

    The template is stored in a ConfigMap under the `template` key. The default for `spec.templateRef.namespace` is the same as `metadata.namespace`.

    The template can reference base templates and provision scripts, as Lima templates do. A probe's script has to be inline, because Lima doesn't embed a probe's `file:` reference. A `template:` name, such as `template:_images/ubuntu`, resolves to a ConfigMap in the `lima-templates` namespace. A relative or absolute path resolves to a ConfigMap in the `spec.templateRef` namespace. Only ConfigMaps labeled `lima.rancherdesktop.io/template-library: "true"` can be referenced, and each one's `lima.rancherdesktop.io/template-path` annotation gives its path, such as `common.yaml`. A path reference must spell that path exactly, extension included. A namespace can hold only one ConfigMap for each path. `http(s):` and `github:` references are fetched as `limactl` fetches them.

    rdd writes Lima's stock templates into `lima-templates` at every start. It rewrites any stock template that was edited, and takes over any other ConfigMap at a stock template's path. So if you add your own template to `lima-templates` and a later Lima release ships one at the same path, rdd replaces yours. To change a stock template, copy it into the `spec.templateRef` namespace under its own path and reference it by that path.

    The `LimaVM` controller will create a new ConfigMap (in `metadata.namespace`) with the `metadata.name` and a `"-template"` suffix to store the validated template, with every reference embedded. This name is stored under `status.templateConfigMap`. The original `spec.templateRef` source is never accessed again after this, and can be modified or deleted without affecting the `LimaVM` resource. The `spec.templateRef` is immutable after creation and is only documentation.

    The `status.templateConfigMap` can be modified, but must pass Lima validation for the update to succeed. If `spec.running` is `true` and the template has changed, then the instance will be restarted. The `status.templateConfigMap` cannot be deleted, except by deleting the `LimaVM` resource itself, which will clean up owned resources automatically.

    Admission also rejects a template whose VM type the host doesn't offer or can't run, or whose mount type that VM type doesn't accept, so a dry run reports the problem before the `LimaVM` exists. A template without `vmType` is checked as Lima's default for the host and the template's arch, and a template that names an external driver is not checked. An update is checked only when it changes the template's `vmType`, `arch` or `mountType`, so a VM whose type later stops being available can still have its template edited, and can still be deleted.

    A larger `disk` size in the template takes effect at the instance's next start, when the controller grows the disk as `limactl start` does. Lima cannot shrink a disk, so a smaller size fails the start and sets `Running` to `False` with reason `StartFailed`.

    When the first image for the instance's arch has a location starting with `embedded:`, the controller uses the distro image built into the binary that runs it, `rdd` or a standalone `lima-controller`. That image is the raw disk image, or on Windows the rootfs tarball that WSL2 imports. A binary built without the image fails to create such an instance and sets `Created` to `False` with reason `CreateFailed`. Lima downloads and decompresses any other image itself, and needs `xz` on the host for an `.xz` one.

- **spec.params**: Override `spec.params` settings in the template. These values will be merged with the template before validation, and when creating/updating the `lima.yaml` file of the actual instance on disk.

    If the template provisioning scripts are properly parameterized, then the instance settings can be modified by just updating `spec.params`, which is simpler than modifying the `template` inside the ConfigMap. If `spec.running` is `true` then changing `spec.params` will restart the instance.

- **status.templateConfigMap**: Name of the ConfigMap containing the validated template. The reconciler creates this ConfigMap after copying and validating the template from `spec.templateRef`. This ConfigMap is owned by the LimaVM and deleted automatically when the LimaVM is deleted.

- **status.observedTemplateResourceVersion**: Tracks the `resourceVersion` of the template ConfigMap last applied to the instance. When this differs from the ConfigMap's current `resourceVersion`, the reconciler compares the on-disk template with the ConfigMap data. If they differ, it writes the new template and restarts the instance (if running). For running instances, the version update is deferred until the restart completes, so observers can wait on this field to confirm that a template change has been fully applied. If the template data is identical (e.g. a label-only ConfigMap update), it records the new version without restarting.

- **status.restartNeeded**: Indicates a restart has been requested but not yet executed. The reconciler sets this field when it processes a `restartRequested` annotation or detects a template change on a running instance. The reconciler clears the flag when stopping the instance (before the restart begins), not after the restart completes. When the instance is already stopped, the reconciler clears the flag immediately. When the instance is starting, the reconciler waits for boot to finish before stopping.

- **status.restartCount**: Tracks how many times the instance has reached the Running state. The reconciler increments this counter each time it sets `Running=True/Started`. Because the next value is predictable, callers can use `kubectl wait --for=jsonpath` to block until a restart completes — something `lastTransitionTime` cannot support since `kubectl wait` matches exact values, not comparisons.

- **status.portForwards**: Lists the guest ports forwarded to the host, sorted by host port. Each entry has `protocol` (`tcp` or `udp`), `hostIP`, `hostPort`, `guestIP`, and `guestPort`. The reconciler builds the list from the `portForward` events in the hostagent's event stream, and clears it whenever the instance is neither starting nor running. When a guest process listens on a port over both IPv4 and IPv6, the port shows up twice, once per guest address, with the same host address. For a TCP port on macOS and Linux, only one of the two host listeners can bind that address, but the list keeps both entries.

    The list leaves out socket forwards, such as the Docker and containerd sockets in the App's template. Lima forwards a guest socket without an event, and rdd skips a forward whose host address is a socket path. The list also leaves out `static: true` rules, because Lima sets them up without events. Lima reports a forward before it binds the host port and doesn't report a failed bind, so a host port held by another process still shows up in the list. On Windows, host-switch forwards container and Kubernetes service ports, and the list doesn't include them.

    To print the App VM's list:

    ```shell
    rdd ctl get limavm rd --namespace rancher-desktop --output jsonpath='{range .status.portForwards[*]}{.protocol} {.hostIP}:{.hostPort} -> {.guestIP}:{.guestPort}{"\n"}{end}'
    ```

- **status.shellSessionOpen**: `true` while rdd has a shell session open in the instance, whether or not a client is attached; absent otherwise. The [shell endpoint](#shell) opens these sessions.

- **status.cpus**, **status.memory**, **status.disk**: The CPU count, memory size and main disk size configured for the instance, after Lima fills in its defaults. The disk size is the configured size, not the space that the disk uses on the host. The reconciler reads them from the instance's `lima.yaml` once the instance exists, and again after each template change. So for a running instance, they show the new values before the restart applies them. On WSL2, where Lima cannot set them per instance, all three stay unset.

- **status.conditions**: Standard Kubernetes conditions tracking the LimaVM state.

    | Type      | Status    | Reason         | Description                                                  |
    |-----------|-----------|----------------|--------------------------------------------------------------|
    | `Created` | `Unknown` | `Pending`      | Reconciler has seen the resource; creation not yet attempted |
    | `Created` | `True`    | `Created`      | Lima instance exists on disk and is ready                    |
    | `Created` | `False`   | `CreateFailed` | Instance creation or preparation failed                      |
    | `Running` | `False`   | `Starting`     | Hostagent launched, VM booting                               |
    | `Running` | `True`    | `Started`      | Lima instance is running                                     |
    | `Running` | `False`   | `Stopped`      | Lima instance is stopped                                     |
    | `Running` | `False`   | `StartFailed`  | Lima instance failed to start                                |
    | `Running` | `False`   | `StopFailed`   | Lima instance failed to stop cleanly                         |

    ```mermaid
    stateDiagram-v2
      [*] --> Created=Unknown/Pending: Resource created
      Created=Unknown/Pending --> Created=True/Created: Lima instance created
      Created=Unknown/Pending --> Created=False/CreateFailed: Creation failed
      Created=True/Created --> Running=False/Starting: Hostagent launched
      Running=False/Starting --> Running=True/Started: VM running
      Running=False/Starting --> Running=False/StartFailed: Start failed
      Running=True/Started --> Running=False/Stopped: VM stopped
      Running=True/Started --> Running=False/StopFailed: Stop failed
    ```

    The App reconciler forwards each `Running` reason ending in `Failed`, with its `message`, to the App's `Settled` condition (see [App API](api_app.md)). Name new failure reasons so App consumers can read them directly.

Deleting a `LimaVM` object triggers the finalizer to force-stop the running instance, delete the Lima instance from disk, and remove the template ConfigMap. Users who want a graceful shutdown should stop the instance before deleting it.

#### Future: Grace Period Support

Similar to pod deletion, `LimaVM` deletion could honor `metadata.deletionGracePeriodSeconds`:

1. `rdd ctl delete limavm foo --grace-period=30` sets the grace period on the resource
2. The reconciler starts a graceful shutdown (similar to SIGTERM for containers)
3. After the grace period expires, the reconciler forces shutdown (similar to SIGKILL)
4. `--grace-period=0` would skip graceful shutdown entirely

A similar mechanism should apply to stopping instances via `spec.running = false`. An annotation like `lima.rancherdesktop.io/stopGracePeriod` could control how long to wait before forcing the stop.

The `rdd limavm` commands would support:
- `rdd limavm stop foo --force` - skip graceful shutdown (equivalent to `--grace-period=0`)
- `rdd limavm delete foo --force` - skip graceful shutdown before deletion
- `rdd limavm stop foo --grace-period=30` - wait up to 30 seconds before forcing
- `rdd limavm delete foo --grace-period=30` - wait up to 30 seconds before forcing deletion

Currently, the reconciler force-stops the instance on deletion. Graceful shutdown on delete could be added via the grace period mechanism described above.

### Shell

An endpoint at `/passthrough/limavm/shell/${namespace}/${name}` opens an interactive shell in the instance. [Terminal sessions](terminal-sessions.md) describes the endpoint, its wire format, and how sessions outlive their clients.

### Logs

An endpoint at `/passthrough/limavm/logs/${namespace}/${name}` streams the instance's host agent log, `ha.stderr.log`, over a WebSocket. rdd sends each line of the log, with its newline, as one binary message and discards any message from the client.

The endpoint takes two query parameters.

| Parameter | Description | Default |
|-----------|-------------|---------|
| `tail` | Start with the log's last N lines, where N is a non-negative integer. | The whole log |
| `follow` | Keep the stream open and send lines as the host agent writes them. | `true` |

A followed stream waits for a log that doesn't exist yet, such as the log of an instance that has never started. With `follow=false`, the stream closes at once instead. rdd renames the log whenever the instance starts, and a followed stream then sends the rest of the old log and goes on with the new log from its first line. The stream checks for a new log four times a second. So if rdd replaces a log less than a quarter of a second after creating it, the stream can skip that log.

A followed stream sends a line once the host agent ends it with a newline. The stream sends an unfinished last line only when rdd renames the log, or at the end of the log with `follow=false`, and it adds the missing newline.

A followed stream stays open after its LimaVM is deleted, until the client closes it. If a LimaVM with the same name is created, in any namespace, the stream goes on with that LimaVM's log.

Before it upgrades the connection to a WebSocket, rdd answers an invalid path or parameter with HTTP status 400, a LimaVM that doesn't exist with 404, and a failure to read the LimaVM with 500. When reading the log fails after the upgrade, rdd closes the WebSocket with code 1011 and the error message, cut to its first 123 bytes.

### LimaVM Component Interactions

```mermaid
sequenceDiagram
    participant User
    participant MW as Mutating Webhook
    participant VW as ConfigMap Validator
    participant R as Reconciler
    participant F as Finalizer
    participant Lima as Lima Instance

    User->>MW: Create LimaVM
    MW->>MW: Validate name uniqueness
    MW->>VW: Create template ConfigMap
    VW->>VW: Validate template YAML and its VM type
    MW->>MW: Add finalizer to LimaVM
    MW-->>User: LimaVM created

    R->>R: Set Created=Unknown
    R->>R: Set owner ref on ConfigMap
    R->>R: Set status.templateConfigMap
    R->>Lima: Create instance
    R->>R: Extract embedded image
    R->>Lima: Prepare (download, disks)
    R->>R: Set Created=True
    R->>R: Set status.cpus, memory, disk

    User->>R: Set spec.running=true
    R->>R: Set Running=False (Starting)
    R->>Lima: Launch hostagent + watcher
    Lima-->>R: Watcher: hostagent running
    R->>R: Set Running=True (Started)

    User->>R: Set spec.running=false
    R->>Lima: Stop
    R->>R: Set Running=False

    User->>R: Delete LimaVM
    R->>F: Run finalizer
    F->>Lima: Stop and delete
    F->>F: Delete owned ConfigMap
    F->>F: Remove finalizer
```

| Component | Responsibility | Hands off to |
|-----------|---------------|--------------|
| **Mutating Webhook** | Creates template ConfigMap, adds finalizer, validates name uniqueness | ConfigMap Validator |
| **ConfigMap Validator** | Validates template YAML, checks its VM type and mount type against the host, blocks deletion of in-use templates | Reconciler |
| **Reconciler** | Sets owner reference, creates Lima instance, manages running state | Finalizer (on deletion) |
| **Finalizer** | Stops and deletes Lima instance, cleans up owned resources | — |

The mutating webhook creates the ConfigMap during admission, but cannot set an owner reference because Kubernetes has not yet assigned the LimaVM a UID. The reconciler sets the owner reference on its first run. This two-phase setup enables the finalizer to discover and clean up owned resources automatically.

A `.preparing` sentinel file marks preparation in progress. If a reconcile fails after creating the instance but before updating the status, the next reconcile detects the sentinel and cleans up the incomplete instance.

A watcher goroutine monitors each hostagent process. If the hostagent crashes, the watcher detects the exit and triggers a reconcile, which restarts the instance. If the control plane itself crashes, the reconciler detects orphaned hostagents (running without a watcher) on restart, sends SIGTERM to allow a graceful shutdown, falls back to SIGKILL after 30 seconds, and starts fresh. See [Running State Lifecycle](#running-state-lifecycle) for details.

### Running State Lifecycle

The reconciler manages the hostagent process for each `LimaVM`. A watcher goroutine monitors the hostagent and triggers reconciles on state changes. The reconciler reads the watcher's in-memory phase and port-forward set, and writes the Kubernetes conditions and `status.portForwards`. The watcher never writes the status itself.

#### Normal Start

The user sets `spec.running=true`. The reconciler launches a hostagent and starts a watcher goroutine that tails the hostagent's event stream.

```mermaid
sequenceDiagram
    participant U as User
    participant R as Reconciler
    participant W as Watcher
    participant HA as Hostagent

    U->>R: Set spec.running=true
    R->>R: Set Running=False/Starting
    R->>HA: Start hostagent process
    R->>W: Start watcher goroutine
    HA-->>W: Event: SSH port ready
    HA-->>W: Event: Running=true
    W->>R: Enqueue reconcile (phase=Running)
    R->>R: Increment restartCount + Set Running=True/Started
```

#### Normal Stop

The user sets `spec.running=false`. The reconciler stops the hostagent gracefully (SIGINT with 30-second timeout) and cleans up the watcher.

```mermaid
sequenceDiagram
    participant U as User
    participant R as Reconciler
    participant W as Watcher
    participant HA as Hostagent

    U->>R: Set spec.running=false
    R->>HA: StopGracefully (SIGINT)
    HA-->>W: Event: Exiting
    HA->>HA: Exit
    R->>W: Stop watcher
    R->>R: Set Running=False/Stopped
```

#### Crash Recovery

The hostagent crashes (killed or exits unexpectedly). The watcher detects the process exit via `haCmd.Wait()` and triggers a reconcile. The reconciler restarts the instance.

```mermaid
sequenceDiagram
    participant R as Reconciler
    participant W as Watcher
    participant HA as Hostagent

    HA->>HA: Crash (SIGKILL, panic, etc.)
    W->>W: haCmd.Wait() returns
    W->>W: Set phase=Stopped
    W->>R: Enqueue reconcile
    R->>R: Set Running=False/Starting
    R->>HA: Start new hostagent
    R->>W: Start new watcher
    HA-->>W: Event: Running=true
    W->>R: Enqueue reconcile (phase=Running)
    R->>R: Increment restartCount + Set Running=True/Started
```

#### Orphan Recovery (Control Plane Restart)

The control plane crashes. Hostagents survive (own process group). On restart, the reconciler has no watcher state. It detects orphaned hostagents via `store.Inspect()`, sends SIGTERM to allow a graceful shutdown (falling back to SIGKILL after 30 seconds), and starts fresh with a watcher.

```mermaid
sequenceDiagram
    participant R as Reconciler
    participant W as Watcher
    participant HA as Hostagent
    participant S as store.Inspect

    Note over R: Control plane restarts (no watcher state)
    R->>S: Inspect instance
    S-->>R: Status=Running (orphaned hostagent)
    R->>HA: Kill orphaned hostagent (SIGTERM→SIGKILL)
    R->>R: Requeue
    R->>S: Inspect instance
    S-->>R: Status=Stopped
    R->>R: Set Running=False/Starting
    R->>HA: Start new hostagent
    R->>W: Start new watcher
    HA-->>W: Event: Running=true
    W->>R: Enqueue reconcile (phase=Running)
    R->>R: Increment restartCount + Set Running=True/Started
```

#### Restart

The user (or CLI) sets the `restartRequested` annotation. The reconciler translates it to `status.restartNeeded` in two cycles (status first, then annotation removal), stops the instance, and lets the normal start logic bring it back up.

```mermaid
sequenceDiagram
    participant U as User
    participant R as Reconciler
    participant W as Watcher
    participant HA as Hostagent

    U->>R: Set restartRequested annotation
    R->>R: Set status.restartNeeded=true
    R->>R: Remove annotation
    R->>HA: StopGracefully (SIGINT)
    R->>W: Stop watcher
    R->>R: Clear restartNeeded + Set Running=False/Stopped
    Note over R: Next reconcile: shouldRun && !isRunning
    R->>R: Set Running=False/Starting
    R->>HA: Start new hostagent
    R->>W: Start new watcher
    HA-->>W: Event: Running=true
    W->>R: Enqueue reconcile (phase=Running)
    R->>R: Increment restartCount + Set Running=True/Started
```

#### Graceful Shutdown

The control plane shuts down. Hostagents run in their own process groups so they survive the control plane's exit. This allows the shutdown runnable to send SIGINT and wait for each hostagent to flush data and exit cleanly. If a hostagent were killed with the service, it could lose unsaved state. The shutdown runnable sends SIGINT first; hostagents that do not exit within 30 seconds receive SIGKILL.

```mermaid
sequenceDiagram
    participant M as Manager
    participant SR as Shutdown Runnable
    participant W as Watcher
    participant HA as Hostagent

    M->>M: Context cancelled
    M->>SR: Run shutdown
    loop Each running hostagent
        SR->>HA: SIGINT
        alt Exits within 30s
            HA->>HA: Graceful exit
        else Still alive after 30s
            SR->>HA: SIGKILL
        end
    end
    SR->>W: Cancel all watchers
```

## LimaDisk

While a `LimaVM` object is specific to an OS, a `LimaDisk` object is just an `ext4` filesystem that can be copied between host operating systems. (Needs verification!)

## LimaNetwork

TBD

See [WSL2 Networking](networking.md) for how the opensuse distro gets network connectivity on Windows via a virtual L2 network over AF_VSOCK.
