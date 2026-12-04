// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limavm

import (
	"context"
	"fmt"
	"runtime"
	"testing"

	"github.com/lima-vm/lima/v2/pkg/limatype"
	"gotest.tools/v3/assert"

	corev1 "k8s.io/api/core/v1"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/hostinfo"
)

// hostCheckValidator returns a ConfigMapValidator whose host offers only the given VM types.
func hostCheckValidator(types ...hostinfo.VMType) *ConfigMapValidator {
	return &ConfigMapValidator{detectVMTypes: func() []hostinfo.VMType { return types }}
}

// templateConfigMap returns a template ConfigMap with the given YAML lines
// in front of a minimal valid template.
func templateConfigMap(lines string) *corev1.ConfigMap {
	return &corev1.ConfigMap{Data: map[string]string{
		v1alpha1.TemplateConfigMapKey: lines + "\nimages: [{location: \"https://example.com/image.qcow2\"}]\n",
	}}
}

func TestConfigMapValidator_ValidateCreate_HostCheck(t *testing.T) {
	t.Parallel()

	// The unavailable type is qemu, which Lima knows on every OS. rdd registers
	// krunkit only on Apple silicon, so elsewhere Lima would reject krunkit as
	// unknown before the host check runs.
	v := hostCheckValidator(
		hostinfo.VMType{Name: "vz", Available: true},
		hostinfo.VMType{Name: "qemu", Reason: "QEMU not found"},
	)
	// The host offers only krunkit, so Lima's default type is not supported.
	krunkitOnly := hostCheckValidator(hostinfo.VMType{Name: "krunkit", Available: true})

	tests := []struct {
		name      string
		validator *ConfigMapValidator
		template  string
		wantErr   string
	}{
		{name: "available type is accepted", validator: v, template: "vmType: vz"},
		{
			name:      "unavailable type is rejected with the reason",
			validator: v,
			template:  "vmType: qemu",
			wantErr:   `failed to validate template: vmType "qemu" is not available on this host: QEMU not found`,
		},
		{
			name:      "type the host does not offer is rejected",
			validator: v,
			template:  "vmType: wsl2",
			wantErr:   `failed to validate template: vmType "wsl2" is not supported on this host`,
		},
		{
			name:      "type Lima does not know is rejected",
			validator: v,
			template:  "vmType: bogus",
			wantErr:   "not a registered driver",
		},
		{
			name:      "unset type is checked as Lima's default",
			validator: krunkitOnly,
			template:  "",
			wantErr: fmt.Sprintf(`failed to validate template: the template doesn't set vmType, and Lima's default %q is not supported on this host`,
				limatype.DefaultDriver()),
		},
		{
			name:      "mount type the VM type does not accept is rejected",
			validator: v,
			template:  "vmType: vz\nmountType: 9p",
			wantErr:   `failed to validate template: mountType "9p" is not supported by vmType "vz"; supported mount types: virtiofs, reverse-sshfs`,
		},
		{name: "mount type the VM type accepts is accepted", validator: v, template: "vmType: vz\nmountType: virtiofs"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := tc.validator.ValidateCreate(context.Background(), templateConfigMap(tc.template))
			if tc.wantErr == "" {
				assert.NilError(t, err)
				return
			}
			assert.ErrorContains(t, err, tc.wantErr)
		})
	}
}

// TestConfigMapValidator_ValidateUpdate_HostCheck tests that an update runs
// the host check only when the template's vmType, arch or mountType changes.
func TestConfigMapValidator_ValidateUpdate_HostCheck(t *testing.T) {
	t.Parallel()

	v := hostCheckValidator(
		hostinfo.VMType{Name: "vz", Available: true},
		hostinfo.VMType{Name: "qemu", Reason: "QEMU not found"},
	)
	ctx := context.Background()

	_, err := v.ValidateUpdate(ctx, templateConfigMap("vmType: qemu\ncpus: 2"), templateConfigMap("vmType: qemu\ncpus: 4"))
	assert.NilError(t, err, "an unchanged VM type is not checked")

	_, err = v.ValidateUpdate(ctx, templateConfigMap("vmType: vz"), templateConfigMap("vmType: qemu"))
	assert.ErrorContains(t, err, `vmType "qemu" is not available on this host`, "a changed VM type is checked")

	_, err = v.ValidateUpdate(ctx, templateConfigMap("vmType: vz"), templateConfigMap("vmType: vz\nmountType: 9p"))
	assert.ErrorContains(t, err, `mountType "9p" is not supported by vmType "vz"`, "a changed mount type is checked")

	_, err = v.ValidateUpdate(ctx, &corev1.ConfigMap{}, templateConfigMap("vmType: qemu"))
	assert.ErrorContains(t, err, `vmType "qemu" is not available on this host`, "the check runs when the old template does not load")

	_, err = v.ValidateUpdate(ctx, templateConfigMap("vmType: bogus\ncpus: 2"), templateConfigMap("vmType: bogus\ncpus: 4"))
	assert.NilError(t, err, "an unchanged VM type that Lima no longer knows is not checked")

	_, err = v.ValidateUpdate(ctx, templateConfigMap("cpus: 2"), templateConfigMap("vmType: \"\"\ncpus: 2"))
	assert.ErrorContains(t, err, "not a registered driver", "an empty vmType is a change from an unset one")

	// Lima's default for a non-native arch is qemu, which this host can't run.
	nonNative := "x86_64"
	if runtime.GOARCH == "amd64" {
		nonNative = "aarch64"
	}
	_, err = v.ValidateUpdate(ctx, templateConfigMap("cpus: 2"), templateConfigMap("arch: "+nonNative+"\ncpus: 2"))
	assert.ErrorContains(t, err, `Lima's default "qemu" is not available on this host`, "a changed arch is checked")
}
