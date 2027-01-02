package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/moeghifar/libgo/pkg/xerr"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

// desk is what the people who run the login may do. The engine doesn't check who calls its account functions, so every
// route here is behind operator: signed in with a second step, and named in OPERATORS.
type desk struct {
	gate      *shinkai.Shinkai                // how operators sign in: always config/admin.json
	people    atomic.Pointer[shinkai.Shinkai] // the login of everybody, as the config file says now
	set       atomic.Pointer[shinkai.Settings]
	db        *pgxpool.Pool
	key       []byte
	file      source
	saving    sync.Mutex
	operators []string // proven emails
}

func (d *desk) mount(r fiber.Router) {
	r.Get("/me", d.gate.RequireSession(), d.me)
	staff := r.Group("/admin", d.gate.RequireSession(shinkai.WithAAL(2)), d.operator)
	staff.Get("/overview", d.overview)
	staff.Get("/dashboard", d.dashboard)
	staff.Get("/config", d.config)
	staff.Post("/config", d.changeConfig)
	staff.Post("/people/find", d.find) // POST: an address belongs in no URL and no log
	staff.Post("/people", d.create)
	staff.Post("/people/:id/:action", d.act)
}

// operatorEmail is empty if this account is not an operator.
func (d *desk) operatorEmail(ctx context.Context, account uuid.UUID) (string, error) {
	for _, email := range d.operators {
		id, err := d.gate.Account.Find(ctx, email)
		if err == nil && id == account {
			return email, nil
		}
		if err != nil && !shinkai.IsCode(err, shinkai.CodeAccountMissing) {
			return "", err
		}
	}
	return "", nil
}

func (d *desk) operator(c fiber.Ctx) error {
	s, ok := shinkai.SessionFrom(c)
	if !ok {
		return refuse(c, 401, "SESSION-INVALID", "Not signed in")
	}
	email, err := d.operatorEmail(c.Context(), s.AccountID)
	if err != nil {
		return failed(c, err)
	}
	if email == "" {
		return refuse(c, 403, "DESK-FORBIDDEN", "This account may not use the desk")
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.Next()
}

func (d *desk) me(c fiber.Ctx) error {
	s, _ := shinkai.SessionFrom(c)
	email, err := d.operatorEmail(c.Context(), s.AccountID)
	if err != nil {
		return failed(c, err)
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	if email == "" || s.AAL < 2 {
		return c.JSON(fiber.Map{"operator": false})
	}
	return c.JSON(fiber.Map{"operator": true, "email": email, "service_name": d.set.Load().ServiceName})
}

type person struct {
	ID         uuid.UUID  `json:"id"`
	Status     string     `json:"status"`
	Blocked    *time.Time `json:"blocked_until"` // nil = not blocked; year 9999 = until somebody unlocks
	BlockedBy  *string    `json:"blocked_by"`    // the method with the wrong tries
	Password   bool       `json:"password"`
	PIN        bool       `json:"pin"`
	PINInUse   bool       `json:"pin_in_use"` // the config has a PIN step
	MFA        *time.Time `json:"mfa_since"`
	CodesLeft  int        `json:"recovery_codes_left"`
	Codes      int        `json:"recovery_codes"`
	Sessions   int        `json:"sessions"`
	Created    time.Time  `json:"created_at"`
	FirstLogin *time.Time `json:"first_login_at"`
	LastLogin  *time.Time `json:"last_login_at"`
	Mail       *mail      `json:"last_code"` // the newest code asked for by this person
}

type mail struct {
	Channel string    `json:"channel"`
	Status  string    `json:"status"` // waiting, sending, sent, failed, skipped
	Error   *string   `json:"error"`  // timeout, refused
	At      time.Time `json:"asked_at"`
}

// person reads the tables of the engine: it has no function for this yet (roadmap, phase 2: Get). Only reading.
func (d *desk) person(ctx context.Context, id uuid.UUID) (p person, err error) {
	err = d.db.QueryRow(ctx, `
		SELECT a.id, shinkai_account_status(a.status, a.status_until),
		       CASE WHEN a.locked_until > now() THEN a.locked_until END, CASE WHEN a.locked_until > now() THEN a.lock_reason END,
		       a.password_hash IS NOT NULL, a.pin_hash IS NOT NULL,
		       (SELECT min(f.verified_at) FROM shinkai_factors f WHERE f.account_id = a.id AND f.status = 'active'),
		       (SELECT count(*) FILTER (WHERE used_at IS NULL) FROM shinkai_recovery_codes WHERE account_id = a.id),
		       (SELECT count(*) FROM shinkai_recovery_codes WHERE account_id = a.id),
		       (SELECT count(*) FROM shinkai_sessions s WHERE s.account_id = a.id AND s.expires_at > now()
		          AND s.session_version = a.session_version AND s.access_hash IS NOT NULL),
		       a.created_at, a.first_login_at, (SELECT max(last_login_at) FROM shinkai_devices WHERE account_id = a.id)
		FROM shinkai_accounts a WHERE a.id = $1`, id).
		Scan(&p.ID, &p.Status, &p.Blocked, &p.BlockedBy, &p.Password, &p.PIN, &p.MFA, &p.CodesLeft, &p.Codes, &p.Sessions,
			&p.Created, &p.FirstLogin, &p.LastLogin)
	if err != nil {
		return p, err
	}
	p.PINInUse = d.set.Load().Methods.PIN != nil
	var m mail
	err = d.db.QueryRow(ctx, `SELECT channel, status, last_error, requested_at FROM shinkai_otp WHERE account_id = $1
		ORDER BY requested_at DESC LIMIT 1`, id).Scan(&m.Channel, &m.Status, &m.Error, &m.At)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, nil
	}
	p.Mail = &m
	return p, err
}

// overview counts. On a very large database a count can take long: then it is null, and the page leaves it out.
func (d *desk) overview(c fiber.Ctx) error {
	ctx, cancel := context.WithTimeout(c.Context(), 2*time.Second)
	defer cancel()
	out := fiber.Map{}
	for name, sql := range map[string]string{
		"accounts": `SELECT count(*) FROM shinkai_accounts`,
		"blocked":  `SELECT count(*) FROM shinkai_accounts WHERE locked_until > now()`,
		"signed_in": `SELECT count(DISTINCT s.account_id) FROM shinkai_sessions s JOIN shinkai_accounts a ON a.id = s.account_id
			WHERE s.expires_at > now() AND s.access_hash IS NOT NULL AND s.session_version = a.session_version`,
		"mail_waiting": `SELECT (SELECT count(*) FROM shinkai_otp WHERE status IN ('waiting', 'sending')) +
			(SELECT count(*) FROM shinkai_notices WHERE status IN ('waiting', 'sending'))`,
		"mail_failed": `SELECT (SELECT count(*) FROM shinkai_otp WHERE status = 'failed') +
			(SELECT count(*) FROM shinkai_notices WHERE status = 'failed')`,
	} {
		var n int64
		if err := d.db.QueryRow(ctx, sql).Scan(&n); err != nil {
			slog.WarnContext(c.Context(), "desk: count", "name", name, "error", err.Error())
			out[name] = nil
			continue
		}
		out[name] = n
	}
	return c.JSON(out)
}

func (d *desk) show(c fiber.Ctx, status int, id uuid.UUID) error {
	p, err := d.person(c.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		return refuse(c, 404, shinkai.CodeAccountMissing, "Account not found")
	}
	if err != nil {
		return failed(c, err)
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.Status(status).JSON(p)
}

func (d *desk) find(c fiber.Ctx) error {
	var in struct {
		Identifier string `json:"identifier"`
	}
	if !read(c, &in) {
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	id, err := d.people.Load().Account.Find(c.Context(), in.Identifier)
	if err != nil {
		return failed(c, err)
	}
	return d.show(c, 200, id)
}

func (d *desk) create(c fiber.Ctx) error {
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !read(c, &in) || in.Password == "" {
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	sk := d.people.Load()
	// The engine takes a second account with the same address until one is proven, so look first.
	if _, err := sk.Account.Find(c.Context(), in.Email); err == nil {
		return refuse(c, 409, "DESK-TAKEN", "This email already has an account")
	}
	id, err := sk.Account.Create(c.Context(), map[string]any{"email": in.Email},
		shinkai.WithPassword(in.Password), shinkai.WithVerified("email"))
	if errors.Is(err, shinkai.ErrTaken) {
		return refuse(c, 409, "DESK-TAKEN", "This email already has an account")
	}
	if err != nil {
		return failed(c, err)
	}
	note(c, "create", id)
	return d.show(c, 201, id)
}

func (d *desk) act(c fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return refuse(c, 400, "DESK-VALIDATION", "Invalid input")
	}
	action, sk := c.Params("action"), d.people.Load()
	do := map[string]func(context.Context, uuid.UUID) error{
		"unlock": sk.Account.Unlock, "reset-pin": sk.Account.ResetPIN, "reset-mfa": sk.Account.ResetMFA,
	}[action]
	if do == nil {
		return refuse(c, 404, "DESK-VALIDATION", "Unknown action")
	}
	if err := do(c.Context(), id); err != nil {
		return failed(c, err)
	}
	note(c, action, id)
	return d.show(c, 200, id)
}

// note is the record of who did what. No address, no password.
func note(c fiber.Ctx, action string, target uuid.UUID) {
	s, _ := shinkai.SessionFrom(c)
	slog.InfoContext(c.Context(), "desk", "action", action, "operator", s.AccountID, "account", target)
}

func read(c fiber.Ctx, into any) bool {
	dec := json.NewDecoder(bytes.NewReader(c.Body()))
	dec.DisallowUnknownFields()
	return c.Is("json") && dec.Decode(into) == nil && !dec.More()
}

func refuse(c fiber.Ctx, status int, code, title string) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.Status(status).JSON(fiber.Map{"errors": []fiber.Map{{"code": code, "title": title}}})
}

// failed answers with an error of the engine, or hides everything else.
func failed(c fiber.Ctx, err error) error {
	var e *xerr.Error
	if errors.As(err, &e) && e.Status < 500 {
		c.Set(fiber.HeaderCacheControl, "no-store")
		return c.Status(e.Status).JSON(fiber.Map{"errors": []fiber.Map{{"code": e.Code, "title": e.Title, "detail": e.Detail}}})
	}
	slog.ErrorContext(c.Context(), "desk", "error", err.Error())
	return refuse(c, 500, "DESK-FAILED", "Something went wrong")
}
