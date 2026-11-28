// SPDX-License-Identifier: Apache-2.0
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"syscall"
	"time"
)

// Registration runs under the worker's existing exclusive lock, before web
// listeners open. Native admin auth owns every database mutation. The receipt
// binds secret rotation to the source we last configured, not merely its name.
type oidcInput struct {
	Name         string `json:"name"`
	ClientID     string `json:"clientId"`
	DiscoveryURL string `json:"discoveryUrl"`
}
type oidcReceipt struct {
	ID          int64  `json:"id"`
	Fingerprint string `json:"fingerprint"`
	Pending     string `json:"pending,omitempty"`
}
type oauthConfig struct {
	Provider                      string
	ClientID                      string
	ClientSecret                  string
	OpenIDConnectAutoDiscoveryURL string
	Scopes                        []string
}
type authSource struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Type   int    `json:"type"`
	Active int    `json:"is_active"`
	Config string `json:"cfg"`
}

func (s authSource) oauth() (oauthConfig, error) {
	var c oauthConfig
	b := []byte(s.Config)
	// Upstream FromDB also accepts its historical double-encoded JSON form.
	var nested string
	if json.Unmarshal(b, &nested) == nil {
		b = []byte(nested)
	}
	if json.Unmarshal(b, &c) != nil {
		return c, errors.New("cannot decode native authentication source")
	}
	return c, nil
}
func (s authSource) fingerprint() (string, error) {
	c, err := s.oauth()
	if err != nil {
		return "", err
	}
	return s.fingerprintConfig(c)
}
func (s authSource) fingerprintConfig(c oauthConfig) (string, error) {
	b, err := json.Marshal(struct {
		ID     int64
		Name   string
		Type   int
		Active int
		Config oauthConfig
	}{s.ID, s.Name, s.Type, s.Active, c})
	if err != nil {
		return "", err
	}
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:]), nil
}
func (w *worker) authSources() ([]authSource, error) {
	// Native list omits the provider/client configuration needed to distinguish
	// a rotation from a conflicting source. SQLite is observation-only here.
	cmd := exec.Command("sqlite3", "-readonly", "-json", filepath.Join(w.data, "data/forgejo.db"), "SELECT id,name,type,is_active,cfg FROM login_source ORDER BY id;")
	b, err := cmd.Output()
	if err != nil {
		return nil, errors.New("cannot observe native authentication sources")
	}
	var sources []authSource
	if len(b) != 0 && json.Unmarshal(b, &sources) != nil {
		return nil, errors.New("invalid native authentication-source observation")
	}
	return sources, nil
}
func selectOIDC(sources []authSource, input oidcInput, receipt oidcReceipt) (*authSource, error) {
	var selected *authSource
	for i := range sources {
		s := &sources[i]
		if s.Name == input.Name || receipt.ID != 0 && s.ID == receipt.ID {
			if selected != nil || s.Name != input.Name || receipt.ID != 0 && s.ID != receipt.ID {
				return nil, errors.New("OIDC source identity conflicts with retained configuration")
			}
			selected = s
		} else if s.Type == 6 {
			c, err := s.oauth()
			if err != nil {
				return nil, err
			}
			if c.Provider == "openidConnect" && c.ClientID == input.ClientID && c.OpenIDConnectAutoDiscoveryURL == input.DiscoveryURL {
				return nil, errors.New("OIDC binding already exists under another source name; refusing duplicate")
			}
		}
	}
	if selected == nil && receipt.ID != 0 {
		return nil, errors.New("retained OIDC source is missing; refusing to recreate account identity")
	}
	return selected, nil
}
func (w *worker) registerOIDC(signals <-chan os.Signal) error {
	inputPath := filepath.Join(filepath.Dir(w.config), "oidc.json")
	b, err := os.ReadFile(inputPath)
	if errors.Is(err, os.ErrNotExist) {
		// Omission does not delete native authentication records or their links.
		return nil
	}
	if err != nil {
		return errors.New("cannot read supplied OIDC configuration")
	}
	var input oidcInput
	if json.Unmarshal(b, &input) != nil || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`).MatchString(input.Name) || input.ClientID == "" {
		return errors.New("invalid supplied OIDC configuration")
	}
	u, err := url.Parse(input.DiscoveryURL)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("OIDC discovery requires an HTTPS URL without credentials, query or fragment")
	}
	secret, err := os.ReadFile(filepath.Join(filepath.Dir(w.config), "oidc-client-secret"))
	if err != nil || len(secret) == 0 {
		return errors.New("configured OIDC requires supplied oidc-client-secret")
	}
	receiptPath := filepath.Join(w.data, ".bartl/oidc.json")
	var receipt oidcReceipt
	if err = readJSON(receiptPath, &receipt); err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New("cannot read retained OIDC source identity")
	}
	if err == nil && (receipt.ID <= 0 || len(receipt.Fingerprint) != 64) {
		return errors.New("invalid retained OIDC source identity")
	}
	sources, err := w.authSources()
	if err != nil {
		return err
	}
	source, err := selectOIDC(sources, input, receipt)
	if err != nil {
		return err
	}
	args := []string{"admin", "auth"}
	if source == nil {
		args = append(args, "add-oauth", "--name", input.Name, "--provider", "openidConnect", "--key", input.ClientID, "--secret", string(secret), "--auto-discover-url", input.DiscoveryURL, "--scopes", "openid", "--scopes", "profile", "--scopes", "email")
	} else {
		current, err := source.oauth()
		if err != nil {
			return err
		}
		if source.Type != 6 || source.Active != 1 || current.Provider != "openidConnect" || current.ClientID != input.ClientID || current.OpenIDConnectAutoDiscoveryURL != input.DiscoveryURL {
			return errors.New("OIDC source binding changed; secret rotation cannot migrate identity or reactivate a source")
		}
		if receipt.ID == 0 {
			// A restored native source may predate package registration. Reuse
			// only an exact binding/secret match; never update an unbound source.
			if current.ClientSecret != string(secret) || !reflect.DeepEqual(current.Scopes, []string{"openid", "profile", "email"}) {
				return errors.New("existing OIDC source conflicts with supplied configuration")
			}
			fingerprint, err := source.fingerprint()
			if err != nil {
				return err
			}
			return atomicJSON(receiptPath, oidcReceipt{ID: source.ID, Fingerprint: fingerprint})
		}
		fingerprint, err := source.fingerprint()
		if err != nil {
			return err
		}
		if receipt.Pending != "" && fingerprint == receipt.Pending && current.ClientSecret == string(secret) {
			// The native update committed but its acknowledgement/receipt did not.
			// Accept only the exact result recorded before invoking that update.
			return atomicJSON(receiptPath, oidcReceipt{ID: source.ID, Fingerprint: fingerprint})
		}
		if fingerprint != receipt.Fingerprint {
			return errors.New("native OIDC configuration differs from last applied configuration; refusing overwrite")
		}
		if current.ClientSecret == string(secret) {
			return nil
		}
		current.ClientSecret = string(secret)
		receipt.Pending, err = source.fingerprintConfig(current)
		if err != nil {
			return err
		}
		if err = atomicJSON(receiptPath, receipt); err != nil {
			return err
		}
		args = append(args, "update-oauth", "--id", fmt.Sprint(source.ID), "--secret", string(secret))
	}
	cmd := w.nativeCommand(w.version, filepath.Join(w.data, "app.ini"), args...)
	// Native diagnostics can contain supplied input. Publish only the operation
	// boundary, never argv, provider responses or protected database contents.
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	if err = runOIDCCommand(cmd, signals); err != nil {
		return errors.New("native OIDC registration failed; correct provider/configuration and restart; conflicting retained state is never overwritten")
	}
	after, err := w.authSources()
	if err != nil {
		return err
	}
	registered, err := selectOIDC(after, input, receipt)
	if err != nil || registered == nil {
		return errors.New("native OIDC registration did not retain the expected source identity")
	}
	actual, err := registered.oauth()
	if err != nil {
		return err
	}
	if registered.Type != 6 || registered.Active != 1 || actual.Provider != "openidConnect" || actual.ClientID != input.ClientID || actual.ClientSecret != string(secret) || actual.OpenIDConnectAutoDiscoveryURL != input.DiscoveryURL {
		return errors.New("native OIDC registration result does not match supplied configuration")
	}
	if source == nil && !reflect.DeepEqual(actual.Scopes, []string{"openid", "profile", "email"}) {
		return errors.New("native OIDC registration returned unexpected scopes")
	}
	fingerprint, err := registered.fingerprint()
	if err != nil {
		return err
	}
	return atomicJSON(receiptPath, oidcReceipt{ID: registered.ID, Fingerprint: fingerprint})
}

func runOIDCCommand(cmd *exec.Cmd, signals <-chan os.Signal) error {
	select {
	case <-signals:
		return errors.New("OIDC registration stopped")
	default:
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		return err
	case <-signals:
		_ = cmd.Process.Signal(syscall.SIGTERM)
		select {
		case <-done:
		case <-time.After(60 * time.Second):
			_ = cmd.Process.Kill()
			<-done
		}
		return errors.New("OIDC registration interrupted; native outcome will be observed on next explicit startup")
	}
}
