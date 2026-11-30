// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package instance

import (
	"os"
	"testing"

	"gotest.tools/v3/assert"
)

func TestParseFlag(t *testing.T) {
	tests := []struct {
		name     string
		args     []string
		want     []string
		instance string
	}{
		{"none", []string{"rdd", "svc"}, []string{"rdd", "svc"}, ""},
		{"separate value", []string{"rdd", "--instance", "a", "svc"}, []string{"rdd", "svc"}, "a"},
		{"equals", []string{"rdd", "--instance=a", "svc"}, []string{"rdd", "svc"}, "a"},
		{"completion", []string{"rdd", "__complete", "--instance", "a", "svc", ""}, []string{"rdd", "__complete", "svc", ""}, "a"},
		{"completion without descriptions", []string{"rdd", "__completeNoDesc", "--instance=a", "svc", ""}, []string{"rdd", "__completeNoDesc", "svc", ""}, "a"},
		{"completion of the flag itself", []string{"rdd", "__complete", "--inst"}, []string{"rdd", "__complete", "--inst"}, ""},
		{"completing the value", []string{"rdd", "__complete", "--instance", ""}, []string{"rdd", "__complete", "--instance", ""}, ""},
		{"completing part of the value", []string{"rdd", "__complete", "--instance=a"}, []string{"rdd", "__complete", "--instance=a"}, ""},
		{"completing after the value", []string{"rdd", "__complete", "--instance", "a", ""}, []string{"rdd", "__complete", ""}, "a"},
		{"later position", []string{"rdd", "svc", "--instance", "a"}, []string{"rdd", "svc", "--instance", "a"}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("RDD_INSTANCE", "")
			assert.DeepEqual(t, ParseFlag(append([]string(nil), tt.args...)), tt.want)
			assert.Equal(t, os.Getenv("RDD_INSTANCE"), tt.instance)
		})
	}
}
