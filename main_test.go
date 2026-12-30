package main

import (
	"bytes"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

// The security header would block these in the browser: better no such code at all.
func TestPagesFitTheHeader(t *testing.T) {
	bad := regexp.MustCompile(`(?i)innerHTML|insertAdjacentHTML|document\.write|\sstyle="|\son[a-z]+="|<script>|<style>|(src|href)="(https?:)?//`)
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
	got, _ := web.ReadFile("web/shinkai.js")
	if err != nil || !bytes.Equal(want, got) {
		t.Error("web/shinkai.js differs from the engine in go.mod", err)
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
