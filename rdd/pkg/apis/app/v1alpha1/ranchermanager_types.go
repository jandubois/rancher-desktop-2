// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package v1alpha1

import (
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// RancherManagerName is the name of the RancherManager singleton.
const RancherManagerName = "rancher-manager"

// RancherManager condition types.
const (
	// RancherManagerConditionReady is True while Rancher Manager's deployment
	// is available and its URL answers.
	RancherManagerConditionReady = "Ready"

	// RancherManagerConditionHostAddressChanged is True when the host's
	// address differs from the one in the hostname that Rancher Manager was
	// installed with.
	RancherManagerConditionHostAddressChanged = "HostAddressChanged"

	// RancherManagerConditionInstalledElsewhere is True while Rancher Manager
	// isn't installed and someone else installed Rancher in the App's
	// Kubernetes cluster, so an install would be refused.
	RancherManagerConditionInstalledElsewhere = "InstalledElsewhere"
)

// RancherManager install steps, in the order that they run. While the phase
// is Installing, status.step names the step that isn't done yet.
const (
	// RancherManagerStepCertManager installs cert-manager, unless someone else
	// installed it, and waits until cert-manager's webhook admits an Issuer.
	RancherManagerStepCertManager = "CertManager"
	// RancherManagerStepRancher installs the rancher chart and waits until
	// Rancher's Deployment is available.
	RancherManagerStepRancher = "Rancher"
	// RancherManagerStepWaitForRancher waits for Rancher to answer at its URL,
	// then for the Settings and the first-login password that rdd reads.
	RancherManagerStepWaitForRancher = "WaitForRancher"
)

// RancherManager uninstall steps, in the order that they run. While the phase
// is Uninstalling, status.step names the step that isn't done yet.
const (
	// RancherManagerStepDeleteClusters deletes the clusters that Rancher
	// Manager provisioned and waits until their node VMs are gone.
	RancherManagerStepDeleteClusters = "DeleteClusters"
	// RancherManagerStepRemoveRancher deletes the rancher chart and waits
	// until Helm has uninstalled it.
	RancherManagerStepRemoveRancher = "RemoveRancher"
	// RancherManagerStepCleanUp deletes what Rancher leaves behind, such as
	// its webhooks, its namespaces, and the CRDs of Rancher and Cluster API
	// with their objects.
	RancherManagerStepCleanUp = "CleanUp"
	// RancherManagerStepRemoveCertManager uninstalls the cert-manager that
	// rdd installed, unless a Certificate, Issuer or ClusterIssuer still
	// uses it.
	RancherManagerStepRemoveCertManager = "RemoveCertManager"
)

// RancherManagerEdition is the edition of Rancher Manager.
// +kubebuilder:validation:Enum=community;prime
type RancherManagerEdition string

const (
	// RancherManagerEditionCommunity is the community edition.
	RancherManagerEditionCommunity RancherManagerEdition = "community"
	// RancherManagerEditionPrime is the Prime edition.
	RancherManagerEditionPrime RancherManagerEdition = "prime"
)

// RancherManagerPhase is the stage of Rancher Manager's life cycle in the
// App's Kubernetes cluster.
// +kubebuilder:validation:Enum=NotInstalled;Installing;Installed;Uninstalling
type RancherManagerPhase string

const (
	// RancherManagerPhaseNotInstalled means Rancher Manager is not installed.
	RancherManagerPhaseNotInstalled RancherManagerPhase = "NotInstalled"
	// RancherManagerPhaseInstalling means an install is in progress.
	RancherManagerPhaseInstalling RancherManagerPhase = "Installing"
	// RancherManagerPhaseInstalled means Rancher Manager is installed.
	RancherManagerPhaseInstalled RancherManagerPhase = "Installed"
	// RancherManagerPhaseUninstalling means an uninstall is in progress.
	RancherManagerPhaseUninstalling RancherManagerPhase = "Uninstalling"
)

// CertManagerSource says who installed cert-manager in the App's Kubernetes
// cluster.
// +kubebuilder:validation:Enum=rdd;preexisting
type CertManagerSource string

const (
	// CertManagerSourceRDD means rdd installed cert-manager for Rancher
	// Manager.
	CertManagerSourceRDD CertManagerSource = "rdd"
	// CertManagerSourcePreexisting means cert-manager was installed before
	// rdd installed Rancher Manager, so rdd leaves it alone.
	CertManagerSourcePreexisting CertManagerSource = "preexisting"
)

// RancherManagerSpec defines the desired state of Rancher Manager.
type RancherManagerSpec struct {
	// installed specifies whether Rancher Manager should be installed in the
	// App's Kubernetes cluster.
	// +optional
	Installed bool `json:"installed,omitempty"`
	// edition is the edition of Rancher Manager to install.
	// +optional
	Edition RancherManagerEdition `json:"edition,omitempty"`
	// version is the Rancher Manager chart version to install.
	// +optional
	Version string `json:"version,omitempty"`
}

// RancherManagerVersion is a Rancher Manager release from an edition's chart
// index.
type RancherManagerVersion struct {
	// edition is the edition that this release belongs to.
	Edition RancherManagerEdition `json:"edition"`
	// version is the chart version.
	Version string `json:"version"`
	// kubeVersion is the chart's constraint on the Kubernetes version.
	// +optional
	KubeVersion string `json:"kubeVersion,omitempty"`
	// compatible is true when the App's Kubernetes version satisfies
	// kubeVersion.
	Compatible bool `json:"compatible"`
}

// ManagedCluster is a cluster that Rancher Manager provisioned on node VMs.
type ManagedCluster struct {
	// name is the cluster's name in Rancher Manager.
	Name string `json:"name"`
	// nodeVMs are the names of the cluster's node VMs.
	// +optional
	NodeVMs []string `json:"nodeVMs,omitempty"`
}

// CertManagerStatus describes the cert-manager that Rancher Manager uses.
type CertManagerStatus struct {
	// source says who installed cert-manager; it is empty while
	// cert-manager is not installed.
	// +optional
	Source CertManagerSource `json:"source,omitempty"`
	// keptFor lists the cert-manager objects that kept rdd from uninstalling
	// the cert-manager that it installed.
	// +optional
	KeptFor []string `json:"keptFor,omitempty"`
}

// RancherManagerStatus defines the observed state of Rancher Manager.
type RancherManagerStatus struct {
	// phase is the stage of Rancher Manager's life cycle.
	// +optional
	Phase RancherManagerPhase `json:"phase,omitempty"`
	// step is the current install or uninstall step.
	// +optional
	Step string `json:"step,omitempty"`
	// message is the last error, for the GUI to show.
	// +optional
	Message string `json:"message,omitempty"`
	// kubernetesVersion is the App's Kubernetes version, without a leading
	// "v".
	// +optional
	KubernetesVersion string `json:"kubernetesVersion,omitempty"`
	// versions lists each edition's newest release and its newest compatible
	// releases, grouped by edition and newest first within each group.
	// +optional
	Versions []RancherManagerVersion `json:"versions,omitempty"`
	// url is Rancher Manager's URL.
	// +optional
	URL string `json:"url,omitempty"`
	// hostAddress is the host address in the hostname that Rancher Manager
	// was installed with.
	// +optional
	HostAddress string `json:"hostAddress,omitempty"`
	// currentHostAddress is the host's current address.
	// +optional
	CurrentHostAddress string `json:"currentHostAddress,omitempty"`
	// bootstrapPassword is the password for the first login to Rancher
	// Manager; it is empty after the first login.
	// +optional
	BootstrapPassword string `json:"bootstrapPassword,omitempty"`
	// managedClusters lists the clusters that Rancher Manager provisioned on
	// node VMs.
	// +optional
	ManagedClusters []ManagedCluster `json:"managedClusters,omitempty"`
	// certManager describes the cert-manager that Rancher Manager uses.
	// +optional
	CertManager CertManagerStatus `json:"certManager,omitempty,omitzero"`
	// conditions represent the latest observations of Rancher Manager's
	// state.
	// +optional
	// +patchMergeKey=type
	// +patchStrategy=merge
	// +listType=map
	// +listMapKey=type
	Conditions []metav1.Condition `json:"conditions,omitempty" patchStrategy:"merge" patchMergeKey:"type"`
}

// +kubebuilder:object:root=true
// +kubebuilder:subresource:status
// +kubebuilder:resource:scope=Cluster,path=ranchermanagers
// +kubebuilder:printcolumn:name="Phase",type=string,JSONPath=".status.phase"
// +kubebuilder:printcolumn:name="URL",type=string,JSONPath=".status.url"

// RancherManager is a cluster-scoped singleton that installs Rancher Manager
// in the App's Kubernetes cluster and reports its state. The controller
// creates exactly one instance, named "rancher-manager", on macOS.
type RancherManager struct {
	metav1.TypeMeta   `json:",inline"`
	metav1.ObjectMeta `json:"metadata,omitempty"`

	Spec   RancherManagerSpec   `json:"spec,omitempty"`
	Status RancherManagerStatus `json:"status,omitempty"`
}

// +kubebuilder:object:root=true

// RancherManagerList contains a list of RancherManager.
type RancherManagerList struct {
	metav1.TypeMeta `json:",inline"`
	metav1.ListMeta `json:"metadata,omitempty"`
	Items           []RancherManager `json:"items"`
}

func init() {
	registerTypes(&RancherManager{}, &RancherManagerList{})
}
