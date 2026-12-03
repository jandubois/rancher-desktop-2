// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"strings"
	"testing"

	"gotest.tools/v3/assert"
)

func TestCompletesInstanceFlag(t *testing.T) {
	cases := []struct {
		args     string
		argCount int
		want     bool
	}{
		{"rdd __complete --inst", 3, true},
		{"rdd __complete --instance ", 4, true},
		{"rdd __complete --instance=", 3, true},
		{"rdd __complete", 2, false},
		{"rdd __complete svc --inst", 4, false},
		{"rdd __complete --log-level debug --inst", 5, false},
		// ParseFlag stripped `--instance NAME` before --inst.
		{"rdd __complete --inst", 5, false},
		{"rdd svc", 2, false},
	}
	for _, tc := range cases {
		t.Run(tc.args, func(t *testing.T) {
			args := strings.Split(tc.args, " ")
			assert.Equal(t, completesInstanceFlag(args, tc.argCount), tc.want)
		})
	}
}
