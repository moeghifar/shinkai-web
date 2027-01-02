// Shinkai Web: two programs in one, with the Shinkai engine inside.
//
//	shinkai-web migrate                     install the tables
//	shinkai-web add budi@example.com        add a person; the password comes on stdin
//	shinkai-web admin                       the console: people and config. For the few who run the login
//	shinkai-web showcase                    the ready pages and an example session. For everybody
package main

import (
	"bufio"
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/netip"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/moeghifar/libgo/pkg/xttp"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

func main() {
	slog.SetDefault(slog.New(newRecent(slog.NewJSONHandler(os.Stderr, nil))))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		slog.Error("shinkai-web stopped", "error", err.Error())
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	switch {
	case len(args) == 1 && args[0] == "admin":
		return admin(ctx)
	case len(args) == 1 && args[0] == "showcase":
		return show(ctx)
	case len(args) == 1 && args[0] == "migrate":
		pool, err := openDB(ctx)
		if err != nil {
			return err
		}
		defer pool.Close()
		return shinkai.Migrate(ctx, pool)
	case len(args) == 2 && args[0] == "add":
		return add(ctx, args[1], os.Stdin)
	}
	return errors.New("usage: shinkai-web admin | showcase | migrate | add <email>")
}

// add is for the first person. Everybody after that can be added in the console.
func add(ctx context.Context, email string, in io.Reader) error {
	line, err := bufio.NewReader(io.LimitReader(in, 4096)).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return errors.New("the password can't be read from stdin")
	}
	password := strings.TrimRight(line, "\r\n")
	if password == "" {
		return errors.New("send the password on stdin, one line")
	}
	key, file, pool, err := open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	config, err := file.read()
	if err != nil {
		return err
	}
	sk, _, _, err := build(ctx, pool, key, config, nil)
	if err != nil {
		return err
	}
	id, err := sk.Account.Create(ctx, map[string]any{"email": email}, shinkai.WithPassword(password), shinkai.WithVerified("email"))
	if err == nil {
		fmt.Println(id)
	}
	return err
}

func open(ctx context.Context) (key []byte, file source, pool *pgxpool.Pool, err error) {
	key, err = base64.StdEncoding.DecodeString(os.Getenv("SHINKAI_MASTER_KEY"))
	if err != nil || len(key) != 32 {
		return nil, file, nil, errors.New("SHINKAI_MASTER_KEY must be 32 random bytes as base64: openssl rand -base64 32")
	}
	pool, err = openDB(ctx)
	return key, source{os.Getenv("SHINKAI_CONFIG")}, pool, err
}

func openDB(ctx context.Context) (*pgxpool.Pool, error) {
	c, err := pgxpool.ParseConfig(os.Getenv("DB_DSN"))
	if err != nil || os.Getenv("DB_DSN") == "" {
		return nil, errors.New("DB_DSN is missing or not a PostgreSQL address") // the cause may quote the password
	}
	if host := unprotected(&c.ConnConfig.Config); host != "" && os.Getenv("SHINKAI_DB_INSECURE") != "true" {
		return nil, fmt.Errorf("DB_DSN: the database on %q needs sslmode=verify-full", host)
	}
	pool, err := pgxpool.NewWithConfig(ctx, c)
	if err != nil {
		return nil, errors.New("the database can't be opened")
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("connect database: %w", err)
	}
	return pool, nil
}

// unprotected returns the first host on another machine that would be used without checking its certificate and name.
func unprotected(c *pgconn.Config) string {
	for _, t := range append([]*pgconn.FallbackConfig{{Host: c.Host, Port: c.Port, TLSConfig: c.TLSConfig}}, c.Fallbacks...) {
		ip, err := netip.ParseAddr(t.Host)
		local := strings.HasPrefix(t.Host, "/") || t.Host == "localhost" || err == nil && ip.Unmap().IsLoopback()
		checked := t.TLSConfig != nil && !t.TLSConfig.InsecureSkipVerify && t.TLSConfig.ServerName == t.Host
		if !local && !checked {
			return t.Host
		}
	}
	return ""
}

func admin(ctx context.Context) error {
	key, file, pool, err := open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	config, err := file.read()
	if err != nil {
		return err
	}
	adapt, err := adminSettings(config)
	if err != nil {
		return err
	}
	d := &desk{db: pool, key: key, file: file}
	for _, o := range strings.Split(os.Getenv("OPERATORS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			d.operators = append(d.operators, o)
		}
	}
	if d.gate, _, _, err = build(ctx, pool, key, adminConfig, adapt); err != nil {
		return err
	}
	use := func(b []byte) error {
		sk, set, warn, err := build(ctx, pool, key, b, nil)
		if err != nil {
			return err
		}
		for _, w := range warn {
			slog.Warn("config", "warning", w)
		}
		d.people.Store(sk)
		d.set.Store(set)
		return nil
	}
	if err := use(config); err != nil {
		return err
	}
	go file.watch(ctx, versionOf(config), func(b []byte) {
		if err := use(b); err != nil {
			slog.Error("the changed config is not used", "error", err.Error())
		}
	})
	api := newAPI("admin", "Shinkai admin", d.gate, d.mount)
	addr := cmp.Or(os.Getenv("ADDR"), "127.0.0.1:8081")
	slog.Info("admin", "addr", addr, "operators", len(d.operators))
	return serve(ctx, addr, api, d.gate)
}

// show starts again inside this process with every good new config. Logins that are running go on: they live in the database.
func show(ctx context.Context) error {
	key, file, pool, err := open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	config, err := file.read()
	if err != nil {
		return err
	}
	sk, set, _, err := build(ctx, pool, key, config, nil)
	if err != nil {
		return err
	}
	addr, limit := cmp.Or(os.Getenv("ADDR"), "127.0.0.1:8080"), &exampleLimit{}
	for {
		round, stop := context.WithCancel(ctx)
		s := &showcase{sk: sk, set: set, db: pool, version: versionOf(config), limit: limit}
		var next *shinkai.Shinkai
		watching := make(chan struct{})
		go func() {
			defer close(watching)
			file.watch(round, s.version, func(b []byte) {
				fresh, set2, _, err := build(ctx, pool, key, b, nil)
				if err != nil {
					slog.Error("the changed config is not used", "error", err.Error())
					return
				}
				next, set, config = fresh, set2, b
				stop()
			})
		}()
		slog.Info("showcase", "addr", addr, "config", s.version)
		err := serve(round, addr, newAPI("showcase", set.ServiceName, sk, s.mount), sk)
		stop()
		<-watching
		if err != nil || ctx.Err() != nil || next == nil {
			return err
		}
		sk = next
	}
}

// serve answers and sends messages until ctx ends. Without the worker no code would be sent, so if one ends, both end.
func serve(ctx context.Context, addr string, api *xttp.API, sk *shinkai.Shinkai) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	worker := make(chan error, 1)
	go func() { defer cancel(); worker <- sk.Run(ctx) }()
	err := api.Run(ctx, addr)
	cancel()
	if werr := <-worker; werr != nil && !errors.Is(werr, context.Canceled) {
		err = errors.Join(err, werr)
	}
	return err
}
