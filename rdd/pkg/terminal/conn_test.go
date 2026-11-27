// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package terminal

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"gotest.tools/v3/assert"
)

// serveConn serves one connection with opts and returns the client's end
// and the server's Conn. Cleanup waits for the server's Conn to end, so its
// reader is done with the package's timeouts before setVar restores them.
func serveConn(t *testing.T, opts Options) (client *websocket.Conn, server *Conn) {
	t.Helper()
	conns := make(chan *Conn, 1)
	httpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		c, err := Upgrade(w, req, opts)
		if err == nil {
			conns <- c
			<-c.Done()
		}
	}))
	t.Cleanup(httpServer.Close)
	client, resp, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(httpServer.URL, "http"), nil)
	assert.NilError(t, err)
	_ = resp.Body.Close()
	server = <-conns
	t.Cleanup(func() { <-server.Done() })
	t.Cleanup(func() { _ = client.Close() })
	return client, server
}

func TestConnSurvivesSlowMessageHandler(t *testing.T) {
	setVar(t, &pingInterval, 10*time.Millisecond)
	setVar(t, &pingTimeout, 100*time.Millisecond)
	messages := make(chan string, 10)
	client, server := serveConn(t, Options{
		ReadLimit: 1 << 10,
		OnMessage: func(_ int, data []byte) {
			if string(data) == "slow" {
				time.Sleep(3 * pingTimeout)
			}
			messages <- string(data)
		},
	})
	// The client reads in the background so that it answers pings.
	clientDone := make(chan error, 1)
	go func() {
		for {
			if _, _, err := client.ReadMessage(); err != nil {
				clientDone <- err
				return
			}
		}
	}()

	assert.NilError(t, client.WriteMessage(websocket.BinaryMessage, []byte("slow")))
	assert.Equal(t, "slow", <-messages)
	assert.NilError(t, client.WriteMessage(websocket.BinaryMessage, []byte("later")))
	select {
	case got := <-messages:
		assert.Equal(t, "later", got)
	case <-server.Done():
		assert.Assert(t, false, "the connection ended")
	case <-time.After(5 * time.Second):
		assert.Assert(t, false, "the message didn't arrive")
	}
	// The connection stays open across further pings.
	select {
	case <-server.Done():
		assert.Assert(t, false, "the connection ended")
	case err := <-clientDone:
		assert.NilError(t, err)
	case <-time.After(3 * pingTimeout):
	}
}

func TestConnCloseTruncatesLongText(t *testing.T) {
	client, server := serveConn(t, Options{ReadLimit: 1 << 10})
	// Each "é" is two bytes, so a cut at 123 bytes would split one.
	reason := "failed: " + strings.Repeat("é", 100)
	go server.Close(websocket.CloseInternalServerErr, reason)

	_ = client.SetReadDeadline(time.Now().Add(5 * time.Second))
	_, _, err := client.ReadMessage()
	var closeErr *websocket.CloseError
	assert.Assert(t, errors.As(err, &closeErr), "error %v", err)
	assert.Equal(t, websocket.CloseInternalServerErr, closeErr.Code)
	assert.Assert(t, len(closeErr.Text) <= 123, "length %d", len(closeErr.Text))
	assert.Assert(t, utf8.ValidString(closeErr.Text), "text %q", closeErr.Text)
	assert.Assert(t, strings.HasPrefix(reason, closeErr.Text), "text %q", closeErr.Text)
	assert.Assert(t, len(closeErr.Text) > 120, "length %d", len(closeErr.Text))
}
