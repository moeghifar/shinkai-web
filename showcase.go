package main

import (
	"context"
	"crypto/rand"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/jackc/pgx/v5/pgxpool"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

// showcase lets a visitor try the login with an example person. Give it a database of
// its own, never the one with real people: everybody can add people here, and a login here would be one there.
type showcase struct {
	sk      *shinkai.Shinkai
	set     *shinkai.Settings
	db      *pgxpool.Pool
	version string
	limit   *exampleLimit // outlives a new config
}

// ponytail: the engine can't delete accounts yet, so the number of examples is limited; empty the database when it is full.
const maxExamples, examplesPerMinute = 5000, 20

type exampleLimit struct {
	sync.Mutex
	start time.Time
	made  int
}

func (l *exampleLimit) take() bool {
	l.Lock()
	defer l.Unlock()
	if time.Since(l.start) > time.Minute {
		l.start, l.made = time.Now(), 0
	}
	l.made++
	return l.made <= examplesPerMinute
}

func (s *showcase) mount(r fiber.Router) {
	r.Get("/showcase", s.about)
	r.Post("/showcase/person", s.person)
}

// about is what the example runs with. Nothing here is secret: a visitor would see the same by signing in.
func (s *showcase) about(c fiber.Ctx) error {
	options := []fiber.Map{}
	for _, o := range s.set.Login.Options {
		mfa := o.MFA
		if mfa == "" {
			mfa = s.set.MFA.Mode
		}
		options = append(options, fiber.Map{"steps": o.Steps, "mfa": mfa})
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.JSON(fiber.Map{"service_name": s.set.ServiceName, "version": s.version, "options": options,
		"access_ttl": s.set.Session.AccessTTL, "max_devices": s.set.Session.MaxDevices["web"]})
}

func (s *showcase) person(c fiber.Ctx) error {
	if !c.Is("json") { // a form of another site can't send this
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	if !s.limit.take() {
		return refuse(c, 429, "SHOWCASE-BUSY", "Many people are trying this now. Wait a minute")
	}
	full, err := s.full(c.Context())
	if err != nil {
		return failed(c, err)
	}
	if full {
		return refuse(c, 503, "SHOWCASE-FULL", "This showcase has no room for more examples")
	}
	email := "guest-" + strings.ToLower(rand.Text()[:6]) + "@example.com"
	password := strings.ToLower(rand.Text()[:20])
	if _, err := s.sk.Account.Create(c.Context(), map[string]any{"email": email}, shinkai.WithPassword(password), shinkai.WithVerified("email")); err != nil {
		return failed(c, err)
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.Status(201).JSON(fiber.Map{"email": email, "password": password})
}

func (s *showcase) full(ctx context.Context) (full bool, err error) {
	err = s.db.QueryRow(ctx, `SELECT count(*) >= $1 FROM (SELECT FROM shinkai_accounts LIMIT $1) x`, maxExamples).Scan(&full)
	return full, err
}
