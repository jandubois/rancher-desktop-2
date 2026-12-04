// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"io/fs"
	"os"
	"strings"
	"time"

	"github.com/spf13/cobra"

	corev1 "k8s.io/api/core/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"

	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/lima/limavm"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/limatemplates"
	service "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/service/cmd"
)

// completionListTimeout limits how long a completion waits for the control
// plane or the guest, since the shell is waiting for it.
const completionListTimeout = 5 * time.Second

// listForCompletion fills list from the control plane, and reports whether it
// could. Completion must not start anything, so it gives up when the control
// plane is not running.
func listForCompletion(list client.ObjectList, opts ...client.ListOption) bool {
	if !service.Running() {
		return false
	}
	c, err := newKubeClient()
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), completionListTimeout)
	defer cancel()
	return c.List(ctx, list, opts...) == nil
}

// completeLimaVMNames completes the name of a LimaVM from the running control
// plane, and describes each with its namespace.
func completeLimaVMNames(_ *cobra.Command, args []string, _ string) ([]string, cobra.ShellCompDirective) {
	var names []string
	list := &limav1alpha1.LimaVMList{}
	if len(args) == 0 && listForCompletion(list) {
		for _, vm := range list.Items {
			names = append(names, vm.Name+"\t"+vm.Namespace)
		}
	}
	return names, cobra.ShellCompDirectiveNoFileComp
}

// completeLimaVMDirs completes the name of a VM that Lima has a directory for.
// It doesn't ask the control plane, so it also finds the VMs while the control
// plane is stopped.
func completeLimaVMDirs(_ *cobra.Command, args []string, _ string) ([]string, cobra.ShellCompDirective) {
	var names []string
	entries, _ := os.ReadDir(instance.LimaHome())
	for _, entry := range entries {
		// Lima keeps its own directories, such as _config, beside the VMs.
		if len(args) == 0 && entry.IsDir() && !strings.HasPrefix(entry.Name(), "_") {
			names = append(names, entry.Name())
		}
	}
	return names, cobra.ShellCompDirectiveNoFileComp
}

// completeNamespaces completes the name of a Namespace of the control plane.
func completeNamespaces(*cobra.Command, []string, string) ([]string, cobra.ShellCompDirective) {
	var names []string
	list := &corev1.NamespaceList{}
	if listForCompletion(list) {
		for _, namespace := range list.Items {
			names = append(names, namespace.Name)
		}
	}
	return names, cobra.ShellCompDirectiveNoFileComp
}

// completeLimaVMTemplates completes the TEMPLATE of `limavm create` with the
// names of the ConfigMaps in --namespace and the `template:` names of the
// template library. TEMPLATE can also be a file, so the shell completes file
// names too.
func completeLimaVMTemplates(cmd *cobra.Command, args []string, _ string) ([]string, cobra.ShellCompDirective) {
	if len(args) != 1 {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	var names []string
	namespace, _ := cmd.Flags().GetString("namespace")
	list := &corev1.ConfigMapList{}
	if listForCompletion(list, client.InNamespace(namespace)) {
		for _, configMap := range list.Items {
			names = append(names, configMap.Name)
		}
	}
	return append(names, libraryTemplateNames()...), cobra.ShellCompDirectiveDefault
}

// libraryTemplateNames returns the `template:` names of the template library.
// When the control plane is not running, it falls back to the stock templates
// that rdd embeds. The library holds those too.
func libraryTemplateNames() []string {
	var paths []string
	list := &corev1.ConfigMapList{}
	if listForCompletion(list, templateLibraryListOptions...) {
		paths = templateLibraryPaths(list)
	} else {
		paths = filePaths(limatemplates.FS())
	}
	return templateNames(paths)
}

// templateLibraryListOptions select the ConfigMaps of the template library.
var templateLibraryListOptions = []client.ListOption{
	client.InNamespace(limavm.TemplateLibraryNamespace),
	client.MatchingLabels{limavm.TemplateLibraryLabel: "true"},
}

// templateLibraryPaths returns the template path of each library ConfigMap in
// list.
func templateLibraryPaths(list *corev1.ConfigMapList) []string {
	var paths []string
	for _, configMap := range list.Items {
		paths = append(paths, configMap.Annotations[limavm.TemplatePathAnnotation])
	}
	return paths
}

// filePaths returns the paths of the files in fsys.
func filePaths(fsys fs.FS) []string {
	var paths []string
	_ = fs.WalkDir(fsys, ".", func(p string, entry fs.DirEntry, err error) error {
		if err == nil && !entry.IsDir() {
			paths = append(paths, p)
		}
		return err
	})
	return paths
}

// templateNames turns library paths into `template:` names.
func templateNames(paths []string) []string {
	var names []string
	for _, p := range paths {
		if name, ok := templateName(p); ok {
			names = append(names, "template:"+name)
		}
	}
	return names
}

// templateName returns the name of the template at the library path p, and
// false when p isn't a template or is an internal base template. As in Lima's
// templatestore.Templates, only ".yaml" files are templates, and the name is
// the path without the extension. Like `limactl create --list-templates`, it
// leaves out the internal base templates, whose names start with "_".
func templateName(p string) (string, bool) {
	name, ok := strings.CutSuffix(p, ".yaml")
	return name, ok && !strings.HasPrefix(name, "_")
}
