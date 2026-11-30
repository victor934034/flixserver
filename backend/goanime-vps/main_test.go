package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"testing"
)

func TestRejectNonPublicAddresses(t *testing.T) {
	for _, value := range []string{"127.0.0.1", "100.100.100.200", "169.254.169.254", "10.0.0.1", "::1", "::ffff:172.16.0.1"} {
		if publicIP(netip.MustParseAddr(value)) {
			t.Fatalf("accepted non-public address %s", value)
		}
	}
	if !publicIP(netip.MustParseAddr("8.8.8.8")) {
		t.Fatal("public IPv4 was rejected")
	}
}

func TestTransferRequiresFullResponseAndExpectedContentType(t *testing.T) {
	tests := []struct {
		name   string
		status int
		mime   string
		size   string
		body   string
		ok     bool
	}{
		{"complete", 200, "video/mp4", "5", "12345", true},
		{"interrupted", 200, "video/mp4", "9", "12345", false},
		{"partial response", 206, "video/mp4", "5", "12345", false},
		{"no length", 200, "video/mp4", "", "12345", false},
		{"access denied", 403, "text/html", "5", "12345", false},
		{"manifest", 200, "application/vnd.apple.mpegurl", "5", "12345", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", tt.mime)
				if tt.size != "" {
					w.Header().Set("Content-Length", tt.size)
				} else {
					w.Header().Set("Transfer-Encoding", "chunked")
				}
				w.WriteHeader(tt.status)
				_, _ = fmt.Fprint(w, tt.body)
			}))
			defer server.Close()
			file := filepath.Join(t.TempDir(), "film.mp4.part")
			err := transfer(context.Background(), server.Client(), server.URL, "", file, 10)
			if (err == nil) != tt.ok {
				t.Fatalf("transfer returned %v, success expected %t", err, tt.ok)
			}
			if tt.ok {
				got, err := os.ReadFile(file)
				if err != nil || string(got) != tt.body {
					t.Fatalf("unexpected file %q (%v)", got, err)
				}
			}
		})
	}
}
