// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limavm

import (
	"context"
	"errors"
	"fmt"

	"github.com/lima-vm/lima/v2/pkg/driverutil"
	"github.com/lima-vm/lima/v2/pkg/limatype"
	"github.com/lima-vm/lima/v2/pkg/limayaml"
	"github.com/lima-vm/lima/v2/pkg/registry"

	"k8s.io/utils/ptr"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/hostinfo"
)

// validateLimaVMUniqueName validates that the LimaVM name is unique across all namespaces.
// This is critical because LimaVM names correspond to actual VM instances on the host system,
// which must be unique.
func validateLimaVMUniqueName(ctx context.Context, c client.Client, limavm *v1alpha1.LimaVM) error {
	// List all LimaVMs across all namespaces
	limavmList := &v1alpha1.LimaVMList{}
	if err := c.List(ctx, limavmList, &client.ListOptions{}); err != nil {
		return fmt.Errorf("failed to list LimaVMs for uniqueness check: %w", err)
	}

	// Check for name conflicts across all namespaces
	for _, existingVM := range limavmList.Items {
		// Skip if it's the same resource (UPDATE operation)
		if existingVM.UID == limavm.UID {
			continue
		}

		// Check if another instance with the same name exists
		if existingVM.Name == limavm.Name {
			return fmt.Errorf("LimaVM name %q is already used in namespace %q; LimaVM names must be unique across all namespaces",
				limavm.Name, existingVM.Namespace)
		}
	}

	return nil
}

// validateLimaVM validates a complete LimaVM object and returns warnings.
// Template validation is now handled by the ConfigMap admission webhook,
// so we only validate LimaVM-specific concerns here (like cross-namespace name uniqueness).
func validateLimaVM(ctx context.Context, c client.Client, limavm *v1alpha1.LimaVM) ([]string, error) {
	if limavm == nil {
		return nil, errors.New("limavm object cannot be nil")
	}

	var warnings []string

	// Skip validation if the object is being deleted
	// During deletion, the controller removes finalizers and may have already deleted owned resources
	if !limavm.DeletionTimestamp.IsZero() {
		return warnings, nil
	}

	if err := validateLimaVMUniqueName(ctx, c, limavm); err != nil {
		return warnings, err
	}

	return warnings, nil
}

// loadTemplateData loads and validates the template data map from a ConfigMap,
// and returns the loaded template.
func loadTemplateData(ctx context.Context, data map[string]string) (*limatype.LimaYAML, error) {
	templateData, exists := data[v1alpha1.TemplateConfigMapKey]
	if !exists {
		return nil, fmt.Errorf("template ConfigMap must have a %q data entry", v1alpha1.TemplateConfigMapKey)
	}
	if templateData == "" {
		return nil, fmt.Errorf("%q data cannot be empty", v1alpha1.TemplateConfigMapKey)
	}

	// Call the Lima validator
	y, err := limayaml.Load(ctx, []byte(templateData), "")
	if err != nil {
		return nil, fmt.Errorf("failed to parse template: %w", err)
	}
	// Second parameter controls whether to log warnings via logrus.Warn
	if err := limayaml.Validate(y, false); err != nil {
		return nil, fmt.Errorf("failed to validate template: %w", err)
	}

	return y, nil
}

// templateHostTypes returns the template's VM type and mount type. When the
// template leaves vmType unset, it sets y.VMType to Lima's default for the
// template's arch. An unset mount type comes back empty. It rejects a VM type
// that Lima does not know.
func templateHostTypes(y *limatype.LimaYAML) (vmType, mountType string, err error) {
	if err := driverutil.ResolveVMType(y); err != nil {
		return "", "", err
	}
	return *y.VMType, ptr.Deref(y.MountType, ""), nil
}

// sameHostFields reports whether each of vmType, arch and mountType is unset
// in both y and old, or set to the same value in both. These fields decide the
// template's VM type and mount type. An empty vmType counts as set, because
// Lima's VM type resolution rejects it but defaults an unset one. Arch is
// never unset here, because limayaml.Load fills it in.
func sameHostFields(y, old *limatype.LimaYAML) bool {
	return ptr.Equal(y.VMType, old.VMType) &&
		ptr.Equal(y.Arch, old.Arch) &&
		ptr.Equal(y.MountType, old.MountType)
}

// checkTemplateHostTypes rejects a template whose VM type the host does not
// offer or cannot run right now, or whose mount type the VM type does not
// accept. Lima reports these only once the LimaVM exists, when its driver
// prepares the instance. When old is not nil, it checks only when the
// template's vmType, arch or mountType differs from old's.
func checkTemplateHostTypes(types func() []hostinfo.VMType, y, old *limatype.LimaYAML) error {
	// Compare the fields of the loaded templates before Lima resolves the VM
	// type. Resolving fails when Lima no longer knows the VM type, such as
	// an external driver that has since been removed. An update that leaves
	// these fields alone passes even then.
	if old != nil && sameHostFields(y, old) {
		return nil
	}
	vmTypeSet := y.VMType != nil
	vmType, mountType, err := templateHostTypes(y)
	if err != nil {
		return fmt.Errorf("failed to validate template: %w", err)
	}
	// hostinfo lists only the drivers built into rdd, so the check skips an
	// external driver.
	if registry.CheckInternalOrExternal(vmType) == registry.External {
		return nil
	}
	if err := hostinfo.CheckVMType(types(), vmType); err != nil {
		if vmTypeSet {
			return fmt.Errorf("failed to validate template: vmType %w", err)
		}
		return fmt.Errorf("failed to validate template: the template doesn't set vmType, and Lima's default %w", err)
	}
	if err := hostinfo.CheckMountType(vmType, mountType); err != nil {
		return fmt.Errorf("failed to validate template: mountType %w", err)
	}
	return nil
}
