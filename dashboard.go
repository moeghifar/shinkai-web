package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
)

// event is one line of the log that says what somebody did: a step of a sign-in, or an action of an operator.
// It holds ids, never an address.
type event struct {
	At    time.Time         `json:"at"`
	By    string            `json:"by"` // "person" (the engine wrote it) or "operator" (the console did)
	Attrs map[string]string `json:"attrs"`
}

// recent keeps the last events of this server in memory, for the dashboard, and passes every record on.
// ponytail: memory only, so a restart empties it and other servers are not seen. The engine's stored events replace it.
type recent struct {
	slog.Handler
	ring *ring
}

type ring struct {
	mu    sync.Mutex
	since time.Time
	list  []event
}

const keep = 500

func newRecent(h slog.Handler) *recent {
	return &recent{Handler: h, ring: &ring{since: time.Now()}}
}

func (r *recent) Handle(ctx context.Context, rec slog.Record) error {
	if by := map[string]string{"shinkai": "person", "desk": "operator"}[rec.Message]; by != "" && rec.Level == slog.LevelInfo {
		e := event{At: rec.Time, By: by, Attrs: map[string]string{}}
		rec.Attrs(func(a slog.Attr) bool {
			if v := a.Value.String(); v != "" && len(e.Attrs) < 12 {
				e.Attrs[a.Key] = v
			}
			return true
		})
		if e.Attrs["action"] != "" {
			r.ring.mu.Lock()
			r.ring.list = append(r.ring.list, e)
			if len(r.ring.list) > keep {
				r.ring.list = r.ring.list[len(r.ring.list)-keep:]
			}
			r.ring.mu.Unlock()
		}
	}
	return r.Handler.Handle(ctx, rec)
}

func (r *recent) WithAttrs(a []slog.Attr) slog.Handler {
	return &recent{Handler: r.Handler.WithAttrs(a), ring: r.ring}
}

func (r *recent) WithGroup(name string) slog.Handler {
	return &recent{Handler: r.Handler.WithGroup(name), ring: r.ring}
}

// newest first
func (r *ring) last(n int) []event {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]event, 0, n)
	for i := len(r.list) - 1; i >= 0 && len(out) < n; i-- {
		out = append(out, r.list[i])
	}
	return out
}

const alive = `FROM shinkai_sessions s JOIN shinkai_accounts a ON a.id = s.account_id
	WHERE s.expires_at > now() AND s.access_hash IS NOT NULL AND s.session_version = a.session_version`

// days counts rows of a table by day of a time column, for the last n days, with a 0 for an empty day.
func days(table, column, n string) string {
	return `SELECT json_agg(t ORDER BY day) FROM (SELECT d::date AS day, (SELECT count(*) FROM ` + table + ` WHERE ` + column +
		` >= d AND ` + column + ` < d + interval '1 day') AS n FROM generate_series(date_trunc('day', now()) - interval '` + n +
		` days', date_trunc('day', now()), interval '1 day') d) t`
}

// dashboard is everything the tables can say about the login, in one answer. A part that could not be counted in time
// is null, and the page leaves it out.
func (d *desk) dashboard(c fiber.Ctx) error {
	ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
	defer cancel()
	out := fiber.Map{"as_of": time.Now(), "events": []event{}}
	if h, ok := slog.Default().Handler().(*recent); ok {
		out["events"], out["events_since"] = h.ring.last(100), h.ring.since
	}
	for name, sql := range map[string]string{
		"accounts": `SELECT json_build_object('total', count(*), 'never_signed_in', count(*) FILTER (WHERE first_login_at IS NULL),
			'blocked', count(*) FILTER (WHERE locked_until > now()), 'password', count(*) FILTER (WHERE password_hash IS NOT NULL),
			'pin', count(*) FILTER (WHERE pin_hash IS NOT NULL), 'new_7d', count(*) FILTER (WHERE created_at > now() - interval '7 days'))
			FROM shinkai_accounts`,
		"status":        `SELECT coalesce(json_agg(t), '[]') FROM (SELECT status AS name, count(*) AS n FROM shinkai_accounts GROUP BY 1 ORDER BY 2 DESC) t`,
		"authenticator": `SELECT to_json(count(DISTINCT account_id)) FROM shinkai_factors WHERE kind = 'totp' AND status = 'active'`,
		"active": `SELECT json_build_object('d1', count(DISTINCT account_id) FILTER (WHERE last_login_at > now() - interval '1 day'),
			'd7', count(DISTINCT account_id) FILTER (WHERE last_login_at > now() - interval '7 days'),
			'd30', count(DISTINCT account_id) FILTER (WHERE last_login_at > now() - interval '30 days')) FROM shinkai_devices`,
		"new":     days("shinkai_accounts", "created_at", "29"),
		"signins": days("shinkai_devices", "last_login_at", "13"),
		"sessions": `SELECT json_build_object('people', count(DISTINCT s.account_id), 'total', count(*), 'two_step', count(*) FILTER (WHERE s.aal >= 2),
			'web', count(*) FILTER (WHERE s.device_type = 'web'), 'mobile', count(*) FILTER (WHERE s.device_type <> 'web')) ` + alive,
		"messages": `SELECT coalesce(json_agg(t), '[]') FROM (SELECT status AS name, sum(n) AS n FROM (SELECT status, count(*) AS n FROM shinkai_otp GROUP BY 1
			UNION ALL SELECT status, count(*) FROM shinkai_notices GROUP BY 1) x GROUP BY 1 ORDER BY 2 DESC) t`,
		"waits":  `SELECT coalesce(json_agg(t), '[]') FROM (SELECT kind AS name, count(*) AS n FROM shinkai_attempts WHERE banned_until > now() GROUP BY 1 ORDER BY 2 DESC) t`,
		"logins": `SELECT to_json(count(*)) FROM shinkai_logins WHERE expires_at > now()`,
	} {
		var b []byte
		if err := d.db.QueryRow(ctx, sql).Scan(&b); err != nil {
			slog.WarnContext(c.Context(), "desk: count", "name", name, "error", err.Error())
			out[name] = nil
			continue
		}
		out[name] = json.RawMessage(b)
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.JSON(out)
}
