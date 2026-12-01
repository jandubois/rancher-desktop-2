# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

load '../../helpers/load'

local_setup_file() {
    setup_rdd_control_plane "container"
}

@test "ContainerCreateRequest accepts only the created and running states" {
    run -1 rdd ctl create --dry-run=server --filename=- <<EOF
apiVersion: containers.rancherdesktop.io/v1alpha1
kind: ContainerCreateRequest
metadata:
  name: paused-request
  namespace: default
spec:
  image: busybox
  state: paused
EOF
    assert_output --partial 'spec.state: Unsupported value: "paused": supported values: "created", "running"'
}

@test "ContainerCreateRequest accepts only Docker's restart policies" {
    run -1 rdd ctl create --dry-run=server --filename=- <<EOF
apiVersion: containers.rancherdesktop.io/v1alpha1
kind: ContainerCreateRequest
metadata:
  name: sometimes-request
  namespace: default
spec:
  image: busybox
  restartPolicy: sometimes
EOF
    assert_output --partial 'spec.restartPolicy: Unsupported value: "sometimes": supported values: "no", "always", "on-failure", "unless-stopped"'
}

@test "ContainerCreateRequest rejects an environment variable name with a dash" {
    run -1 rdd ctl create --dry-run=server --filename=- <<EOF
apiVersion: containers.rancherdesktop.io/v1alpha1
kind: ContainerCreateRequest
metadata:
  name: dash-request
  namespace: default
spec:
  image: busybox
  env:
    MY-VAR: value
EOF
    assert_output --partial 'spec.env: Invalid value'
}
