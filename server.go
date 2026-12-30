package main

import (
	"embed"
	"io/fs"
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

// newAPI serves the engine, the calls of one part (admin or showcase), and the files of that part and web/shared.
// A page has its address without .html; index.html is "/".
func newAPI(part, name string, sk *shinkai.Shinkai, mount func(fiber.Router)) *xttp.API {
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
	mount(api.App().Group("/api"))
	api.App().Get("/api/app", func(c fiber.Ctx) error { // the name on the sign-in page
		c.Set(fiber.HeaderCacheControl, "no-store")
		return c.JSON(fiber.Map{"name": name, "part": part})
	})

	for _, dir := range []string{"web/" + part, "web/shared"} {
		err := fs.WalkDir(web, dir, func(p string, e fs.DirEntry, err error) error {
			if err != nil || e.IsDir() {
				return err
			}
			b, err := web.ReadFile(p)
			if err != nil {
				return err
			}
			route := strings.TrimSuffix(strings.TrimPrefix(p, dir), ".html")
			if route == "/index" {
				route = "/"
			}
			kind, cache := mime.TypeByExtension(path.Ext(p)), "no-cache"
			if path.Ext(p) == ".woff2" {
				kind, cache = "font/woff2", "public, max-age=604800" // not every machine knows the type
			}
			api.App().Get(route, func(c fiber.Ctx) error {
				c.Set(fiber.HeaderContentType, kind)
				c.Set(fiber.HeaderCacheControl, cache)
				return c.Send(b)
			})
			return nil
		})
		if err != nil {
			panic(err) // the files are part of the program
		}
	}
	return api
}
