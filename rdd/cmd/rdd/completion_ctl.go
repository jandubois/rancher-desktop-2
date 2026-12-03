// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"os"
	"slices"
	"strings"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"

	service "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/service/cmd"
)

// newWaitConditionCompletionCommand returns a stand-in for `ctl wait-condition`.
// ctlAction runs wait-condition itself instead of passing it to kubectl, so
// kubectl's completion doesn't know the subcommand. runDelegatedCompletion adds
// the stand-in to the kubectl command that answers a completion request for
// `ctl`, so that kubectl offers wait-condition as a subcommand name.
// completeWaitConditionAlone uses the stand-in to complete the subcommand's
// flags and arguments.
func newWaitConditionCompletionCommand() *cobra.Command {
	command := &cobra.Command{
		Use:               "wait-condition TYPE/NAME CONDITION[=STATUS]",
		Short:             "Wait for a condition of a resource",
		ValidArgsFunction: completeWaitCondition,
		Run:               func(*cobra.Command, []string) {},
	}
	command.Flags().AddFlagSet(newWaitConditionFlags())
	completeFlag(command, "namespace", completeNamespaces)
	completeFlag(command, "since", completeFixed("startup"))
	completeFlag(command, "reason", completeConditionReason)
	// The subcommand doesn't have a help flag, so completion must not offer
	// the one that Cobra would add.
	command.Flags().Bool("help", false, "")
	_ = command.Flags().MarkHidden("help")
	return command
}

// completeWaitConditionAlone answers a completion request for the words after
// `ctl wait-condition`. It runs the stand-in under a parent without flags, so
// that completion doesn't offer kubectl's global flags. The real subcommand
// rejects them.
func completeWaitConditionAlone(request string, words []string) {
	parent := &cobra.Command{
		Use:               "ctl",
		CompletionOptions: cobra.CompletionOptions{DisableDefaultCmd: true},
	}
	parent.AddCommand(newWaitConditionCompletionCommand())
	// Cobra adds the flags of pflag.CommandLine to the root command, which
	// passes them on to every subcommand, and k8s.io/component-base registers
	// --version there.
	pflag.CommandLine.VisitAll(func(flag *pflag.Flag) { flag.Hidden = true })
	os.Args = append([]string{"ctl", request, "wait-condition"}, words...)
	cobra.CheckErr(parent.Execute())
}

// completeWaitCondition completes the TYPE/NAME and then the CONDITION of
// `ctl wait-condition` from the running control plane.
func completeWaitCondition(cmd *cobra.Command, args []string, toComplete string) ([]string, cobra.ShellCompDirective) {
	if len(args) > 1 || !service.Running() {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	config, err := service.GetKubeRestConfig()
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	ctx, cancel := context.WithTimeout(context.Background(), completionListTimeout)
	defer cancel()
	namespace, _ := cmd.Flags().GetString("namespace")
	if len(args) == 0 {
		return completeResource(ctx, config, namespace, toComplete)
	}
	return completeCondition(ctx, config, namespace, args[0], toComplete)
}

// completeResource completes a resource type, and then the names of that type.
func completeResource(ctx context.Context, config *rest.Config, namespace, toComplete string) ([]string, cobra.ShellCompDirective) {
	resourceType, _, hasName := strings.Cut(toComplete, "/")
	if !hasName {
		client, err := discovery.NewDiscoveryClientForConfig(config)
		if err != nil {
			return nil, cobra.ShellCompDirectiveNoFileComp
		}
		// Discovery can fail for some API groups and still return the rest.
		lists, _ := client.ServerPreferredResources()
		var types []string
		for _, list := range lists {
			for _, resource := range list.APIResources {
				if !strings.Contains(resource.Name, "/") && slices.Contains(resource.Verbs, "watch") {
					types = append(types, resource.Name+"/")
				}
			}
		}
		slices.Sort(types)
		// The name follows directly, so the shell must not add a space.
		return slices.Compact(types), cobra.ShellCompDirectiveNoSpace | cobra.ShellCompDirectiveNoFileComp
	}
	list, err := listResource(ctx, config, namespace, resourceType)
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	var names []string
	for _, item := range list.Items {
		names = append(names, resourceType+"/"+item.GetName())
	}
	return names, cobra.ShellCompDirectiveNoFileComp
}

// listResource lists the resources of a type.
func listResource(ctx context.Context, config *rest.Config, namespace, resourceType string) (*unstructured.UnstructuredList, error) {
	mapping, err := resolveResource(config, resourceType)
	if err != nil {
		return nil, err
	}
	client, err := dynamic.NewForConfig(config)
	if err != nil {
		return nil, err
	}
	return resourceInterface(client, mapping, namespace).List(ctx, metav1.ListOptions{})
}

// completeCondition completes the condition types that the named resource has,
// and then the statuses that a condition can have.
func completeCondition(ctx context.Context, config *rest.Config, namespace, resource, toComplete string) ([]string, cobra.ShellCompDirective) {
	if condition, _, hasStatus := strings.Cut(toComplete, "="); hasStatus {
		var completions []string
		for _, status := range []metav1.ConditionStatus{metav1.ConditionTrue, metav1.ConditionFalse, metav1.ConditionUnknown} {
			completions = append(completions, condition+"="+string(status))
		}
		return completions, cobra.ShellCompDirectiveNoFileComp
	}
	conditions, err := getConditions(ctx, config, namespace, resource)
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	var types []string
	for _, condition := range conditions {
		if conditionType, ok := condition["type"].(string); ok {
			types = append(types, conditionType)
		}
	}
	// A "=STATUS" may follow directly.
	return types, cobra.ShellCompDirectiveNoSpace | cobra.ShellCompDirectiveNoFileComp
}

// completeConditionReason completes --reason of `ctl wait-condition` with the
// reasons in the status.conditions of the TYPE/NAME argument, from the running
// control plane. Once the CONDITION argument is given, it offers only the
// reasons of that condition, because wait-condition compares --reason with
// that condition alone.
func completeConditionReason(cmd *cobra.Command, args []string, _ string) ([]string, cobra.ShellCompDirective) {
	if len(args) == 0 || !service.Running() {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	config, err := service.GetKubeRestConfig()
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	ctx, cancel := context.WithTimeout(context.Background(), completionListTimeout)
	defer cancel()
	namespace, _ := cmd.Flags().GetString("namespace")
	conditions, err := getConditions(ctx, config, namespace, args[0])
	if err != nil {
		return nil, cobra.ShellCompDirectiveNoFileComp
	}
	var condType string
	if len(args) > 1 {
		condType, _, _ = strings.Cut(args[1], "=")
	}
	var reasons []string
	for _, condition := range conditions {
		if typ, _ := condition["type"].(string); condType != "" && typ != condType {
			continue
		}
		if reason, ok := condition["reason"].(string); ok && reason != "" {
			reasons = append(reasons, reason)
		}
	}
	slices.Sort(reasons)
	return slices.Compact(reasons), cobra.ShellCompDirectiveNoFileComp
}

// getConditions fetches the resource named by a TYPE/NAME argument and returns
// the entries of its status.conditions.
func getConditions(ctx context.Context, config *rest.Config, namespace, resource string) ([]map[string]any, error) {
	resourceType, name, err := parseResourceArg(resource)
	if err != nil {
		return nil, err
	}
	mapping, err := resolveResource(config, resourceType)
	if err != nil {
		return nil, err
	}
	client, err := dynamic.NewForConfig(config)
	if err != nil {
		return nil, err
	}
	obj, err := resourceInterface(client, mapping, namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		return nil, err
	}
	items, _, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	var conditions []map[string]any
	for _, item := range items {
		if condition, ok := item.(map[string]any); ok {
			conditions = append(conditions, condition)
		}
	}
	return conditions, nil
}
