# Lima VM template for BATS tests. It boots the distro image embedded in rdd,
# as the App's template does, so no test downloads one.
#
# Usage in test files:
#   VM_TEMPLATE=$(vm_template)
# Supports RDD_VM_TYPE and RDD_MOUNT_TYPE on Unix (they expand to
# `vmType: <value>` and `mountType: <value>` when set).
# The optional argument replaces the body of the `containerd:` key. Without
# it, the template turns containerd off.

vm_template() { # [containerd-body]
    local containerd=${1:-$'  system: false\n  user: false'}
    if is_windows; then
        cat <<YAML
vmType: wsl2
images:
- location: embedded:///distro.tar.xz
mountType: wsl2
containerd:
${containerd}
YAML
    else
        cat <<YAML
images:
- location: embedded:///distro.raw.xz
${RDD_VM_TYPE:+vmType: ${RDD_VM_TYPE}}
${RDD_MOUNT_TYPE:+mountType: ${RDD_MOUNT_TYPE}}
containerd:
${containerd}
YAML
    fi
}

# builtin_vm_type prints the VM type that HostInfo lists on every host of this
# platform. The App's VM runs under it when neither the App spec nor
# RDD_VM_TYPE sets a type.
builtin_vm_type() {
    if is_windows; then
        echo wsl2
    elif [[ $(uname -s) == Darwin ]]; then
        echo vz
    else
        echo qemu
    fi
}

# builtin_mount_type prints the default mount type of builtin_vm_type.
builtin_mount_type() {
    if is_windows; then
        echo wsl2
    elif [[ $(uname -s) == Darwin ]]; then
        echo virtiofs
    else
        echo 9p
    fi
}
