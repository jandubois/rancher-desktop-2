// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/Masterminds/semver/v3"

	"sigs.k8s.io/yaml"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

const (
	// indexFetchTimeout bounds each download of a chart index.
	indexFetchTimeout = 30 * time.Second

	// indexMaxAge is how long a downloaded chart index stays in use.
	indexMaxAge = time.Hour

	// compatibleVersionsPerEdition limits how many compatible releases
	// status.versions lists for each edition.
	compatibleVersionsPerEdition = 5
)

// editionIndexes lists each edition with the URL of its Helm chart index, in
// the order that status.versions lists them.
var editionIndexes = []struct {
	edition appv1alpha1.RancherManagerEdition
	url     string
}{
	{appv1alpha1.RancherManagerEditionCommunity, "https://releases.rancher.com/server-charts/latest/index.yaml"},
	{appv1alpha1.RancherManagerEditionPrime, "https://charts.rancher.com/server-charts/prime/index.yaml"},
}

// chartRepo returns the Helm repository URL of edition's charts.
func chartRepo(edition appv1alpha1.RancherManagerEdition) (string, bool) {
	for _, index := range editionIndexes {
		if index.edition == edition {
			return strings.TrimSuffix(index.url, "/index.yaml"), true
		}
	}
	return "", false
}

// chartRelease is a release of the rancher chart in a chart index.
type chartRelease struct {
	Version     string `json:"version"`
	KubeVersion string `json:"kubeVersion"`
}

// chartIndex is the part of a Helm chart index that we read.
type chartIndex struct {
	Entries struct {
		Rancher []chartRelease `json:"rancher"`
	} `json:"entries"`
}

var indexHTTPClient = &http.Client{Timeout: indexFetchTimeout}

// fetchIndexOverHTTP downloads the chart index at url.
func fetchIndexOverHTTP(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, http.NoBody)
	if err != nil {
		return nil, err
	}
	resp, err := indexHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch %s: %s", url, resp.Status)
	}
	return io.ReadAll(resp.Body)
}

// parseIndex returns the releases of the rancher chart in a chart index.
func parseIndex(data []byte) ([]chartRelease, error) {
	var index chartIndex
	if err := yaml.Unmarshal(data, &index); err != nil {
		return nil, fmt.Errorf("parse chart index: %w", err)
	}
	return index.Entries.Rancher, nil
}

// listVersions returns the newest release of edition and up to
// compatibleVersionsPerEdition of the newest releases that kubeVersion
// satisfies, newest first. It skips every release with a pre-release part,
// which covers release candidates, alphas and Prime's hotfix builds.
// kubeVersion is nil when the App's Kubernetes version is unknown, and then
// no release is compatible.
func listVersions(edition appv1alpha1.RancherManagerEdition, releases []chartRelease, kubeVersion *semver.Version) []appv1alpha1.RancherManagerVersion {
	type candidate struct {
		version *semver.Version
		release chartRelease
	}
	var candidates []candidate
	for _, release := range releases {
		version, err := semver.NewVersion(release.Version)
		if err != nil || version.Prerelease() != "" {
			continue
		}
		if slices.ContainsFunc(candidates, func(c candidate) bool { return c.version.Equal(version) }) {
			continue
		}
		candidates = append(candidates, candidate{version, release})
	}
	slices.SortFunc(candidates, func(a, b candidate) int { return b.version.Compare(a.version) })

	var result []appv1alpha1.RancherManagerVersion
	compatibleCount := 0
	for i, c := range candidates {
		compatible := satisfies(c.release.KubeVersion, kubeVersion)
		switch {
		case compatible && compatibleCount < compatibleVersionsPerEdition:
			compatibleCount++
		case i == 0:
			// The newest release tells the GUI what a newer Kubernetes
			// version would offer.
		default:
			continue
		}
		result = append(result, appv1alpha1.RancherManagerVersion{
			Edition:     edition,
			Version:     c.release.Version,
			KubeVersion: c.release.KubeVersion,
			Compatible:  compatible,
		})
	}
	return result
}

// satisfies reports whether kubeVersion meets constraint. An empty
// constraint doesn't accept any Kubernetes version, because the rancher
// charts without a kubeVersion predate every Kubernetes version that RD2
// supports.
func satisfies(constraint string, kubeVersion *semver.Version) bool {
	if kubeVersion == nil || constraint == "" {
		return false
	}
	constraints, err := semver.NewConstraint(constraint)
	if err != nil {
		return false
	}
	return constraints.Check(kubeVersion)
}
