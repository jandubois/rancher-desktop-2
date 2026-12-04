// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"testing"

	"gotest.tools/v3/assert"
)

func TestListedTemplateNames(t *testing.T) {
	paths := []string{
		"ubuntu.yaml",
		"ubuntu-26.10.yaml",
		"ubuntu-lts.yaml",
		"ubuntu-26.04.yaml",
		"k3s.yaml",
		"k3s.yaml",
		"alpine-3.24.yaml",
		"experimental/debian-sid.yaml",
		"experimental/almalinux-kitten-10.yaml",
		"_images/ubuntu.yaml",
		"_default/mounts.yaml",
		"README.md",
	}
	aliases := map[string]string{
		"ubuntu.yaml":         "ubuntu-26.10.yaml",
		"ubuntu-lts.yaml":     "ubuntu-26.04.yaml",
		"_images/ubuntu.yaml": "_images/ubuntu-26.10.yaml",
	}
	tests := []struct {
		name string
		all  bool
		want []string
	}{
		{
			name: "default",
			want: []string{"experimental/debian-sid", "k3s", "ubuntu", "ubuntu-lts"},
		},
		{
			name: "all",
			all:  true,
			want: []string{
				"alpine-3.24",
				"experimental/almalinux-kitten-10",
				"experimental/debian-sid",
				"k3s",
				"ubuntu-26.04",
				"ubuntu-26.10",
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.DeepEqual(t, listedTemplateNames(paths, aliases, tt.all), tt.want)
		})
	}
}
