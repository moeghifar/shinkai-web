package main

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

// The security header would block these in the browser: better no such code at all. The last one is a shadow inside
// light-dark(), which takes colours only: the browser drops it without a word.
func TestPagesFitTheHeader(t *testing.T) {
	bad := regexp.MustCompile(`(?i)innerHTML|insertAdjacentHTML|document\.write|\sstyle="|\son[a-z]+="|<script>|<style>|src="(https?:)?//|<link[^>]+href="(https?:)?//|url\(["']?(https?:)?//|@import|light-dark\(\s*(inset|0) `)
	_ = fs.WalkDir(web, "web", func(p string, e fs.DirEntry, err error) error {
		if err != nil || e.IsDir() || filepath.Ext(p) == ".woff2" || strings.HasSuffix(p, "qrcode.js") {
			return err
		}
		b, _ := web.ReadFile(p)
		if m := bad.Find(b); m != nil {
			t.Errorf("%s holds %q", p, m)
		}
		return nil
	})
}

// shinkai.js is a copy from the engine. After an update of the engine, copy it again.
func TestSameClientAsTheEngine(t *testing.T) {
	dir, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/moeghifar/shinkai").Output()
	if err != nil {
		t.Fatal(err)
	}
	want, err := os.ReadFile(filepath.Join(strings.TrimSpace(string(dir)), "examples/web/shinkai.js"))
	got, _ := web.ReadFile("web/shared/shinkai.js")
	if err != nil || !bytes.Equal(want, got) {
		t.Error("web/shared/shinkai.js differs from the engine in go.mod", err)
	}
}

func TestConfigs(t *testing.T) {
	files, _ := filepath.Glob("config/*.json")
	for _, f := range files {
		b, _ := os.ReadFile(f)
		if _, err := shinkai.ParseSettings(b); err != nil {
			t.Error(f, err)
		}
	}
}

func TestUnprotectedDatabase(t *testing.T) {
	for dsn, want := range map[string]string{
		"postgres://u:p@localhost/x":                                "",
		"postgres://u:p@127.0.0.1/x?sslmode=disable":                "",
		"postgres://u:p@db.example.com/x?sslmode=verify-full":       "",
		"postgres://u:p@db.example.com/x?sslmode=require":           "db.example.com",
		"postgres://u:p@db.example.com/x":                           "db.example.com",
		"postgres://u:p@localhost,db.example.com/x?sslmode=disable": "db.example.com",
	} {
		c, err := pgxpool.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		if got := unprotected(&c.ConnConfig.Config); got != want {
			t.Errorf("%s: %q", dsn, got)
		}
	}
}

func TestPatchConfig(t *testing.T) {
	old := []byte(`{"service_name":"A","methods":{"pin":{"min_length":8}},"delivery":{"email":null}}`)
	next, bad, err := patched(old, map[string]json.RawMessage{
		"service_name": []byte(`"B"`), "methods.pin.min_length": []byte(`null`), "session.access_ttl": []byte(`"30m"`)})
	if err != nil || len(bad) > 0 {
		t.Fatal(bad, err)
	}
	var got, want any
	_ = json.Unmarshal(next, &got)
	_ = json.Unmarshal([]byte(`{"service_name":"B","methods":{"pin":{}},"delivery":{"email":null},"session":{"access_ttl":"30m"}}`), &want)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s", next)
	}
	for _, path := range []string{"delivery.email.password_env", "delivery", "trusted_proxies", "trusted_origins", "public_origin", "identity.schema",
		"show.response", "messages", "notices.help", "notices", "methods", "log.level", "", "service_name2", "methods.oidc"} {
		if _, bad, _ := patched(old, map[string]json.RawMessage{path: []byte(`"x"`)}); len(bad) != 1 {
			t.Errorf("%q can be changed in the console", path)
		}
	}
}

// Whatever the file says, operators need a password and an authenticator.
func TestAdminLoginIgnoresTheFile(t *testing.T) {
	adapt, err := adminSettings([]byte(`{"service_name":"X","mfa":{"mode":"off"},"rate_limit":{"login_per_ip":"1/24h"},"show":{"response":true},"i18n":{"default":"id"}}`))
	if err != nil {
		t.Fatal(err)
	}
	set, err := shinkai.ParseSettings(adminConfig)
	if err != nil {
		t.Fatal(err)
	}
	adapt(set)
	if o := set.Login.Options; len(o) != 1 || o[0].MFA != "required" || set.Show.Response || set.RateLimit.LoginPerIP.Max != 100 || set.I18n.Default != "id" {
		t.Errorf("%+v", set)
	}
}

// What the console shows can be read again as a config, and holds no header of a message service.
func TestShown(t *testing.T) {
	b := []byte(`{"methods":{"pin":{},"email_otp":{}},"delivery":{"sms":{"url":"https://x.example","headers":{"Authorization":"hidden-value"},"body":{"a":"b"}}}}`)
	one, err := shown(b)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(one)
	if bytes.Contains(raw, []byte("hidden-value")) {
		t.Error("a secret is shown")
	}
	again, err := shown(raw)
	if err != nil || len(differences("", one, again)) > 0 {
		t.Error(err, differences("", one, again))
	}
	if got := problems("settings: login.options[0].mfa: bad\nsettings: methods.pin.throttle.delays (how many): must be from 1 to 20"); got[0].Path != "login.options[0].mfa" || got[1].Path != "methods.pin.throttle.delays" {
		t.Error(got)
	}
}
