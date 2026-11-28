// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"testing"

	"github.com/Masterminds/semver/v3"
	"gotest.tools/v3/assert"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

// testIndex is a chart index whose releases are out of order, and include
// pre-releases, a duplicate and a release without a kubeVersion, like the
// community charts up to 2.5.17.
const testIndex = `apiVersion: v1
entries:
  rancher:
  - version: 2.14.1
    kubeVersion: < 1.36.0-0
  - version: 2.15.4-rc1
    kubeVersion: < 1.38.0-0
  - version: 2.15.3
    kubeVersion: < 1.37.0-0
  - version: 2.15.2-hotfix-abcd.1
    kubeVersion: < 1.37.0-0
  - version: 2.5.17
  - version: 2.15.1
    kubeVersion: < 1.37.0-0
  - version: 2.15.0
    kubeVersion: < 1.37.0-0
  - version: 2.14.2
    kubeVersion: < 1.37.0-0
  - version: 2.15.1
    kubeVersion: < 1.37.0-0
  - version: 2.14.3
    kubeVersion: < 1.37.0-0
  - version: 2.16.0-alpha1
  other:
  - version: 9.9.9
`

func TestListVersions(t *testing.T) {
	releases, err := parseIndex([]byte(testIndex))
	assert.NilError(t, err)

	tests := []struct {
		name        string
		kubeVersion string
		want        []appv1alpha1.RancherManagerVersion
	}{
		{
			name:        "five newest compatible",
			kubeVersion: "1.36.6",
			want: []appv1alpha1.RancherManagerVersion{
				{Edition: "community", Version: "2.15.3", KubeVersion: "< 1.37.0-0", Compatible: true},
				{Edition: "community", Version: "2.15.1", KubeVersion: "< 1.37.0-0", Compatible: true},
				{Edition: "community", Version: "2.15.0", KubeVersion: "< 1.37.0-0", Compatible: true},
				{Edition: "community", Version: "2.14.3", KubeVersion: "< 1.37.0-0", Compatible: true},
				{Edition: "community", Version: "2.14.2", KubeVersion: "< 1.37.0-0", Compatible: true},
			},
		},
		{
			name:        "newest kept although every release is incompatible",
			kubeVersion: "1.37.2",
			want: []appv1alpha1.RancherManagerVersion{
				{Edition: "community", Version: "2.15.3", KubeVersion: "< 1.37.0-0", Compatible: false},
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := listVersions(appv1alpha1.RancherManagerEditionCommunity, releases, semver.MustParse(tt.kubeVersion))
			assert.DeepEqual(t, got, tt.want)
		})
	}
}

func TestSatisfies(t *testing.T) {
	tests := []struct {
		constraint  string
		kubeVersion string
		want        bool
	}{
		{"< 1.37.0-0", "1.36.6", true},
		{"< 1.37.0-0", "1.37.2", false},
		{"", "1.37.2", false},
		{"not a constraint", "1.36.6", false},
	}
	for _, tt := range tests {
		t.Run(tt.constraint+" "+tt.kubeVersion, func(t *testing.T) {
			assert.Equal(t, satisfies(tt.constraint, semver.MustParse(tt.kubeVersion)), tt.want)
		})
	}
	assert.Equal(t, satisfies("", nil), false)
}
