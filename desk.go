package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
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
	sk        *shinkai.Shinkai
	db        *pgxpool.Pool
	operators []string // proven emails
}

func (d *desk) mount(r fiber.Router) {
	r.Get("/me", d.sk.RequireSession(), d.me)
	staff := r.Group("/people", d.sk.RequireSession(shinkai.WithAAL(2)), d.operator)
	staff.Post("/find", d.find) // POST: an address belongs in no URL and no log
	staff.Post("/", d.create)
	staff.Post("/:id/:action", d.act)
}

func (d *desk) isOperator(ctx context.Context, account uuid.UUID) (bool, error) {
	for _, email := range d.operators {
		id, err := d.sk.Account.Find(ctx, email)
		if err == nil && id == account {
			return true, nil
		}
		if err != nil && !shinkai.IsCode(err, shinkai.CodeAccountMissing) {
			return false, err
		}
	}
	return false, nil
}

func (d *desk) operator(c fiber.Ctx) error {
	s, ok := shinkai.SessionFrom(c)
	if !ok {
		return refuse(c, 401, "SESSION-INVALID", "Not signed in")
	}
	yes, err := d.isOperator(c.Context(), s.AccountID)
	if err != nil {
		return failed(c, err)
	}
	if !yes {
		return refuse(c, 403, "DESK-FORBIDDEN", "This account may not use the desk")
	}
	return c.Next()
}

func (d *desk) me(c fiber.Ctx) error {
	s, _ := shinkai.SessionFrom(c)
	yes, err := d.isOperator(c.Context(), s.AccountID)
	if err != nil {
		return failed(c, err)
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.JSON(fiber.Map{"operator": yes && s.AAL >= 2})
}

type person struct {
	ID         uuid.UUID  `json:"id"`
	Status     string     `json:"status"`
	Blocked    bool       `json:"blocked"`
	PIN        bool       `json:"pin"`
	MFA        bool       `json:"mfa"`
	Sessions   int        `json:"sessions"`
	Created    time.Time  `json:"created_at"`
	FirstLogin *time.Time `json:"first_login_at"`
}

// person reads the tables of the engine: it has no function for this yet (roadmap, phase 2: Get). Only reading.
func (d *desk) person(ctx context.Context, id uuid.UUID) (p person, err error) {
	err = d.db.QueryRow(ctx, `
		SELECT a.id, shinkai_account_status(a.status, a.status_until), coalesce(a.locked_until > now(), false),
		       a.pin_hash IS NOT NULL,
		       EXISTS (SELECT FROM shinkai_factors f WHERE f.account_id = a.id AND f.status = 'active'),
		       (SELECT count(*) FROM shinkai_sessions s WHERE s.account_id = a.id AND s.expires_at > now()
		          AND s.session_version = a.session_version AND s.access_hash IS NOT NULL),
		       a.created_at, a.first_login_at
		FROM shinkai_accounts a WHERE a.id = $1`, id).
		Scan(&p.ID, &p.Status, &p.Blocked, &p.PIN, &p.MFA, &p.Sessions, &p.Created, &p.FirstLogin)
	return p, err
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
	id, err := d.sk.Account.Find(c.Context(), in.Identifier)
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
	// The engine takes a second account with the same address until one is proven, so look first.
	if _, err := d.sk.Account.Find(c.Context(), in.Email); err == nil {
		return refuse(c, 409, "DESK-TAKEN", "This email already has an account")
	}
	id, err := d.sk.Account.Create(c.Context(), map[string]any{"email": in.Email},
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
	action := c.Params("action")
	do := map[string]func(context.Context, uuid.UUID) error{
		"unlock": d.sk.Account.Unlock, "reset-pin": d.sk.Account.ResetPIN, "reset-mfa": d.sk.Account.ResetMFA,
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
