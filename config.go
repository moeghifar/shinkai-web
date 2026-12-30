package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/jackc/pgx/v5/pgxpool"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

//go:embed config/default.json
var defaultConfig []byte

// How operators sign in is part of the program: no change in the console can weaken it or lock everybody out.
//
//go:embed config/admin.json
var adminConfig []byte

// source is the config file of the login: SHINKAI_CONFIG, or the built-in one, which can't be changed.
type source struct{ path string }

func (s source) read() ([]byte, error) {
	if s.path == "" {
		return defaultConfig, nil
	}
	return os.ReadFile(s.path)
}

func versionOf(b []byte) string {
	h := sha256.Sum256(b)
	return base64.RawURLEncoding.EncodeToString(h[:12])
}

// watch calls fn with every new content of the file, until ctx ends.
func (s source) watch(ctx context.Context, last string, fn func([]byte)) {
	for s.path != "" {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
		if b, err := s.read(); err == nil && versionOf(b) != last {
			last = versionOf(b)
			fn(b)
		}
	}
}

// build makes an engine from a config. The warnings are what the engine allows but advises against.
func build(ctx context.Context, pool *pgxpool.Pool, key, config []byte, adapt func(*shinkai.Settings)) (*shinkai.Shinkai, *shinkai.Settings, []string, error) {
	set, err := shinkai.ParseSettings(config)
	if err != nil {
		return nil, nil, nil, err
	}
	if adapt != nil {
		adapt(set)
	}
	senders, err := shinkai.SendersFrom(set.Delivery, os.Getenv)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("delivery: %w", err)
	}
	w := &warnings{Handler: slog.Default().Handler()}
	sk, err := shinkai.New(ctx, shinkai.Config{Store: shinkai.PGX(pool), MasterKey: key, Settings: set, Senders: senders, Logger: slog.New(w)})
	if err != nil {
		return nil, nil, nil, err
	}
	return sk, set, w.stop(), nil
}

// adminSettings takes from the file only what both must share: who a person is, and how mail is sent.
func adminSettings(file []byte) (func(*shinkai.Settings), error) {
	f, err := shinkai.ParseSettings(file)
	if err != nil {
		return nil, err
	}
	return func(s *shinkai.Settings) {
		s.Identity, s.Delivery, s.Notices, s.I18n, s.Messages, s.TrustedProxies = f.Identity, f.Delivery, f.Notices, f.I18n, f.Messages, f.TrustedProxies
		s.PublicOrigin = os.Getenv("PUBLIC_ORIGIN")
	}, nil
}

// warnings keeps what the engine warns about while it starts, and passes everything on.
type warnings struct {
	slog.Handler
	mu   sync.Mutex
	done bool
	list []string
}

func (w *warnings) Handle(ctx context.Context, r slog.Record) error {
	if r.Message == "shinkai: config" {
		r.Attrs(func(a slog.Attr) bool {
			w.mu.Lock()
			defer w.mu.Unlock()
			if !w.done && a.Key == "warning" {
				w.list = append(w.list, a.Value.String())
			}
			return true
		})
		return nil // shown in the console, and written once by serve
	}
	return w.Handler.Handle(ctx, r)
}

func (w *warnings) stop() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.done = true
	return w.list
}

// editable are the settings the console may change. Everything else only in the file, by somebody with access to the
// server: whoever sets the mail server and names the variables with its password could have the master key or the codes
// of all people sent to themselves, and trusted_* decides whom the engine believes.
var editable = []string{"service_name", "login", "mfa", "session", "cache", "rate_limit", "i18n",
	"methods.identifier_password", "methods.email_otp", "methods.phone_otp", "methods.mfa_authenticator", "methods.recovery_codes", "methods.pin",
	"notices.send", "notices.repeat_after", "notices.per_day"}

func mayEdit(path string) bool {
	return slices.ContainsFunc(editable, func(p string) bool { return path == p || strings.HasPrefix(path, p+".") })
}

// patched writes changes into the file: "methods.pin.min_length" → 8. null removes a setting, so its default counts.
func patched(file []byte, changes map[string]json.RawMessage) ([]byte, []problem, error) {
	root := map[string]any{}
	if err := json.Unmarshal(file, &root); err != nil {
		return nil, nil, err
	}
	var bad []problem
	for _, path := range slices.Sorted(maps.Keys(changes)) {
		if !mayEdit(path) {
			bad = append(bad, problem{path, "can only be changed in the file on the server"})
			continue
		}
		parts, at := strings.Split(path, "."), root
		for _, p := range parts[:len(parts)-1] {
			next, ok := at[p].(map[string]any)
			if !ok {
				next = map[string]any{}
				at[p] = next
			}
			at = next
		}
		var v any
		if err := json.Unmarshal(changes[path], &v); err != nil {
			return nil, nil, err
		}
		if last := parts[len(parts)-1]; v == nil {
			delete(at, last)
		} else {
			at[last] = v
		}
	}
	b, err := json.MarshalIndent(root, "", "  ")
	return append(b, '\n'), bad, err
}

type problem struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

// problems splits "settings: path: message", one per line, as the engine writes them.
func problems(lines ...string) []problem {
	out := []problem{}
	for _, l := range lines {
		for one := range strings.Lines(l) {
			one = strings.TrimPrefix(strings.TrimSpace(one), "settings: ")
			path, text, ok := strings.Cut(one, ": ")
			if !ok || strings.Contains(path, " ") && !strings.Contains(path, "(how many)") {
				path, text = "", one
			}
			out = append(out, problem{strings.TrimSuffix(path, " (how many)"), text})
		}
	}
	return out
}

// shown are the settings as JSON with every default filled in, without what could hold a secret.
func shown(b []byte) (map[string]any, error) {
	set, err := shinkai.ParseSettings(b)
	if err != nil {
		return nil, err
	}
	for _, a := range []*shinkai.APISettings{set.Delivery.SMS, set.Delivery.WhatsApp} {
		if a != nil {
			a.URL, a.Headers, a.Body = "", nil, nil
		}
	}
	raw, err := json.Marshal(set)
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	return out, json.Unmarshal(raw, &out)
}

type change struct {
	Path string `json:"path"`
	From any    `json:"from"`
	To   any    `json:"to"`
}

// differences lists every setting that really changes, also the ones that follow from another.
func differences(path string, a, b any) (out []change) {
	x, okA := a.(map[string]any)
	y, okB := b.(map[string]any)
	if !okA || !okB {
		if !reflect.DeepEqual(a, b) {
			out = append(out, change{path, a, b})
		}
		return out
	}
	keys := maps.Clone(x)
	maps.Copy(keys, y)
	for _, k := range slices.Sorted(maps.Keys(keys)) {
		out = append(out, differences(strings.TrimPrefix(path+"."+k, "."), x[k], y[k])...)
	}
	return out
}

func (d *desk) config(c fiber.Ctx) error {
	b, err := d.file.read()
	if err != nil {
		return failed(c, err)
	}
	settings, err := shown(b)
	if err != nil { // somebody broke the file by hand
		return c.JSON(fiber.Map{"version": versionOf(b), "problems": problems(err.Error())})
	}
	_, _, warn, err := build(c.Context(), d.db, d.key, b, nil)
	out := fiber.Map{"version": versionOf(b), "file": filepath.Base(d.file.path), "writable": d.file.path != "", "editable": editable,
		"settings": settings, "problems": []problem{}, "warnings": problems(warn...)}
	if err != nil {
		out["problems"] = problems(err.Error())
	}
	return c.JSON(out)
}

// changeConfig checks a change with the engine itself, and saves it if save is true.
func (d *desk) changeConfig(c fiber.Ctx) error {
	var in struct {
		Version string                     `json:"version"`
		Changes map[string]json.RawMessage `json:"changes"`
		Save    bool                       `json:"save"`
	}
	if !read(c, &in) || len(in.Changes) == 0 {
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	d.saving.Lock()
	defer d.saving.Unlock()
	old, err := d.file.read()
	if err != nil {
		return failed(c, err)
	}
	if versionOf(old) != in.Version {
		return refuse(c, 409, "CONFIG-CHANGED", "Somebody else changed the config")
	}
	next, bad, err := patched(old, in.Changes)
	if err != nil {
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	var warn []string
	if len(bad) == 0 {
		if _, _, warn, err = build(c.Context(), d.db, d.key, next, nil); err != nil {
			bad = problems(err.Error())
		}
	}
	out := fiber.Map{"problems": append([]problem{}, bad...), "warnings": problems(warn...), "changes": []change{}, "saved": false, "version": in.Version}
	if len(bad) > 0 {
		return c.JSON(out)
	}
	before, err := shown(old)
	if err != nil {
		return failed(c, err)
	}
	after, err := shown(next)
	if err != nil {
		return failed(c, err)
	}
	diff := differences("", before, after)
	if len(diff) > 0 {
		out["changes"] = diff
	}
	if !in.Save || len(diff) == 0 {
		return c.JSON(out)
	}
	if d.file.path == "" {
		return refuse(c, 409, "CONFIG-READONLY", "The built-in config can't be changed. Set SHINKAI_CONFIG to a file")
	}
	if err := replaceFile(d.file.path, old, next); err != nil {
		slog.ErrorContext(c.Context(), "config", "error", err.Error())
		return refuse(c, 500, "CONFIG-NOT-SAVED", "The config file can't be written")
	}
	s, _ := shinkai.SessionFrom(c)
	paths := make([]string, len(diff))
	for i, x := range diff {
		paths[i] = x.Path
	}
	slog.InfoContext(c.Context(), "desk", "action", "config", "operator", s.AccountID, "changed", paths)
	out["saved"], out["version"], out["settings"] = true, versionOf(next), after
	return c.JSON(out)
}

// replaceFile leaves either the old or the new file, never half of one. The old one stays beside it as .previous.
func replaceFile(path string, old, next []byte) error {
	mode := fs.FileMode(0o600)
	if i, err := os.Stat(path); err == nil {
		mode = i.Mode().Perm()
	}
	write := func(to string, b []byte) error {
		f, err := os.CreateTemp(filepath.Dir(path), ".config-*")
		if err != nil {
			return err
		}
		_, e1 := f.Write(b)
		err = cmp.Or(e1, f.Chmod(mode), f.Sync(), f.Close())
		if err == nil {
			err = os.Rename(f.Name(), to)
		}
		if err != nil {
			err = errors.Join(err, os.Remove(f.Name()))
		}
		return err
	}
	if err := write(path+".previous", old); err != nil {
		return err
	}
	return write(path, next)
}
