// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limavm

import (
	"context"
	"fmt"
	stdlog "log"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/go-logr/logr"
	"github.com/gorilla/websocket"
	"github.com/lima-vm/lima/v2/pkg/limatype/filenames"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/terminal"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/tail"
)

// logsEndpoint is the passthrough endpoint that streams a LimaVM's host agent log.
const logsEndpoint = "logs"

// handleLogs implements the endpoint that streams a LimaVM's host agent log.
// It is at `/passthrough/limavm/logs/{namespace}/{name}`. It follows the log
// unless the request has `follow=false`, and it starts with the whole file
// unless `tail=N` limits it to the last N lines. When following, it waits for
// a log that doesn't exist yet.
func (c *controller) handleLogs(w http.ResponseWriter, req *http.Request) {
	log := ctrl.LoggerFrom(req.Context())
	namespace, name, ok := parseLimaVMPath(w, req)
	if !ok {
		return
	}

	follow := true
	if f := req.URL.Query().Get("follow"); f != "" {
		var err error
		if follow, err = strconv.ParseBool(f); err != nil {
			log.V(5).Info("Invalid follow parameter", "follow", f, "error", err)
			http.Error(w, "Invalid follow parameter", http.StatusBadRequest)
			return
		}
	}
	lines := tail.AllLines
	if t := req.URL.Query().Get("tail"); t != "" {
		var err error
		if lines, err = strconv.Atoi(t); err != nil || lines < 0 {
			log.V(5).Info("Invalid tail parameter", "tail", t, "error", err)
			http.Error(w, "Invalid tail parameter", http.StatusBadRequest)
			return
		}
	}

	var vm v1alpha1.LimaVM
	err := c.client.Get(req.Context(), types.NamespacedName{Namespace: namespace, Name: name}, &vm)
	if err != nil {
		switch {
		case apierrors.IsNotFound(err):
			log.V(5).Info("LimaVM not found", "namespace", namespace, "name", name)
			http.Error(w, "LimaVM not found", http.StatusNotFound)
		default:
			log.V(5).Info("Failed to get LimaVM", "namespace", namespace, "name", name, "error", err)
			http.Error(w, "Failed to get LimaVM", http.StatusInternalServerError)
		}
		return
	}
	// The Lima instance has the LimaVM's name, which is unique across namespaces.
	logPath := filepath.Join(instance.LimaVMDir(vm.Name), filenames.HostAgentStderrLog)

	ctx, cancel := context.WithCancel(req.Context())
	defer cancel()

	conn, err := terminal.Upgrade(w, req, terminal.Options{ReadLimit: 4096})
	if err != nil {
		log.V(5).Info("Failed to upgrade to WebSocket", "error", err)
		return
	}
	// Stop reading the log once the connection fails or the peer closes it.
	go func() {
		select {
		case <-conn.Done():
			cancel()
		case <-ctx.Done():
		}
	}()

	if err := tail.File(ctx, conn, logPath, follow, lines, stdlog.New(logrWriter{log.V(1)}, "", 0)); err != nil {
		log.V(5).Info("Failed to stream LimaVM log", "error", err)
		conn.Close(websocket.CloseInternalServerErr, fmt.Sprintf("failed to stream LimaVM log: %s", err))
		return
	}
	conn.Close(websocket.CloseNormalClosure, "Closing connection")
}

// logrWriter is an io.Writer that turns each message of a standard log.Logger
// into an Info line on a logr logger.
type logrWriter struct {
	log logr.Logger
}

func (w logrWriter) Write(p []byte) (int, error) {
	w.log.Info(strings.TrimSuffix(string(p), "\n"))
	return len(p), nil
}
