// SPDX-License-Identifier: Apache-2.0
package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestOIDCSourceIdentity(t *testing.T) {
	input := oidcInput{Name: "login", ClientID: "forgejo", DiscoveryURL: "https://login.example/realms/test/.well-known/openid-configuration"}
	for _, tt := range []struct {
		name    string
		sources []authSource
		receipt oidcReceipt
		wantID  int64
		wantErr bool
	}{
		{"fresh", nil, oidcReceipt{}, 0, false},
		{"retained", []authSource{{ID: 7, Name: "login"}}, oidcReceipt{ID: 7}, 7, false},
		{"deleted source", nil, oidcReceipt{ID: 7}, 0, true},
		{"same name different identity", []authSource{{ID: 8, Name: "login"}}, oidcReceipt{ID: 7}, 0, true},
		{"renamed source", []authSource{{ID: 7, Name: "other"}}, oidcReceipt{ID: 7}, 0, true},
		{"ambiguous identity", []authSource{{ID: 7, Name: "other"}, {ID: 8, Name: "login"}}, oidcReceipt{ID: 7}, 0, true},
		{"same binding under another name", []authSource{{ID: 8, Name: "other", Type: 6, Config: `{"Provider":"openidConnect","ClientID":"forgejo","OpenIDConnectAutoDiscoveryURL":"https://login.example/realms/test/.well-known/openid-configuration"}`}}, oidcReceipt{}, 0, true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			source, err := selectOIDC(tt.sources, input, tt.receipt)
			if (err != nil) != tt.wantErr {
				t.Fatalf("error = %v", err)
			}
			if err == nil && (source == nil && tt.wantID != 0 || source != nil && source.ID != tt.wantID) {
				t.Fatalf("wrong source identity: %#v", source)
			}
		})
	}
}

func TestOIDCOptionalAndRequiredInputs(t *testing.T) {
	root := t.TempDir()
	w := &worker{config: filepath.Join(root, "app.ini"), data: filepath.Join(root, "state")}
	// No OIDC means no native database, provider or credentials are required.
	if err := w.registerOIDC(nil); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(oidcInput{Name: "login", ClientID: "forgejo", DiscoveryURL: "https://login.example/.well-known/openid-configuration"})
	if err := os.WriteFile(filepath.Join(root, "oidc.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	if err := w.registerOIDC(nil); err == nil || err.Error() != "configured OIDC requires supplied oidc-client-secret" {
		t.Fatalf("missing secret must fail before database access: %v", err)
	}
}

func TestOIDCFingerprintPreservesNativePolicyOwnership(t *testing.T) {
	config := map[string]any{"Provider": "openidConnect", "ClientID": "forgejo", "ClientSecret": "old", "OpenIDConnectAutoDiscoveryURL": "https://login.example/discovery", "Scopes": []string{"openid", "profile", "email"}, "AdminGroup": "operators"}
	makeSource := func() authSource {
		b, _ := json.Marshal(config)
		return authSource{ID: 7, Name: "login", Type: 6, Active: 1, Config: string(b)}
	}
	original := makeSource()
	first, err := original.fingerprint()
	if err != nil {
		t.Fatal(err)
	}
	config["AdminGroup"] = "reviewed-admins"
	policy, err := makeSource().fingerprint()
	if err != nil || first != policy {
		t.Fatal("package must not take ownership of native authorization policy")
	}
	config["ClientSecret"] = "rotated"
	rotated, err := makeSource().fingerprint()
	if err != nil || rotated == first {
		t.Fatal("out-of-band client secret change must be detected")
	}
	original.Active = 0
	disabled, err := original.fingerprint()
	if err != nil || disabled == first {
		t.Fatal("intentional source deactivation must be detected")
	}
}

func TestOIDCRotationLostAcknowledgement(t *testing.T) {
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("native SQLite observation client unavailable")
	}
	for _, drift := range []bool{false, true} {
		t.Run(map[bool]string{false: "exact recorded result", true: "unrecorded drift"}[drift], func(t *testing.T) {
			root := t.TempDir()
			w := &worker{data: filepath.Join(root, "state"), config: filepath.Join(root, "configuration", "app.ini")}
			for _, dir := range []string{filepath.Dir(w.config), filepath.Join(w.data, "data"), filepath.Join(w.data, ".bartl")} {
				if err := os.MkdirAll(dir, 0700); err != nil {
					t.Fatal(err)
				}
			}
			input := oidcInput{Name: "login", ClientID: "forgejo", DiscoveryURL: "https://unavailable.example/discovery"}
			c := oauthConfig{Provider: "openidConnect", ClientID: input.ClientID, ClientSecret: "old-secret", OpenIDConnectAutoDiscoveryURL: input.DiscoveryURL, Scopes: []string{"openid", "profile", "email"}}
			source := authSource{ID: 7, Name: input.Name, Type: 6, Active: 1}
			old, _ := source.fingerprintConfig(c)
			c.ClientSecret = "approved-secret"
			desired, _ := source.fingerprintConfig(c)
			if drift {
				c.ClientSecret = "unrecorded-secret"
			}
			b, _ := json.Marshal(c)
			source.Config = string(b)
			db := filepath.Join(w.data, "data/forgejo.db")
			sql := "CREATE TABLE login_source (id INTEGER, name TEXT, type INTEGER, is_active INTEGER, cfg TEXT); INSERT INTO login_source VALUES (7,'login',6,1,'" + strings.ReplaceAll(source.Config, "'", "''") + "');"
			cmd := exec.Command("sqlite3", db)
			cmd.Stdin = strings.NewReader(sql)
			if err := cmd.Run(); err != nil {
				t.Fatal(err)
			}
			write := func(name string, content []byte) {
				t.Helper()
				if err := os.WriteFile(name, content, 0600); err != nil {
					t.Fatal(err)
				}
			}
			b, _ = json.Marshal(input)
			write(filepath.Join(filepath.Dir(w.config), "oidc.json"), b)
			write(filepath.Join(filepath.Dir(w.config), "oidc-client-secret"), []byte("approved-secret"))
			receiptPath := filepath.Join(w.data, ".bartl/oidc.json")
			if err := atomicJSON(receiptPath, oidcReceipt{ID: 7, Fingerprint: old, Pending: desired}); err != nil {
				t.Fatal(err)
			}
			err := w.registerOIDC(nil)
			if (err != nil) != drift {
				t.Fatalf("unexpected recovery result: %v", err)
			}
			sources, err := w.authSources()
			if err != nil || len(sources) != 1 || sources[0] != source {
				t.Fatal("native authentication record changed during outcome observation")
			}
			var receipt oidcReceipt
			if err := readJSON(receiptPath, &receipt); err != nil {
				t.Fatal(err)
			}
			if drift {
				if receipt.Fingerprint != old || receipt.Pending != desired {
					t.Fatal("conflict changed retained rotation evidence")
				}
			} else if receipt.ID != 7 || receipt.Fingerprint != desired || receipt.Pending != "" {
				t.Fatal("exact committed native result was not acknowledged")
			}
		})
	}
}
