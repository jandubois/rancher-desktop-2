// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

//go:build !darwin

package service

// addToolDirsToPath leaves PATH alone off macOS, where the VM tools are on the
// ordinary PATH.
func addToolDirsToPath() {}
