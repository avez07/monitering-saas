package services

import (
	"context"
	"errors"
	"net"
	"testing"

	"github.com/yuktiops/agent/internal/remote"
)

func TestPasswordOnlyGoesToAllowedHosts(t *testing.T) {
	c := Credentials{Password: "secret", Hosts: "db-1.internal, 10.0.0.5"}
	for _, host := range []string{"", "127.0.0.1", "127.0.0.2", "::1", "localhost", "DB-1.internal", "10.0.0.5"} {
		if !c.mayConnect(host) {
			t.Errorf("%q should be allowed", host)
		}
	}
	for _, host := range []string{"evil.example.com", "10.0.0.6", "0.0.0.0", "localhost.evil.com", "db-1"} {
		if c.mayConnect(host) {
			t.Errorf("%q should be refused", host)
		}
	}
	if (Credentials{Password: "secret"}).mayConnect("10.0.0.5") {
		t.Error("another machine needs HOST=")
	}
	if got := parseEnvFile([]byte("PASSWORD=x\nHOST=cache.internal\n")).Hosts; got != "cache.internal" {
		t.Errorf("HOST= was read as %q", got)
	}
}

func TestRefusedHostIsNeverDialled(t *testing.T) {
	// A listener on a non-loopback address would need a second machine; the check happens before
	// any dial, so an address that cannot answer is enough: the error must be the refusal.
	for _, kind := range []string{"redis", "mysql", "postgres", "mssql"} {
		s := remote.Service{Kind: kind, Name: "x", Host: net.IPv4(203, 0, 113, 1).String()}
		_, err := QueryDB(context.Background(), s, Credentials{User: "u", Password: "secret"}, false)
		if !errors.Is(err, ErrHostNotAllowed) {
			t.Errorf("%s: got %v", kind, err)
		}
		if AuthDetail(err) != ErrHostNotAllowed.Error() {
			t.Errorf("%s: detail %q", kind, AuthDetail(err))
		}
	}
}
