// Shinkai UI: the login pages, a page for the signed-in person and a desk for the people who run it,
// in one program with the Shinkai engine inside.
//
//	shinkai-ui migrate                     install the tables
//	shinkai-ui add budi@example.com        add a person; the password comes on stdin
//	shinkai-ui serve                       answer on ADDR
package main

import (
	"bufio"
	"cmp"
	"context"
	_ "embed"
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
	shinkai "github.com/moeghifar/shinkai/pkg"
)

//go:embed config/default.json
var defaultConfig []byte

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		slog.Error("shinkai-ui stopped", "error", err.Error())
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	switch {
	case len(args) == 0, len(args) == 1 && args[0] == "serve":
		return serve(ctx)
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
	return errors.New("usage: shinkai-ui serve | migrate | add <email>")
}

// add is for the first person. Everybody after that can be added on the desk.
func add(ctx context.Context, email string, in io.Reader) error {
	line, err := bufio.NewReader(io.LimitReader(in, 4096)).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return errors.New("the password can't be read from stdin")
	}
	password := strings.TrimRight(line, "\r\n")
	if password == "" {
		return errors.New("send the password on stdin, one line")
	}
	sk, _, pool, err := engine(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	id, err := sk.Account.Create(ctx, map[string]any{"email": email}, shinkai.WithPassword(password), shinkai.WithVerified("email"))
	if err == nil {
		fmt.Println(id)
	}
	return err
}

func engine(ctx context.Context) (*shinkai.Shinkai, *shinkai.Settings, *pgxpool.Pool, error) {
	key, err := base64.StdEncoding.DecodeString(os.Getenv("SHINKAI_MASTER_KEY"))
	if err != nil || len(key) != 32 {
		return nil, nil, nil, errors.New("SHINKAI_MASTER_KEY must be 32 random bytes as base64: openssl rand -base64 32")
	}
	config := defaultConfig
	if path := os.Getenv("SHINKAI_CONFIG"); path != "" {
		if config, err = os.ReadFile(path); err != nil {
			return nil, nil, nil, err
		}
	}
	set, err := shinkai.ParseSettings(config)
	if err != nil {
		return nil, nil, nil, err
	}
	senders, err := shinkai.SendersFrom(set.Delivery, os.Getenv)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("delivery: %w", err)
	}
	pool, err := openDB(ctx)
	if err != nil {
		return nil, nil, nil, err
	}
	sk, err := shinkai.New(ctx, shinkai.Config{Store: shinkai.PGX(pool), MasterKey: key, Settings: set, Senders: senders})
	if err != nil {
		pool.Close()
		return nil, nil, nil, err
	}
	return sk, set, pool, nil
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

func serve(ctx context.Context) error {
	sk, set, pool, err := engine(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	var operators []string
	for _, o := range strings.Split(os.Getenv("OPERATORS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			operators = append(operators, o)
		}
	}
	api := newAPI(sk, &desk{sk: sk, db: pool, operators: operators}, set.ServiceName)
	addr := cmp.Or(os.Getenv("ADDR"), "127.0.0.1:8080")
	slog.Info("listening", "addr", addr, "operators", len(operators))

	// Without the worker no code would be sent, so if one ends, both end.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	worker := make(chan error, 1)
	go func() { defer cancel(); worker <- sk.Run(ctx) }()
	err = api.Run(ctx, addr)
	cancel()
	if werr := <-worker; !errors.Is(werr, context.Canceled) {
		err = errors.Join(err, werr)
	}
	return err
}
