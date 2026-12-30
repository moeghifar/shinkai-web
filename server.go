package main

import (
	"embed"
	"io/fs"
	"log/slog"
	"mime"
	"path"
	"strings"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/helmet"
	"github.com/moeghifar/libgo/pkg/xttp"
	shinkai "github.com/moeghifar/shinkai/pkg"
)

//go:embed web
var web embed.FS

// Only files of this program: no inline script or style, nothing from other servers, no text that becomes HTML.
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'"

// pages are the addresses a person can open. Every other file is served under its own name.
var pages = map[string]string{"/": "index.html", "/desk": "desk.html", "/design": "design.html"}

func newAPI(sk *shinkai.Shinkai, d *desk, name string) *xttp.API {
	off := false
	api := xttp.New(xttp.Config{
		Info:         xttp.Info{Title: name, Version: "1.0.0"},
		Fiber:        fiber.Config{BodyLimit: 17 << 10, ReadBufferSize: 8 << 10},
		RateLimit:    -1, // the engine has its own limits per client
		HelmetPreset: xttp.HelmetStrict,
		Helmet:       helmet.Config{ContentSecurityPolicy: csp},
		AccessLog:    &off, // it would hold addresses of people
	})
	sk.Mount(api.Group("/v1"))
	d.mount(api.App().Group("/api"))

	serve := func(route, file string) {
		b, err := web.ReadFile("web/" + file)
		if err != nil {
			panic(err)
		}
		kind := mime.TypeByExtension(path.Ext(file))
		if path.Ext(file) == ".woff2" {
			kind = "font/woff2" // not every machine knows it
		}
		api.App().Get(route, func(c fiber.Ctx) error {
			c.Set(fiber.HeaderContentType, kind)
			if strings.HasPrefix(file, "fonts/") {
				c.Set(fiber.HeaderCacheControl, "public, max-age=604800")
			} else {
				c.Set(fiber.HeaderCacheControl, "no-cache")
			}
			return c.Send(b)
		})
	}
	for route, file := range pages {
		serve(route, file)
	}
	err := fs.WalkDir(web, "web", func(p string, e fs.DirEntry, err error) error {
		if err == nil && !e.IsDir() && path.Ext(p) != ".html" {
			serve(strings.TrimPrefix(p, "web"), strings.TrimPrefix(p, "web/"))
		}
		return err
	})
	if err != nil {
		slog.Error("web files", "error", err.Error())
		panic(err)
	}
	return api
}
