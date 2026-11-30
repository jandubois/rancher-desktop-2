// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"encoding/json"
	"maps"
	"slices"
	"strings"

	"github.com/spf13/cobra"

	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	"sigs.k8s.io/yaml"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/app/app"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/app/k3sversions/controllers"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/base"
)

// embeddedSpecSchema returns the schema for the App's spec from the CRD that
// this binary ships, so `rdd set` can complete without a running control plane.
func embeddedSpecSchema() (*apiextensionsv1.JSONSchemaProps, error) {
	for _, controller := range base.GetAllControllers() {
		if controller.GetName() != app.ControllerName {
			continue
		}
		var crd apiextensionsv1.CustomResourceDefinition
		if err := yaml.Unmarshal([]byte(controller.GetCRDData()), &crd); err != nil {
			return nil, err
		}
		return specSchemaOf(&crd)
	}
	return nil, nil
}

// completeSetProperty completes the PROPERTY=VALUE arguments of `rdd set`:
// first the property name, then the values that it accepts.
func completeSetProperty(_ *cobra.Command, _ []string, toComplete string) ([]string, cobra.ShellCompDirective) {
	schema, err := embeddedSpecSchema()
	if err != nil || schema == nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	path, _, hasValue := strings.Cut(toComplete, "=")
	if !hasValue {
		var completions []string
		for _, property := range listProperties(schema, "") {
			completions = append(completions, property+"=")
		}
		// The value follows directly, so the shell must not add a space.
		return completions, cobra.ShellCompDirectiveNoSpace | cobra.ShellCompDirectiveNoFileComp
	}
	leaf, err := resolvePropertyPath(schema, strings.Split(path, "."))
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	var completions []string
	for _, value := range propertyValues(path, leaf) {
		completions = append(completions, path+"="+value)
	}
	return completions, cobra.ShellCompDirectiveNoFileComp
}

// propertyValues returns the values that a property accepts, when they are a
// known set.
func propertyValues(path string, schema *apiextensionsv1.JSONSchemaProps) []string {
	var values []string
	for _, enum := range schema.Enum {
		var value string
		if err := json.Unmarshal(enum.Raw, &value); err == nil {
			values = append(values, value)
		}
	}
	switch {
	case len(values) > 0:
	case schema.Type == "boolean":
		values = []string{"true", "false"}
	case path == "kubernetes.version":
		if versions, err := controllers.GetVersions(); err == nil {
			values = slices.AppendSeq(slices.Sorted(maps.Keys(versions.Channels)), maps.Keys(versions.Versions))
		}
	}
	return values
}
